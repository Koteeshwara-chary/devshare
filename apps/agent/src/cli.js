const DevShareAgent = require('./agent');

const [localUrl, sessionId, shareKey, gatewayUrl = 'ws://localhost:8080'] = process.argv.slice(2);

if (!localUrl || !sessionId || !shareKey) {
  console.error('Usage: node apps/agent/src/cli.js <local-url> <session-id> <share-key> [gateway-url]');
  process.exit(1);
}

console.log(`[Agent] Sharing ${localUrl}`);
console.log(`[Agent] Connecting to ${gatewayUrl}`);

new DevShareAgent({ gatewayUrl, sessionId, shareKey, localUrl }).connect();
