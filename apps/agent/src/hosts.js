'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');

/**
 * Managed edits to the system hosts file.
 *
 * Everything DevShare writes lives between two markers and is tagged, so a
 * crashed process can never leave an untraceable entry behind: the next run
 * (or `devshare hosts --clean`) removes the whole block.
 *
 * The hostname always comes from the local user's own command line. Nothing
 * a sharer sends can reach this module.
 */

const BEGIN = '# >>> devshare begin <<<';
const END = '# >>> devshare end <<<';

const defaultHostsPath = () =>
  process.platform === 'win32'
    ? path.join(
        process.env.SystemRoot || 'C:\\Windows',
        'System32', 'drivers', 'etc', 'hosts'
      )
    : '/etc/hosts';

// Overridable so tests never touch the real file.
const hostsPath = () => process.env.DEVSHARE_HOSTS_FILE || defaultHostsPath();

const read = () => {
  try {
    return fs.readFileSync(hostsPath(), 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return '';
    throw error;
  }
};

/** Strip the managed block, leaving the user's own entries untouched. */
const stripBlock = (content) => {
  const begin = content.indexOf(BEGIN);
  const end = content.indexOf(END);
  if (begin === -1 || end === -1 || end < begin) return content;
  return (
    content.slice(0, begin).replace(/\n+$/, '\n') +
    content.slice(end + END.length).replace(/^\n+/, '')
  );
};

const buildBlock = (entries) => {
  if (entries.length === 0) return '';
  const lines = [
    BEGIN,
    '# Added by DevShare. Removed automatically when the receiver stops.',
    ...entries.map(({ ip, hostname, pid }) =>
      `${ip}\t${hostname}\t# devshare pid=${pid || 0}`),
    END
  ];
  return `${lines.join(os.EOL)}${os.EOL}`;
};

const parseBlock = (content) => {
  const begin = content.indexOf(BEGIN);
  const end = content.indexOf(END);
  if (begin === -1 || end === -1) return [];

  return content
    .slice(begin + BEGIN.length, end)
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'))
    .map((line) => {
      const [ip, hostname] = line.split(/\s+/);
      const pid = /pid=(\d+)/.exec(line);
      return { ip, hostname, pid: pid ? Number(pid[1]) : 0 };
    })
    .filter((entry) => entry.ip && entry.hostname);
};

/** Is the process that claimed an entry still running? */
const isProcessAlive = (pid) => {
  if (!pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM'; // exists, but owned by another user
  }
};

const backupPath = () => `${hostsPath()}.devshare-backup`;

/** Keep one pristine copy of the file as it was before we ever touched it. */
const ensureBackup = () => {
  const target = backupPath();
  if (fs.existsSync(target)) return target;
  const content = read();
  if (!content) return null;
  fs.writeFileSync(target, content, 'utf8');
  return target;
};

const write = (content) => {
  try {
    fs.writeFileSync(hostsPath(), content, 'utf8');
  } catch (error) {
    if (['EACCES', 'EPERM'].includes(error.code)) {
      throw new Error(
        `Cannot write ${hostsPath()} — administrator rights are required.\n` +
        (process.platform === 'win32'
          ? '  Reopen your terminal with "Run as administrator" and try again.'
          : '  Re-run the command with sudo.')
      );
    }
    throw error;
  }
};

const listEntries = () => parseBlock(read());

/**
 * Drop entries whose owning process is gone. A receiver killed hard (Task
 * Manager, crash, power loss) never runs its cleanup, so without this the
 * machine would keep resolving a hostname to 127.0.0.1 forever.
 * Entries belonging to a still-running receiver are left alone.
 */
const pruneDead = () => {
  const content = read();
  const entries = parseBlock(content);
  if (entries.length === 0) return [];

  const live = entries.filter((entry) => isProcessAlive(entry.pid));
  const stale = entries.filter((entry) => !isProcessAlive(entry.pid));

  if (stale.length > 0) {
    const base = stripBlock(content).replace(/\s*$/, os.EOL);
    write(`${base}${buildBlock(live)}`);
  }
  return stale;
};

/** Add (or refresh) a mapping. Returns the entries now managed by DevShare. */
const addEntry = (hostname, ip = '127.0.0.1', pid = process.pid) => {
  ensureBackup();
  const content = read();
  const entries = parseBlock(content)
    .filter((entry) => entry.hostname.toLowerCase() !== hostname.toLowerCase());

  entries.push({ ip, hostname, pid });

  const base = stripBlock(content).replace(/\s*$/, os.EOL);
  write(`${base}${buildBlock(entries)}`);
  return entries;
};

const removeEntry = (hostname) => {
  const content = read();
  const entries = parseBlock(content)
    .filter((entry) => entry.hostname.toLowerCase() !== hostname.toLowerCase());

  const base = stripBlock(content).replace(/\s*$/, os.EOL);
  write(`${base}${buildBlock(entries)}`);
  return entries;
};

/** Remove everything DevShare manages, leaving user entries alone. */
const cleanAll = () => {
  const content = read();
  if (content.indexOf(BEGIN) === -1) return 0;
  const removed = parseBlock(content).length;
  write(stripBlock(content).replace(/\s*$/, os.EOL));
  return removed;
};

/** Best-effort DNS cache flush. Never fatal - the hosts entry still applies. */
const flushDns = () => new Promise((resolve) => {
  const commands = {
    win32: ['ipconfig', ['/flushdns']],
    darwin: ['dscacheutil', ['-flushcache']],
    linux: ['resolvectl', ['flush-caches']]
  };

  const command = commands[process.platform];
  if (!command) { resolve(false); return; }

  execFile(command[0], command[1], (error) => resolve(!error));
});

/**
 * Hostnames that are unambiguously local-testing names. Anything else is a
 * name that resolves publicly for everyone else, so overriding it deserves
 * an explicit confirmation rather than a silent write.
 */
const SAFE_SUFFIXES = ['.local', '.localhost', '.test', '.example', '.invalid', '.internal'];

const isLocalTestName = (hostname) => {
  const name = String(hostname).toLowerCase();
  if (!name.includes('.')) return true; // single label, e.g. "myapp"
  return SAFE_SUFFIXES.some((suffix) => name.endsWith(suffix));
};

/**
 * Domains browsers ship in their HSTS preload list, or key-pin outright.
 * Overriding one is a dead end: there is no "proceed anyway" button, so the
 * page simply refuses to load no matter what certificate is presented.
 * Not exhaustive - just the ones people actually try first.
 */
const PRELOADED_HSTS = [
  'google.com', 'www.google.com', 'gmail.com', 'youtube.com',
  'facebook.com', 'instagram.com', 'twitter.com', 'x.com',
  'github.com', 'linkedin.com', 'paypal.com', 'stripe.com',
  'apple.com', 'microsoft.com', 'live.com', 'amazon.com',
  'dropbox.com', 'cloudflare.com'
];

const isHstsPreloaded = (hostname) => {
  const name = String(hostname).toLowerCase();
  return PRELOADED_HSTS.some((domain) => name === domain || name.endsWith(`.${domain}`));
};

const isValidHostname = (hostname) =>
  typeof hostname === 'string' &&
  hostname.length > 0 &&
  hostname.length <= 253 &&
  /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/i.test(hostname);

/* ------------------------------------------------ elevated variants */

const { canWriteFile, runElevated } = require('./elevate');

/** True when the hosts file can be edited without a permission prompt. */
const canWrite = () => canWriteFile(hostsPath());

const needsElevation = (error) =>
  ['EACCES', 'EPERM'].includes(error.code) || /administrator rights/i.test(error.message);

/**
 * Edit the hosts file, asking for administrator rights only if the direct
 * write is refused. On an already-elevated shell nothing prompts at all.
 */
const addEntryElevated = async (hostname, ip = '127.0.0.1', pid = process.pid) => {
  try {
    const stale = pruneDead();
    addEntry(hostname, ip, pid);
    return { elevated: false, cleared: stale.map((entry) => entry.hostname) };
  } catch (error) {
    if (!needsElevation(error)) throw error;

    const result = await runElevated([
      'add',
      '--host', hostname,
      '--ip', ip,
      '--pid', String(pid),
      '--file', hostsPath()
    ]);
    if (result.ok === false) throw new Error(result.error);
    return { elevated: true, cleared: result.cleared || [] };
  }
};

const removeEntryElevated = async (hostname) => {
  try {
    removeEntry(hostname);
    return { elevated: false };
  } catch (error) {
    if (!needsElevation(error)) throw error;
    const result = await runElevated(['remove', '--host', hostname, '--file', hostsPath()]);
    if (result.ok === false) throw new Error(result.error);
    return { elevated: true };
  }
};

const cleanAllElevated = async () => {
  try {
    return { removed: cleanAll(), elevated: false };
  } catch (error) {
    if (!needsElevation(error)) throw error;
    const result = await runElevated(['clean', '--file', hostsPath()]);
    if (result.ok === false) throw new Error(result.error);
    return { removed: result.removed || 0, elevated: true };
  }
};

module.exports = {
  BEGIN,
  END,
  hostsPath,
  backupPath,
  listEntries,
  addEntry,
  pruneDead,
  isProcessAlive,
  canWrite,
  addEntryElevated,
  removeEntryElevated,
  cleanAllElevated,
  removeEntry,
  cleanAll,
  flushDns,
  stripBlock,
  parseBlock,
  isLocalTestName,
  isHstsPreloaded,
  isValidHostname
};
