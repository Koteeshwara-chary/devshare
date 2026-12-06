const WebSocket = require('ws');

const {
  decodeMessage
} = require('@devshare/protocol');

const {
  createSession,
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
        if (message.type !== 'register' || !message.sessionId) {
          socket.close(1008, 'Session registration required');
          return;
        }

        session = createSession(
          message.sessionId,
          socket
        );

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
