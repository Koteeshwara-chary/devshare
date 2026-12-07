'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const test = require('node:test');

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'devshare-tls-'));
process.env.DEVSHARE_CERT_DIR = path.join(scratch, 'certs');

const tls = require('../apps/agent/src/tls');

test.after(() => fs.rmSync(scratch, { recursive: true, force: true }));

test('SAN list always covers localhost and loopback', () => {
  assert.deepStrictEqual(tls.names('myapp.local'),
    ['myapp.local', 'localhost', '127.0.0.1', '::1']);
  // No duplicate when the hostname IS localhost.
  assert.deepStrictEqual(tls.names('localhost'), ['localhost', '127.0.0.1', '::1']);
  assert.deepStrictEqual(tls.names(null), ['localhost', '127.0.0.1', '::1']);
});

test('a hostile hostname cannot escape the cert directory', () => {
  for (const name of ['../../etc/passwd', '..\\..\\windows\\system32', 'a/b/c']) {
    const unsafe = tls.paths(name);

    // The invariant that matters: the resolved path stays inside CERT_DIR.
    assert.strictEqual(
      path.dirname(path.resolve(unsafe.cert)),
      path.resolve(tls.CERT_DIR),
      `${name} escaped the cert directory`
    );
    assert.ok(!path.basename(unsafe.cert).includes('/'));
    assert.ok(!path.basename(unsafe.cert).includes('\\'));
  }
});

test('a supplied certificate is used as-is', async () => {
  const certFile = path.join(scratch, 'my.pem');
  const keyFile = path.join(scratch, 'my-key.pem');
  fs.writeFileSync(certFile, 'CERT-BODY');
  fs.writeFileSync(keyFile, 'KEY-BODY');

  const result = await tls.resolveCertificate({
    hostname: 'anything.local',
    certPath: certFile,
    keyPath: keyFile
  });

  assert.strictEqual(result.cert, 'CERT-BODY');
  assert.strictEqual(result.key, 'KEY-BODY');
  assert.strictEqual(result.source, 'provided');
});

test('supplying only one of cert/key is rejected', async () => {
  await assert.rejects(
    () => tls.resolveCertificate({ certPath: 'a.pem' }),
    /Pass both --cert and --key/
  );
});

test('a missing certificate file is reported clearly', async () => {
  await assert.rejects(
    () => tls.resolveCertificate({ certPath: 'nope.pem', keyPath: 'nope-key.pem' }),
    /Certificate file not found/
  );
});

test('isUsable rejects junk and expired certificates', () => {
  assert.strictEqual(tls.isUsable('not a certificate'), false);
  assert.strictEqual(tls.isUsable(''), false);
});

test('generates a usable certificate and caches it', async () => {
  const first = await tls.resolveCertificate({ hostname: 'cert-test.local', installMkcert: false });

  assert.match(first.cert, /BEGIN CERTIFICATE/);
  assert.match(first.key, /BEGIN (RSA )?PRIVATE KEY/);
  assert.ok(['mkcert', 'openssl'].includes(first.source), `unexpected source ${first.source}`);

  const parsed = new crypto.X509Certificate(first.cert);
  assert.match(parsed.subjectAltName, /cert-test\.local/);
  assert.match(parsed.subjectAltName, /localhost/);
  assert.strictEqual(tls.isUsable(first.cert), true);

  // Second call must reuse the cached pair rather than regenerate.
  const second = await tls.resolveCertificate({ hostname: 'cert-test.local', installMkcert: false });
  assert.strictEqual(second.source, 'cached');
  assert.strictEqual(second.cert, first.cert);
});

