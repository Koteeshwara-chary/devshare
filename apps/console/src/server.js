'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { URL } = require('url');

const {
  createAgent,
  createReceiver,
  parseShareInput,
  isPortFree,
  createSession,
  normaliseTarget,
  normaliseGateway,
  hosts,
  resolveCertificate
} = require('@devshare/agent');

const PUBLIC_DIR = path.join(__dirname, '..', 'public');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8'
};

/** Ports worth probing when looking for a dev server to share. */
const COMMON_DEV_PORTS = [
  3000, 3001, 3333, 4000, 4200, 4321, 5000, 5173, 5174,
  8000, 8001, 8080, 8081, 8888, 9000, 1313
];

const MAX_LOG = 200;

/**
 * A control panel that runs on the user's own machine.
 *
 * The gateway's web UI is a remote origin: it cannot reach localhost, bind a
 * port, or write the hosts file. This one is same-origin with a local backend,
 * so it can do all three.
 */
function createConsole({ port = 4040, gateway = 'http://localhost:8080' } = {}) {
  // Public on purpose: the CLI, the HTTP layer and the tests read and set these.
  const self = {
    port,
    defaultGateway: gateway,
    // Without this token any page you visit could drive this server.
    token: crypto.randomBytes(24).toString('base64url'),
    shares: new Map(),
    receives: new Map(),
    server: null,
    // Set once this console is reachable through the gateway, so its own page
    // served from there counts as same-origin. Null until that succeeds.
    publicOrigin: null,
    publicUrl: null,
    get url() {
      return `http://127.0.0.1:${self.port}/?token=${self.token}`;
    }
  };

  /* ------------------------------------------------------------ shares */

  async function startShare({ target, gateway }) {
    const localUrl = new URL(normaliseTarget(target));
    if (!['http:', 'https:'].includes(localUrl.protocol)) {
      throw new Error('Local target must be http:// or https://');
    }

    const resolved = normaliseGateway(gateway || self.defaultGateway);
    const session = await createSession(resolved.httpUrl, localUrl.toString());

    const id = crypto.randomBytes(6).toString('hex');
    const record = {
      id,
      kind: 'share',
      localUrl: localUrl.toString(),
      gateway: resolved.httpUrl,
      sessionId: session.sessionId,
      shareKey: session.shareKey,
      receiverUrl: session.receiverUrl,
      lanUrls: session.lanUrls || [],
      status: 'connecting',
      requestCount: 0,
      startedAt: Date.now(),
      log: [],
      error: null
    };

    const agent = createAgent({
      gatewayUrl: resolved.wsUrl,
      sessionId: session.sessionId,
      shareKey: session.shareKey,
      localUrl: localUrl.toString()
    });

    agent.on('registered', () => { record.status = 'online'; record.error = null; });
    agent.on('disconnected', () => {
      if (record.status !== 'stopped') record.status = 'offline';
    });
    agent.on('reconnecting', () => {
      if (record.status !== 'stopped') record.status = 'reconnecting';
    });
    agent.on('request', (method, pathname) => {
      record.requestCount += 1;
      record.log.unshift({ at: Date.now(), text: `${method} ${pathname}` });
      record.log.length = Math.min(record.log.length, MAX_LOG);
    });
    agent.on('local-error', (error) => {
      record.error = `Cannot reach ${localUrl.origin}: ${error.code || error.message}`;
    });
    agent.on('rejected', (reason) => { record.error = reason; });
    agent.on('fatal', (reason) => {
      record.status = 'failed';
      record.error = reason;
    });

    record.agent = agent;
    self.shares.set(id, record);
    agent.connect();
    return describeShare(record);
  }

  function stopShare(id) {
    const record = self.shares.get(id);
    if (!record) throw new Error('No such share');
    record.status = 'stopped';
    record.agent.stop();
    self.shares.delete(id);
    return { stopped: true };
  }

  function describeShare(record) {
    const { agent, log, ...rest } = record;
    return { ...rest, log: log.slice(0, 25) };
  }

  /* ---------------------------------------------------------- receives */

  async function startReceive({
    link, gateway, port, hostname, confirmPublic, installMkcert, lan, https, cert, key
  }) {
    const { gatewayUrl, shareKey } = parseShareInput(link, gateway || self.defaultGateway);

    let host = null;
    if (hostname) {
      host = String(hostname).trim().toLowerCase().replace(/^https?:\/\//, '');
      if (!hosts.isValidHostname(host)) {
        throw new Error(`"${hostname}" is not a valid hostname.`);
      }
      if (!hosts.isLocalTestName(host) && !confirmPublic) {
        const error = new Error(
          hosts.isHstsPreloaded(host)
            ? `"${host}" is in the browser HSTS preload list. Browsers will ` +
              'refuse to load it from here no matter what certificate is used, ' +
              `and mapping it only breaks ${host} for this whole machine. ` +
              'Use a local-only name such as myapp.local instead.'
            : `"${host}" is a public domain. Overriding it redirects it to this ` +
              'machine for every program here until DevShare stops.'
        );
        error.needsConfirmation = true;
        throw error;
      }
    }

    const useTls = Boolean(https || cert || key);
    const localPort = Number(port || (host ? (useTls ? 443 : 80) : 3000));
    if (!Number.isInteger(localPort) || localPort < 1 || localPort > 65535) {
      throw new Error(`"${port}" is not a valid port.`);
    }
    if (!await isPortFree(localPort)) {
      throw new Error(`Port ${localPort} is already in use on this machine.`);
    }

    const tls = useTls
      ? await resolveCertificate({
        hostname: host || 'localhost',
        certPath: cert,
        keyPath: key,
        // true / false once the user has answered; unset asks the question.
        installMkcert: typeof installMkcert === 'boolean' ? installMkcert : undefined
      })
      : null;

    const receiver = createReceiver({
      gatewayUrl,
      shareKey,
      port: localPort,
      hostname: host,
      bindAll: Boolean(lan),
      tls
    });

    const localUrl = await receiver.start();

    let hostsAdded = false;
    let cleared = [];
    if (host) {
      try {
        // Prompts for administrator rights only when the direct write fails.
        const applied = await hosts.addEntryElevated(host, '127.0.0.1', process.pid);
        cleared = (applied.cleared || []).map((hostname) => ({ hostname }));
        hostsAdded = true;
        await hosts.flushDns();
      } catch (error) {
        await receiver.stop();
        throw error;
      }
    }

    const id = crypto.randomBytes(6).toString('hex');
    const record = {
      id,
      kind: 'receive',
      gateway: gatewayUrl,
      shareKey,
      port: localPort,
      hostname: host,
      https: Boolean(tls),
      certSource: tls ? tls.source : null,
      certTrusted: tls ? tls.trusted : null,
      hostsAdded,
      clearedStale: cleared.map((entry) => entry.hostname),
      localUrl,
      status: 'serving',
      requestCount: 0,
      startedAt: Date.now(),
      log: [],
      error: null
    };

    receiver.on('request', (method, pathname, status) => {
      record.requestCount += 1;
      record.log.unshift({ at: Date.now(), text: `${method} ${pathname} -> ${status}` });
      record.log.length = Math.min(record.log.length, MAX_LOG);
    });
    receiver.on('websocket', (pathname) => {
      record.log.unshift({ at: Date.now(), text: `WS ${pathname}` });
      record.log.length = Math.min(record.log.length, MAX_LOG);
    });
    receiver.on('proxy-error', (error) => {
      record.error = `Gateway error: ${error.code || error.message}`;
    });

    record.receiver = receiver;
    self.receives.set(id, record);
    return describeReceive(record);
  }

  /**
   * @param {string} id
   * @param {{keepHosts?: boolean}} [options] keepHosts leaves the mapping in
   *   the hosts file, for when the user has been asked and said to keep it.
   */
  async function stopReceive(id, { keepHosts = false } = {}) {
    const record = self.receives.get(id);
    if (!record) throw new Error('No such receiver');

    if (record.hostsAdded && !keepHosts) {
      try {
        await hosts.removeEntryElevated(record.hostname);
        await hosts.flushDns();
      } catch (error) {
        record.error = `Could not remove the hosts entry: ${error.message}`;
      }
    }

    await record.receiver.stop();
    self.receives.delete(id);
    return { stopped: true };
  }

  function describeReceive(record) {
    const { receiver, log, ...rest } = record;
    return { ...rest, log: log.slice(0, 25) };
  }

  /* ------------------------------------------------------------- state */

  function state() {
    return {
      defaultGateway: self.defaultGateway,
      platform: process.platform,
      hostsPath: hosts.hostsPath(),
      canWriteHosts: safely(() => hosts.canWrite(), false),
      hostsEntries: safely(() => hosts.listEntries(), []),
      shares: [...self.shares.values()].map((r) => describeShare(r)),
      receives: [...self.receives.values()].map((r) => describeReceive(r))
    };
  }

  /** Probe common ports so the UI can offer what is actually running. */
  async function scan() {
    const results = await Promise.all(
      COMMON_DEV_PORTS.map(async (port) => ({
        port,
        busy: !(await isPortFree(port))
      }))
    );
    return results.filter((entry) => entry.busy).map((entry) => entry.port);
  }

  /**
   * Stop everything cleanly, including any hosts entries we own.
   * @param {{keepHosts?: boolean}} [options]
   */
  async function shutdown({ keepHosts = false } = {}) {
    for (const id of [...self.receives.keys()]) {
      try { await stopReceive(id, { keepHosts }); } catch { /* best effort */ }
    }
    for (const id of [...self.shares.keys()]) {
      try { stopShare(id); } catch { /* best effort */ }
    }
    if (self.server) await new Promise((r) => self.server.close(r));
  }

  return Object.assign(self, {
    startShare, stopShare, startReceive, stopReceive, state, scan, shutdown
  });
}

const safely = (fn, fallback) => {
  try { return fn(); } catch { return fallback; }
};

/* ------------------------------------------------------- http plumbing */

const json = (res, status, body) => {
  const data = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(data),
    'cache-control': 'no-store'
  });
  res.end(data);
};

