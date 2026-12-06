# DevShare

Share a running local development server with someone else, without deploying.

A developer runs a small **agent** next to their dev server. The agent opens an
outbound WebSocket to a **gateway**. Anyone the developer sends a share link to
loads the app through that gateway, as if the dev server were their own.

## Problem

Small product changes often require a full deployment cycle before the product
team can look at them. DevShare lets a collaborator interact directly with the
developer's running local server instead of waiting for a deploy.

## Architecture

```
  Developer machine                     Internet                Collaborator
  ─────────────────                     ────────                ────────────
  localhost:3000
        ▲
        │ HTTP / WS
        │
  DevShare Agent  ──── outbound WSS ───▶  DevShare Gateway  ◀─── HTTPS ───  Browser
                       (tunnel)              (deployed)
```

Only the agent dials out, so the developer needs no open inbound ports and no
firewall changes. The gateway is the one component that both sides must reach.

## How sharing works

Once the gateway is deployed, a developer needs nothing from this repo —
just the published CLI:

```bash
npx @koteeshwara-chary/devshare --gateway https://devshare.example.com
```

That opens a control panel on their own machine:

```bash
npm run console          # from a clone of this repo
```

```
  DevShare Console

  Open  http://127.0.0.1:4040/?token=gVutu_3mUHDhORi0qqyAoNejHVYqn3wO
```

From that page you can do everything, with no further commands:

- **Share** a local server — it detects which ports are already running, so
  you usually just click one. Shows the share link, live status, request log
  and a Stop button.
- **Receive** someone else's share — at `localhost:3000`, or at a custom
  hostname it maps in your hosts file for you.
- **Inspect and clean** the hosts entries DevShare manages.

The CLI still does all of it, for scripting and headless machines:

```bash
npm run share 3000
npm run agent receive https://devshare.example.com/s/KEY --port 3000
```

### Why the control panel is local

The gateway's own web UI is a *remote* origin, so it can never do this work:
it cannot reach your `127.0.0.1`, bind a local port, or write your hosts file.
Fetching `http://localhost:3000` from an `https://` page is blocked as mixed
content, needs CORS headers your dev server does not send, and cannot forward
arbitrary headers, cookies or WebSockets.

So the console runs on your machine and serves its own page, which is then
same-origin with a backend that has full local access — the same pattern as
ngrok's `localhost:4040` inspector or Docker Desktop.

Because that backend is powerful, it is locked down:

- It binds `127.0.0.1` only, never the network.
- Every API call needs a random per-run token, which lives in the URL the CLI
  prints. Without it, any website you visited could start tunnelling your
  localhost to the internet.
- Requests whose `Host` is not `127.0.0.1`/`localhost` are refused, which
  blocks DNS rebinding.
- The token is stripped from the address bar once the page loads.

Serving at the root is what makes real dev servers work: root-relative assets
(`/static/js/bundle.js`), client-side routing, `fetch()` calls and hot-reload
WebSockets all resolve normally, with no HTML rewriting.

## Getting started (local)

```bash
npm install
```

Terminal 1 — the gateway:

```bash
npm run gateway
# → http://localhost:8080/__devshare/
```

Terminal 2 — something to share (or use your own app):

```bash
npm run demo:local      # serves http://localhost:3000
```

Terminal 3 — open the console and share from there:

```bash
npm run console
```

Or straight from the CLI:

```bash
npm run share 3000
```

### Agent options

```
devshare <port|url> [options]

  3000                     shorthand for http://localhost:3000
  localhost:5173           scheme is optional
  --gateway <url>          gateway to tunnel through
                           (default: $DEVSHARE_GATEWAY or http://localhost:8080)
  --quiet                  do not log each proxied request
  --help
```

Against a deployed gateway:

```bash
npm run share 3000 -- --gateway https://devshare.example.com
```

## Receiving at your own address

Opening the share link serves the app from the **gateway's root**, so the
gateway's own page moves to `/__devshare/` for as long as that browser holds
the share cookie, and one browser can hold one share at a time.

