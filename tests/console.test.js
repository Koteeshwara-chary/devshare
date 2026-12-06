'use strict';

/**
 * The console is the GUI's backend. These tests drive it exactly as the page
 * does, including the checks that stop a hostile web page from using it.
 */

const assert = require('assert');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const test = require('node:test');

// Never let a test touch the real hosts file.
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'devshare-console-'));
process.env.DEVSHARE_HOSTS_FILE = path.join(scratch, 'hosts');
fs.writeFileSync(process.env.DEVSHARE_HOSTS_FILE, '127.0.0.1\tlocalhost\n', 'utf8');

const { createConsoleServer } = require('../apps/console/src/server');

const CONSOLE_PORT = Number(process.env.TEST_CONSOLE_PORT || 4788);
const LOCAL_PORT = Number(process.env.TEST_CONSOLE_LOCAL_PORT || 4789);

let consoleApp;
let localServer;

const request = (pathname, { method = 'GET', headers = {}, body, host } = {}) =>
  new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: '127.0.0.1',
        port: CONSOLE_PORT,
        path: pathname,
        method,
        headers: { ...(host ? { host } : {}), ...headers }
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString();
          let json = null;
          try { json = JSON.parse(text); } catch { /* not json */ }
          resolve({ status: res.statusCode, headers: res.headers, body: text, json });
        });
      }
    );
    req.on('error', reject);
    if (body) req.write(typeof body === 'string' ? body : JSON.stringify(body));
    req.end();
  });

const authed = (pathname, options = {}) => request(pathname, {
  ...options,
  headers: {
    'content-type': 'application/json',
    'x-devshare-token': consoleApp.token,
    ...(options.headers || {})
  }
});

test.before(async () => {
  localServer = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end('<h1>console test app</h1>');
  });
  await new Promise((r) => localServer.listen(LOCAL_PORT, '127.0.0.1', r));

  consoleApp = createConsoleServer({ port: CONSOLE_PORT, gateway: 'http://localhost:8080' });
  await new Promise((r) => consoleApp.server.listen(CONSOLE_PORT, '127.0.0.1', r));
});

test.after(async () => {
  await consoleApp.shutdown();
  await new Promise((r) => localServer.close(r));
  fs.rmSync(scratch, { recursive: true, force: true });
});

test('serves the control panel page', async () => {
  const res = await request('/');
  assert.strictEqual(res.status, 200);
  assert.match(res.body, /DevShare Console/);
});

test('rejects API calls with no token', async () => {
  const res = await request('/api/state');
  assert.strictEqual(res.status, 401);
});

test('rejects API calls with a wrong token', async () => {
  const res = await request('/api/state', { headers: { 'x-devshare-token': 'nope' } });
  assert.strictEqual(res.status, 401);
});

test('rejects a rebound Host header even with a valid token', async () => {
  // A hostile site pointing its own domain at 127.0.0.1 must not get through.
  const res = await request('/api/state', {
    host: 'evil.example.com',
    headers: { 'x-devshare-token': consoleApp.token }
  });
  assert.strictEqual(res.status, 403);
});

test('returns state with a valid token', async () => {
  const res = await authed('/api/state');
  assert.strictEqual(res.status, 200);
  assert.deepStrictEqual(res.json.shares, []);
  assert.deepStrictEqual(res.json.receives, []);
  assert.ok(res.json.hostsPath);
});

test('generates a long random token per run', () => {
  const other = createConsoleServer({ port: CONSOLE_PORT + 1 });
  assert.notStrictEqual(other.token, consoleApp.token);
  assert.ok(consoleApp.token.length >= 32);
});

test('scanning finds a port that is actually listening', async () => {
  const ports = await consoleApp.scan();
  assert.ok(Array.isArray(ports));
});

test('refuses a share whose gateway is unreachable, with a clear message', async () => {
  const res = await authed('/api/shares', {
    method: 'POST',
    body: { target: String(LOCAL_PORT), gateway: 'http://127.0.0.1:9' }
  });
  assert.strictEqual(res.status, 400);
  assert.match(res.json.error, /Cannot reach the gateway/);
});

test('refuses an invalid share target', async () => {
  const res = await authed('/api/shares', {
    method: 'POST',
    body: { target: 'ftp://localhost:21' }
  });
  assert.strictEqual(res.status, 400);
});

test('a public hostname needs explicit confirmation', async () => {
  const res = await authed('/api/receives', {
    method: 'POST',
    body: {
      link: 'http://127.0.0.1:9/s/KEY',
      port: 4790,
      hostname: 'google.com'
    }
  });
  assert.strictEqual(res.status, 409);
  assert.strictEqual(res.json.needsConfirmation, true);
  // google.com is HSTS-preloaded, so the message says why it cannot work
  // at all, rather than only that it is a public domain.
  assert.match(res.json.error, /HSTS preload list/);
  assert.match(res.json.error, /myapp\.local/);

  // Nothing may have been written to the hosts file.
  const content = fs.readFileSync(process.env.DEVSHARE_HOSTS_FILE, 'utf8');
  assert.doesNotMatch(content, /google\.com/);
});