const readJson = (req) => new Promise((resolve, reject) => {
  const chunks = [];
  let size = 0;
  req.on('data', (chunk) => {
    size += chunk.length;
    if (size > 64 * 1024) { reject(new Error('Body too large')); req.destroy(); return; }
    chunks.push(chunk);
  });
  req.on('end', () => {
    const text = Buffer.concat(chunks).toString();
    if (!text) { resolve({}); return; }
    try { resolve(JSON.parse(text)); } catch { reject(new Error('Body must be JSON')); }
  });
  req.on('error', reject);
});

/**
 * Only 127.0.0.1 may be the Host. Blocks DNS rebinding, where a hostile site
 * resolves its own domain to 127.0.0.1 to reach this server from the page.
 */
const hostAllowed = (req) => {
  const host = (req.headers.host || '').split(':')[0];
  return ['127.0.0.1', 'localhost', '[::1]', '::1'].includes(host);
};

/**
 * The build writes .br and .gz copies beside each file (web/vite.config.mjs).
 * Send the smallest one this browser accepts; fall back to the plain file.
 */
const PRECOMPRESSED = [['br', '.br'], ['gzip', '.gz']];

const pickEncoding = (req, filePath) => {
  const accepts = String(req.headers['accept-encoding'] || '');
  for (const [encoding, suffix] of PRECOMPRESSED) {
    if (new RegExp(`\\b${encoding}\\b`).test(accepts) && fs.existsSync(filePath + suffix)) {
      return { file: filePath + suffix, encoding };
    }
  }
  return { file: filePath, encoding: null };
};

