'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { URL } = require('url');

const {
  createSession,
  getSession,
  findByShareKey,
  removeSession,
  describe
} = require('./sessions');
const { attachTunnelServer } = require('./tunnel');
const {
  COOKIE_NAME,
  buildSetCookie,
  clearCookie,
  sessionForRequest,
  isSecureRequest,
  proxyRequest,
  createRelayServer,
  relayUpgrade
} = require('./proxy');

const PORT = Number(process.env.PORT) || 8080;
const HOST = process.env.HOST || '0.0.0.0';

/**
 * When deployed, PUBLIC_URL makes the UI hand out a correct link even behind
 * a proxy that rewrites Host. Otherwise it is derived from the request.
 *
 * It must be a absolute http(s) origin. A bare hostname or a service name
 * (an easy thing to type into a hosting prompt) would otherwise be pasted
 * straight into every share link, producing URLs like "devshare/s/KEY" that
 * fail in a way that points nowhere near the cause.
 */
const normalisePublicUrl = (value) => {
  const raw = String(value || '').trim().replace(/\/+$/, '');
  if (!raw) return '';

  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    console.warn(
      `[Gateway] Ignoring PUBLIC_URL "${raw}": not an absolute URL. ` +
      'Set it to something like https://your-app.onrender.com'
    );
    return '';
  }

  if (!['http:', 'https:'].includes(parsed.protocol)) {
    console.warn(
      `[Gateway] Ignoring PUBLIC_URL "${raw}": must use http:// or https://`
    );
    return '';
  }

  return parsed.origin;
};

const PUBLIC_URL = normalisePublicUrl(process.env.PUBLIC_URL);

const UI_PREFIX = '/__devshare';

/**
 * There is one UI, and it is the console's.
 *
 * Serving a second, gateway-flavoured page only ever produced a lookalike
 * whose buttons could not work: the gateway cannot reach anybody's localhost.
 * So the gateway serves the console's own page instead. With a console
 * attached to this browser the page is fully live, proxied to that console;
 * without one it shows its own "not authorised yet" banner, which is the
 * truth rather than a dead form.
 */
const PUBLIC_DIR = path.join(
  path.dirname(require.resolve('@devshare/console/package.json')),
  'public'
);

/**
 * Is this a file of the console's built page (app.js, app.css, the bundled
 * locales/...)? Checked against what the build actually produced, so adding
 * a file to the page needs no change here. Directories and anything outside
 * PUBLIC_DIR are not.
 */
const isPageFile = (pathname) => {
  let relative;
  try {
    relative = decodeURIComponent(pathname).replace(/^\/+/, '');
  } catch {
    return false;
  }
  if (!relative) return false;
  const filePath = path.join(PUBLIC_DIR, path.normalize(relative));
  if (!filePath.startsWith(PUBLIC_DIR + path.sep)) return false;
  try {
    return fs.statSync(filePath).isFile();
  } catch {
    return false;
  }
};

/**
 * Where the page loads its editable text from. Unset: the page's built-in
 * default (a public GitHub repo). "none": bundled text only.
 */
const LOCALES_URL = process.env.DEVSHARE_LOCALES_URL || null;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8'
};

const json = (res, status, body) => {
  const data = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(data),
    'cache-control': 'no-store'
  });
  res.end(data);
};

const readBody = (req) => new Promise((resolve, reject) => {
  const chunks = [];
  let size = 0;
  req.on('data', (chunk) => {
    size += chunk.length;
    if (size > 64 * 1024) {
      reject(new Error('Request body too large'));
      req.destroy();
      return;
    }
    chunks.push(chunk);
  });
  req.on('end', () => resolve(Buffer.concat(chunks).toString()));
  req.on('error', reject);
});

/** Public origin of this gateway as the caller sees it. */
const originFor = (req) => {
  if (PUBLIC_URL) return PUBLIC_URL;
  const host = req.headers['x-forwarded-host'] || req.headers.host || `localhost:${PORT}`;
  const proto = isSecureRequest(req) ? 'https' : 'http';
  return `${proto}://${host}`;
};

/** LAN addresses, so a receiver on the same Wi-Fi has something to open. */
const lanUrls = () => {
  const urls = [];
  for (const entries of Object.values(os.networkInterfaces())) {
    for (const entry of entries || []) {
      if (entry.family !== 'IPv4' || entry.internal) continue;
      urls.push(`http://${entry.address}:${PORT}`);
    }
  }
  return urls;
};

