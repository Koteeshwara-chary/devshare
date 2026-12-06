'use strict';

const assert = require('assert');
const test = require('node:test');

const {
  normaliseTarget,
  normaliseGateway,
  createSession
} = require('../apps/agent/src/provision');

test('normaliseTarget accepts the shorthands developers type', () => {
  assert.strictEqual(normaliseTarget('3000'), 'http://localhost:3000');
  assert.strictEqual(normaliseTarget(':5173'), 'http://localhost:5173');
  assert.strictEqual(normaliseTarget('localhost:8000'), 'http://localhost:8000');
  assert.strictEqual(normaliseTarget('127.0.0.1:3000'), 'http://127.0.0.1:3000');
  assert.strictEqual(normaliseTarget('http://localhost:3000'), 'http://localhost:3000');
  assert.strictEqual(normaliseTarget('https://local.dev'), 'https://local.dev');
});

test('normaliseGateway yields both http and ws forms', () => {
  assert.deepStrictEqual(normaliseGateway('http://localhost:8080'), {
    httpUrl: 'http://localhost:8080',
    wsUrl: 'ws://localhost:8080'
  });
  assert.deepStrictEqual(normaliseGateway('wss://devshare.example.com/'), {
    httpUrl: 'https://devshare.example.com',
    wsUrl: 'wss://devshare.example.com'
  });
  assert.deepStrictEqual(normaliseGateway('https://devshare.example.com'), {
    httpUrl: 'https://devshare.example.com',
    wsUrl: 'wss://devshare.example.com'
  });
});

test('createSession explains an unreachable gateway', async () => {
  await assert.rejects(
    () => createSession('http://127.0.0.1:9', 'http://localhost:3000'),
    /Cannot reach the gateway/
  );
});

test('normaliseTarget rejects a non-http scheme instead of mangling it', () => {
  // "ftp://localhost:21" must not become "http://ftp://localhost:21".
  assert.throws(() => normaliseTarget('ftp://localhost:21'), /Unsupported scheme/);
  assert.throws(() => normaliseTarget('file:///etc/passwd'), /Unsupported scheme/);
  assert.throws(() => normaliseTarget('ws://localhost:3000'), /Unsupported scheme/);
});

test('a gateway typed without a scheme still works', () => {
  // The easiest thing to paste out of an address bar.
  const bare = normaliseGateway('devshare-gateway.onrender.com');
  assert.strictEqual(bare.httpUrl, 'https://devshare-gateway.onrender.com');
  assert.strictEqual(bare.wsUrl, 'wss://devshare-gateway.onrender.com');

  // Localhost is the exception: nobody runs TLS on their own dev gateway.
  for (const host of ['localhost:8080', '127.0.0.1:8080']) {
    const local = normaliseGateway(host);
    assert.match(local.httpUrl, /^http:\/\//, `${host} must not be forced to https`);
    assert.match(local.wsUrl, /^ws:\/\//);
  }
});

test('gateway forms that mean the same thing normalise to one origin', () => {
  const expected = 'https://devshare-gateway.onrender.com';
  for (const form of [
    'https://devshare-gateway.onrender.com',
    'https://devshare-gateway.onrender.com/',
    'https://devshare-gateway.onrender.com///',
    '  https://devshare-gateway.onrender.com  ',
    'wss://devshare-gateway.onrender.com',
    'DevShare-Gateway.OnRender.com'
  ]) {
    assert.strictEqual(normaliseGateway(form).httpUrl, expected, `${form} should normalise`);
  }
});

test('a gateway that is not http(s) is refused, not silently used', () => {
  for (const bad of ['ftp://evil.example.com', 'file:///etc/passwd']) {
    assert.throws(() => normaliseGateway(bad), /http:\/\/ or https:\/\//, bad);
  }
  for (const empty of ['', '   ', null, undefined]) {
    assert.throws(() => normaliseGateway(empty), /required/);
  }
});
