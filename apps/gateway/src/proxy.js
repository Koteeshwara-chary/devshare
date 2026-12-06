'use strict';

const crypto = require('crypto');
const WebSocket = require('ws');
const { GATEWAY, encodeMessage } = require('@devshare/protocol');
const { findByShareKey } = require('./sessions');
const { HOP_BY_HOP } = require('./tunnel');

const COOKIE_NAME = 'devshare_key';

// Time to wait for the local server to start responding before giving up.
// Only covers time-to-first-byte, so streamed responses (SSE, long polls)
// are not cut off once they have begun.
const RESPONSE_TIMEOUT_MS = Number(process.env.PROXY_TIMEOUT_MS) || 45 * 1000;

const MAX_REQUEST_BYTES = Number(process.env.PROXY_MAX_BODY_BYTES) || 25 * 1024 * 1024;

const parseCookies = (header = '') => {
  const out = {};
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index === -1) continue;
    out[part.slice(0, index).trim()] = decodeURIComponent(part.slice(index + 1).trim());
  }
  return out;
};

const isSecureRequest = (req) =>
  (req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https' ||
  Boolean(req.socket.encrypted);

const buildSetCookie = (key, req) => {
  const attrs = [
    `${COOKIE_NAME}=${encodeURIComponent(key)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    'Max-Age=86400'
  ];
  // Secure is required for cross-site use over HTTPS and breaks plain-HTTP
  // local testing, so mirror the scheme the receiver actually used.
  if (isSecureRequest(req)) attrs.push('Secure');
  return attrs.join('; ');
};

const clearCookie = () =>
  `${COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;

/** Session attached to this receiver's browser, if any. */
const sessionForRequest = (req) => {
  const key = parseCookies(req.headers.cookie || '')[COOKIE_NAME];
  if (!key) return null;
  return findByShareKey(key) || null;
};

/** Strip the DevShare cookie so the shared app never sees it. */
const stripOwnCookie = (cookieHeader) => {
  if (!cookieHeader) return undefined;
  const kept = cookieHeader
    .split(';')
    .filter((part) => part.trim().split('=')[0].trim() !== COOKIE_NAME)
    .join(';')
    .trim();
  return kept || undefined;
};

const forwardHeaders = (req) => {
  const headers = {};
  for (const [name, value] of Object.entries(req.headers)) {
    if (HOP_BY_HOP.has(name.toLowerCase())) continue;
    headers[name] = value;
  }

  const cookie = stripOwnCookie(req.headers.cookie);
  if (cookie) headers.cookie = cookie;
  else delete headers.cookie;

  headers['x-forwarded-proto'] = isSecureRequest(req) ? 'https' : 'http';
  headers['x-forwarded-host'] = req.headers.host || '';
  headers['x-forwarded-for'] = req.socket.remoteAddress || '';
  return headers;
};

/** Proxy one receiver HTTP request down the tunnel to the sharer's server. */
const proxyRequest = (req, res, session) => {
  if (!session.socket || session.socket.readyState !== WebSocket.OPEN) {
    res.writeHead(503, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('DevShare: the sharer is offline. The link will work again when they reconnect.');
    return;
  }

  const chunks = [];
  let received = 0;
  let aborted = false;

  req.on('data', (chunk) => {
    received += chunk.length;
    if (received > MAX_REQUEST_BYTES) {
      aborted = true;
      res.writeHead(413, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('DevShare: request body too large');
      req.destroy();
      return;
    }
    chunks.push(chunk);
  });

  req.on('end', () => {
    if (aborted || res.writableEnded) return;

    const requestId = crypto.randomBytes(8).toString('hex');

    const timer = setTimeout(() => {
      session.pendingRequests.delete(requestId);
      if (session.socket && session.socket.readyState === WebSocket.OPEN) {
        session.socket.send(encodeMessage(GATEWAY.HTTP_ABORT, { requestId }));
      }
      if (res.writableEnded) return;
      if (res.headersSent) { res.end(); return; }
      res.writeHead(504, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('DevShare: the local server did not respond in time.');
    }, RESPONSE_TIMEOUT_MS);

    session.pendingRequests.set(requestId, { res, timer });
    session.requestCount += 1;

    // Receiver hung up (navigated away, cancelled a download).
    res.on('close', () => {
      if (!session.pendingRequests.has(requestId)) return;
      clearTimeout(timer);
      session.pendingRequests.delete(requestId);
      if (session.socket && session.socket.readyState === WebSocket.OPEN) {
        session.socket.send(encodeMessage(GATEWAY.HTTP_ABORT, { requestId }));
      }
    });

    session.socket.send(encodeMessage(GATEWAY.HTTP_REQUEST, {
      requestId,
      method: req.method,
      path: req.url || '/',
      headers: forwardHeaders(req),
      body: Buffer.concat(chunks).toString('base64')
    }));
  });

  req.on('error', () => { /* client vanished; res.on('close') cleans up */ });
};

/**
 * Relay a receiver WebSocket (hot reload, app sockets) through the tunnel.
 * Without this, dev servers like Vite/CRA spam connection errors and never
 * live-reload for the receiver.
 */
const createRelayServer = () => new WebSocket.Server({ noServer: true });

const relayUpgrade = (relayServer, req, socket, head, session) => {
  if (!session.socket || session.socket.readyState !== WebSocket.OPEN) {
    socket.destroy();
    return;
  }

  relayServer.handleUpgrade(req, socket, head, (ws) => {
    const socketId = crypto.randomBytes(8).toString('hex');
    const queue = [];
    let agentReady = false;

    ws.flushQueued = () => {
      agentReady = true;
      for (const frame of queue.splice(0)) {
        session.socket.send(frame);
      }
    };

    session.relaySockets.set(socketId, ws);

    session.socket.send(encodeMessage(GATEWAY.WS_CONNECT, {
      socketId,
      path: req.url || '/',
      headers: forwardHeaders(req)
    }));

    ws.on('message', (data, isBinary) => {
      const frame = encodeMessage(GATEWAY.WS_DATA, {
        socketId,
        data: Buffer.from(data).toString('base64'),
        binary: isBinary
      });
      if (!session.socket || session.socket.readyState !== WebSocket.OPEN) return;
      if (agentReady) session.socket.send(frame);
      else queue.push(frame);
    });

    ws.on('close', (code, reason) => {
      session.relaySockets.delete(socketId);
      if (!session.socket || session.socket.readyState !== WebSocket.OPEN) return;
      session.socket.send(encodeMessage(GATEWAY.WS_CLOSE, {
        socketId,
        code,
        reason: reason ? reason.toString() : ''
      }));
    });

    ws.on('error', () => { /* relay closes via 'close' */ });
  });
};

module.exports = {
  COOKIE_NAME,
  parseCookies,
  buildSetCookie,
  clearCookie,
  sessionForRequest,
  isSecureRequest,
  proxyRequest,
  createRelayServer,
  relayUpgrade,
  forwardHeaders,
  stripOwnCookie
};
