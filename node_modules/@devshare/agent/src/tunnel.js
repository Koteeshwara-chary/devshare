const WebSocket = require('ws');

const {
  decodeMessage
} = require('@devshare/protocol');

const {
  createSession,
  removeSession
} = require('./sessions');

function attachTunnelServer(server) {
  const wss = new WebSocket.Server({
    server,
    path: '/tunnel'
  });

  wss.on('connection', socket => {
    console.log('[Tunnel] Agent connected');

    let session = null;

    socket.once('message', data => {
      let message;

      try {
        message = decodeMessage(data);
      } catch (error) {
        console.error('[Tunnel] Invalid message');
        socket.close();
        return;
      }

      if (message.type !== 'register') {
        console.error('[Tunnel] First message must be register');
        socket.close();
        return;
      }

      session = createSession(
        message.sessionId,
        socket
      );

      console.log(
        `[Tunnel] Session registered: ${session.id}`
      );
    });

    socket.on('close', () => {
      if (!session) {
        return;
      }

      console.log(
        `[Tunnel] Session disconnected: ${session.id}`
      );

      removeSession(session.id);
    });
  });

  return wss;
}

module.exports = {
  attachTunnelServer
};