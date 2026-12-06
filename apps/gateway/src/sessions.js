'use strict';

const crypto = require('crypto');

// How long a session survives after the agent goes offline. The share key
// stays valid for this whole window so the agent can reconnect (laptop
// sleep, Wi-Fi blip, `npm run agent` restart) without the sharer having to
// mint a new key and re-send it to the receiver.
const OFFLINE_GRACE_MS = Number(process.env.SESSION_OFFLINE_GRACE_MS) || 30 * 60 * 1000;

// How long a session that never saw an agent at all sticks around.
const PENDING_TTL_MS = Number(process.env.SESSION_PENDING_TTL_MS) || 15 * 60 * 1000;

const SWEEP_INTERVAL_MS = 30 * 1000;

/** @type {Map<string, object>} */
const sessions = new Map();
/** @type {Map<string, string>} shareKeyHash -> sessionId */
const keyIndex = new Map();

const hashKey = (key) =>
  crypto.createHash('sha256').update(String(key)).digest('hex');

const createShareKey = () => crypto.randomBytes(12).toString('base64url');

const createSession = (localUrl) => {
  const id = crypto.randomBytes(8).toString('hex');
  const shareKey = createShareKey();
  const shareKeyHash = hashKey(shareKey);
  const now = Date.now();

  const session = {
    id,
    shareKeyHash,
    localUrl,
    socket: null,
    status: 'pending',
    createdAt: now,
    lastSeenAt: now,
    offlineSince: now,
    requestCount: 0,
    // requestId -> { res, timer }
    pendingRequests: new Map(),
    // socketId -> ws (receiver-side websockets being relayed)
    relaySockets: new Map()
  };

  sessions.set(id, session);
  keyIndex.set(shareKeyHash, id);

  return { session, shareKey };
};

const getSession = (id) => sessions.get(id);

/** Look a session up by its plaintext share key. O(1), no key material logged. */
const findByShareKey = (shareKey) => {
  if (!shareKey) return undefined;
  const id = keyIndex.get(hashKey(shareKey));
  return id ? sessions.get(id) : undefined;
};

/** Verify a share key against a specific session in constant time. */
const verifyShareKey = (session, shareKey) => {
  if (!session || !shareKey) return false;
  const a = Buffer.from(session.shareKeyHash, 'hex');
  const b = Buffer.from(hashKey(shareKey), 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
};

const attachSocket = (session, socket) => {
  session.socket = socket;
  session.status = 'online';
  session.lastSeenAt = Date.now();
  session.offlineSince = null;
  return session;
};

/**
 * The agent went away. Keep the session (and its share key) alive so the
 * agent can come back; just fail anything in flight.
 */
const detachSocket = (session, reason = 'Sharer disconnected') => {
  if (!session) return;

  session.socket = null;
  session.status = 'offline';
  session.offlineSince = Date.now();

  for (const [requestId, pending] of session.pendingRequests) {
    clearTimeout(pending.timer);
    if (!pending.res.writableEnded) {
      if (pending.res.headersSent) {
        pending.res.end();
      } else {
        pending.res.writeHead(502, { 'content-type': 'text/plain' });
        pending.res.end(reason);
      }
    }
    session.pendingRequests.delete(requestId);
  }

  for (const ws of session.relaySockets.values()) {
    try { ws.close(1012, reason); } catch { /* already gone */ }
  }
  session.relaySockets.clear();
};

const removeSession = (id) => {
  const session = sessions.get(id);
  if (!session) return;

  detachSocket(session, 'Share ended');
  if (session.socket) {
    try { session.socket.close(1000, 'Share ended'); } catch { /* noop */ }
  }

  keyIndex.delete(session.shareKeyHash);
  sessions.delete(id);
};

/** Shape sent to the browser UI. Never includes the share key or its hash. */
const describe = (session) => ({
  sessionId: session.id,
  status: session.status,
  localUrl: session.localUrl,
  createdAt: session.createdAt,
  lastSeenAt: session.lastSeenAt,
  requestCount: session.requestCount,
  expiresInMs: expiresInMs(session)
});

const expiresInMs = (session) => {
  if (session.status === 'online') return null;
  const ttl = session.status === 'pending' ? PENDING_TTL_MS : OFFLINE_GRACE_MS;
  return Math.max(0, (session.offlineSince || session.createdAt) + ttl - Date.now());
};

const sweep = () => {
  for (const session of [...sessions.values()]) {
    if (session.status === 'online') continue;
    if (expiresInMs(session) === 0) {
      console.log(`[Sessions] Expired ${session.id} (${session.status})`);
      removeSession(session.id);
    }
  }
};

const timer = setInterval(sweep, SWEEP_INTERVAL_MS);
if (typeof timer.unref === 'function') timer.unref();

module.exports = {
  createSession,
  getSession,
  findByShareKey,
  verifyShareKey,
  attachSocket,
  detachSocket,
  removeSession,
  describe,
  sweep,
  OFFLINE_GRACE_MS,
  PENDING_TTL_MS
};
