'use strict';

/**
 * End-to-end smoke test: boots a local app, the gateway and an agent, then
 * drives the full sharer -> receiver path over real sockets.
 *
 * Run with: npm test
 */

const assert = require('assert');
const http = require('http');
const test = require('node:test');

process.env.PORT = process.env.TEST_GATEWAY_PORT || '8781';
process.env.SESSION_OFFLINE_GRACE_MS = '60000';

const { server } = require('../apps/gateway/src/server');
const DevShareAgent = require('../apps/agent/src/agent');

const GATEWAY_PORT = Number(process.env.PORT);
const LOCAL_PORT = Number(process.env.TEST_LOCAL_PORT || 8782);
const BASE = `http://127.0.0.1:${GATEWAY_PORT}`;
const API = `${BASE}/__devshare/api`;

/** Minimal fetch that never follows redirects, so we can assert on them. */
const request = (url, { method = 'GET', headers = {}, body } = {}) =>
  new Promise((resolve, reject) => {
    const req = http.request(url, { method, headers }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({
        status: res.statusCode,
        headers: res.headers,
        body: Buffer.concat(chunks).toString()
      }));
    });
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });

const listen = (srv, port) =>
  new Promise((resolve) => srv.listen(port, '127.0.0.1', resolve));

const once = (emitter, event, timeoutMs = 5000) =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`timed out waiting for "${event}"`)),
      timeoutMs
    );
    emitter.once(event, (...args) => { clearTimeout(timer); resolve(args); });
  });

let localServer;
let agent;

test.before(async () => {
  localServer = http.createServer((req, res) => {
    if (req.url.startsWith('/style.css')) {
      res.writeHead(200, { 'content-type': 'text/css' });
      res.end('h1{color:rebeccapurple}');
      return;
    }
    if (req.url.startsWith('/echo') && req.method === 'POST') {
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ received: Buffer.concat(chunks).toString() }));
      });
      return;
    }
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end('<!doctype html><link rel="stylesheet" href="/style.css"><h1>local app</h1>');
  });

  await listen(localServer, LOCAL_PORT);
  await listen(server, GATEWAY_PORT);
});

test.after(async () => {
  if (agent) agent.stop();
  await new Promise((r) => localServer.close(r));
  await new Promise((r) => server.close(r));
});

test('gateway reports healthy', async () => {
  const res = await request(`${BASE}/healthz`);
  assert.strictEqual(res.status, 200);
  assert.strictEqual(JSON.parse(res.body).ok, true);
});

test('rejects a non-http local URL', async () => {
  const res = await request(`${API}/sessions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ localUrl: 'ftp://localhost:21' })
  });
  assert.strictEqual(res.status, 400);
});

test('full share -> receive round trip', async (t) => {
  // 1. Sharer creates a session.
  const created = await request(`${API}/sessions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ localUrl: `http://127.0.0.1:${LOCAL_PORT}` })
  });
  assert.strictEqual(created.status, 201);

  const { sessionId, shareKey, receiverUrl } = JSON.parse(created.body);
  assert.ok(shareKey, 'share key returned');
  assert.ok(receiverUrl.endsWith(`/s/${encodeURIComponent(shareKey)}`));

  // 2. Before the agent connects, the session is pending.
  const pending = await request(`${API}/sessions/status?sessionId=${sessionId}`);
  assert.strictEqual(JSON.parse(pending.body).status, 'pending');

  // 3. Agent connects.
  agent = new DevShareAgent({
    gatewayUrl: `ws://127.0.0.1:${GATEWAY_PORT}`,
    sessionId,
    shareKey,
    localUrl: `http://127.0.0.1:${LOCAL_PORT}`
  });
  agent.connect();
  await once(agent, 'registered');

  const online = await request(`${API}/sessions/status?sessionId=${sessionId}`);
  assert.strictEqual(JSON.parse(online.body).status, 'online');

  // 4. Receiver redeems the key and gets a cookie.
  const entry = await request(receiverUrl);
  assert.strictEqual(entry.status, 302);
  assert.strictEqual(entry.headers.location, '/');
  const cookie = entry.headers['set-cookie'][0].split(';')[0];
  assert.ok(cookie.startsWith('devshare_key='));

  // 5. Receiver loads the app at the ROOT - no path rewriting needed.
  const page = await request(`${BASE}/`, { headers: { cookie } });
  assert.strictEqual(page.status, 200);
  assert.match(page.body, /local app/);
  assert.match(page.body, /href="\/style\.css"/, 'root-relative URL left intact');

  // 6. A root-relative asset resolves through the same cookie.
  const css = await request(`${BASE}/style.css`, { headers: { cookie } });
  assert.strictEqual(css.status, 200);
  assert.match(css.headers['content-type'], /text\/css/);
  assert.match(css.body, /rebeccapurple/);

  // 7. POST bodies survive the round trip.
  const echo = await request(`${BASE}/echo`, {
    method: 'POST',
    headers: { cookie, 'content-type': 'text/plain' },
    body: 'hello tunnel'
  });
  assert.strictEqual(echo.status, 200);
  assert.strictEqual(JSON.parse(echo.body).received, 'hello tunnel');

  // 8. Without the cookie there is no access.
  const denied = await request(`${BASE}/style.css`);
  assert.strictEqual(denied.status, 404);

  t.diagnostic('round trip OK');
});

