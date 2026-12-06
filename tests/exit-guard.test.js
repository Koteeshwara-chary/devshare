'use strict';

/**
 * Leaving must never change the machine without the user's say-so. These
 * tests drive the Ctrl+C handler directly, because Windows cannot deliver a
 * real SIGINT to a child process.
 */

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const test = require('node:test');

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'devshare-exit-'));
process.env.DEVSHARE_HOSTS_FILE = path.join(scratch, 'hosts');
fs.writeFileSync(process.env.DEVSHARE_HOSTS_FILE, '127.0.0.1\tlocalhost\n', 'utf8');

const hosts = require('../apps/agent/src/hosts');
const { createExitHandler, ownEntries } = require('../apps/agent/src/exit-guard');

test.after(() => fs.rmSync(scratch, { recursive: true, force: true }));

/** A handler wired to spies instead of the real terminal and process. */
const harness = ({ answers = [], entries = [{ ip: '127.0.0.1', hostname: 'a.local' }],
                   interactive = true } = {}) => {
  const calls = { stop: [], exit: [], asked: 0 };
  const queue = [...answers];

  const handler = createExitHandler({
    stop: async (options) => { calls.stop.push(options); },
    log: () => { /* quiet */ },
    ask: async () => { calls.asked += 1; return queue.shift() ?? 'y'; },
    exit: (code) => { calls.exit.push(code); },
    entries: () => entries,
    isInteractive: () => interactive
  });

  return { handler, calls };
};

test('with no hosts entries it just stops, without asking', async () => {
  const { handler, calls } = harness({ entries: [] });
  await handler('SIGINT');
  assert.strictEqual(calls.asked, 0);
  assert.deepStrictEqual(calls.stop, [{ keepHosts: false }]);
  assert.deepStrictEqual(calls.exit, [0]);
});

test('having changed the hosts file, Ctrl+C asks before exiting', async () => {
  const { handler, calls } = harness({ answers: ['y'] });
  await handler('SIGINT');
  assert.strictEqual(calls.asked, 1, 'must not exit without asking');
  assert.deepStrictEqual(calls.stop, [{ keepHosts: false }]);
});

test('the default answer restores the hosts file', async () => {
  const { handler, calls } = harness({ answers: [''] });
  await handler('SIGINT');
  assert.deepStrictEqual(calls.stop, [{ keepHosts: false }]);
});

test('answering "n" exits but leaves the entries alone', async () => {
  const { handler, calls } = harness({ answers: ['n'] });
  await handler('SIGINT');
  assert.deepStrictEqual(calls.stop, [{ keepHosts: true }]);
  assert.deepStrictEqual(calls.exit, [0]);
});

test('answering "c" cancels: nothing stops and nothing exits', async () => {
  const { handler, calls } = harness({ answers: ['c'] });
  await handler('SIGINT');
  assert.deepStrictEqual(calls.stop, []);
  assert.deepStrictEqual(calls.exit, []);

  // ...and a later Ctrl+C still works, rather than the guard being stuck.
  await handler('SIGINT');
  assert.strictEqual(calls.asked, 2);
  assert.deepStrictEqual(calls.stop, [{ keepHosts: false }]);
});

test('an unrecognised answer re-asks instead of guessing', async () => {
  const { handler, calls } = harness({ answers: ['maybe', 'wat', 'y'] });
  await handler('SIGINT');
  assert.strictEqual(calls.asked, 3);
  assert.deepStrictEqual(calls.stop, [{ keepHosts: false }]);
});

test('SIGTERM never prompts - there is nobody to answer', async () => {
  const { handler, calls } = harness();
  await handler('SIGTERM');
  assert.strictEqual(calls.asked, 0);
  assert.deepStrictEqual(calls.stop, [{ keepHosts: false }]);
});

test('without a terminal it restores rather than hanging on a prompt', async () => {
  const { handler, calls } = harness({ interactive: false });
  await handler('SIGINT');
  assert.strictEqual(calls.asked, 0);
  assert.deepStrictEqual(calls.stop, [{ keepHosts: false }]);
});

test('stopping twice does not run cleanup twice', async () => {
  const { handler, calls } = harness({ entries: [] });
  await handler('SIGINT');
  await handler('SIGINT');
  assert.strictEqual(calls.stop.length, 1);
});

test('a failure inside stop still lets the process exit', async () => {
  const calls = { exit: [] };
  const handler = createExitHandler({
    stop: async () => { throw new Error('port stuck'); },
    log: () => {},
    exit: (code) => { calls.exit.push(code); },
    entries: () => [],
    isInteractive: () => true
  });
  await handler('SIGINT');
  assert.deepStrictEqual(calls.exit, [0], 'a stuck cleanup must not trap the user');
});

test('ownEntries reports only what this process added', () => {
  hosts.addEntry('mine.local', '127.0.0.1', process.pid);
  hosts.addEntry('theirs.local', '127.0.0.1', process.pid + 99999);

  const mine = ownEntries();
  assert.deepStrictEqual(mine.map((e) => e.hostname), ['mine.local']);

  hosts.cleanAll();
});
