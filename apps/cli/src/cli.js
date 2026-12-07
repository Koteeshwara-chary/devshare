#!/usr/bin/env node
'use strict';

const readline = require('readline');

const {
  DevShareAgent,
  DevShareReceiver,
  parseShareInput,
  isPortFree,
  createSession,
  normaliseTarget,
  normaliseGateway,
  hosts,
  resolveCertificate,
  installExitGuard
} = require('@devshare/agent');

const DEFAULT_GATEWAY = process.env.DEVSHARE_GATEWAY || 'http://localhost:8080';

const USAGE = `
DevShare - share a local dev server, or receive someone else's.

Open the graphical console (easiest - does everything below):
  devshare
  devshare console [--console-port 4040] [--no-open] [--no-remote]

  The console publishes itself through the gateway, so the same control
  panel is reachable from anywhere. --no-remote keeps it local only.

Share your server (run on the developer's machine):
  devshare <port|url> [--gateway <url>] [--quiet]

  devshare 3000
  devshare localhost:5173 --gateway https://devshare.example.com

Receive a shared server (run on the collaborator's machine):
  devshare receive <share-link|key> [options]

  devshare receive https://devshare.example.com/s/KEY
  devshare receive https://devshare.example.com/s/KEY --port 3000
  devshare receive KEY --gateway https://devshare.example.com --host myapp.local

  --port <n>        Local port to serve on
                    (default 3000; 80 with --host; 443 with --host --https)
  --https           Serve over HTTPS locally. Needed for service workers,
                    WebCrypto, camera/mic and Secure cookies. Offers to
                    install mkcert so the browser shows no warning.
  --cert <file>     Use your own certificate instead of a generated one
  --key <file>      Private key for --cert
  --host <name>     Also map this hostname to 127.0.0.1 in your hosts file.
                    Needs administrator rights. Removed again on exit.
  --gateway <url>   Gateway, when you pass a bare key instead of a link
  --lan             Listen on all interfaces, not just 127.0.0.1
  --yes             Answer yes to confirmations: overriding a non-local
                    hostname, and installing mkcert for --https
  --no-mkcert       With --https, use a self-signed certificate instead of
                    installing mkcert (works, but the browser warns)

Manage hosts entries DevShare created:
  devshare hosts --list
  devshare hosts --clean

Common options:
  --quiet           Do not log each proxied request
  --help
`.trim();

/* ----------------------------------------------------------- arguments */

const FLAGS_WITH_VALUES = new Set([
  '--gateway', '-g', '--port', '-p', '--host', '--console-port', '--cert', '--key'
]);

const parseArgs = (argv) => {
  const positional = [];
  const options = {
    gateway: null,
    port: null,
    host: null,
    quiet: false,
    help: false,
    yes: false,
    lan: false,
    list: false,
    clean: false,
    consolePort: null,
    noOpen: false,
    https: false,
    cert: null,
    key: null
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];

    if (arg === '--help' || arg === '-h') { options.help = true; continue; }
    if (arg === '--quiet' || arg === '-q') { options.quiet = true; continue; }
    if (arg === '--yes' || arg === '-y') { options.yes = true; continue; }
    if (arg === '--lan') { options.lan = true; continue; }
    if (arg === '--list') { options.list = true; continue; }
    if (arg === '--no-open') { options.noOpen = true; continue; }
    if (arg === '--no-remote') { options.noRemote = true; continue; }
    if (arg === '--no-mkcert') { options.noMkcert = true; continue; }
    if (arg === '--https') { options.https = true; continue; }
    if (arg === '--clean') { options.clean = true; continue; }

    const equals = arg.indexOf('=');
    if (arg.startsWith('--') && equals !== -1) {
      const name = arg.slice(0, equals);
      const value = arg.slice(equals + 1);
      if (name === '--console-port') options.consolePort = value;
      else if (name === '--cert') options.cert = value;
      else if (name === '--key') options.key = value;
      else if (name === '--gateway') options.gateway = value;
      else if (name === '--port') options.port = value;
      else if (name === '--host') options.host = value;
      else throw new Error(`Unknown option: ${name}`);
      continue;
    }

    if (FLAGS_WITH_VALUES.has(arg)) {
      const value = argv[++i];
      if (value === undefined) throw new Error(`${arg} needs a value`);
      if (arg === '--gateway' || arg === '-g') options.gateway = value;
      else if (arg === '--port' || arg === '-p') options.port = value;
      else if (arg === '--console-port') options.consolePort = value;
      else if (arg === '--cert') options.cert = value;
      else if (arg === '--key') options.key = value;
      else options.host = value;
      continue;
    }

    if (arg.startsWith('-')) throw new Error(`Unknown option: ${arg}`);
    positional.push(arg);
  }

  return { positional, options };
};

