'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

/**
 * Running one short-lived privileged helper, instead of elevating DevShare.
 *
 * The hosts file is the only thing here that needs administrator rights, and
 * it is touched twice per session (add on start, remove on stop). Elevating
 * the whole process would leave a long-lived tunnel and a local web server
 * running as administrator for no reason.
 */

const HELPER = path.join(__dirname, 'hosts-helper.js');

/** Can this process write the hosts file as-is? */
const canWriteFile = (filePath) => {
  try {
    const fd = fs.openSync(filePath, 'r+');
    fs.closeSync(fd);
  } catch {
    return false;
  }

  // Writing also means creating the backup beside it, which needs directory
  // rights the file check alone does not prove.
  const probe = path.join(path.dirname(filePath), `.devshare-probe-${process.pid}`);
  try {
    fs.writeFileSync(probe, '');
    fs.unlinkSync(probe);
    return true;
  } catch {
    return false;
  }
};

/* ------------------------------------------------- platform launchers */

/** PowerShell single-quoted string: embedded quotes are doubled. */
const psQuote = (value) => `'${String(value).replace(/'/g, "''")}'`;

/**
 * Windows command-line quoting.
 *
 * `Start-Process -ArgumentList` joins its items with spaces WITHOUT quoting
 * them, so any argument containing a space silently splits into two. An
 * install path like "C:\Users\Jane Doe\app" would break the helper entirely,
 * so each argument carries its own double quotes.
 */
const winArg = (value) => {
  const escaped = String(value)
    .replace(/(\\*)"/g, '$1$1\\"')  // backslashes before a quote must double
    .replace(/(\\*)$/, '$1$1');     // ...and so must trailing backslashes
  return `"${escaped}"`;
};

/**
 * Build the PowerShell command that launches the helper.
 * `elevate: false` produces the identical command minus the UAC prompt,
 * which is what makes this path testable.
 */
const buildWindowsCommand = (args, { elevate = true } = {}) => {
  const argumentList = args.map((arg) => psQuote(winArg(arg))).join(',');
  return (
    `$p = Start-Process -FilePath ${psQuote(process.execPath)} ` +
    `-ArgumentList ${argumentList} ` +
    `${elevate ? '-Verb RunAs ' : ''}-WindowStyle Hidden -PassThru -Wait; ` +
    'exit $p.ExitCode'
  );
};

const runWindows = (args) => spawn(
  'powershell.exe',
  ['-NoProfile', '-NonInteractive', '-Command', buildWindowsCommand(args)],
  { windowsHide: true }
);

/** Shell-quote for a POSIX command line embedded in AppleScript. */
const shQuote = (value) => `'${String(value).replace(/'/g, `'\\''`)}'`;

const runMac = (args) => {
  const command = [process.execPath, ...args].map(shQuote).join(' ');
  // AppleScript string: escape backslashes first, then double quotes.
  const script = `do shell script "${
    command.replace(/\\/g, '\\\\').replace(/"/g, '\\"')
  }" with administrator privileges`;

  return spawn('osascript', ['-e', script]);
};

const hasCommand = (name) => {
  const paths = (process.env.PATH || '').split(path.delimiter);
  return paths.some((dir) => {
    try { fs.accessSync(path.join(dir, name), fs.constants.X_OK); return true; }
    catch { return false; }
  });
};

const runLinux = (args) => {
  // pkexec shows a graphical prompt; sudo needs a terminal.
  if (hasCommand('pkexec')) return spawn('pkexec', [process.execPath, ...args]);
  return spawn('sudo', [process.execPath, ...args], { stdio: ['inherit', 'pipe', 'pipe'] });
};

/* ----------------------------------------------------------- the API */

const CANCELLED = /cancell?ed|denied|user refused|not authorized|1223/i;

/**
 * Run the hosts helper with elevated rights, prompting the user.
 * Resolves with the helper's parsed JSON result, or rejects with a message
 * written for a person rather than a stack trace.
 */
const runElevated = (helperArgs) => new Promise((resolve, reject) => {
  // An elevated process is a separate session: its stdout never reaches our
  // pipe. The helper reports through a file instead, which also tells us
  // whether it ran at all — if the file is absent, the prompt was declined.
  const resultFile = path.join(
    os.tmpdir(),
    `devshare-elevate-${process.pid}-${Date.now()}.json`
  );
  const args = [HELPER, ...helperArgs, '--result', resultFile];

  const child = process.platform === 'win32' ? runWindows(args)
    : process.platform === 'darwin' ? runMac(args)
      : runLinux(args);

  let stdout = '';
  let stderr = '';
  if (child.stdout) child.stdout.on('data', (chunk) => { stdout += chunk; });
  if (child.stderr) child.stderr.on('data', (chunk) => { stderr += chunk; });

  child.on('error', (error) => reject(new Error(
    `Could not ask for administrator rights: ${error.message}`
  )));

  child.on('close', (code) => {
    const result = readResult(resultFile);

    if (result && result.ok === false) {
      reject(new Error(result.error || 'The elevated hosts update failed.'));
      return;
    }
    if (result && result.ok === true) {
      resolve(result);
      return;
    }

    // No result file: the helper never ran.
    const detail = `${stdout}\n${stderr}`.trim();
    if (CANCELLED.test(detail) || code === 1223) {
      reject(new Error('Administrator access was declined, so the hostname was not mapped.'));
      return;
    }
    reject(new Error(
      detail
        ? `Could not update the hosts file: ${detail.split('\n')[0]}`
        : 'Administrator access was not granted, so the hosts file was unchanged.'
    ));
  });
});

const readResult = (file) => {
  try {
    const text = fs.readFileSync(file, 'utf8');
    fs.unlinkSync(file);
    return JSON.parse(text);
  } catch {
    return null;
  }
};

module.exports = { canWriteFile, runElevated, buildWindowsCommand, winArg, HELPER };
