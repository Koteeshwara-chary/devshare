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

- The gateway currently runs locally on `http://localhost:8080`.
- TLS, authentication, and access control are not implemented yet.
- The public browser-facing gateway and tunnel handling are still under development; gateway startup is not functional until that integration is completed.
- The protocol package entry point also needs to be aligned with its current source file.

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

The gateway and agent are currently intended for local development and are
not ready for production or internet-facing use.
