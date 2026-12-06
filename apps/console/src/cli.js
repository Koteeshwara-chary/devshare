#!/usr/bin/env node
'use strict';

const { execFile } = require('child_process');
const { createConsoleServer } = require('./server');

const openBrowser = (url) => {
  const openers = {
    win32: ['cmd', ['/c', 'start', '', url]],
    darwin: ['open', [url]],
    linux: ['xdg-open', [url]]
  };
  const opener = openers[process.platform];
  if (!opener) return;
  execFile(opener[0], opener[1], () => { /* best effort */ });
};

const start = async ({ port, gateway, open = true }) => {
  const consoleApp = createConsoleServer({ port, gateway });

  await new Promise((resolve, reject) => {
    const onError = (error) => {
      reject(error.code === 'EADDRINUSE'
        ? new Error(`Port ${port} is in use. Pass --console-port to pick another.`)
        : error);
    };
    consoleApp.server.once('error', onError);
    // 127.0.0.1 only: never expose local control to the network.
    consoleApp.server.listen(port, '127.0.0.1', () => {
      consoleApp.server.removeListener('error', onError);
      resolve();
    });
  });

  console.log([
    '',
    '  DevShare Console',
    '',
    `  Open  ${consoleApp.url}`,
    '',
    '  Share a local server or receive someone else’s from that page.',
    '  Press Ctrl+C to stop everything it started.',
    ''
  ].join('\n'));

  if (open) openBrowser(consoleApp.url);

  let stopping = false;
  const shutdown = async () => {
    if (stopping) return;
    stopping = true;
    console.log('\n[Console] Stopping and cleaning up');
    await consoleApp.shutdown();
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  return consoleApp;
};

module.exports = { start, openBrowser };
