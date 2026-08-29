const encodeMessage = (type, payload = {}) => {
  return JSON.stringify({
    type,
    ...payload
  });
}

const decodeMessage = (data) => {
  const message = JSON.parse(data.toString());

  if (!message.type) {
    throw new Error('Message type is required');
  }

  return message;
}

module.exports = {
  encodeMessage,
  decodeMessage
};