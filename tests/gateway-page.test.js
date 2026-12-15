'use strict';

/**
 * The gateway serves the console's built page to visitors with no share
 * cookie. It serves whatever the build produced - and nothing else.
 */

const assert = require('assert');
const http = require('http');
const test = require('node:test');

process.env.PORT = process.env.TEST_GATEWAY_PAGE_PORT || '8791';
process.env.DEVSHARE_LOCALES_URL = 'https://example.test/{{lng}}/{{ns}}.json';

const { server } = require('../apps/gateway/src/server');

const PORT = Number(process.env.PORT);

const get = (pathname) => new Promise((resolve, reject) => {
  // A raw path, so `..` reaches the server instead of being normalised away.
  const req = http.request({ host: '127.0.0.1', port: PORT, path: pathname }, (res) => {
    const chunks = [];
    res.on('data', (chunk) => chunks.push(chunk));
    res.on('end', () => resolve({
      status: res.statusCode,
      type: res.headers['content-type'] || '',
      body: Buffer.concat(chunks).toString()
    }));
  });
  req.on('error', reject);
  req.end();
});

const getRaw = (pathname, encoding) => new Promise((resolve, reject) => {
  const req = http.request(
    { host: '127.0.0.1', port: PORT, path: pathname, headers: { 'accept-encoding': encoding } },
    (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => resolve({ headers: res.headers, body: Buffer.concat(chunks) }));
    }
  );
  req.on('error', reject);
  req.end();
});

test.before(() => new Promise((resolve) => server.listen(PORT, '127.0.0.1', resolve)));
test.after(() => new Promise((resolve) => server.close(resolve)));

test('the page and everything it loads are served', async () => {
  const page = await get('/');
  assert.strictEqual(page.status, 200);
  assert.match(page.body, /<title>DevShare Console<\/title>/);

  for (const [file, type] of [
    ['/app.js', /javascript/],
    ['/app.css', /css/],
    ['/locales/en/translation.json', /json/]
  ]) {
    const res = await get(file);
    assert.strictEqual(res.status, 200, `${file} must be served`);
    assert.match(res.type, type, `${file} has the wrong content type`);
  }
});

test('the bundle is sent precompressed when the browser accepts it', async () => {
  const zlib = require('zlib');
  const plain = await getRaw('/app.js', 'identity');
  assert.strictEqual(plain.headers['content-encoding'], undefined);

  for (const [encoding, decode] of [['br', zlib.brotliDecompressSync], ['gzip', zlib.gunzipSync]]) {
    const res = await getRaw('/app.js', `${encoding}, deflate`);
    assert.strictEqual(res.headers['content-encoding'], encoding, `${encoding} copy not served`);
    assert.match(res.headers['content-type'], /javascript/);
    assert.match(res.headers.vary || '', /accept-encoding/i);
    assert.ok(res.body.length < plain.body.length, `${encoding} is not smaller`);
    assert.ok(decode(res.body).equals(plain.body), `${encoding} copy does not match app.js`);
  }
});

test('the bundled text is real JSON the page can use', async () => {
  const res = await get('/locales/en/translation.json');
  const text = JSON.parse(res.body);
  assert.strictEqual(text.app.title, 'DevShare Console');
});

test('nothing outside the built page is reachable', async () => {
  for (const attempt of [
    '/../src/server.js',
    '/..%2fsrc%2fserver.js',
    '/locales/../../src/server.js',
    '/%2e%2e/%2e%2e/package.json'
  ]) {
    const res = await get(attempt);
    assert.doesNotMatch(res.body, /createServer|"workspaces"/, `${attempt} leaked a file`);
  }
});

test('a missing file is not served', async () => {
  const res = await get('/locales/xx/translation.json');
  assert.notStrictEqual(res.status, 200);
});

test('hello tells the page where its editable text lives', async () => {
  const res = await get('/__devshare/api/hello');
  const body = JSON.parse(res.body);
  assert.strictEqual(body.gateway, true);
  assert.strictEqual(body.localesUrl, 'https://example.test/{{lng}}/{{ns}}.json');
});
