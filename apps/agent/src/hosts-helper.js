#!/usr/bin/env node
'use strict';

/**
 * The only DevShare code that ever runs with administrator rights.
 *
 * Deliberately tiny and auditable: it edits the hosts file and exits. It
 * opens no sockets, reads no share keys and talks to no network. Every
 * value it uses arrives as an explicit argument from the local user's own
 * session - nothing here is reachable by a sharer.
 *
 *   node hosts-helper.js add    --host <name> [--ip <ip>] [--pid <pid>] [--file <path>]
 *   node hosts-helper.js remove --host <name> [--file <path>]
 *   node hosts-helper.js clean  [--file <path>]
 *
 * `--result <path>` writes the JSON outcome to a file. An elevated process
 * runs in its own session, so its stdout never reaches the caller's pipe.
 */

const parse = (argv) => {
  const action = argv[0];
  const options = {};
  for (let i = 1; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg.startsWith('--')) continue;
    options[arg.slice(2)] = argv[++i];
  }
  return { action, options };
};

const { action, options } = parse(process.argv.slice(2));

// The caller passes the hosts path explicitly: an elevated process does not
// reliably inherit the environment of the session that launched it.
if (options.file) process.env.DEVSHARE_HOSTS_FILE = options.file;

const hosts = require('./hosts');

const report = (payload) => {
  const line = JSON.stringify(payload);
  process.stdout.write(`${line}\n`);

  // An elevated process runs in its own session, so stdout never reaches the
  // caller's pipe. The result file is how it actually reports back.
  if (options.result) {
    try {
      require('fs').writeFileSync(options.result, line, 'utf8');
    } catch {
      /* caller falls back to the exit code */
    }
  }
};

const fail = (message) => {
  report({ ok: false, error: message });
  process.exit(1);
};

const done = (payload) => {
  report({ ok: true, ...payload });
  process.exit(0);
};

try {
  if (action === 'add') {
    if (!hosts.isValidHostname(options.host)) fail(`Invalid hostname: ${options.host}`);
    const pid = Number(options.pid) || 0;
    const stale = hosts.pruneDead();
    hosts.addEntry(options.host, options.ip || '127.0.0.1', pid);
    done({ added: options.host, cleared: stale.map((entry) => entry.hostname) });
  }

  if (action === 'remove') {
    if (!hosts.isValidHostname(options.host)) fail(`Invalid hostname: ${options.host}`);
    hosts.removeEntry(options.host);
    done({ removed: options.host });
  }

  if (action === 'clean') {
    done({ removed: hosts.cleanAll() });
  }

  fail(`Unknown action: ${action}`);
} catch (error) {
  fail(error.message);
}
