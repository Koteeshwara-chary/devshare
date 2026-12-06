const crypto = require('crypto');
const sessions = new Map();

const hashKey = key =>
  crypto.createHash('sha256').update(key).digest('hex');

const createShareKey = () =>
  crypto.randomBytes(12).toString('base64url');

const createPendingSession = localUrl => {
  const id = crypto.randomBytes(6).toString('hex');
  const shareKey = createShareKey();
  const session = {
    id,
    socket: null,
    shareKeyHash: hashKey(shareKey),
    localUrl,
    pendingRequests: new Map(),
    createdAt: Date.now()
  };

  sessions.set(id, session);
  return { session, shareKey };
};

const attachSocket = (session, socket) => {
  session.socket = socket;
  return session;
};

const getSession = (id) => {
  return sessions.get(id);
};

const authenticateSession = (shareKey) => {
  const keyHash = hashKey(shareKey || '');
  return [...sessions.values()].find(session =>
    session.shareKeyHash === keyHash
  );
};

const removeSession = (id) => {
  sessions.delete(id);
};

module.exports = {
  createPendingSession,
  attachSocket,
  authenticateSession,
  getSession,
  removeSession
};
