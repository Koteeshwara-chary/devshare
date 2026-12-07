'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');
const mkcert = require('./mkcert');

/**
 * Certificates for the receiver's local HTTPS server.
 *
 * Plain HTTP is not enough for a lot of real apps: service workers,
 * WebCrypto, camera and microphone, geolocation and `Secure` cookies all
 * need a secure context, and OAuth redirect URIs are usually registered as
 * https. So the receiver can serve TLS locally.
 *
 * Preference order:
 *   1. A certificate the user supplied   — their own CA, nothing to trust.
 *   2. mkcert                            — locally trusted, no browser warning.
 *                                          Downloaded and set up on request.
 *   3. openssl                           — self-signed, one-time warning. Only
 *                                          when the user declined mkcert, or
 *                                          mkcert has no build for this machine.
 */

const CERT_DIR = process.env.DEVSHARE_CERT_DIR ||
  path.join(os.homedir(), '.devshare', 'certs');

const RENEW_BEFORE_MS = 7 * 24 * 60 * 60 * 1000;

const run = (command, args) => new Promise((resolve) => {
  execFile(command, args, { windowsHide: true }, (error, stdout, stderr) => {
    resolve({ ok: !error, stdout: String(stdout || ''), stderr: String(stderr || '') });
  });
});

const has = (command) => run(command, ['-help']).then((r) =>
  r.ok || /usage|unknown|flag provided/i.test(`${r.stdout}${r.stderr}`));

/** Still valid, and not about to expire? */
const isUsable = (certPem) => {
  try {
    const cert = new crypto.X509Certificate(certPem);
    return new Date(cert.validTo).getTime() - Date.now() > RENEW_BEFORE_MS;
  } catch {
    return false;
  }
};

const readPair = (certPath, keyPath) => {
  const cert = fs.readFileSync(certPath, 'utf8');
  const key = fs.readFileSync(keyPath, 'utf8');
  return { cert, key };
};

const names = (hostname) => {
  const list = ['localhost', '127.0.0.1', '::1'];
  if (hostname && !list.includes(hostname)) list.unshift(hostname);
  return list;
};

const paths = (hostname) => {
  const safe = (hostname || 'localhost').replace(/[^a-z0-9.-]/gi, '_');
  return {
    cert: path.join(CERT_DIR, `${safe}.pem`),
    key: path.join(CERT_DIR, `${safe}-key.pem`)
  };
};

/**
 * Has `mkcert -install` been run?
 *
 * mkcert happily issues certificates before its CA is trusted, and the
 * browser then reports ERR_CERT_AUTHORITY_INVALID — which looks like a bug
 * in the share rather than a one-time setup step. Best effort per platform;
 * null means "could not tell".
 */
const isMkcertCaInstalled = async (binary) => {
  const command = binary || await mkcert.findMkcert();
  if (!command) return null;
  const root = await run(command, ['-CAROOT']);
  if (!root.ok) return null;

  const caRoot = root.stdout.trim();
  if (!caRoot || !fs.existsSync(path.join(caRoot, 'rootCA.pem'))) return false;

  if (process.platform === 'win32') {
    const check = await run('powershell.exe', [
      '-NoProfile', '-NonInteractive', '-Command',
      "if (Get-ChildItem Cert:\\CurrentUser\\Root, Cert:\\LocalMachine\\Root " +
      "-ErrorAction SilentlyContinue | Where-Object { $_.Subject -like '*mkcert*' }) " +
      "{ 'yes' } else { 'no' }"
    ]);
    if (!check.ok) return null;
    return /yes/i.test(check.stdout);
  }

  if (process.platform === 'darwin') {
    const check = await run('security', ['find-certificate', '-c', 'mkcert']);
    return check.ok;
  }

  const stores = [
    '/usr/local/share/ca-certificates',
    '/etc/pki/ca-trust/source/anchors',
    '/etc/ca-certificates/trust-source/anchors'
  ];
  return stores.some((dir) => {
    try {
      return fs.readdirSync(dir).some((file) => /mkcert/i.test(file));
    } catch {
      return false;
    }
  });
};

const generateWithMkcert = async (hostname, binary) => {
  const target = paths(hostname);
  const result = await run(binary, [
    '-cert-file', target.cert,
    '-key-file', target.key,
    ...names(hostname)
  ]);
  if (!result.ok || !fs.existsSync(target.cert)) return null;

  const installed = await isMkcertCaInstalled(binary);
  return {
    ...readPair(target.cert, target.key),
    source: 'mkcert',
    trusted: installed === false ? false : installed,
    caInstalled: installed
  };
};