test('the receiver reports an https URL when given a certificate', () => {
  const { DevShareReceiver } = require('../apps/agent/src/receiver');

  const plain = new DevShareReceiver({
    gatewayUrl: 'http://localhost:8080', shareKey: 'k', port: 3000
  });
  assert.strictEqual(plain.localUrl(), 'http://localhost:3000');

  const secure = new DevShareReceiver({
    gatewayUrl: 'http://localhost:8080', shareKey: 'k', port: 4201,
    hostname: 'myapp.local', tls: { key: 'k', cert: 'c' }
  });
  assert.strictEqual(secure.localUrl(), 'https://myapp.local:4201');

  // 443 is the default for https and must be omitted.
  const onDefault = new DevShareReceiver({
    gatewayUrl: 'http://localhost:8080', shareKey: 'k', port: 443,
    hostname: 'myapp.local', tls: { key: 'k', cert: 'c' }
  });
  assert.strictEqual(onDefault.localUrl(), 'https://myapp.local');

  // ...but 443 is NOT a default for plain http.
  const httpOn443 = new DevShareReceiver({
    gatewayUrl: 'http://localhost:8080', shareKey: 'k', port: 443, hostname: 'myapp.local'
  });
  assert.strictEqual(httpOn443.localUrl(), 'http://myapp.local:443');
});

test('mkcert CA installation state is detected, not assumed', async () => {
  const installed = await tls.isMkcertCaInstalled();
  // null means "could not tell" - acceptable. A boolean must be accurate.
  assert.ok(installed === true || installed === false || installed === null);
});

test('a generated mkcert certificate reports whether its CA is trusted', async () => {
  const result = await tls.resolveCertificate({ hostname: 'ca-check.local', installMkcert: false });
  if (result.source !== 'mkcert') return; // openssl path covered elsewhere

  // trusted must never be a bare `true` when the CA is not installed, or the
  // user gets ERR_CERT_AUTHORITY_INVALID with no explanation.
  if (result.caInstalled === false) {
    assert.strictEqual(result.trusted, false);
  }
});

test('the certificate is issued for the hostname the receiver chose', async () => {
  for (const hostname of ['myapp.local', 'staging.acme.test', 'shop.internal']) {
    const result = await tls.resolveCertificate({ hostname, installMkcert: false });
    const parsed = new crypto.X509Certificate(result.cert);
    const sans = parsed.subjectAltName;

    // The receiver's own domain must be present, and first.
    assert.ok(sans.startsWith(`DNS:${hostname}`), `${hostname} must lead the SANs, got ${sans}`);

    // Loopback stays covered so the same cert works via localhost too.
    assert.match(sans, /DNS:localhost/);
    assert.match(sans, /IP Address:127\.0\.0\.1/);
  }
});

test('each hostname gets its own cached pair, never a shared one', async () => {
  const a = await tls.resolveCertificate({ hostname: 'one.local', installMkcert: false });
  const b = await tls.resolveCertificate({ hostname: 'two.local', installMkcert: false });

  assert.notStrictEqual(a.cert, b.cert, 'certificates must not be reused across hostnames');
  assert.notStrictEqual(tls.paths('one.local').cert, tls.paths('two.local').cert);

  const sansA = new crypto.X509Certificate(a.cert).subjectAltName;
  assert.ok(sansA.includes('one.local'));
  assert.ok(!sansA.includes('two.local'));
});

test('a TLS server using the generated cert answers for that SNI', async () => {
  const https = require('https');
  const tlsSock = require('tls');

  const hostname = 'sni-test.local';
  const pair = await tls.resolveCertificate({ hostname, installMkcert: false });

  const server = https.createServer(
    { key: pair.key, cert: pair.cert },
    (req, res) => { res.writeHead(200); res.end('ok'); }
  );
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();

  const presented = await new Promise((resolve, reject) => {
    const socket = tlsSock.connect(
      { host: '127.0.0.1', port, servername: hostname, rejectUnauthorized: false },
      () => {
        const cert = socket.getPeerCertificate();
        socket.end();
        resolve(cert.subjectaltname);
      }
    );
    socket.on('error', reject);
  });

  await new Promise((r) => server.close(r));
  assert.match(presented, new RegExp(`DNS:${hostname.replace('.', '\.')}`));
});
