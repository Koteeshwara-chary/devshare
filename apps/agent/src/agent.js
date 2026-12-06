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
 */
class DevShareAgent extends EventEmitter {
  constructor({ gatewayUrl, sessionId, shareKey, localUrl }) {
    super();
    this.gatewayUrl = String(gatewayUrl).replace(/\/+$/, '');
    this.sessionId = sessionId;
    this.shareKey = shareKey;
    this.localUrl = new URL(localUrl);
    this.socket = null;
    this.stopped = false;
    this.attempts = 0;
    /** @type {Map<string, import('http').ClientRequest>} */
    this.inFlight = new Map();
    /** @type {Map<string, WebSocket>} */
    this.localSockets = new Map();
  }

  get transport() {
    return this.localUrl.protocol === 'https:' ? https : http;
  }

  /** Default port must follow the scheme, not always be 80. */
  get localPort() {
    if (this.localUrl.port) return Number(this.localUrl.port);
    return this.localUrl.protocol === 'https:' ? 443 : 80;
  }

  connect() {
    if (this.stopped) return;

    const url = `${this.gatewayUrl}/tunnel`;
    this.emit('connecting', url);

    this.socket = new WebSocket(url);

    this.socket.on('open', () => {
      this.attempts = 0;
      this.socket.send(encodeMessage(AGENT.REGISTER, {
        sessionId: this.sessionId,
        shareKey: this.shareKey,
        localUrl: this.localUrl.toString()
      }));
    });

    this.socket.on('message', (data) => {
      let message;
      try {
        message = decodeMessage(data);
      } catch {
        return;
      }
      this.handleMessage(message);
    });

    this.socket.on('close', (code, reason) => {
      this.cleanupAll();
      this.emit('disconnected', code, reason ? reason.toString() : '');
      // 1008 means the gateway rejected the credentials; retrying is futile.
      if (code === 1008) {
        this.stopped = true;
        this.emit('fatal', 'Gateway rejected this session. Generate a new share key.');
        return;
      }
      this.scheduleReconnect();
    });

    this.socket.on('error', (error) => {
      this.emit('socket-error', error);
    });
  }

  scheduleReconnect() {
    if (this.stopped) return;
    const delay = Math.min(
      RECONNECT_BASE_MS * 2 ** this.attempts,
      RECONNECT_MAX_MS
    );
    this.attempts += 1;
    this.emit('reconnecting', delay);
    this.retryTimer = setTimeout(() => this.connect(), delay);
    if (typeof this.retryTimer.unref === 'function') this.retryTimer.unref();
  }

  stop() {
    this.stopped = true;
    clearTimeout(this.retryTimer);
    this.cleanupAll();
    if (this.socket) {
      try { this.socket.close(1000, 'Agent stopped'); } catch { /* noop */ }
    }
  }

  cleanupAll() {
    for (const request of this.inFlight.values()) request.destroy();
    this.inFlight.clear();
    for (const ws of this.localSockets.values()) {
      try { ws.close(); } catch { /* noop */ }
    }
    this.localSockets.clear();
  }

  send(type, payload) {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) return;
    this.socket.send(encodeMessage(type, payload));
  }

  handleMessage(message) {
    switch (message.type) {
      case GATEWAY.REGISTERED:
        this.emit('registered', message.sessionId);
        return;
      case GATEWAY.REJECTED:
        this.emit('rejected', message.reason);
        return;
      case GATEWAY.HTTP_REQUEST:
        this.handleHttpRequest(message);
        return;
      case GATEWAY.HTTP_ABORT: {
        const request = this.inFlight.get(message.requestId);
        if (request) {
          request.destroy();
          this.inFlight.delete(message.requestId);
        }
        return;
      }
      case GATEWAY.WS_CONNECT:
        this.handleWsConnect(message);
        return;
      case GATEWAY.WS_DATA: {
        const ws = this.localSockets.get(message.socketId);
        if (!ws || ws.readyState !== WebSocket.OPEN) return;
        ws.send(Buffer.from(message.data || '', 'base64'), {
          binary: Boolean(message.binary)
        });
        return;
      }
      case GATEWAY.WS_CLOSE: {
        const ws = this.localSockets.get(message.socketId);
        if (!ws) return;
        this.localSockets.delete(message.socketId);
        try { ws.close(message.code || 1000); } catch { /* noop */ }
        return;
      }
      default:
        // Ignore unknown frames so a newer gateway stays compatible.
    }
  }

  handleHttpRequest(message) {
    this.emit('request', message.method, message.path);

    const body = Buffer.from(message.body || '', 'base64');
    const headers = { ...message.headers, host: this.localUrl.host };

    // We buffered the body, so any inherited framing header is now wrong.
    delete headers['transfer-encoding'];
    delete headers['content-length'];
    if (body.length > 0) headers['content-length'] = String(body.length);

    const request = this.transport.request(
      {
        hostname: this.localUrl.hostname,
        port: this.localPort,
        path: message.path,
        method: message.method,
        headers
      },
      (response) => {
        // Stream the response back instead of buffering it, so SSE,
        // long polls and large downloads work.
        this.send(AGENT.HTTP_HEAD, {
          requestId: message.requestId,
          status: response.statusCode,
          headers: response.headers
        });

        response.on('data', (chunk) => {
          this.send(AGENT.HTTP_CHUNK, {
            requestId: message.requestId,
            data: chunk.toString('base64')
          });
        });

        response.on('end', () => {
          this.inFlight.delete(message.requestId);
          this.send(AGENT.HTTP_END, { requestId: message.requestId });
        });

        response.on('error', () => {
          this.inFlight.delete(message.requestId);
          this.send(AGENT.HTTP_END, { requestId: message.requestId });
        });
      }
    );

    this.inFlight.set(message.requestId, request);

    request.on('error', (error) => {
      this.inFlight.delete(message.requestId);
      this.emit('local-error', error);
      this.send(AGENT.HTTP_ERROR, {
        requestId: message.requestId,
        message: `cannot reach ${this.localUrl.origin} (${error.code || error.message})`
      });
    });

    if (body.length > 0) request.write(body);
    request.end();
  }

  handleWsConnect(message) {
    const target = new URL(message.path || '/', this.localUrl);
    target.protocol = this.localUrl.protocol === 'https:' ? 'wss:' : 'ws:';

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
        { headers, origin: this.localUrl.origin }
      );
    } catch (error) {
      this.send(AGENT.WS_CLOSE, {
        socketId: message.socketId,
        code: 1011,
        reason: error.message
      });
      return;
    }

    this.localSockets.set(message.socketId, local);

    local.on('open', () => {
      this.send(AGENT.WS_OPEN, { socketId: message.socketId });
    });

    local.on('message', (data, isBinary) => {
      this.send(AGENT.WS_DATA, {
        socketId: message.socketId,
        data: Buffer.from(data).toString('base64'),
        binary: isBinary
      });
    });

    local.on('close', (code, reason) => {
      this.localSockets.delete(message.socketId);
      this.send(AGENT.WS_CLOSE, {
        socketId: message.socketId,
        code,
        reason: reason ? reason.toString() : ''
      });
    });

    local.on('error', () => {
      this.localSockets.delete(message.socketId);
      this.send(AGENT.WS_CLOSE, {
        socketId: message.socketId,
        code: 1011,
        reason: 'local websocket error'
      });
    });
  }
}

module.exports = DevShareAgent;
