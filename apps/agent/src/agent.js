'use strict';

const http = require('http');
const https = require('https');
const { EventEmitter } = require('events');
const WebSocket = require('ws');

const {
  AGENT,
  GATEWAY,
  encodeMessage,
  decodeMessage
} = require('@devshare/protocol');

const RECONNECT_BASE_MS = 1000;
const RECONNECT_MAX_MS = 30 * 1000;

/**
 * Runs on the sharer's machine. Holds one outbound WebSocket to the gateway
 * and replays whatever the gateway sends against the local dev server.
 *
 * Returns an EventEmitter with connect() and stop(). Events: connecting,
 * registered, rejected, request, local-error, socket-error, disconnected,
 * reconnecting, fatal.
 */
function createAgent({ gatewayUrl, sessionId, shareKey, localUrl: local }) {
  const agent = new EventEmitter();
  const tunnelUrl = String(gatewayUrl).replace(/\/+$/, '');
  const localUrl = new URL(local);
  const transport = localUrl.protocol === 'https:' ? https : http;
  // Default port must follow the scheme, not always be 80.
  const localPort = localUrl.port
    ? Number(localUrl.port)
    : (localUrl.protocol === 'https:' ? 443 : 80);

  let socket = null;
  let stopped = false;
  let attempts = 0;
  let retryTimer = null;
  /** @type {Map<string, import('http').ClientRequest>} */
  const inFlight = new Map();
  /** @type {Map<string, WebSocket>} */
  const localSockets = new Map();

  function connect() {
    if (stopped) return;

    const url = `${tunnelUrl}/tunnel`;
    agent.emit('connecting', url);

    socket = new WebSocket(url);

    socket.on('open', () => {
      attempts = 0;
      socket.send(encodeMessage(AGENT.REGISTER, {
        sessionId,
        shareKey,
        localUrl: localUrl.toString()
      }));
    });

    socket.on('message', (data) => {
      let message;
      try {
        message = decodeMessage(data);
      } catch {
        return;
      }
      handleMessage(message);
    });

    socket.on('close', (code, reason) => {
      cleanupAll();
      agent.emit('disconnected', code, reason ? reason.toString() : '');
      // 1008 means the gateway rejected the credentials; retrying is futile.
      if (code === 1008) {
        stopped = true;
        agent.emit('fatal', 'Gateway rejected this session. Generate a new share key.');
        return;
      }
      scheduleReconnect();
    });

    socket.on('error', (error) => {
      agent.emit('socket-error', error);
    });
  }

  function scheduleReconnect() {
    if (stopped) return;
    const delay = Math.min(
      RECONNECT_BASE_MS * 2 ** attempts,
      RECONNECT_MAX_MS
    );
    attempts += 1;
    agent.emit('reconnecting', delay);
    retryTimer = setTimeout(() => connect(), delay);
    if (typeof retryTimer.unref === 'function') retryTimer.unref();
  }

  function stop() {
    stopped = true;
    clearTimeout(retryTimer);
    cleanupAll();
    if (socket) {
      try { socket.close(1000, 'Agent stopped'); } catch { /* noop */ }
    }
  }

  function cleanupAll() {
    for (const request of inFlight.values()) request.destroy();
    inFlight.clear();
    for (const ws of localSockets.values()) {
      try { ws.close(); } catch { /* noop */ }
    }
    localSockets.clear();
  }

  function send(type, payload) {
    if (!socket || socket.readyState !== WebSocket.OPEN) return;
    socket.send(encodeMessage(type, payload));
  }

  function handleMessage(message) {
    switch (message.type) {
      case GATEWAY.REGISTERED:
        agent.emit('registered', message.sessionId);
        return;
      case GATEWAY.REJECTED:
        agent.emit('rejected', message.reason);
        return;
      case GATEWAY.HTTP_REQUEST:
        handleHttpRequest(message);
        return;
      case GATEWAY.HTTP_ABORT: {
        const request = inFlight.get(message.requestId);
        if (request) {
          request.destroy();
          inFlight.delete(message.requestId);
        }
        return;
      }
      case GATEWAY.WS_CONNECT:
        handleWsConnect(message);
        return;
      case GATEWAY.WS_DATA: {
        const ws = localSockets.get(message.socketId);
        if (!ws || ws.readyState !== WebSocket.OPEN) return;
        ws.send(Buffer.from(message.data || '', 'base64'), {
          binary: Boolean(message.binary)
        });
        return;
      }
      case GATEWAY.WS_CLOSE: {
        const ws = localSockets.get(message.socketId);
        if (!ws) return;
        localSockets.delete(message.socketId);
        try { ws.close(message.code || 1000); } catch { /* noop */ }
        return;
      }
      default:
        // Ignore unknown frames so a newer gateway stays compatible.
    }
  }

  function handleHttpRequest(message) {
    agent.emit('request', message.method, message.path);

    const body = Buffer.from(message.body || '', 'base64');
    const headers = { ...message.headers, host: localUrl.host };

    // We buffered the body, so any inherited framing header is now wrong.
    delete headers['transfer-encoding'];
    delete headers['content-length'];
    if (body.length > 0) headers['content-length'] = String(body.length);

    const request = transport.request(
      {
        hostname: localUrl.hostname,
        port: localPort,
        path: message.path,
        method: message.method,
        headers
      },
      (response) => {
        // Stream the response back instead of buffering it, so SSE,
        // long polls and large downloads work.
        send(AGENT.HTTP_HEAD, {
          requestId: message.requestId,
          status: response.statusCode,
          headers: response.headers
        });

        response.on('data', (chunk) => {
          send(AGENT.HTTP_CHUNK, {
            requestId: message.requestId,
            data: chunk.toString('base64')
          });
        });

        response.on('end', () => {
          inFlight.delete(message.requestId);
          send(AGENT.HTTP_END, { requestId: message.requestId });
        });

        response.on('error', () => {
          inFlight.delete(message.requestId);
          send(AGENT.HTTP_END, { requestId: message.requestId });
        });
      }
    );

    inFlight.set(message.requestId, request);

    request.on('error', (error) => {
      inFlight.delete(message.requestId);
      agent.emit('local-error', error);
      send(AGENT.HTTP_ERROR, {
        requestId: message.requestId,
        message: `cannot reach ${localUrl.origin} (${error.code || error.message})`
      });
    });

    if (body.length > 0) request.write(body);
    request.end();
  }

  function handleWsConnect(message) {
    const target = new URL(message.path || '/', localUrl);
    target.protocol = localUrl.protocol === 'https:' ? 'wss:' : 'ws:';

    const headers = { ...message.headers };
    // `ws` sets its own handshake headers; passing these through breaks it.
    for (const name of [
      'host', 'connection', 'upgrade', 'sec-websocket-key',
      'sec-websocket-version', 'sec-websocket-extensions'
    ]) {
      delete headers[name];
    }

    const protocols = message.headers && message.headers['sec-websocket-protocol'];
    delete headers['sec-websocket-protocol'];

    let local;
    try {
      local = new WebSocket(
        target.toString(),
        protocols ? String(protocols).split(',').map((p) => p.trim()) : undefined,
        { headers, origin: localUrl.origin }
      );
    } catch (error) {
      send(AGENT.WS_CLOSE, {
        socketId: message.socketId,
        code: 1011,
        reason: error.message
      });
      return;
    }

    localSockets.set(message.socketId, local);

    local.on('open', () => {
      send(AGENT.WS_OPEN, { socketId: message.socketId });
    });

    local.on('message', (data, isBinary) => {
      send(AGENT.WS_DATA, {
        socketId: message.socketId,
        data: Buffer.from(data).toString('base64'),
        binary: isBinary
      });
    });

    local.on('close', (code, reason) => {
      localSockets.delete(message.socketId);
      send(AGENT.WS_CLOSE, {
        socketId: message.socketId,
        code,
        reason: reason ? reason.toString() : ''
      });
    });

    local.on('error', () => {
      localSockets.delete(message.socketId);
      send(AGENT.WS_CLOSE, {
        socketId: message.socketId,
        code: 1011,
        reason: 'local websocket error'
      });
    });
  }

  return Object.assign(agent, { connect, stop });
}

module.exports = createAgent;