const confirm = (question) => new Promise((resolve) => {
  if (!process.stdin.isTTY) { resolve(false); return; }
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  rl.question(question, (answer) => {
    rl.close();
    resolve(/^y(es)?$/i.test(answer.trim()));
  });
});

/* -------------------------------------------------------- share command */

const runShare = async (positional, options) => {
  const localUrl = new URL(normaliseTarget(positional[0]));
  if (!['http:', 'https:'].includes(localUrl.protocol)) {
    throw new Error('local target must be http:// or https://');
  }

  // Legacy / UI form: <url> <session-id> <share-key> [gateway]
  if (!options.gateway && positional.length >= 4) options.gateway = positional[3];
  const gateway = normaliseGateway(options.gateway || DEFAULT_GATEWAY);
  new URL(gateway.httpUrl);

  const rejoin = positional.length >= 3
    ? { sessionId: positional[1], shareKey: positional[2] }
    : null;

  let sessionId;
  let shareKey;
  let shareUrl;

  if (rejoin) {
    ({ sessionId, shareKey } = rejoin);
    shareUrl = `${gateway.httpUrl}/s/${encodeURIComponent(shareKey)}`;
  } else {
    console.log(`[Agent] Requesting a share session from ${gateway.httpUrl}`);
    const session = await createSession(gateway.httpUrl, localUrl.toString());
    sessionId = session.sessionId;
    shareKey = session.shareKey;
    shareUrl = session.receiverUrl;

    if (session.lanUrls && session.lanUrls.length &&
        /localhost|127\.0\.0\.1/.test(shareUrl)) {
      console.log('[Agent] Gateway is local; collaborators off this machine need');
      console.log(`[Agent] a deployed gateway, or on the same Wi-Fi: ${session.lanUrls[0]}`);
    }
  }

  const agent = new DevShareAgent({
    gatewayUrl: gateway.wsUrl,
    sessionId,
    shareKey,
    localUrl: localUrl.toString()
  });

  agent.on('registered', () => {
    console.log([
      '',
      '  DevShare',
      '',
      `  Sharing    ${localUrl.origin}`,
      `  Gateway    ${gateway.httpUrl}`,
      '',
      '  Send this link to your collaborator:',
      `  ${shareUrl}`,
      '',
      '  Monitor this share in your browser:',
      `  ${gateway.httpUrl}/__devshare/?monitor=${encodeURIComponent(shareKey)}`,
      '',
      '  Status     online. Press Ctrl+C to stop sharing.',
      ''
    ].join('\n'));
  });

  agent.on('rejected', (reason) => console.error(`[Agent] Rejected: ${reason}`));
  if (!options.quiet) {
    agent.on('request', (method, path) => console.log(`[Agent] ${method} ${path}`));
  }
  agent.on('local-error', (error) =>
    console.error(
      `[Agent] Cannot reach ${localUrl.origin}: ${error.code || error.message}. ` +
      'Is your dev server still running?'
    ));
  agent.on('socket-error', (error) => console.error(`[Agent] Tunnel error: ${error.message}`));
  agent.on('disconnected', () => console.log('[Agent] Tunnel closed'));
  agent.on('reconnecting', (delay) =>
    console.log(`[Agent] Reconnecting in ${Math.round(delay / 1000)}s (share link stays valid)`));
  agent.on('fatal', (reason) => {
    console.error(`[Agent] ${reason}`);
    process.exit(1);
  });

  const shutdown = () => {
    console.log('\n[Agent] Stopping');
    agent.stop();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  agent.connect();
};

/* ------------------------------------------------------ receive command */

const runReceive = async (positional, options) => {
  if (positional.length === 0) {
    throw new Error('Pass the share link or key, e.g. devshare receive https://host/s/KEY');
  }

  const { gatewayUrl, shareKey } = parseShareInput(positional[0], options.gateway);

  // The hostname is the local user's choice alone. Nothing the sharer sends
  // can influence it - that separation is what keeps this a dev tool.
  let hostname = null;
  if (options.host) {
    hostname = String(options.host).trim().toLowerCase().replace(/^https?:\/\//, '');
    if (!hosts.isValidHostname(hostname)) {
      throw new Error(`"${options.host}" is not a valid hostname.`);
    }

    if (hosts.isHstsPreloaded(hostname)) {
      console.log('');
      console.log(`  "${hostname}" is in the browser HSTS preload list.`);
      console.log('  Browsers refuse any certificate for it that they did not');
      console.log('  expect, and give you no way to click through, so the page');
      console.log('  will not load however you map it. Mapping it only breaks');
      console.log(`  ${hostname} for this whole machine.`);
      console.log('');
      console.log('  Use a local-only name instead, for example myapp.local.');
      console.log('');
    }

    if (!hosts.isLocalTestName(hostname) && !options.yes) {
      console.log('');
      console.log(`  You are about to override "${hostname}" on THIS machine.`);
      console.log('  Every program here will resolve it to 127.0.0.1 until DevShare exits,');
      console.log('  so the real site becomes unreachable and anything served will appear');
      console.log(`  to come from ${hostname} in your browser.`);
      console.log('');
      console.log('  Local-only names like myapp.local or myapp.test avoid this entirely.');
      console.log('');

      const ok = await confirm(`  Map ${hostname} to 127.0.0.1 anyway? [y/N] `);
      if (!ok) {
        console.log('  Cancelled. Nothing was written.');
        process.exit(0);
      }
    }
  }

  const useTls = Boolean(options.https || options.cert || options.key);
  const defaultPort = hostname ? (useTls ? 443 : 80) : 3000;
  const port = Number(options.port || defaultPort);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`"${options.port}" is not a valid port.`);
  }

  if (!await isPortFree(port)) {
    throw new Error(
      `Something is already listening on port ${port}. ` +
      'Stop it, or pass a different --port.'
    );
  }

  let tls = null;
  if (useTls) {
    const certOptions = {
      hostname: hostname || 'localhost',
      certPath: options.cert,
      keyPath: options.key,
      // --no-mkcert declines, --yes agrees, otherwise ask if it comes up.
      installMkcert: options.noMkcert ? false : (options.yes ? true : undefined),
      log: (message) => console.log(`[Receiver] ${message}`)
    };

    try {
      tls = await resolveCertificate(certOptions);
    } catch (error) {
      if (error.confirm !== 'mkcert') throw error;
      if (!process.stdin.isTTY) {
        throw new Error(
          `${error.message}
Pass --yes to install mkcert, or --no-mkcert for a ` +
          'self-signed certificate.'
        );
      }
      console.log('');
      console.log(`  ${error.message}`);
      console.log('');
      const ok = await confirm('  Install mkcert now? (No uses a self-signed certificate) [y/N] ');
      tls = await resolveCertificate({ ...certOptions, installMkcert: ok });
    }

    const note = tls.source === 'provided' ? 'your certificate'
      : tls.source === 'cached' ? 'a cached certificate'
        : `a certificate from ${tls.source}`;
    console.log(`[Receiver] HTTPS using ${note}`);

    if (tls.source === 'mkcert' && tls.caInstalled === false) {
      console.log('');
      console.log('  The mkcert CA is not trusted by this machine yet, so your');
      console.log('  browser will report ERR_CERT_AUTHORITY_INVALID. Fix it once:');
      console.log('');
      console.log('      mkcert -install');
      console.log('');
      console.log('  (needs administrator rights, then restart your browser)');
      console.log('');
    } else if (tls.trusted === false) {
      console.log('[Receiver] It is self-signed, so your browser warns once.');
      console.log('[Receiver] Install mkcert for a locally trusted certificate.');
    }
  }

  const receiver = new DevShareReceiver({
    gatewayUrl,
    shareKey,
    port,
    hostname,
    bindAll: options.lan,
    tls
  });

  console.log(`[Receiver] Redeeming share key at ${gatewayUrl}`);
  const localUrl = await receiver.start();

  let hostsAdded = false;
  if (hostname) {
    if (!hosts.canWrite()) {
      console.log('[Receiver] Editing the hosts file needs administrator rights.');
      console.log('[Receiver] Approve the permission prompt to continue.');
    }

    // Reclaims anything a previously killed receiver left behind, and
    // elevates only if the direct write is refused.
    const result = await hosts.addEntryElevated(hostname, '127.0.0.1', process.pid);
    hostsAdded = true;

    for (const stale of result.cleared) {
      console.log(`[Receiver] Cleared stale mapping ${stale} from a dead process`);
    }

    const flushed = await hosts.flushDns();
    console.log(
      `[Receiver] Mapped ${hostname} -> 127.0.0.1 in ${hosts.hostsPath()}` +
      (result.elevated ? ' (as administrator)' : '') +
      (flushed ? ', DNS cache flushed' : '')
    );
  }

  console.log([
    '',
    '  DevShare receiver',
    '',
    `  Gateway    ${gatewayUrl}`,
    `  Serving    ${localUrl}`,
    '',
    '  Open that address in your browser.',
    hostsAdded
      ? '  Ctrl+C asks before putting your hosts file back as it was.'
      : '  Press Ctrl+C to stop.',
    ''
  ].join('\n'));

  if (!options.quiet) {
    receiver.on('request', (method, path, status) =>
      console.log(`[Receiver] ${method} ${path} -> ${status}`));
    receiver.on('websocket', (path) => console.log(`[Receiver] WS ${path}`));
  }
  receiver.on('proxy-error', (error) =>
    console.error(`[Receiver] Gateway error: ${error.code || error.message}`));

  const stop = async ({ keepHosts = false } = {}) => {
    if (hostsAdded && !keepHosts) {
      try {
        await hosts.removeEntryElevated(hostname);
        await hosts.flushDns();
        console.log(`[Receiver] Removed ${hostname} from ${hosts.hostsPath()}`);
      } catch (error) {
        console.error(
          `[Receiver] Could not clean up the hosts entry: ${error.message}
` +
          `[Receiver] Remove it manually, or run: devshare hosts --clean`
        );
      }
    }
    await receiver.stop();
  };

  // Ctrl+C asks first when the hosts file has been changed.
  installExitGuard({ stop });

  // A crash must not leave the machine with a dangling override, and there is
  // nobody to ask at that point - so restore and go.
  let crashing = false;
  process.on('uncaughtException', async (error) => {
    if (crashing) return;
    crashing = true;
    console.error(`[Receiver] ${error.message}`);
    await stop({ keepHosts: false });
    process.exit(1);
  });
};