const generateWithOpenssl = async (hostname) => {
  const target = paths(hostname);
  const san = names(hostname)
    .map((name) => (/^[\d.]+$|:/.test(name) ? `IP:${name}` : `DNS:${name}`))
    .join(',');

  const result = await run('openssl', [
    'req', '-x509', '-newkey', 'rsa:2048', '-nodes',
    '-days', '825',
    '-keyout', target.key,
    '-out', target.cert,
    '-subj', `/CN=${hostname || 'localhost'}`,
    '-addext', `subjectAltName=${san}`
  ]);
  if (!result.ok || !fs.existsSync(target.cert)) return null;
  return { ...readPair(target.cert, target.key), source: 'openssl', trusted: false };
};

/**
 * Resolve a certificate for `hostname`, generating and caching one if needed.
 * Throws with instructions rather than a stack trace when nothing is available.
 */
/** True when this certificate was issued by an mkcert CA. */
const issuedByMkcert = (certPem) => {
  try {
    return /mkcert/i.test(new crypto.X509Certificate(certPem).issuer);
  } catch {
    return false;
  }
};

/**
 * @param {object}  options
 * @param {string}  [options.hostname]
 * @param {string}  [options.certPath]
 * @param {string}  [options.keyPath]
 * @param {boolean} [options.installMkcert]
 *   true  - the user agreed: download mkcert if needed and trust its CA.
 *   false - the user declined: fall back to a self-signed certificate.
 *   unset - not asked yet: if mkcert is missing or untrusted, throw an error
 *           with `needsConfirmation` so the caller can ask.
 * @param {function} [options.log]
 */
const resolveCertificate = async ({
  hostname, certPath, keyPath, installMkcert, log = () => {}
} = {}) => {
  if (certPath || keyPath) {
    if (!certPath || !keyPath) {
      throw new Error('Pass both --cert and --key, or neither.');
    }
    for (const file of [certPath, keyPath]) {
      if (!fs.existsSync(file)) throw new Error(`Certificate file not found: ${file}`);
    }
    return { ...readPair(certPath, keyPath), source: 'provided', trusted: true };
  }

  fs.mkdirSync(CERT_DIR, { recursive: true });
  const target = paths(hostname);

  // Reuse a cached certificate while it is still good. A self-signed one is
  // only reused if the user has declined mkcert - otherwise it would keep
  // producing a browser warning that mkcert can now remove.
  if (fs.existsSync(target.cert) && fs.existsSync(target.key)) {
    const pair = readPair(target.cert, target.key);
    if (isUsable(pair.cert) && (issuedByMkcert(pair.cert) || installMkcert === false)) {
      return { ...pair, source: 'cached', trusted: null };
    }
  }

  // An mkcert that is already set up is always used. The user's answer only
  // decides whether DevShare may download it or trust its CA.
  let binary = await mkcert.findMkcert();
  const caInstalled = binary ? await isMkcertCaInstalled(binary) : false;
  const supported = Boolean(binary || mkcert.assetFor());
  const needsSetup = supported && (!binary || caInstalled === false);

  if (needsSetup && installMkcert !== false) {
    if (installMkcert !== true) {
      const error = new Error(binary
        ? 'HTTPS without a browser warning needs the mkcert certificate ' +
          'authority to be trusted on this machine. DevShare will add it ' +
          '(Windows asks you to confirm; macOS asks for your password).'
        : 'HTTPS without a browser warning needs mkcert, which is not ' +
          `installed. DevShare will download mkcert ${mkcert.VERSION} ` +
          '(about 5 MB, checksum-verified) into ~/.devshare/bin and add its ' +
          'certificate authority to this machine, so browsers here trust the ' +
          'certificates it makes. Say no to use a self-signed certificate ' +
          'instead, which works but shows a warning.');
      error.needsConfirmation = true;
      error.confirm = 'mkcert';
      throw error;
    }
    ({ binary } = await mkcert.ensureMkcert({ log }));
  }

  if (binary) {
    const generated = await generateWithMkcert(hostname, binary);
    if (generated) return generated;
  }

  if (await has('openssl')) {
    const generated = await generateWithOpenssl(hostname);
    if (generated) return generated;
  }

  throw new Error(
    'Cannot create an HTTPS certificate: neither mkcert nor openssl was found.\n' +
    '  Install mkcert (https://github.com/FiloSottile/mkcert) for a locally\n' +
    '  trusted certificate with no browser warning, or pass --cert and --key.'
  );
};

module.exports = {
  resolveCertificate,
  issuedByMkcert,
  isMkcertCaInstalled,
  isUsable,
  names,
  paths,
  CERT_DIR
};
