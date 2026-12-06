'use strict';

const http = require('http');
const https = require('https');
const net = require('net');
const { EventEmitter } = require('events');
const { URL } = require('url');

/**
 * Runs on the RECEIVER's machine.
 *
 * Redeems a share key once, then serves the shared app from a local port so
 * the collaborator browses it at an origin they control — `localhost:3000`,
 * or any hostname they have mapped in their own hosts file.
 *
 * This is what makes the shared app behave like a local one: same-origin
 * relative URLs, cookies that actually stick, and no gateway path prefix.
 */
class DevShareReceiver extends EventEmitter {
  constructor({ gatewayUrl, shareKey, port, hostname, bindAll = false, tls = null }) {
    super();
    this.gateway = new URL(gatewayUrl);
    this.shareKey = shareKey;
    this.port = port;
    this.hostname = hostname || null;
    this.bindAll = bindAll;
    // { key, cert } serves the shared app over HTTPS locally, which real
    // apps need for service workers, WebCrypto and Secure cookies.
    this.tls = tls;
    this.cookie = null;
    this.server = null;
  }

  get transport() {
    return this.gateway.protocol === 'https:' ? https : http;
  }

  get gatewayPort() {
    if (this.gateway.port) return Number(this.gateway.port);
    return this.gateway.protocol === 'https:' ? 443 : 80;
  }

  /** Exchange the share key for the session cookie the gateway expects. */
  redeem() {
    return new Promise((resolve, reject) => {
      const target = new URL(
        `/s/${encodeURIComponent(this.shareKey)}`,
        this.gateway
      );

      const request = this.transport.request(
        target,
        { method: 'GET', timeout: 15000 },
        (response) => {
          response.resume(); // drain

          if (response.statusCode === 404) {
            reject(new Error('Invalid or expired share key.'));
            return;
          }

          const setCookie = response.headers['set-cookie'];
          if (!setCookie || setCookie.length === 0) {
            reject(new Error(
              `Gateway did not issue a share cookie (HTTP ${response.statusCode}). ` +
              'Is that URL a DevShare gateway?'
            ));
            return;
          }

          this.cookie = setCookie[0].split(';')[0];
          resolve(this.cookie);
        }
      );

      request.on('timeout', () =>
        request.destroy(new Error(`Timed out reaching ${this.gateway.origin}`)));
      request.on('error', (error) => reject(new Error(
        `Cannot reach the gateway at ${this.gateway.origin} ` +
        `(${error.code || error.message})`
      )));
      request.end();
    });
  }

  /** Headers for the hop to the gateway. */
  upstreamHeaders(req) {
    const headers = { ...req.headers };

    // The gateway routes by cookie, and must see its own Host.
    headers.host = this.gateway.host;
    headers.cookie = this.cookie;

    // We are the origin the browser thinks it is talking to.
    delete headers['accept-encoding'];
    return headers;
  }

  handleRequest(req, res) {
    const options = {
      protocol: this.gateway.protocol,
      hostname: this.gateway.hostname,
      port: this.gatewayPort,
      method: req.method,
      path: req.url,
      headers: this.upstreamHeaders(req)
    };

    const upstream = this.transport.request(options, (response) => {
      this.emit('request', req.method, req.url, response.statusCode);
      res.writeHead(response.statusCode, response.headers);
      response.pipe(res);
    });

    upstream.on('error', (error) => {
      this.emit('proxy-error', error);
      if (res.headersSent) { res.end(); return; }
      res.writeHead(502, { 'content-type': 'text/plain; charset=utf-8' });
      res.end(
        `DevShare: cannot reach the gateway (${error.code || error.message}).`
      );
    });

    req.pipe(upstream);
  }