/* -------------------------------------------------------- hosts command */

const runHosts = async (options) => {
  if (options.clean) {
    if (!hosts.canWrite()) {
      console.log('[Hosts] Administrator rights are needed; approve the prompt.');
    }
    const { removed } = await hosts.cleanAllElevated();
    await hosts.flushDns();
    console.log(
      removed === 0
        ? `[Hosts] Nothing to clean in ${hosts.hostsPath()}`
        : `[Hosts] Removed ${removed} DevShare entr${removed === 1 ? 'y' : 'ies'} from ${hosts.hostsPath()}`
    );
    return;
  }

  const entries = hosts.listEntries();
  console.log(`[Hosts] ${hosts.hostsPath()}`);
  if (entries.length === 0) {
    console.log('[Hosts] No DevShare entries.');
    return;
  }
  for (const entry of entries) console.log(`  ${entry.ip}\t${entry.hostname}`);
};

/* ------------------------------------------------------------ dispatch */

const main = async () => {
  let parsed;
  try {
    parsed = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(`[DevShare] ${error.message}\n`);
    console.error(USAGE);
    process.exit(1);
  }

  const { positional, options } = parsed;
  const verb = positional[0];

  if (options.help) {
    console.log(USAGE);
    process.exit(0);
  }

  // No arguments: open the console, which is what most people want.
  if (positional.length === 0 && !options.list && !options.clean) {
    const { start } = require('@devshare/console/src/cli');
    return start({
      port: Number(options.consolePort || 4040),
      gateway: options.gateway || DEFAULT_GATEWAY,
      open: !options.noOpen,
      remote: !options.noRemote
    });
  }

  if (verb === 'console') {
    const { start } = require('@devshare/console/src/cli');
    return start({
      port: Number(options.consolePort || 4040),
      gateway: options.gateway || DEFAULT_GATEWAY,
      open: !options.noOpen,
      remote: !options.noRemote
    });
  }
  if (verb === 'receive') return runReceive(positional.slice(1), options);
  if (verb === 'hosts') return runHosts(options);
  if (verb === 'share') return runShare(positional.slice(1), options);
  return runShare(positional, options);
};

main().catch((error) => {
  console.error(`[DevShare] ${error.message}`);
  process.exit(1);
});
