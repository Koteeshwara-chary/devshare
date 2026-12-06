const sessions = new Map();

const createSession = (id, socket) => {
  const session = {
    id,
    socket,
    pendingRequests: new Map(),
    createdAt: Date.now()
  };

  sessions.set(id, session);

  return session;
};

const getSession = (id) => {
  return sessions.get(id);
};

const removeSession = (id) => {
  sessions.delete(id);
};

module.exports = {
  createSession,
  getSession,
  removeSession
};
