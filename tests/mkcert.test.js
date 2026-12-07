'use strict';

/**
 * Installing mkcert for the receiver: which file is fetched, that a tampered
 * download is never run, and that nothing is installed without consent.
 * No test here touches the network or the real certificate store.
 */

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const test = require('node:test');

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'devshare-mkcert-'));
process.env.DEVSHARE_BIN_DIR = path.join(scratch, 'bin');
process.env.DEVSHARE_CERT_DIR = path.join(scratch, 'certs');

const mkcert = require('../apps/agent/src/mkcert');
const tls = require('../apps/agent/src/tls');

test.after(() => fs.rmSync(scratch, { recursive: true, force: true }));

/** Pretend mkcert is not installed anywhere, for the duration of `fn`. */
const withoutMkcert = async (fn) => {
  const previous = process.env.DEVSHARE_MKCERT;
  process.env.DEVSHARE_MKCERT = path.join(scratch, 'no-such-mkcert');
  try {
    return await fn();
  } finally {
    if (previous === undefined) delete process.env.DEVSHARE_MKCERT;
    else process.env.DEVSHARE_MKCERT = previous;
  }
};

test('every supported platform maps to a pinned release file', () => {
  const cases = {
    'win32-x64': 'mkcert-v1.4.4-windows-amd64.exe',
    'win32-arm64': 'mkcert-v1.4.4-windows-arm64.exe',
    'darwin-x64': 'mkcert-v1.4.4-darwin-amd64',
    'darwin-arm64': 'mkcert-v1.4.4-darwin-arm64',
    'linux-x64': 'mkcert-v1.4.4-linux-amd64',
    'linux-arm64': 'mkcert-v1.4.4-linux-arm64',
    'linux-arm': 'mkcert-v1.4.4-linux-arm'
  };
  for (const [key, name] of Object.entries(cases)) {
    const [platform, arch] = key.split('-');
    const asset = mkcert.assetFor(platform, arch);
    assert.strictEqual(asset.name, name);
    assert.match(asset.sha256, /^[0-9a-f]{64}$/, `${key} needs a full SHA-256`);
    assert.strictEqual(
      asset.url,
      `https://github.com/FiloSottile/mkcert/releases/download/v1.4.4/${name}`
    );
  }
});

test('a platform mkcert does not support gets no download', () => {
  assert.strictEqual(mkcert.assetFor('freebsd', 'x64'), null);
  assert.strictEqual(mkcert.assetFor('win32', 'ia32'), null);
});

test('a download whose checksum does not match is refused and never saved', async () => {
  const asset = { name: 'fake', url: 'https://example.invalid/fake', sha256: mkcert.sha256(Buffer.from('genuine')) };
  await assert.rejects(
    () => mkcert.downloadMkcert({ asset, fetch: async () => Buffer.from('tampered') }),
    /Refusing to run the downloaded mkcert/
  );
  assert.ok(!fs.existsSync(mkcert.localBinary()), 'nothing may be written');
});

test('a download that matches is saved where DevShare looks for it', async () => {
  const data = Buffer.from('pretend-binary');
  const asset = { name: 'fake', url: 'https://example.invalid/fake', sha256: mkcert.sha256(data) };
  const saved = await mkcert.downloadMkcert({ asset, fetch: async () => data });

  assert.strictEqual(saved, mkcert.localBinary());
  assert.ok(saved.startsWith(process.env.DEVSHARE_BIN_DIR));
  assert.deepStrictEqual(fs.readFileSync(saved), data);
  fs.rmSync(saved);
});

test('HTTPS without mkcert asks first instead of installing anything', async () => {
  await withoutMkcert(async () => {
    if (!mkcert.assetFor()) return; // nothing to offer on this platform

    await assert.rejects(
      () => tls.resolveCertificate({ hostname: 'ask.local' }),
      (error) => {
        assert.strictEqual(error.needsConfirmation, true);
        assert.strictEqual(error.confirm, 'mkcert');
        assert.match(error.message, /download mkcert v1\.4\.4/);
        return true;
      }
    );
    assert.ok(!fs.existsSync(mkcert.localBinary()), 'asking must not download');
  });
});

test('declining mkcert still gives a working, self-signed certificate', async (t) => {
  await withoutMkcert(async () => {
    let result;
    try {
      result = await tls.resolveCertificate({ hostname: 'declined.local', installMkcert: false });
    } catch (error) {
      if (/neither mkcert nor openssl/.test(error.message)) {
        t.skip('openssl is not available here');
        return;
      }
      throw error;
    }
    assert.strictEqual(result.source, 'openssl');
    assert.strictEqual(result.trusted, false);
    assert.ok(!fs.existsSync(mkcert.localBinary()), 'declining must not download');
  });
});

test('a cached self-signed certificate is not reused once mkcert is wanted', async (t) => {
  // Otherwise the warning a user agreed to remove would come straight back.
  await withoutMkcert(async () => {
    try {
      await tls.resolveCertificate({ hostname: 'upgrade.local', installMkcert: false });
    } catch {
      t.skip('openssl is not available here');
      return;
    }
    if (!mkcert.assetFor()) return;

    await assert.rejects(
      () => tls.resolveCertificate({ hostname: 'upgrade.local' }),
      (error) => error.confirm === 'mkcert'
    );
  });
});