/**
 * The build writes .br and .gz copies beside each file (vite.config.mjs).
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

const serveStatic = (req, res, relativePath) => {
  const safe = path.normalize(relativePath).replace(/^(\.\.[/\\])+/, '');
  const filePath = path.join(PUBLIC_DIR, safe);

  if (!filePath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  const { file, encoding } = pickEncoding(req, filePath);
  fs.readFile(file, (error, data) => {
    if (error) {
      res.writeHead(404);
      res.end('Not found');
      return;
    }
    res.writeHead(200, {
      // The type of the original, not of its .br / .gz copy.
      'content-type': MIME[path.extname(filePath)] || 'application/octet-stream',
      'cache-control': 'no-cache',
      vary: 'accept-encoding',
      ...(encoding && { 'content-encoding': encoding })
    });
    res.end(data);
  });
};

const handleApi = async (req, res, url) => {
  const origin = originFor(req);

  // Lets the page tell a gateway from a local console. On a local console
  // this path is not an API route at all, so the fetch fails - which is the
  // answer. Nothing here is secret.
  if (req.method === 'GET' && url.pathname === `${UI_PREFIX}/api/hello`) {
    json(res, 200, { gateway: true, origin, localesUrl: LOCALES_URL });
    return true;
  }

  // Create a share session.
  if (req.method === 'POST' && url.pathname === `${UI_PREFIX}/api/sessions`) {
    try {
      const { localUrl } = JSON.parse((await readBody(req)) || '{}');
      const parsed = new URL(localUrl);
      if (!['http:', 'https:'].includes(parsed.protocol)) {
        throw new Error('Local URL must use http:// or https://');
      }

      const { session, shareKey } = createSession(parsed.toString());
      const encoded = encodeURIComponent(shareKey);

      json(res, 201, {
        sessionId: session.id,
        shareKey,
        receiverUrl: `${origin}/s/${encoded}`,
        monitorUrl: `${origin}${UI_PREFIX}/?monitor=${encoded}`,
        lanUrls: lanUrls().map((base) => `${base}/s/${encoded}`),
        ...describe(session)
      });
    } catch (error) {
      json(res, 400, { error: error.message });
    }
    return true;
  }

  // Live status for the sharer's dashboard.
  if (req.method === 'GET' && url.pathname === `${UI_PREFIX}/api/sessions/status`) {
    const session = getSession(url.searchParams.get('sessionId') || '');
    if (!session) {
      json(res, 404, { error: 'Session not found or expired' });
      return true;
    }
    json(res, 200, describe(session));
    return true;
  }

  // Receiver-side check before entering the share.
  if (req.method === 'GET' && url.pathname === `${UI_PREFIX}/api/resolve`) {
    const key = url.searchParams.get('key') || '';
    const session = findByShareKey(key);
    if (!session) {
      json(res, 404, { error: 'Invalid or expired share key' });
      return true;
    }
    json(res, 200, {
      status: session.status,
      url: `${origin}/s/${encodeURIComponent(key)}`
    });
    return true;
  }

  // Live view of a share the agent created from the CLI. Holding the share
  // key already grants full access, so this exposes nothing extra.
  if (req.method === 'GET' && url.pathname === `${UI_PREFIX}/api/manage`) {
    const key = url.searchParams.get('key') || '';
    const session = findByShareKey(key);
    if (!session) {
      json(res, 404, { error: 'Invalid or expired share key' });
      return true;
    }
    const encoded = encodeURIComponent(key);
    json(res, 200, {
      shareKey: key,
      receiverUrl: `${origin}/s/${encoded}`,
      lanUrls: lanUrls().map((base) => `${base}/s/${encoded}`),
      ...describe(session)
    });
    return true;
  }

  // End a share.
  if (req.method === 'DELETE' && url.pathname.startsWith(`${UI_PREFIX}/api/sessions/`)) {
    const id = url.pathname.slice(`${UI_PREFIX}/api/sessions/`.length);
    if (!getSession(id)) {
      json(res, 404, { error: 'Session not found' });
      return true;
    }
    removeSession(id);
    json(res, 200, { ended: true });
    return true;
  }

  return false;
};

const relayServer = createRelayServer();

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);

  // 1. Health check for the hosting platform.
  if (url.pathname === '/healthz') {
    json(res, 200, { ok: true });
    return;
  }

  // 2. DevShare's own UI and API. Never proxied, so the sharer keeps access
  //    to the dashboard even while holding a receiver cookie.
  if (url.pathname === UI_PREFIX || url.pathname === `${UI_PREFIX}/`) {
    serveStatic(req, res, 'index.html');
    return;
  }

  if (url.pathname.startsWith(`${UI_PREFIX}/api/`)) {
    if (await handleApi(req, res, url)) return;
    json(res, 404, { error: 'Unknown endpoint' });
    return;
  }

  if (url.pathname.startsWith(`${UI_PREFIX}/`)) {
    serveStatic(req, res, url.pathname.slice(UI_PREFIX.length + 1));
    return;
  }

  // 3. Receiver entry point: claim the share, then browse at the root.
  if (url.pathname.startsWith('/s/')) {
    const key = decodeURIComponent(url.pathname.slice('/s/'.length).replace(/\/$/, ''));
    const session = findByShareKey(key);

    if (!session) {
      res.writeHead(404, { 'content-type': 'text/html; charset=utf-8' });
      res.end(
        '<!doctype html><meta charset="utf-8"><title>DevShare</title>' +
        '<body style="font:16px system-ui;max-width:40rem;margin:4rem auto;padding:0 1rem">' +
        '<h1>Invalid or expired share key</h1>' +
        '<p>Ask the developer for a fresh link.</p>' +
        `<p><a href="${UI_PREFIX}/">Back to DevShare</a></p>`
      );
      return;
    }

    // The query survives the hop: the shared app may need it, and the console
    // sharing itself passes its own token this way.
    res.writeHead(302, {
      'set-cookie': buildSetCookie(key, req),
      location: `/${url.search || ''}`,
      'cache-control': 'no-store'
    });
    res.end();
    return;
  }

  // 4. Leave a share.
  if (url.pathname === '/__devshare-exit') {
    res.writeHead(302, { 'set-cookie': clearCookie(), location: `${UI_PREFIX}/` });
    res.end();
    return;
  }

  // 5. Anything else belongs to the shared app if this browser holds a key.
  const session = sessionForRequest(req);
  if (session) {
    proxyRequest(req, res, session);
    return;
  }

  // 6. No share cookie: the console's page, served by us.
  if (url.pathname === '/' || isPageFile(url.pathname)) {
    serveStatic(req, res, url.pathname === '/' ? 'index.html' : url.pathname.slice(1));
    return;
  }

  // That page talks to a console over /api. Reaching here means this browser
  // has no console attached, so answer in the shape the page expects - it
  // then explains how to attach one instead of failing silently.
  if (url.pathname.startsWith('/api/')) {
    json(res, 401, {
      error: 'This browser is not connected to a DevShare console yet. ' +
        'Run `npm run console` and open the link it prints, once.'
    });
    return;
  }

  res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
  res.end('Not found. Open / to start or join a share.');
});

const tunnelServer = attachTunnelServer(server);

// Route WebSocket upgrades: /tunnel is the agent, everything else is a
// receiver socket that must be relayed into the shared app.
server.on('upgrade', (req, socket, head) => {
  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);

  if (url.pathname === '/tunnel') {
    tunnelServer.handleUpgrade(req, socket, head, (ws) => {
      tunnelServer.emit('connection', ws, req);
    });
    return;
  }

  const session = sessionForRequest(req);
  if (!session) {
    socket.destroy();
    return;
  }
  relayUpgrade(relayServer, req, socket, head, session);
});

if (require.main === module) {
  server.listen(PORT, HOST, () => {
    console.log(`[Gateway] Listening on http://localhost:${PORT}`);
    console.log(`[Gateway] Dashboard: http://localhost:${PORT}${UI_PREFIX}/`);
    for (const base of lanUrls()) console.log(`[Gateway] LAN: ${base}${UI_PREFIX}/`);
    if (PUBLIC_URL) console.log(`[Gateway] Public URL: ${PUBLIC_URL}`);
  });
}

module.exports = { server, COOKIE_NAME, UI_PREFIX, normalisePublicUrl };
