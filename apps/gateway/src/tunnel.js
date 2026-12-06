'use strict';

const WebSocket = require('ws');
const { AGENT, GATEWAY, encodeMessage, decodeMessage } = require('@devshare/protocol');
const {
  getSession,
  verifyShareKey,
  attachSocket,
  detachSocket
} = require('./sessions');

// Headers that describe the agent<->gateway hop, not the payload. Forwarding
// them to the receiver corrupts the response framing.
const HOP_BY_HOP = new Set([
  'connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization',
  'te', 'trailer', 'transfer-encoding', 'upgrade'
]);

const sanitiseHeaders = (headers = {}) => {
  const out = {};
  for (const [name, value] of Object.entries(headers)) {
    if (!HOP_BY_HOP.has(name.toLowerCase())) out[name] = value;
  }
  return out;
};

const HEARTBEAT_MS = 30 * 1000;

const attachTunnelServer = (server) => {
  const tunnelServer = new WebSocket.Server({ noServer: true });

  tunnelServer.on('connection', (socket) => {
    let session = null;
    socket.isAlive = true;
    socket.on('pong', () => { socket.isAlive = true; });

    const fail = (code, reason) => {
      try { socket.close(code, reason); } catch { /* noop */ }
    };

    socket.on('message', (data) => {
      let message;
      try {
        message = decodeMessage(data);
      } catch {
        return fail(1003, 'Invalid tunnel message');
      }

      // --- registration handshake -------------------------------------
      if (!session) {
        if (message.type !== AGENT.REGISTER) {
          return fail(1008, 'Session registration required');
        }

        const candidate = getSession(message.sessionId);
        if (!candidate || !verifyShareKey(candidate, message.shareKey)) {
          socket.send(encodeMessage(GATEWAY.REJECTED, {
            reason: 'Unknown session or share key. Generate a new share key.'
          }));
          return fail(1008, 'Invalid share key');
        }

        // A second agent for the same session replaces the first.
        if (candidate.socket && candidate.socket !== socket) {
          try { candidate.socket.close(1000, 'Replaced by a new agent connection'); } catch { /* noop */ }
        }

        session = attachSocket(candidate, socket);
        if (message.localUrl) session.localUrl = message.localUrl;

        socket.send(encodeMessage(GATEWAY.REGISTERED, { sessionId: session.id }));
        console.log(`[Tunnel] Session online: ${session.id} -> ${session.localUrl}`);
        return;
      }

      session.lastSeenAt = Date.now();

      switch (message.type) {
        // --- streamed HTTP response from the local server -------------
        case AGENT.HTTP_HEAD: {
          const pending = session.pendingRequests.get(message.requestId);
          if (!pending || pending.res.writableEnded) return;
          if (pending.res.headersSent) return;
          // First byte arrived: stop the time-to-first-byte timer so a
          // long-lived stream (SSE, big download) is not aborted.
          clearTimeout(pending.timer);
          pending.timer = null;
          pending.res.writeHead(
            Number(message.status) || 502,
            sanitiseHeaders(message.headers)
          );
          return;
        }

        case AGENT.HTTP_CHUNK: {
          const pending = session.pendingRequests.get(message.requestId);
          if (!pending || pending.res.writableEnded) return;
          pending.res.write(Buffer.from(message.data || '', 'base64'));
          return;
        }

        case AGENT.HTTP_END: {
          const pending = session.pendingRequests.get(message.requestId);
          if (!pending) return;
          clearTimeout(pending.timer);
          session.pendingRequests.delete(message.requestId);
          if (!pending.res.writableEnded) pending.res.end();
          return;
        }

        case AGENT.HTTP_ERROR: {
          const pending = session.pendingRequests.get(message.requestId);
          if (!pending) return;
          clearTimeout(pending.timer);
          session.pendingRequests.delete(message.requestId);
          if (pending.res.writableEnded) return;
          if (pending.res.headersSent) { pending.res.end(); return; }
          pending.res.writeHead(502, { 'content-type': 'text/plain; charset=utf-8' });
          pending.res.end(`DevShare: ${message.message || 'local server error'}`);
          return;
        }

        // --- WebSocket relay (hot reload, app sockets) ----------------
        case AGENT.WS_OPEN: {
          const relay = session.relaySockets.get(message.socketId);
          if (relay && relay.flushQueued) relay.flushQueued();
          return;
        }

        case AGENT.WS_DATA: {
          const relay = session.relaySockets.get(message.socketId);
          if (!relay || relay.readyState !== WebSocket.OPEN) return;
          relay.send(
            Buffer.from(message.data || '', 'base64'),
            { binary: Boolean(message.binary) }
          );
          return;
        }

        case AGENT.WS_CLOSE: {
          const relay = session.relaySockets.get(message.socketId);
          if (!relay) return;
          session.relaySockets.delete(message.socketId);
          try { relay.close(message.code || 1000, message.reason || ''); } catch { /* noop */ }
          return;
        }

        default:
          // Unknown frame types are ignored so older agents keep working.
      }
    });

    socket.on('close', () => {
      // Only tear down if this socket is still the session's active agent.
      if (!session || session.socket !== socket) return;
      detachSocket(session, 'Sharer went offline');
      console.log(
        `[Tunnel] Session offline: ${session.id} ` +
        '(share key stays valid, agent can reconnect)'
      );
    });

    socket.on('error', (error) => {
      console.error('[Tunnel] Socket error:', error.message);
    });
  });

  // Drop agents that stop answering instead of pinning a session "online".
  const heartbeat = setInterval(() => {
    for (const socket of tunnelServer.clients) {
      if (socket.isAlive === false) { socket.terminate(); continue; }
      socket.isAlive = false;
      try { socket.ping(); } catch { /* noop */ }
    }
  }, HEARTBEAT_MS);
  if (typeof heartbeat.unref === 'function') heartbeat.unref();

  server.on('close', () => clearInterval(heartbeat));

  return tunnelServer;
};

module.exports = { attachTunnelServer, sanitiseHeaders, HOP_BY_HOP };
