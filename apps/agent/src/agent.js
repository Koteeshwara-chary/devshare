const http = require('http');
const https = require('https');
const WebSocket = require('ws');

const {
  encodeMessage,
  decodeMessage
} = require('@devshare/protocol');

class DevShareAgent {
  constructor({
    gatewayUrl,
    sessionId,
    shareKey,
    localUrl
  }) {
    this.gatewayUrl = gatewayUrl;
    this.sessionId = sessionId;
    this.shareKey = shareKey;
    this.localUrl = new URL(localUrl);
  }

  connect() {
    const url = `${this.gatewayUrl}/tunnel`;

    console.log(
      `[Agent] Connecting to ${url}`
    );

    this.socket = new WebSocket(url);

    this.socket.on('open', () => {
      console.log('[Agent] Connected');

      this.socket.send(
        encodeMessage('register', {
          sessionId: this.sessionId,
          shareKey: this.shareKey,
          localUrl: this.localUrl.toString()
        })
      );
    });

    this.socket.on('message', data => {
      const message = decodeMessage(data);

      if (message.type === 'http_request') {
        this.handleHttpRequest(message);
      }
    });

    this.socket.on('close', () => {
      console.log('[Agent] Tunnel closed');
    });

    this.socket.on('error', error => {
      console.error(
        '[Agent] WebSocket error:',
        error.message
      );
    });
  }

  handleHttpRequest(message) {
    console.log(
      `[Agent] ${message.method} ${message.path}`
    );

    const body = Buffer.from(
      message.body || '',
      'base64'
    );

    const requestClient = this.localUrl.protocol === 'https:' ? https : http;
    const request = requestClient.request(
      {
        hostname: this.localUrl.hostname,
        port: this.localUrl.port || 80,
        path: message.path,
        method: message.method,
        headers: {
          ...message.headers,
          host: this.localUrl.host
        }
      },
      response => {
        const chunks = [];

        response.on('data', chunk => {
          chunks.push(chunk);
        });

        response.on('end', () => {
          const responseBody =
            Buffer.concat(chunks);

          this.socket.send(
            encodeMessage('http_response', {
              requestId: message.requestId,
              status: response.statusCode,
              headers: response.headers,
              body: responseBody.toString('base64')
            })
          );
        });
      }
    );

    request.on('error', error => {
      console.error(
        '[Agent] Local server error:',
        error.message
      );

      this.socket.send(
        encodeMessage('http_response', {
          requestId: message.requestId,
          status: 502,
          headers: {
            'content-type': 'text/plain'
          },
          body: Buffer.from(
            'Unable to connect to local development server'
          ).toString('base64')
        })
      );
    });

    if (body.length > 0) {
      request.write(body);
    }

    request.end();
  }
}

module.exports = DevShareAgent;