const serveStatic = (req, res, relativePath, extraHeaders = {}) => {
  const safe = path.normalize(relativePath).replace(/^(\.\.[/\\])+/, '');
  const filePath = path.join(PUBLIC_DIR, safe);
  if (!filePath.startsWith(PUBLIC_DIR)) { res.writeHead(403); res.end('Forbidden'); return; }

  const { file, encoding } = pickEncoding(req, filePath);
  fs.readFile(file, (error, data) => {
    if (error) { res.writeHead(404); res.end('Not found'); return; }
    res.writeHead(200, {
      // The type of the original, not of its .br / .gz copy.
      'content-type': MIME[path.extname(filePath)] || 'application/octet-stream',
      'cache-control': 'no-cache',
      vary: 'accept-encoding',
      ...(encoding && { 'content-encoding': encoding }),
      ...extraHeaders
    });
    res.end(data);
  });
};

const COOKIE_NAME = 'devshare_console';

const cookieToken = (req) => {
  for (const part of (req.headers.cookie || '').split(';')) {
    const index = part.indexOf('=');
    if (index === -1) continue;
    if (part.slice(0, index).trim() === COOKIE_NAME) {
      return decodeURIComponent(part.slice(index + 1).trim());
    }
  }
  return null;
};

/**
 * A cookie alone would be CSRF-able: any site could POST here and the browser
 * would attach it. SameSite=Strict keeps it off cross-site requests, and this
 * check rejects anything that still arrives carrying a foreign Origin.
 */
