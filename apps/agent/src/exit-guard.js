'use strict';

const readline = require('readline');
const hosts = require('./hosts');

/**
 * Entries in the hosts file that THIS process put there.
 *
 * Every entry DevShare writes is tagged with the pid that owns it, so a
 * second console running in another terminal is never blamed - or cleaned up
 * after - for mappings it does not own.
 */
const ownEntries = () => {
  try {
    return hosts.listEntries().filter((entry) => entry.pid === process.pid);
  } catch {
    return [];
  }
};

const askOnTerminal = (prompt) => new Promise((resolve) => {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout
  });
  rl.question(prompt, (answer) => {
    rl.close();
    resolve(String(answer || '').trim().toLowerCase());
  });
});

const describe = (entries) => {
  const count = entries.length === 1 ? '1 entry' : `${entries.length} entries`;
  return [
    '',
    `  DevShare added ${count} to your hosts file:`,
    ...entries.map((entry) => `    ${entry.ip}\t${entry.hostname}`),
    `  (${hosts.hostsPath()})`,
    '',
    '  Those names point at this machine until they are removed.',
    ''
  ].join('\n');
};

const QUESTION = [
  '  Put your hosts file back the way it was?',
  '    [Y] remove them and exit   (default)',
  '    [n] exit and leave them in place',
  '    [c] cancel - keep running',
  '  > '
].join('\n');

/**
 * Build the Ctrl+C handler.
 *
 * Exiting must not change the machine behind the user's back. Cleaning up
 * silently would undo something they may still want; skipping cleanup would
 * strand a hostname pointing at 127.0.0.1 long after DevShare is gone.
 * Neither is ours to choose, so we ask - with an escape hatch, because a
 * prompt you cannot dismiss is its own kind of trap.
 *
 * Everything it touches is injectable so the decisions can be tested without
 * real signals, which Windows cannot deliver to a child process anyway.
 */
const createExitHandler = ({
  stop,
  log = console.log,
  ask = askOnTerminal,
  exit = process.exit,
  entries = ownEntries,
  isInteractive = () => Boolean(process.stdin.isTTY)
}) => {
  let phase = 'running';

  const leave = async (keepHosts, code = 0) => {
    phase = 'leaving';
    try {
      await stop({ keepHosts });
    } catch (error) {
      log(`[DevShare] Problem while stopping: ${error.message}`);
    }
    return exit(code);
  };

  return async (signal = 'SIGINT') => {
    if (phase === 'leaving') return;

    // A second Ctrl+C while the question is open must get you out.
    if (phase === 'asking') {
      log('\n[DevShare] Leaving the hosts entries in place.');
      log('[DevShare] Remove them later with: devshare hosts --clean');
      await leave(true, 130);
      return;
    }

    const mine = entries();

    // Nothing changed, no terminal to ask in, or a kill rather than Ctrl+C:
    // restore, because that is the state the machine started in.
    if (mine.length === 0 || signal !== 'SIGINT' || !isInteractive()) {
      log('\n[DevShare] Stopping and cleaning up');
      await leave(false);
      return;
    }

    phase = 'asking';
    log(describe(mine));

    for (;;) {
      const answer = await ask(QUESTION);
      if (phase === 'leaving') return; // a second signal settled it already

      if (answer === '' || answer === 'y' || answer === 'yes') {
        log('\n[DevShare] Restoring your hosts file and stopping');
        await leave(false);
        return;
      }
      if (answer === 'n' || answer === 'no') {
        log('\n[DevShare] Leaving the entries in place.');
        log('[DevShare] Remove them later with: devshare hosts --clean');
        log('[DevShare] A later DevShare run may clear them once this process is gone.');
        await leave(true);
        return;
      }
      if (answer === 'c' || answer === 'cancel') {
        phase = 'running';
        log('\n[DevShare] Still running. Press Ctrl+C again when you are done.\n');
        return;
      }
      log('  Please answer y, n or c.');
    }
  };
};

const installExitGuard = (options) => {
  const handler = createExitHandler(options);
  process.on('SIGINT', () => handler('SIGINT'));
  process.on('SIGTERM', () => handler('SIGTERM'));
  return handler;
};

module.exports = { installExitGuard, createExitHandler, ownEntries };