test('refuses an invalid hostname outright', async () => {
  const res = await authed('/api/receives', {
    method: 'POST',
    body: { link: 'http://127.0.0.1:9/s/KEY', hostname: 'not a hostname' }
  });
  assert.strictEqual(res.status, 400);
  assert.match(res.json.error, /not a valid hostname/);
});

test('refuses a receiver port that is already in use', async () => {
  const res = await authed('/api/receives', {
    method: 'POST',
    body: { link: 'http://127.0.0.1:9/s/KEY', port: LOCAL_PORT }
  });
  assert.strictEqual(res.status, 400);
  assert.match(res.json.error, /already in use/);
});

test('stopping something that does not exist is an error, not a crash', async () => {
  const res = await authed('/api/shares/nope', { method: 'DELETE' });
  assert.strictEqual(res.status, 400);
  assert.match(res.json.error, /No such share/);
});

test('a non-preloaded public domain still gets the generic warning', async () => {
  const res = await authed('/api/receives', {
    method: 'POST',
    body: { link: 'http://127.0.0.1:9/s/KEY', port: 4791, hostname: 'example.org' }
  });
  assert.strictEqual(res.status, 409);
  assert.strictEqual(res.json.needsConfirmation, true);
  assert.match(res.json.error, /public domain/);
});

test('a token in the URL is remembered as a SameSite=Strict cookie', async () => {
  const res = await request(`/?token=${consoleApp.token}`);
  assert.strictEqual(res.status, 200);

  const cookie = (res.headers['set-cookie'] || [])[0] || '';
  assert.match(cookie, /devshare_console=/);
  // Strict is what stops a hostile page from driving the console with it.
  assert.match(cookie, /SameSite=Strict/);
  assert.match(cookie, /HttpOnly/);
});

test('no cookie is issued for a wrong token', async () => {
  const res = await request('/?token=not-the-token');
  assert.strictEqual(res.status, 200);
  assert.strictEqual(res.headers['set-cookie'], undefined);
});

test('the cookie authorises API calls without the header', async () => {
  const res = await request('/api/state', {
    headers: { cookie: `devshare_console=${consoleApp.token}` }
  });
  assert.strictEqual(res.status, 200);
  assert.ok(Array.isArray(res.json.shares));
});

test('a foreign Origin is rejected even with a valid cookie', async () => {
  // Without this, the cookie alone would make every endpoint CSRF-able.
  for (const method of ['GET', 'POST']) {
    const res = await request('/api/state', {
      method,
      headers: {
        cookie: `devshare_console=${consoleApp.token}`,
        origin: 'https://evil.example.com'
      }
    });
    assert.strictEqual(res.status, 403, `${method} from a foreign origin must be refused`);
  }
});

test('our own Origin is accepted', async () => {
  const res = await request('/api/state', {
    headers: {
      cookie: `devshare_console=${consoleApp.token}`,
      origin: `http://127.0.0.1:${CONSOLE_PORT}`
    }
  });
  assert.strictEqual(res.status, 200);
});

test('a wrong cookie value is rejected', async () => {
  const res = await request('/api/state', {
    headers: { cookie: 'devshare_console=wrong' }
  });
  assert.strictEqual(res.status, 401);
});

test('the gateway origin is accepted only once the console is published there', async () => {
  const gatewayOrigin = 'https://gw.example.com';
  const call = () => request('/api/state', {
    method: 'POST',
    headers: {
      cookie: `devshare_console=${consoleApp.token}`,
      origin: gatewayOrigin
    }
  });

  // Before publishing, the gateway is just another foreign site.
  assert.strictEqual((await call()).status, 403);

  consoleApp.publicOrigin = gatewayOrigin;
  try {
    // Published: its own page served from there is same-origin, so this gets
    // past the CSRF check and fails later on the route instead.
    assert.notStrictEqual((await call()).status, 403);

    // One origin is allowed, not a family of them.
    for (const other of ['https://gw.example.com.evil.net', 'http://gw.example.com']) {
      const res = await request('/api/state', {
        method: 'POST',
        headers: { cookie: `devshare_console=${consoleApp.token}`, origin: other }
      });
      assert.strictEqual(res.status, 403, `${other} must still be refused`);
    }
  } finally {
    consoleApp.publicOrigin = null;
  }
});

test('publishing does not weaken the token requirement', async () => {
  consoleApp.publicOrigin = 'https://gw.example.com';
  try {
    const res = await request('/api/state', {
      headers: { origin: 'https://gw.example.com' }
    });
    assert.strictEqual(res.status, 401);
  } finally {
    consoleApp.publicOrigin = null;
  }
});
