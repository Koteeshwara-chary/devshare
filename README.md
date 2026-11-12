# DevShare

DevShare allows developers to securely share their local development
servers with other developers or product managers over the internet.

## Problem

Small product changes often require multiple deployment cycles before
the product team can evaluate them.

DevShare allows collaborators to interact directly with a developer's
running local development server.

## Architecture

Developer

    localhost:3000
          |
          v
    DevShare Agent
          |
          | WebSocket
          v
    DevShare Gateway
          |
          | HTTPS
          v
    Collaborator Browser

## Status

🚧 Under development

## Tech Stack

- Node.js
- JavaScript
- WebSocket
- Fastify
- React
- PostgreSQL
- Redis