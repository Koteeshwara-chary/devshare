'use strict';

const http = require('http');
const https = require('https');
const { URL } = require('url');

/**
 * Ask the gateway for a fresh share session.
 *
 * This is what lets `devshare 3000` be a single command: the agent creates
 * the session itself instead of the developer copying a session id and a
 * share key out of a browser.
 */
const createSession = (gatewayHttpUrl, localUrl) =>
  new Promise((resolve, reject) => {
    const endpoint = new URL('/__devshare/api/sessions', gatewayHttpUrl);
    const payload = JSON.stringify({ localUrl });
    const transport = endpoint.protocol === 'https:' ? https : http;

    const request = transport.request(
      endpoint,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'content-length': Buffer.byteLength(payload)
        },
        timeout: 15000
      },
      (response) => {
        const chunks = [];
        response.on('data', (chunk) => chunks.push(chunk));
        response.on('end', () => {
          const text = Buffer.concat(chunks).toString();
          let body = {};
          try {
            body = JSON.parse(text);
          } catch {
            reject(new Error(
              `Gateway returned ${response.statusCode} but not JSON. ` +
              'Is that URL really a DevShare gateway?'
            ));
            return;
          }

          if (response.statusCode !== 201) {
            reject(new Error(body.error || `Gateway returned ${response.statusCode}`));
            return;
          }
          resolve(body);
        });
      }
    );

    request.on('timeout', () => {
      request.destroy(new Error(`Timed out reaching the gateway at ${endpoint.origin}`));
    });

    request.on('error', (error) => {
      reject(new Error(
        `Cannot reach the gateway at ${endpoint.origin} ` +
        `(${error.code || error.message}). Is it running?`
      ));
    });

    request.write(payload);
    request.end();
  });

/**
 * Accept the shorthands a developer actually types:
 *   3000, :3000, localhost:3000, http://localhost:3000
 */
const normaliseTarget = (input) => {
  const value = String(input).trim();

  if (/^\d+$/.test(value)) return `http://localhost:${value}`;
  if (/^:\d+$/.test(value)) return `http://localhost${value}`;

  // Reject another scheme outright. Prefixing "http://" onto "ftp://host"
  // would otherwise produce a URL that parses but means nothing.
  const scheme = /^([a-z][a-z0-9+.-]*):\/\//i.exec(value);
  if (scheme && !/^https?$/i.test(scheme[1])) {
    throw new Error(
      `Unsupported scheme "${scheme[1]}://" — the local target must be http:// or https://`
    );
  }

  if (!scheme) return `http://${value}`;
  return value;
};

/** Gateways may be given as http(s) or ws(s); we need both forms. */
/**
 * Accept the forms people actually type for a gateway and settle them into
 * one http(s) origin plus its ws(s) twin.
 *
 * A bare host - "devshare-gateway.onrender.com", the easiest thing to paste
 * out of an address bar - used to pass straight through, producing a
 * WebSocket URL with no scheme that failed far from the cause. Localhost
 * gets http, anything else https, because a public gateway on plain http
 * cannot serve a tunnel to an https page anyway.
 */
const normaliseGateway = (input) => {
  const value = String(input == null ? '' : input).trim().replace(/\/+$/, '');
  if (!value) throw new Error('Gateway address is required');

  let httpUrl = value.replace(/^ws(s?):\/\//i, 'http$1://');

  if (!/^https?:\/\//i.test(httpUrl)) {
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(httpUrl)) {
      throw new Error(`Gateway must be an http:// or https:// address, not "${value}"`);
    }
    const isLocal = /^(localhost|127\.0\.0\.1|\[::1\])(:|$)/i.test(httpUrl);
    httpUrl = `${isLocal ? 'http' : 'https'}://${httpUrl}`;
  }

  let parsed;
  try {
    parsed = new URL(httpUrl);
  } catch {
    throw new Error(`"${value}" is not a valid gateway address`);
  }
  if (!parsed.hostname) throw new Error(`"${value}" is not a valid gateway address`);

  httpUrl = parsed.origin;
  return { httpUrl, wsUrl: httpUrl.replace(/^http/i, 'ws') };
};

module.exports = { createSession, normaliseTarget, normaliseGateway };