const originAllowed = (req, port, publicOrigin = null) => {
  const origin = req.headers.origin;
  if (!origin) return true; // same-origin navigations send none
  const allowed = [
    `http://127.0.0.1:${port}`,
    `http://localhost:${port}`,
    `http://[::1]:${port}`
  ];
  // When this console is published through the gateway, its own page is
  // served from there, so that exact origin is ours too. Nothing else is.
  if (publicOrigin) allowed.push(publicOrigin);
  return allowed.includes(origin);
};

const createConsoleServer = (options = {}) => {
  const console_ = createConsole(options);

  const server = http.createServer(async (req, res) => {
    if (!hostAllowed(req)) {
      res.writeHead(403, { 'content-type': 'text/plain' });
      res.end('DevShare console only accepts requests addressed to 127.0.0.1');
      return;
    }

    const url = new URL(req.url, 'http://127.0.0.1');

    if (!url.pathname.startsWith('/api/')) {
      // Arriving with a valid token remembers it, so the console can later be
      // opened from a plain http://127.0.0.1:<port>/ link - including from
      // the gateway's page - without copying the token out of the terminal.
      const headers = {};
      if (url.searchParams.get('token') === console_.token) {
        headers['set-cookie'] =
          `${COOKIE_NAME}=${encodeURIComponent(console_.token)}; ` +
          'Path=/; HttpOnly; SameSite=Strict; Max-Age=86400';
      }
      serveStatic(req, res, url.pathname === '/' ? 'index.html' : url.pathname.slice(1), headers);
      return;
    }

    if (!originAllowed(req, console_.port, console_.publicOrigin)) {
      json(res, 403, { error: 'Cross-origin requests are not accepted' });
      return;
    }

    // Every API call must prove it came from our own UI.
    const token = req.headers['x-devshare-token'] ||
      url.searchParams.get('token') ||
      cookieToken(req);
    if (token !== console_.token) {
      json(res, 401, { error: 'Invalid or missing console token' });
      return;
    }

    try {
      if (req.method === 'GET' && url.pathname === '/api/state') {
        json(res, 200, console_.state());
        return;
      }

      if (req.method === 'GET' && url.pathname === '/api/scan') {
        json(res, 200, { ports: await console_.scan() });
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/shares') {
        json(res, 201, await console_.startShare(await readJson(req)));
        return;
      }

      if (req.method === 'DELETE' && url.pathname.startsWith('/api/shares/')) {
        json(res, 200, console_.stopShare(url.pathname.split('/')[3]));
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/receives') {
        json(res, 201, await console_.startReceive(await readJson(req)));
        return;
      }

      if (req.method === 'DELETE' && url.pathname.startsWith('/api/receives/')) {
        json(res, 200, await console_.stopReceive(url.pathname.split('/')[3]));
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/hosts/clean') {
        const { removed } = await hosts.cleanAllElevated();
        await hosts.flushDns();
        json(res, 200, { removed });
        return;
      }

      json(res, 404, { error: 'Unknown endpoint' });
    } catch (error) {
      json(res, error.needsConfirmation ? 409 : 400, {
        error: error.message,
        needsConfirmation: Boolean(error.needsConfirmation),
        // Which question this is, so the page can send back the right answer.
        confirm: error.needsConfirmation ? (error.confirm || 'public') : undefined
      });
    }
  });

  console_.server = server;
  return console_;
};

module.exports = { createConsole, createConsoleServer, COMMON_DEV_PORTS };
