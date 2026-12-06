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
