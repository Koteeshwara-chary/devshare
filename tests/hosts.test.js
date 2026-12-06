'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const test = require('node:test');

// Point the module at a scratch file BEFORE requiring it, so no test can
// ever touch the real system hosts file.
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'devshare-hosts-'));
const hostsFile = path.join(scratch, 'hosts');
process.env.DEVSHARE_HOSTS_FILE = hostsFile;

const hosts = require('../apps/agent/src/hosts');
const { parseShareInput } = require('../apps/agent/src/receiver');

const ORIGINAL = [
  '# Copyright (c) 1993-2009 Microsoft Corp.',
  '127.0.0.1       localhost',
  '::1             localhost',
  ''
].join('\n');

const reset = () => fs.writeFileSync(hostsFile, ORIGINAL, 'utf8');

test.beforeEach(reset);

test.after(() => fs.rmSync(scratch, { recursive: true, force: true }));

test('adds a mapping inside a marked block', () => {
  hosts.addEntry('myapp.local');
  const content = fs.readFileSync(hostsFile, 'utf8');

  assert.match(content, /# >>> devshare begin <<</);
  assert.match(content, /127\.0\.0\.1\s+myapp\.local/);
  assert.match(content, /# >>> devshare end <<</);

  // The user's own entries must survive untouched.
  assert.match(content, /127\.0\.0\.1\s+localhost/);
  assert.match(content, /Microsoft Corp/);
});

test('removing an entry restores the file to its original content', () => {
  hosts.addEntry('myapp.local');
  hosts.removeEntry('myapp.local');

  const content = fs.readFileSync(hostsFile, 'utf8');
  assert.doesNotMatch(content, /myapp\.local/);
  assert.doesNotMatch(content, /devshare/);
  assert.match(content, /127\.0\.0\.1\s+localhost/);
});

test('adding the same hostname twice does not duplicate it', () => {
  hosts.addEntry('myapp.local');
  hosts.addEntry('myapp.local');

  const entries = hosts.listEntries();
  assert.strictEqual(entries.length, 1);
  assert.strictEqual(entries[0].hostname, 'myapp.local');
});

test('tracks several hostnames and cleans them all at once', () => {
  hosts.addEntry('one.local');
  hosts.addEntry('two.test');
  assert.strictEqual(hosts.listEntries().length, 2);

  const removed = hosts.cleanAll();
  assert.strictEqual(removed, 2);
  assert.strictEqual(hosts.listEntries().length, 0);
  assert.match(fs.readFileSync(hostsFile, 'utf8'), /127\.0\.0\.1\s+localhost/);
});

test('cleanAll is safe when there is nothing to clean', () => {
  assert.strictEqual(hosts.cleanAll(), 0);
  assert.strictEqual(fs.readFileSync(hostsFile, 'utf8'), ORIGINAL);
});

test('a backup of the untouched file is kept', () => {
  hosts.addEntry('myapp.local');
  assert.ok(fs.existsSync(hosts.backupPath()));
  assert.strictEqual(fs.readFileSync(hosts.backupPath(), 'utf8'), ORIGINAL);
});

test('classifies local-only names apart from public ones', () => {
  for (const name of ['myapp', 'myapp.local', 'app.test', 'x.localhost', 'a.internal']) {
    assert.strictEqual(hosts.isLocalTestName(name), true, `${name} should be local`);
  }
  for (const name of ['google.com', 'example.org', 'sub.bank.co.uk']) {
    assert.strictEqual(hosts.isLocalTestName(name), false, `${name} should be public`);
  }
});

test('rejects malformed hostnames', () => {
  for (const name of ['', 'has space', 'bad_underscore', '-leading', 'trailing-']) {
    assert.strictEqual(hosts.isValidHostname(name), false, `${name} should be invalid`);
  }
  assert.strictEqual(hosts.isValidHostname('myapp.local'), true);
});

test('parseShareInput accepts a link or a bare key', () => {
  assert.deepStrictEqual(
    parseShareInput('https://devshare.example.com/s/ABC123'),
    { gatewayUrl: 'https://devshare.example.com', shareKey: 'ABC123' }
  );

  assert.deepStrictEqual(
    parseShareInput('ABC123', 'https://devshare.example.com'),
    { gatewayUrl: 'https://devshare.example.com', shareKey: 'ABC123' }
  );

  assert.throws(() => parseShareInput('ABC123'), /needs --gateway/);
  assert.throws(
    () => parseShareInput('https://devshare.example.com/not-a-share'),
    /does not look like a share link/
  );
});

test('prunes entries whose owning process has died', () => {
  // 1 is never a normal Node receiver; simulate a dead owner with a free pid.
  const deadPid = 999999;
  hosts.addEntry('stale.local', '127.0.0.1', deadPid);
  hosts.addEntry('live.local', '127.0.0.1', process.pid);

  assert.strictEqual(hosts.listEntries().length, 2);

  const stale = hosts.pruneDead();
  assert.strictEqual(stale.length, 1);
  assert.strictEqual(stale[0].hostname, 'stale.local');

  const remaining = hosts.listEntries();
  assert.strictEqual(remaining.length, 1);
  assert.strictEqual(remaining[0].hostname, 'live.local');
});

test('records the owning pid alongside each entry', () => {
  hosts.addEntry('owned.local');
  const [entry] = hosts.listEntries();
  assert.strictEqual(entry.pid, process.pid);
  assert.strictEqual(hosts.isProcessAlive(process.pid), true);
  assert.strictEqual(hosts.isProcessAlive(999999), false);
});

test('identifies HSTS-preloaded domains that can never be mapped usefully', () => {
  for (const name of ['google.com', 'mail.google.com', 'github.com', 'paypal.com']) {
    assert.strictEqual(hosts.isHstsPreloaded(name), true, `${name} is preloaded`);
  }
  for (const name of ['myapp.local', 'example.org', 'notgoogle.com', 'mygoogle.com']) {
    assert.strictEqual(hosts.isHstsPreloaded(name), false, `${name} is not preloaded`);
  }
});