  /**
   * Relay WebSocket upgrades by replaying the handshake upstream and then
   * piping raw sockets, so hot reload and app sockets pass through untouched.
   */
  handleUpgrade(req, socket, head) {
    const headers = this.upstreamHeaders(req);

    const upstream = this.transport.request({
      protocol: this.gateway.protocol,
      hostname: this.gateway.hostname,
      port: this.gatewayPort,
      method: req.method,
      path: req.url,
      headers
    });

    upstream.on('upgrade', (response, upstreamSocket, upstreamHead) => {
      const statusLine =
        `HTTP/1.1 ${response.statusCode} ${response.statusMessage}\r\n` +
        Object.entries(response.headers)
          .map(([name, value]) => `${name}: ${value}`)
          .join('\r\n') +
        '\r\n\r\n';

      socket.write(statusLine);
      if (upstreamHead && upstreamHead.length) socket.unshift(upstreamHead);

      socket.on('error', () => upstreamSocket.destroy());
      upstreamSocket.on('error', () => socket.destroy());

      upstreamSocket.pipe(socket);
      socket.pipe(upstreamSocket);

      this.emit('websocket', req.url);
    });

    upstream.on('response', () => socket.destroy());
    upstream.on('error', () => socket.destroy());

    if (head && head.length) upstream.write(head);
    upstream.end();
  }

  async start() {
    await this.redeem();

    this.server = this.tls
      ? https.createServer(
        { key: this.tls.key, cert: this.tls.cert },
        (req, res) => this.handleRequest(req, res)
      )
      : http.createServer((req, res) => this.handleRequest(req, res));
    this.server.on('upgrade', (req, socket, head) =>
      this.handleUpgrade(req, socket, head));

    const bindAddress = this.bindAll ? '0.0.0.0' : '127.0.0.1';

    await new Promise((resolve, reject) => {
      const onError = (error) => {
        if (error.code === 'EADDRINUSE') {
          reject(new Error(
            `Port ${this.port} is already in use on this machine. ` +
            'Stop whatever is using it, or pass a different --port.'
          ));
          return;
        }
        if (['EACCES', 'EPERM'].includes(error.code)) {
          reject(new Error(
            `Not allowed to listen on port ${this.port}. ` +
            'Ports below 1024 may need elevated rights.'
          ));
          return;
        }
        reject(error);
      };

      this.server.once('error', onError);
      this.server.listen(this.port, bindAddress, () => {
        this.server.removeListener('error', onError);
        resolve();
      });
    });

    return this.localUrl();
  }

  localUrl() {
    const scheme = this.tls ? 'https' : 'http';
    const host = this.hostname || 'localhost';
    const defaultPort = this.tls ? 443 : 80;
    const isDefaultPort = Number(this.port) === defaultPort;
    return `${scheme}://${host}${isDefaultPort ? '' : `:${this.port}`}`;
  }

  stop() {
    return new Promise((resolve) => {
      if (!this.server) { resolve(); return; }
      this.server.close(() => resolve());
      // Don't let lingering keep-alive sockets hold shutdown open.
      this.server.closeAllConnections?.();
    });
  }
}

/** Accept either a full share link or a bare key. */
const parseShareInput = (input, fallbackGateway) => {
  const value = String(input).trim();

  if (/^https?:\/\//i.test(value)) {
    const url = new URL(value);
    const match = url.pathname.match(/^\/s\/([^/]+)\/?$/);
    if (!match) {
      throw new Error(
        'That URL does not look like a share link. Expected .../s/<share-key>'
      );
    }
    return { gatewayUrl: url.origin, shareKey: decodeURIComponent(match[1]) };
  }

  if (!fallbackGateway) {
    throw new Error('A bare share key needs --gateway to say which gateway it belongs to.');
  }
  return { gatewayUrl: fallbackGateway, shareKey: value };
};

/** True when something already answers on this port. */
const isPortFree = (port, host = '127.0.0.1') => new Promise((resolve) => {
  const socket = net.connect({ port, host });
  const done = (free) => {
    socket.destroy();
    resolve(free);
  };
  socket.setTimeout(700);
  socket.on('connect', () => done(false));
  socket.on('timeout', () => done(true));
  socket.on('error', () => done(true));
});

module.exports = { DevShareReceiver, parseShareInput, isPortFree };
