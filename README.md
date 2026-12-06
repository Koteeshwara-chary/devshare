# DevShare

DevShare is a development-stage tool for sharing a local development
server with other developers or product managers.

## Problem

Small product changes often require multiple deployment cycles before
the product team can evaluate them.

DevShare is intended to let collaborators interact directly with a
developer's running local development server without waiting for a
deployment.

## Architecture

    Developer
        |
        v
    localhost:3000
        |
        v
    DevShare Agent
        |
        | WebSocket
        v
    DevShare Gateway
        |
        | HTTP
        v
    Collaborator Browser

## Status

🚧 Under development

## Tech Stack

- Node.js
- JavaScript
- Node.js HTTP server
- WebSocket (`ws`)

## Current limitations

- The gateway currently runs locally on `http://localhost:8080`; deploy it behind HTTPS/WSS for internet use.
- Sessions are in-memory and share keys expire only when the gateway restarts or the agent disconnects.
- The receiver proxy is an MVP and may need additional handling for absolute asset URLs, WebSockets, and streaming responses.

## Getting started

Install dependencies from the repository root:

```bash
npm install
```

Start the gateway:

```bash
npm run gateway
```

Start a local test application in a second terminal:

```bash
node tests/local-server.js
```

Start the agent in a third terminal:

```bash
npm run agent
```

The browser UI at `http://localhost:8080` creates a share session and displays
the share key plus the agent command. Run that command on the sharer's machine,
then give the key to the receiver. The receiver enters it in the same UI.

For the current CLI directly:

```bash
node apps/agent/src/cli.js <local-url> <session-id> <share-key> [gateway-url]
```

The gateway and agent are currently intended for local development and are
not ready for production or internet-facing use.
