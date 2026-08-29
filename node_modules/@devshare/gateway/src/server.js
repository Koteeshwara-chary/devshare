const http = require('http');

const {
  getSession
} = require('./sessions');

const {
  attachTunnelServer
} = require('./tunnel');

const PORT = 8080;

const server = http.createServer((req, res) => {
  const host = req.headers.host || '';

  /*
   * Example:
   *
   * abc123.devshare.local:8080
   *
   * We extract:
   *
   * abc123
   */

  const hostname = host.split(':')[0];
  const sessionId = hostname.split('.')[0];

  const session = getSession(sessionId);

  if (!session) {
    res.writeHead(404);
    res.end('DevShare session not found');
    return;
  }

  console.log(
    `[HTTP] ${req.method} ${req.url} → ${sessionId}`
  );

  const chunks = [];

  req.on('data', chunk => {
    chunks.push(chunk);
  });

  req.on('end', () => {
    const body = Buffer.concat(chunks);

    const requestId =
      `${Date.now()}-${Math.random()}`;

    session.pendingRequests.set(
      requestId,
      res
    );

    session.socket.send(
      JSON.stringify({
        type: 'http_request',
        requestId,
        method: req.method,
        path: req.url,
        headers: req.headers,
        body: body.toString('base64')
      })
    );
  });
});

attachTunnelServer(server);

server.listen(PORT, () => {
  console.log(
    `[Gateway] Listening on http://localhost:${PORT}`
  );
});