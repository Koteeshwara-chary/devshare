'use strict';

/**
 * DevShare tunnel wire protocol.
 *
 * Every frame is a JSON object with a `type`. Binary payloads (HTTP bodies,
 * WebSocket frames) travel base64-encoded in `data` / `body`.
 */

// Agent -> Gateway
const AGENT = {
  REGISTER: 'register',
  HTTP_HEAD: 'http_head',
  HTTP_CHUNK: 'http_chunk',
  HTTP_END: 'http_end',
  HTTP_ERROR: 'http_error',
  WS_OPEN: 'ws_open',
  WS_DATA: 'ws_data',
  WS_CLOSE: 'ws_close'
};

// Gateway -> Agent
const GATEWAY = {
  REGISTERED: 'registered',
  REJECTED: 'rejected',
  HTTP_REQUEST: 'http_request',
  HTTP_ABORT: 'http_abort',
  WS_CONNECT: 'ws_connect',
  WS_DATA: 'ws_data',
  WS_CLOSE: 'ws_close'
};

const PROTOCOL_VERSION = 2;

const encodeMessage = (type, payload = {}) => {
  if (typeof type !== 'string' || !type) {
    throw new TypeError('Message type is required');
  }
  return JSON.stringify({ type, ...payload });
};

const decodeMessage = (data) => {
  let message;

  try {
    message = JSON.parse(data.toString());
  } catch {
    throw new Error('Message must be valid JSON');
  }

  if (!message || typeof message !== 'object' ||
      typeof message.type !== 'string' || !message.type) {
    throw new Error('Message type is required');
  }

  return message;
};

module.exports = {
  AGENT,
  GATEWAY,
  PROTOCOL_VERSION,
  encodeMessage,
  decodeMessage
};
