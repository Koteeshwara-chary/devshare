const crypto = require('crypto');

const DevShareAgent = require('./agent');

const localPort =
  Number(process.argv[2]) || 3000;

const sessionId =
  crypto.randomBytes(4).toString('hex');

console.log('');
console.log('==========================');
console.log('       DevShare');
console.log('==========================');
console.log('');

console.log(
  `Local server : localhost:${localPort}`
);

console.log(
  `Session      : ${sessionId}`
);

console.log('');

const agent = new DevShareAgent({
  gatewayUrl: 'ws://localhost:8080',
  sessionId,
  localPort
});

agent.connect();