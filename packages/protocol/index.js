const encodeMessage = (type, payload = {}) => {
  if (typeof type !== 'string' || !type) {
    throw new TypeError('Message type is required');
  }

  return JSON.stringify({
    type,
    ...payload
  });
};

const decodeMessage = (data) => {
  let message;

  try {
    message = JSON.parse(data.toString());
  } catch (error) {
    throw new Error('Message must be valid JSON');
  }

  if (!message || typeof message !== 'object' ||
      typeof message.type !== 'string' || !message.type) {
    throw new Error('Message type is required');
  }

  return message;
};

module.exports = {
  encodeMessage,
  decodeMessage
};
