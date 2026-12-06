const WebSocket = require('ws');
const crypto = require('crypto');

const {
  decodeMessage
} = require('@devshare/protocol');

const {
  attachSocket,
  getSession,
  removeSession
} = require('./sessions');

const attachTunnelServer = (server) => {
  const tunnelServer = new WebSocket.Server({
    server,
    path: '/tunnel'
  });

  tunnelServer.on('connection', socket => {
    let session;

    socket.on('message', data => {
      let message;

      try {
        message = decodeMessage(data);
      } catch (error) {
        socket.close(1003, 'Invalid tunnel message');
        return;
      }

      if (!session) {
        if (message.type !== 'register' ||
            !message.sessionId || !message.shareKey) {
          socket.close(1008, 'Session registration required');
          return;
        }

        const candidate = getSession(message.sessionId);
        const keyHash = crypto.createHash('sha256')
          .update(message.shareKey)
          .digest('hex');

        if (!candidate || candidate.shareKeyHash !== keyHash) {
          socket.close(1008, 'Invalid share key');
          return;
        }

        if (candidate.socket && candidate.socket !== socket) {
          candidate.socket.close(1000, 'Replaced by a new agent connection');
        }

        session = attachSocket(candidate, socket);
        session.localUrl = message.localUrl || session.localUrl;

        console.log(
          `[Tunnel] Session registered: ${session.id}`
        );
        return;
      }

      if (message.type !== 'http_response') {
        return;
      }

      const response = session.pendingRequests.get(
        message.requestId
      );

      if (!response || response.writableEnded) {
        return;
      }

      session.pendingRequests.delete(message.requestId);

      const body = Buffer.from(
        message.body || '',
        'base64'
      );

      response.writeHead(
        Number(message.status) || 502,
        message.headers || {}
      );
      response.end(body);
    });

    socket.on('close', () => {
      if (!session) {
        return;
      }

      if (session.socket !== socket) {
        return;
      }

      for (const response of session.pendingRequests.values()) {
        if (!response.writableEnded) {
          response.writeHead(502, {
            'content-type': 'text/plain'
          });
          response.end('DevShare agent disconnected');
        }
      }

      removeSession(session.id);

      console.log(
        `[Tunnel] Session removed: ${session.id}`
      );
    });
  });

  return tunnelServer;
};

module.exports = {
  attachTunnelServer
};
