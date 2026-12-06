'use strict';

/**
 * The elevation path. The UAC / sudo prompt itself cannot be driven from a
 * test, so these cover everything around it: when elevation is attempted,
 * what the privileged helper accepts, and that it never runs needlessly.
 */

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const test = require('node:test');

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'devshare-elevate-'));
const hostsFile = path.join(scratch, 'hosts');
process.env.DEVSHARE_HOSTS_FILE = hostsFile;

const hosts = require('../apps/agent/src/hosts');
const { canWriteFile, HELPER } = require('../apps/agent/src/elevate');

const ORIGINAL = '127.0.0.1\tlocalhost\n';
const reset = () => fs.writeFileSync(hostsFile, ORIGINAL, 'utf8');

const helper = (args) => {
  try {
    const out = execFileSync(process.execPath, [HELPER, ...args], { encoding: 'utf8' });
    return { code: 0, json: JSON.parse(out.trim().split('\n').pop()) };
  } catch (error) {
    const out = (error.stdout || '').trim();
    return { code: error.status, json: out ? JSON.parse(out.split('\n').pop()) : null };
  }
};

test.beforeEach(reset);
test.after(() => fs.rmSync(scratch, { recursive: true, force: true }));

test('canWriteFile is true for a file we own', () => {
  assert.strictEqual(canWriteFile(hostsFile), true);
});

test('canWriteFile is false for a path that does not exist', () => {
  assert.strictEqual(canWriteFile(path.join(scratch, 'nope', 'hosts')), false);
});

test('no elevation happens when the file is already writable', async () => {
  const result = await hosts.addEntryElevated('plain.local', '127.0.0.1', 4242);
  assert.strictEqual(result.elevated, false, 'must not prompt when it can just write');
  assert.strictEqual(hosts.listEntries()[0].hostname, 'plain.local');

  const removed = await hosts.removeEntryElevated('plain.local');
  assert.strictEqual(removed.elevated, false);
  assert.strictEqual(hosts.listEntries().length, 0);
});

test('elevated add records the caller pid, not the helper pid', () => {
  const result = helper([
    'add', '--host', 'owned.local', '--pid', '4242', '--file', hostsFile
  ]);
  assert.strictEqual(result.code, 0);
  assert.strictEqual(result.json.ok, true);

  // The long-lived receiver must own the entry, or pruning would drop it
  // the moment the short-lived helper exits.
  assert.strictEqual(hosts.listEntries()[0].pid, 4242);
});

test('the helper clears stale entries while adding', () => {
  hosts.addEntry('dead.local', '127.0.0.1', 999999);
  const result = helper(['add', '--host', 'new.local', '--pid', '4242', '--file', hostsFile]);

  assert.deepStrictEqual(result.json.cleared, ['dead.local']);
  const names = hosts.listEntries().map((entry) => entry.hostname);
  assert.deepStrictEqual(names, ['new.local']);
});

test('the helper refuses an invalid hostname', () => {
  const result = helper(['add', '--host', 'not a hostname', '--file', hostsFile]);
  assert.strictEqual(result.code, 1);
  assert.strictEqual(result.json.ok, false);
  assert.match(result.json.error, /Invalid hostname/);
  assert.strictEqual(fs.readFileSync(hostsFile, 'utf8'), ORIGINAL);
});

test('the helper refuses an unknown action', () => {
  const result = helper(['wipe', '--file', hostsFile]);
  assert.strictEqual(result.code, 1);
  assert.match(result.json.error, /Unknown action/);
});

test('the helper removes and cleans', () => {
  helper(['add', '--host', 'a.local', '--pid', '1', '--file', hostsFile]);
  assert.strictEqual(helper(['remove', '--host', 'a.local', '--file', hostsFile]).json.ok, true);
  assert.strictEqual(hosts.listEntries().length, 0);

  hosts.addEntry('b.local', '127.0.0.1', 1);
  assert.strictEqual(helper(['clean', '--file', hostsFile]).json.removed, 1);
});

test('the helper writes to the file it is given, not an inherited one', () => {
  const other = path.join(scratch, 'other-hosts');
  fs.writeFileSync(other, ORIGINAL, 'utf8');

  helper(['add', '--host', 'elsewhere.local', '--pid', '7', '--file', other]);

  assert.match(fs.readFileSync(other, 'utf8'), /elsewhere\.local/);
  assert.strictEqual(fs.readFileSync(hostsFile, 'utf8'), ORIGINAL);
});

test('the helper reports through a result file, not stdout', () => {
  const resultFile = path.join(scratch, 'result.json');

  helper(['add', '--host', 'viafile.local', '--pid', '5',
    '--file', hostsFile, '--result', resultFile]);
  assert.deepStrictEqual(
    JSON.parse(fs.readFileSync(resultFile, 'utf8')),
    { ok: true, added: 'viafile.local', cleared: [] }
  );

  fs.rmSync(resultFile);
  helper(['add', '--host', 'bad name', '--file', hostsFile, '--result', resultFile]);
  const failure = JSON.parse(fs.readFileSync(resultFile, 'utf8'));
  assert.strictEqual(failure.ok, false);
  assert.match(failure.error, /Invalid hostname/);
});

test('winArg quotes arguments so spaces cannot split them', () => {
  const { winArg } = require('../apps/agent/src/elevate');
  const BS = String.fromCharCode(92); // a single backslash

  assert.strictEqual(winArg('plain'), '"plain"');
  assert.strictEqual(
    winArg(`C:${BS}Program Files${BS}app`),
    `"C:${BS}Program Files${BS}app"`
  );

  // A trailing backslash must be doubled, or it would escape the closing
  // quote and swallow the next argument.
  assert.strictEqual(winArg(`C:${BS}dir${BS}`), `"C:${BS}dir${BS}${BS}"`);
});

test('the elevation command runs the helper from a path containing spaces', { skip: process.platform !== 'win32' }, () => {
  const { buildWindowsCommand } = require('../apps/agent/src/elevate');

  // Reproduce an install under something like "C:\Users\Jane Doe\app".
  const spacedDir = path.join(scratch, 'dir with space');
  fs.mkdirSync(spacedDir, { recursive: true });
  for (const file of ['hosts-helper.js', 'hosts.js', 'elevate.js']) {
    fs.copyFileSync(path.join(__dirname, '..', 'apps/agent/src', file),
      path.join(spacedDir, file));
  }

  const resultFile = path.join(scratch, 'spaced-result.json');
  const command = buildWindowsCommand(
    [
      path.join(spacedDir, 'hosts-helper.js'),
      'add', '--host', 'spaced.local', '--pid', '77',
      '--file', hostsFile, '--result', resultFile
    ],
    { elevate: false } // identical command, minus the UAC prompt
  );

  execFileSync('powershell.exe',
    ['-NoProfile', '-NonInteractive', '-Command', command],
    { stdio: 'ignore' });

  const result = JSON.parse(fs.readFileSync(resultFile, 'utf8'));
  assert.strictEqual(result.ok, true);
  assert.strictEqual(hosts.listEntries()[0].hostname, 'spaced.local');
});
