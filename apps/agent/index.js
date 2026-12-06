'use strict';

/** Public API of the DevShare agent package. */

const DevShareAgent = require('./src/agent');
const { DevShareReceiver, parseShareInput, isPortFree } = require('./src/receiver');
const { createSession, normaliseTarget, normaliseGateway } = require('./src/provision');
const hosts = require('./src/hosts');
const { resolveCertificate } = require('./src/tls');
const { installExitGuard, ownEntries } = require('./src/exit-guard');

module.exports = {
  DevShareAgent,
  DevShareReceiver,
  parseShareInput,
  isPortFree,
  createSession,
  normaliseTarget,
  normaliseGateway,
  hosts,
  resolveCertificate,
  installExitGuard,
  ownEntries
};
