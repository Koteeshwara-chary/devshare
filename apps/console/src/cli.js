#!/usr/bin/env node
'use strict';

const { execFile } = require('child_process');
const { createConsoleServer } = require('./server');
const { DevShareAgent, createSession, normaliseGateway } = require('@devshare/agent');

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

const REGISTER_TIMEOUT_MS = 20000;

/**
 * Publish this console through the gateway, using DevShare on itself.
 *
 * The console is an ordinary local web server, and tunnelling local web
 * servers is the whole product - so rather than the gateway growing a second
 * way to reach your machine, the console just shares itself. The gateway then
 * serves this console's own page, with its own working buttons, at a public
 * URL. No per-share command: start the console once and drive it from there.
 *
 * Returns null (and leaves the console purely local) if the gateway cannot be
 * reached, which must never be fatal - the local page still works.
 */
const publishConsole = async (consoleApp, gateway) => {
  const target = normaliseGateway(gateway);
  const localUrl = `http://127.0.0.1:${consoleApp.port}`;

  const session = await createSession(target.httpUrl, localUrl);

  const agent = new DevShareAgent({
    gatewayUrl: target.wsUrl,
    sessionId: session.sessionId,
    shareKey: session.shareKey,
    localUrl
  });

  await new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`No answer from ${target.httpUrl} within 20s`)),
      REGISTER_TIMEOUT_MS
    );
    const settle = (error) => {
      clearTimeout(timer);
      agent.removeListener('registered', onOk);
      agent.removeListener('fatal', onFail);
      agent.removeListener('rejected', onFail);
      if (error) reject(error instanceof Error ? error : new Error(String(error)));
      else resolve();
    };
    const onOk = () => settle(null);
    const onFail = (reason) => settle(reason);

    agent.once('registered', onOk);
    agent.once('fatal', onFail);
    agent.once('rejected', onFail);
    agent.connect();
  });

  // Its own page is now served from the gateway, so that origin is ours.
  const origin = new URL(session.receiverUrl).origin;
  consoleApp.publicOrigin = origin;
  consoleApp.publicUrl =
    `${session.receiverUrl}?token=${encodeURIComponent(consoleApp.token)}`;

  return { agent, session };
};

const start = async ({ port, gateway, open = true, remote = true }) => {
  const consoleApp = createConsoleServer({ port, gateway });

  await new Promise((resolve, reject) => {
    const onError = (error) => {
      reject(error.code === 'EADDRINUSE'
        ? new Error(`Port ${port} is in use. Pass --console-port to pick another.`)
        : error);
    };
    consoleApp.server.once('error', onError);
    // 127.0.0.1 only: the gateway tunnel is the only way in from outside.
    consoleApp.server.listen(port, '127.0.0.1', () => {
      consoleApp.server.removeListener('error', onError);
      resolve();
    });
  });

  let published = null;
  let publishError = null;
  if (remote) {
    try {
      published = await publishConsole(consoleApp, gateway);
    } catch (error) {
      publishError = error;
    }
  }

  const lines = ['', '  DevShare Console', ''];

  if (published) {
    lines.push(
      '  On the internet (this is your control panel, keep the URL private):',
      `  ${consoleApp.publicUrl}`,
      '',
      '  On this machine:',
      `  ${consoleApp.url}`,
      '',
      '  Anyone who has that first URL can start shares on this machine,',
      '  so treat it like a password. Ctrl+C takes it offline.'
    );
  } else {
    lines.push(`  Open  ${consoleApp.url}`);
    if (publishError) {
      lines.push(
        '',
        `  Not published to ${gateway}: ${publishError.message}`,
        '  The console still works locally; start the gateway and restart',
        '  this to get a public URL.'
      );
    }
  }

  lines.push(
    '',
    '  Share a local server or receive someone else’s from that page.',
    '  Press Ctrl+C to stop everything it started.',
    ''
  );
  console.log(lines.join('\n'));

  if (open) openBrowser(consoleApp.publicUrl || consoleApp.url);

  let stopping = false;
  const shutdown = async () => {
    if (stopping) return;
    stopping = true;
    console.log('\n[Console] Stopping and cleaning up');
    if (published) {
      try { published.agent.stop(); } catch { /* already gone */ }
    }
    await consoleApp.shutdown();
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  return consoleApp;
};

module.exports = { start, openBrowser, publishConsole };