test('share key survives an agent disconnect and reconnect', async () => {
  const created = await request(`${API}/sessions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ localUrl: `http://127.0.0.1:${LOCAL_PORT}` })
  });
  const { sessionId, shareKey } = JSON.parse(created.body);

  const first = new DevShareAgent({
    gatewayUrl: `ws://127.0.0.1:${GATEWAY_PORT}`,
    sessionId,
    shareKey,
    localUrl: `http://127.0.0.1:${LOCAL_PORT}`
  });
  first.connect();
  await once(first, 'registered');

  // Drop the agent the way Ctrl+C or a Wi-Fi blip would.
  first.stop();
  await new Promise((r) => setTimeout(r, 300));

  const offline = await request(`${API}/sessions/status?sessionId=${sessionId}`);
  assert.strictEqual(
    JSON.parse(offline.body).status,
    'offline',
    'session must survive the agent going away'
  );

  // The key must still resolve - this is the regression that used to break.
  const resolved = await request(`${API}/resolve?key=${encodeURIComponent(shareKey)}`);
  assert.strictEqual(resolved.status, 200, 'share key still valid while offline');

  // And the same key must let the agent back in.
  const second = new DevShareAgent({
    gatewayUrl: `ws://127.0.0.1:${GATEWAY_PORT}`,
    sessionId,
    shareKey,
    localUrl: `http://127.0.0.1:${LOCAL_PORT}`
  });
  second.connect();
  await once(second, 'registered');

  const back = await request(`${API}/sessions/status?sessionId=${sessionId}`);
  assert.strictEqual(JSON.parse(back.body).status, 'online');

  second.stop();
});

test('unknown share key is rejected', async () => {
  const res = await request(`${API}/resolve?key=definitely-not-a-key`);
  assert.strictEqual(res.status, 404);

  const entry = await request(`${BASE}/s/definitely-not-a-key`);
  assert.strictEqual(entry.status, 404);
});

test('PUBLIC_URL must be an absolute http(s) origin', async () => {
  // Re-import in a child process so the module-level constant is re-read.
  const { execFileSync } = require('child_process');

  const probe = (publicUrl) => {
    const out = execFileSync(process.execPath, ['-e', `
      const { normalisePublicUrl } = require(${JSON.stringify(
        require('path').join(__dirname, '..', 'apps/gateway/src/server.js')
      )});
      console.log(JSON.stringify(normalisePublicUrl(process.argv[1])));
    `, publicUrl], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    return JSON.parse(out.trim());
  };

  // A service name or bare hostname is the easy mistake to make in a hosting
  // prompt; accepting it produces links like "devshare/s/KEY".
  assert.strictEqual(probe('devshare'), '');
  assert.strictEqual(probe('devshare-gateway.onrender.com'), '');
  assert.strictEqual(probe('ftp://example.com'), '');
  assert.strictEqual(probe(''), '');

  assert.strictEqual(
    probe('https://devshare-gateway.onrender.com'),
    'https://devshare-gateway.onrender.com'
  );
  // A trailing slash is harmless and must be normalised away.
  assert.strictEqual(
    probe('https://devshare-gateway.onrender.com/'),
    'https://devshare-gateway.onrender.com'
  );
});
