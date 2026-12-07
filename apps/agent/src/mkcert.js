'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const https = require('https');
const crypto = require('crypto');
const { execFile } = require('child_process');

/**
 * Finds mkcert, or fetches it, so a receiver who asks for HTTPS gets a
 * browser-trusted certificate without installing anything by hand.
 *
 * The binary is pinned to one release and checked against the SHA-256 of
 * that release's files. GitHub does not publish checksums for v1.4.4, so
 * these were computed from the official release assets; any later download
 * that differs by a byte is refused rather than run.
 */

const VERSION = 'v1.4.4';

const RELEASE = {
  'darwin-x64': ['darwin-amd64', 'a32dfab51f1845d51e810db8e47dcf0e6b51ae3422426514bf5a2b8302e97d4e'],
  'darwin-arm64': ['darwin-arm64', 'c8af0df44bce04359794dad8ea28d750437411d632748049d08644ffb66a60c6'],
  'linux-x64': ['linux-amd64', '6d31c65b03972c6dc4a14ab429f2928300518b26503f58723e532d1b0a3bbb52'],
  'linux-arm': ['linux-arm', '2f22ff62dfc13357e147e027117724e7ce1ff810e30d2b061b05b668ecb4f1d7'],
  'linux-arm64': ['linux-arm64', 'b98f2cc69fd9147fe4d405d859c57504571adec0d3611c3eefd04107c7ac00d0'],
  'win32-x64': ['windows-amd64.exe', 'd2660b50a9ed59eada480750561c96abc2ed4c9a38c6a24d93e30e0977631398'],
  'win32-arm64': ['windows-arm64.exe', '793747256c562622d40127c8080df26add2fb44c50906ce9db63b42a5280582e']
};

const BIN_DIR = process.env.DEVSHARE_BIN_DIR ||
  path.join(os.homedir(), '.devshare', 'bin');

const MAX_DOWNLOAD_BYTES = 20 * 1024 * 1024;

const run = (command, args) => new Promise((resolve) => {
  execFile(command, args, { windowsHide: true }, (error, stdout, stderr) => {
    resolve({
      ok: !error,
      stdout: String(stdout || ''),
      stderr: String(stderr || ''),
      error
    });
  });
});

/** Does this path or command behave like mkcert? */
const works = async (command) => {
  const result = await run(command, ['-help']);
  return result.ok || /usage|mkcert/i.test(`${result.stdout}${result.stderr}`);
};

/** The release file for this machine, or null if mkcert ships none. */
const assetFor = (platform = process.platform, arch = process.arch) => {
  const entry = RELEASE[`${platform}-${arch}`];
  if (!entry) return null;
  const [suffix, sha256] = entry;
  const name = `mkcert-${VERSION}-${suffix}`;
  return {
    name,
    sha256,
    url: `https://github.com/FiloSottile/mkcert/releases/download/${VERSION}/${name}`
  };
};

const localBinary = (platform = process.platform) =>
  path.join(BIN_DIR, platform === 'win32' ? 'mkcert.exe' : 'mkcert');

/**
 * Where mkcert is, without fetching anything: an explicit override, then one
 * already on PATH, then the copy DevShare downloaded earlier.
 */
const findMkcert = async () => {
  if (process.env.DEVSHARE_MKCERT) {
    return (await works(process.env.DEVSHARE_MKCERT)) ? process.env.DEVSHARE_MKCERT : null;
  }
  if (await works('mkcert')) return 'mkcert';
  const local = localBinary();
  if (fs.existsSync(local) && await works(local)) return local;
  return null;
};

/** GET with redirects (GitHub hands releases off to its CDN), size-capped. */
const fetchBuffer = (url, redirects = 5) => new Promise((resolve, reject) => {
  https.get(url, { headers: { 'user-agent': 'devshare' } }, (res) => {
    if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
      res.resume();
      if (redirects <= 0) { reject(new Error('Too many redirects')); return; }
      resolve(fetchBuffer(new URL(res.headers.location, url).toString(), redirects - 1));
      return;
    }
    if (res.statusCode !== 200) {
      res.resume();
      reject(new Error(`Download failed: HTTP ${res.statusCode}`));
      return;
    }
    const chunks = [];
    let size = 0;
    res.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_DOWNLOAD_BYTES) {
        res.destroy();
        reject(new Error('Download is larger than expected'));
        return;
      }
      chunks.push(chunk);
    });
    res.on('end', () => resolve(Buffer.concat(chunks)));
    res.on('error', reject);
  }).on('error', reject);
});

const sha256 = (buffer) => crypto.createHash('sha256').update(buffer).digest('hex');

/**
 * Download the pinned mkcert into ~/.devshare/bin. Refuses anything whose
 * checksum does not match. `fetch` is injectable for tests.
 */
const downloadMkcert = async ({
  fetch = fetchBuffer, log = () => {}, asset = assetFor()
} = {}) => {
  if (!asset) {
    throw new Error(
      `mkcert has no build for ${process.platform}/${process.arch}. ` +
      'Install it yourself (https://github.com/FiloSottile/mkcert), or use plain HTTP.'
    );
  }

  log(`Downloading ${asset.name}`);
  const data = await fetch(asset.url);

  const actual = sha256(data);
  if (actual !== asset.sha256) {
    throw new Error(
      `Refusing to run the downloaded mkcert: its checksum is ${actual}, ` +
      `expected ${asset.sha256}.`
    );
  }

  fs.mkdirSync(BIN_DIR, { recursive: true });
  const target = localBinary();
  const temporary = `${target}.download`;
  fs.writeFileSync(temporary, data, { mode: 0o755 });
  fs.renameSync(temporary, target);
  return target;
};

/**
 * Make mkcert's root certificate trusted on this machine.
 *
 * Windows shows its own "install this certificate?" dialog, which the user
 * must accept; macOS asks for the login password; Linux needs sudo for the
 * system store, so it may fail here and say so.
 */
const installCa = async (binary) => {
  const result = await run(binary, ['-install']);
  if (!result.ok) {
    const detail = (result.stderr || result.stdout || result.error.message).trim();
    throw new Error(
      `mkcert could not add its certificate authority to this machine: ${detail}\n` +
      `Run "${binary} -install" yourself, then try again.`
    );
  }
  return true;
};

/**
 * mkcert, ready to issue trusted certificates. Fetches it if missing, so only
 * call this once the user has agreed.
 */
const ensureMkcert = async ({ log = () => {}, fetch } = {}) => {
  let binary = await findMkcert();
  let downloaded = false;
  if (!binary) {
    binary = await downloadMkcert({ fetch, log });
    downloaded = true;
  }
  log('Adding the mkcert certificate authority to this machine');
  await installCa(binary);
  return { binary, downloaded };
};

module.exports = {
  VERSION,
  RELEASE,
  BIN_DIR,
  assetFor,
  localBinary,
  findMkcert,
  downloadMkcert,
  installCa,
  ensureMkcert,
  sha256
};