The receiver decides the address instead by running a local proxy. This is
the recommended path when the app has hardcoded API hosts, an OAuth redirect
URI, domain-scoped cookies or a CORS allowlist — and it is the only way to
open several shares at once:

```bash
# Serve the shared app at http://localhost:3000
devshare receive https://devshare.example.com/s/KEY --port 3000
```

Requests, assets and hot-reload WebSockets all pass through, and the share
cookie is handled for them, so the app behaves like a local one.

### HTTPS

Plain HTTP is not enough for a lot of real apps. Service workers, WebCrypto,
camera and microphone, geolocation and `Secure` cookies all require a secure
context, and OAuth redirect URIs are usually registered as `https`. So the
receiver can serve TLS locally:

```bash
devshare receive https://devshare.example.com/s/KEY --port 3000 --https
# -> https://localhost:3000
```

Certificates are resolved in this order, and cached under `~/.devshare/certs`:

| Source | Browser warning |
|---|---|
| `--cert` / `--key` (your own) | depends on your CA |
| [mkcert](https://github.com/FiloSottile/mkcert), if installed | none — locally trusted |
| `openssl` | one-time, self-signed |

Every generated certificate covers the hostname plus `localhost`, `127.0.0.1`
and `::1`, so the same one works however you reach it.

**mkcert needs a one-time setup step.** It issues certificates happily before
its CA is trusted, and the browser then reports
`ERR_CERT_AUTHORITY_INVALID`, which looks like a broken share rather than a
missing step. Run this once, then restart your browser:

```bash
mkcert -install     # needs administrator rights
```

DevShare checks whether the CA is actually in your system trust store and
says so before you hit the browser error.

### Domains you cannot map

Browsers ship an HSTS preload list, and some domains are key-pinned outright.
For those — `google.com`, `github.com`, `paypal.com` and friends — there is no
"proceed anyway" button, so the page will not load however you map it. All you
achieve is breaking that domain for your whole machine until DevShare stops.
DevShare warns before writing the entry. Use a local-only name such as
`myapp.local` instead.

### A custom hostname

A hosts entry maps a name to an IP; it cannot map a port. So `--host` also
needs something listening on the port, which the proxy provides (port 80 by
default when `--host` is given):

```bash
# http://myapp.local
devshare receive https://devshare.example.com/s/KEY --host myapp.local

# https://myapp.local
devshare receive https://devshare.example.com/s/KEY --host myapp.local --https
```

The default port follows the scheme: 80 for HTTP, 443 for HTTPS.

This edits the system hosts file and flushes the DNS cache, which needs
**administrator rights**. DevShare asks for them when it needs them: Windows
shows a UAC prompt, macOS an authentication dialog, Linux uses `pkexec` or
`sudo`. If your shell is already elevated, nothing prompts.

Only [`hosts-helper.js`](apps/agent/src/hosts-helper.js) ever runs elevated —
a short-lived script that edits the hosts file and exits. It opens no sockets,
reads no share keys and touches no network. The tunnel and the console keep
running as you, so nothing long-lived holds administrator rights.

| | |
|---|---|
| Windows | `C:\Windows\System32\drivers\etc\hosts`, `ipconfig /flushdns` |
| macOS | `/etc/hosts`, `dscacheutil -flushcache` |
| Linux | `/etc/hosts`, `resolvectl flush-caches` |

Safeguards, because a hosts override affects the whole machine:

- Everything DevShare writes sits in a marked block, tagged with the owning
  process id. Your own entries are never touched.
- The original file is backed up once to `hosts.devshare-backup`.
- The entry is removed on Ctrl+C. If a receiver is killed hard and cannot
  clean up, the next run detects the dead process and reclaims the entry.
- `devshare hosts --list` and `devshare hosts --clean` inspect and remove
  anything DevShare manages.
- Overriding a **public** domain (anything that is not a single label or a
  `.local` / `.test` / `.localhost` / `.internal` name) requires an explicit
  confirmation, or `--yes` in scripts.

**The hostname comes only from the receiver's own command line.** Nothing the
sharer sends can choose it. That separation is deliberate: a sharer able to
say "serve me at `yourbank.com` on your machine" would turn a dev tool into a
phishing primitive. As it stands, this is a convenience wrapper around a file
the receiver could edit by hand.

### The browser UI

The gateway UI has two sides:

- **Sharer** — builds the exact `npm run share` command for the port you type.
  Opening the **Monitor** URL the agent prints turns it into a live dashboard:
  online/offline state, requests served, the share link, and an End share
  button.
- **Receiver** — paste a share key and go. A full share link works directly,
  no key needed.

The UI does not create sessions; the agent does. Starting a share has exactly
one step.

> On one machine, the sharer and receiver are the same browser. The share takes
> over `/`, so the dashboard lives at `/__devshare/`. Use
> `/__devshare-exit` to drop the share cookie.

## Publishing the CLI

The gateway is the only part that gets deployed. The agent and console always
run on the developer's machine, so each developer needs the `devshare` CLI —
and should not have to clone this repo to get it.

The repo uses npm workspaces, which npm links by symlink, and `npm pack` does
not follow those symlinks. Packing `apps/cli` directly produces a CLI with no
library code in it. So there is a build step that copies the workspace
packages in as real directories and declares them as bundled dependencies:

```bash
npm run build:npm        # assembles dist/
cd dist && npm publish
```

The published tarball carries `@devshare/agent`, `@devshare/console` and
`@devshare/protocol` inside it, so `npx @koteeshwara-chary/devshare` works
with only `ws` fetched from the registry. CI asserts the tarball is complete
and installs it into an empty project on every push, because a naive publish
would silently ship a CLI with no library code.

Installing it globally gives you a plain `devshare` command:

```bash
npm install -g @koteeshwara-chary/devshare
devshare                     # opens the console
```

Publishing is automated: create a GitHub release tagged `v0.1.0` and the
`publish` workflow runs the tests, rebuilds `dist/`, checks the tag matches
`package.json`, and publishes with npm provenance. It uses npm **trusted
publishing**, so there is no token to store: after the first manual publish,
open the package on npmjs.com → **Settings** → **Trusted Publisher** →
**GitHub Actions**, and enter owner `Koteeshwara-chary`, repository
`devshare`, workflow `publish.yml`.

To point developers at your gateway without them typing it each time:

```bash
# .npmrc, a shell profile, or CI
export DEVSHARE_GATEWAY=https://devshare.example.com
```

## Deploying the gateway

**A gateway on `localhost` is only reachable from your own machine.** To share
over the internet it must be deployed somewhere both people can reach.

### Render

`render.yaml` is a Render **Blueprint**, not a GitHub workflow. Render reads
it only when the service is created from a Blueprint; a service created by
hand ignores the file and falls back to Render's own defaults
(`npm install` / `npm start`).

**From the Blueprint** — Render → **New → Blueprint** → pick this repo. It
reads `render.yaml` and prompts for `PUBLIC_URL`.

**By hand** — Render → New → **Web Service** → pick this repo, then set:

| Setting | Value |
|---|---|
| Build Command | `npm ci` |
| Start Command | `npm start` |
| Health Check Path | `/healthz` |

Either way, set `PUBLIC_URL` to the assigned URL once it exists
(`https://devshare-gateway.onrender.com`, no trailing slash) and redeploy.
Without it the UI hands out `localhost` links instead of `https://` and
`wss://` ones.

### Deploying from CI

Render auto-deploys on push by default, which is enough for most people. To
deploy only after the tests pass instead, turn Render's auto-deploy **off**
and let CI trigger it:

1. Render → your service → **Settings → Deploy Hook** → copy the URL.
2. GitHub → **Settings → Secrets and variables → Actions**:
   - secret `RENDER_DEPLOY_HOOK` = that URL (it embeds a key, so it is a
     secret, never a variable)
   - variable `RENDER_SERVICE_URL` = `https://devshare-gateway.onrender.com`
     (optional; enables the post-deploy health check)

The `deploy` job in `ci.yml` then runs on pushes to `main`, only after the
whole test matrix and the packaging gate are green, and polls `/healthz`
until the new build answers. With no secret set it logs a notice and skips,
so forks and clones are unaffected.

`PUBLIC_URL` is what makes the UI hand out `https://` receiver links and
`wss://` agent commands instead of `localhost` ones.

### Docker

```bash
docker build -t devshare-gateway .
docker run -p 8080:8080 -e PUBLIC_URL=https://your-domain devshare-gateway
```

Anything that runs Node and gives you a `$PORT` works the same way: Fly.io,
Railway, Heroku, a VPS behind nginx.

### Gateway environment variables

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `8080` | Listen port |
| `HOST` | `0.0.0.0` | Bind address |
| `PUBLIC_URL` | derived from request | Public origin used to build share links |
| `SESSION_OFFLINE_GRACE_MS` | `1800000` | How long a key stays valid while the agent is offline |
| `SESSION_PENDING_TTL_MS` | `900000` | How long an unused key lives before expiring |
| `PROXY_TIMEOUT_MS` | `45000` | Time-to-first-byte budget for the local server |
| `PROXY_MAX_BODY_BYTES` | `26214400` | Largest request body accepted from a receiver |

## Same Wi-Fi instead?

If both people are on one network, no deployment is needed — the gateway
already binds all interfaces, and the UI lists LAN links such as
`http://192.168.0.103:8080/s/<key>`.

## Reliability

- **Share keys survive disconnects.** If the agent stops (Ctrl+C, laptop sleep,
  Wi-Fi drop) the session goes `offline` but the key stays valid for
  `SESSION_OFFLINE_GRACE_MS`. The agent reconnects on its own with exponential
  backoff and the receiver's existing link resumes working.
- **Responses are streamed**, so server-sent events, long polls and large
  downloads pass through instead of being buffered whole.
- **WebSockets are relayed**, so hot module reload works for the receiver.

## Tests

```bash
npm test
```

Boots a local app, the gateway and an agent over real sockets, then exercises
the full sharer → receiver path, including the disconnect/reconnect case.

## Security notes

This is a development tool.

- Anyone holding the share key reaches the shared server. Treat the link as a
  password and end the share when you are done.
- Share keys are stored only as SHA-256 hashes and compared in constant time.
- Sessions are in-memory: restarting the gateway invalidates every share.
- The gateway performs no authentication of its own. Do not point it at
  anything you would not expose to whoever holds the link.

## Tech stack

Node.js, no runtime dependencies beyond `ws`.

## Project layout

```
apps/gateway/src/server.js    HTTP routing, UI, share API
apps/gateway/src/proxy.js     Cookie-scoped proxying + WebSocket relay
apps/gateway/src/tunnel.js    Agent WebSocket protocol handling
apps/gateway/src/sessions.js  Session lifecycle, keys, expiry
apps/gateway/public/          Sharer + receiver GUI
apps/agent/src/agent.js       Tunnel client, reconnect, local forwarding
apps/agent/src/provision.js   Session provisioning + argument shorthands
apps/agent/src/receiver.js    Receiver-side local proxy (HTTP + WebSocket)
apps/agent/src/hosts.js       Managed hosts-file entries + DNS flush
apps/agent/src/tls.js         Local HTTPS certificates (mkcert / openssl)
apps/agent/src/elevate.js     Asks for admin rights, per platform
apps/agent/src/hosts-helper.js  The only code that runs elevated
apps/agent/index.js           Public API the console builds on
apps/console/src/server.js    Local control server (token-guarded)
apps/console/src/cli.js       Console launcher
apps/console/public/          Control panel GUI
apps/agent/src/cli.js         Agent entry point
packages/protocol/index.js    Wire protocol
```
