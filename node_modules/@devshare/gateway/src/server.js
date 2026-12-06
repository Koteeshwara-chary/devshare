const http = require('http');
const { URL } = require('url');
const { createPendingSession, authenticateSession } = require('./sessions');
const { attachTunnelServer } = require('./tunnel');

const PORT = Number(process.env.PORT) || 8080;
const page = `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>DevShare</title><style>body{font:16px system-ui;max-width:850px;margin:40px auto;padding:0 20px;color:#172033}main{display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:20px}section{border:1px solid #dbe2ee;border-radius:12px;padding:22px}input,button{font:inherit;padding:10px;border-radius:7px;border:1px solid #b9c5d8;margin:5px 0;width:100%;box-sizing:border-box}button{background:#2764e8;color:white;border:0}.result{white-space:pre-wrap;background:#f3f6fa;padding:12px;margin-top:12px}</style><h1>DevShare</h1><p>Share a local development server with a collaborator.</p><main><section><h2>Share your server</h2><form id="share"><input id="localUrl" required value="http://localhost:3000"><button>Generate share key</button></form><div id="result"></div></section><section><h2>Open a shared server</h2><form id="receive"><input id="shareKey" required placeholder="Paste share key"><button>Connect</button></form></section></main><script>share.onsubmit=async e=>{e.preventDefault();const r=await fetch('/api/sessions',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({localUrl:localUrl.value})});const d=await r.json();result.className='result';result.textContent=r.ok?'Share key: '+d.shareKey+'\\n\\nRun the agent:\\n'+d.agentCommand:d.error};receive.onsubmit=e=>{e.preventDefault();location.href='/proxy/'+encodeURIComponent(shareKey.value)+'/'};</script>`;

const json = (res, status, body) => {
  const data = JSON.stringify(body);
  res.writeHead(status, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(data) });
  res.end(data);
};

const proxy = (req, res, key, path) => {
  const session = authenticateSession(key);
  if (!session) { res.writeHead(404); res.end('Invalid or expired share key'); return; }
  if (!session.socket || session.socket.readyState !== 1) { res.writeHead(503); res.end('Sharer is offline'); return; }
  const chunks = [];
  req.on('data', chunk => chunks.push(chunk));
  req.on('end', () => {
    const requestId = `${Date.now()}-${Math.random()}`;
    session.pendingRequests.set(requestId, res);
    const query = req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : '';
    session.socket.send(JSON.stringify({ type: 'http_request', requestId, method: req.method, path: `${path || '/'}${query}`, headers: req.headers, body: Buffer.concat(chunks).toString('base64') }));
  });
};

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  if (req.method === 'GET' && url.pathname === '/') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(page); return; }
  if (req.method === 'POST' && url.pathname === '/api/sessions') {
    const chunks = [];
    req.on('data', chunk => chunks.push(chunk));
    req.on('end', () => {
      try {
        const { localUrl } = JSON.parse(Buffer.concat(chunks).toString() || '{}');
        const parsed = new URL(localUrl);
        if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('Local URL must use http or https');
        const { session, shareKey } = createPendingSession(parsed.toString());
        json(res, 201, { sessionId: session.id, shareKey, agentCommand: `node apps/agent/src/cli.js ${parsed.toString()} ${session.id} ${shareKey}` });
      } catch (error) { json(res, 400, { error: error.message }); }
    });
    return;
  }
  if (url.pathname.startsWith('/proxy/')) {
    const parts = url.pathname.split('/');
    proxy(req, res, decodeURIComponent(parts[2] || ''), '/' + parts.slice(3).join('/'));
    return;
  }
  res.writeHead(404); res.end('Not found');
});

attachTunnelServer(server);
server.listen(PORT, () => console.log(`[Gateway] Listening on http://localhost:${PORT}`));
