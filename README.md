# Release Command Relay

## Cloudflare queue

The Worker builds the queue policy from Rust before bundling. Install stable Rust
and Node 22.13+ for the SQLite regression check. The SQL uses the existing
`remote_commands_queue` index twice to merge addressed and legacy commands.
No schema migration is required. Only requests with all three filters use this path.

```sh
rustup target add wasm32-unknown-unknown
npm ci
cargo test --manifest-path rust/Cargo.toml
cargo build --manifest-path rust/Cargo.toml --release --target wasm32-unknown-unknown
node worker/queue-check.mjs
node worker/queue-d1.mjs
npm test -- --runInBand
npx wrangler deploy --dry-run
```

After an immediate read and a 1 s retry, the maximum interval is 1.5 s on
control and 3 s on release. Two empty 12 s polls make 16 reads instead of 26
in the fake-clock test with zero SQL latency. This measures statement calls.
Observe D1 rows read and delivery latency separately before promoting the Worker.
The existing JS-only host keeps its previous one-second schedule.

Self-hosted Web Push and remote-command relay for App Release Center. This
replaces Firebase Functions/Hosting with a plain Node.js service, and can use
Firestore for persistent device links, desktop heartbeat state, and queued
remote commands.

## Local Setup

```powershell
cd C:\Users\miste\Desktop\Work\Project\app_release_center\serverless\notifications
npm install
npx.cmd web-push generate-vapid-keys
Copy-Item .env.example .env
notepad .env
npm start
```

Set `.env` like this:

```env
PORT=8080
PUBLIC_BASE_URL=
VAPID_PUBLIC_KEY=public_key_from_web_push
VAPID_PRIVATE_KEY=private_key_from_web_push
VAPID_SUBJECT=mailto:you@example.com
DESKTOP_API_TOKEN=a_long_random_secret
DETAIL_VIEW_SECRET=
STORE_FILE=./data/notifications-store.json
FIREBASE_PROJECT_ID=
FIREBASE_SERVICE_ACCOUNT_JSON_B64=
```

`PUBLIC_BASE_URL` is optional. Leave it empty on Render; the server will use the
incoming request host so pairing links match the active Render URL.

For local testing, you may use:

```env
PUBLIC_BASE_URL=http://localhost:8080
```

Web Push on phones needs HTTPS in real use, so deploy behind an HTTPS domain
before scanning the QR from mobile.

Local runs use the JSON `STORE_FILE` by default. To test Firestore locally, set
`FIREBASE_PROJECT_ID` and `FIREBASE_SERVICE_ACCOUNT_JSON_B64`.

## Deploy Options

Any Node.js host works: VPS, Render, Railway, Fly.io, Docker, or a company
server. The service only needs:

- Node.js 20+
- HTTPS public URL
- Firestore credentials, or persistent storage for the JSON fallback
- Environment variables from `.env.example`

### Render

This server repository includes a root-level `render.yaml` Blueprint. In Render:

1. New > Blueprint.
2. Connect this Git repository.
3. Keep the Blueprint path as `render.yaml`.
4. Fill the prompted environment variables.

Use these values:

```text
VAPID_PUBLIC_KEY=public_key_from_web_push
VAPID_PRIVATE_KEY=private_key_from_web_push
VAPID_SUBJECT=mailto:you@example.com
DESKTOP_API_TOKEN=a_long_random_secret
DETAIL_VIEW_SECRET=another_long_random_secret
FIREBASE_PROJECT_ID=app-release-center
FIREBASE_SERVICE_ACCOUNT_JSON_B64=base64_encoded_service_account_json
```

`DETAIL_VIEW_SECRET` signs notification detail links. If it is empty, the
server falls back to `DESKTOP_API_TOKEN`.

When `FIREBASE_PROJECT_ID` or `FIREBASE_SERVICE_ACCOUNT_JSON_B64` is present,
the server stores pairings, linked devices, push subscriptions, desktop state,
and remote commands in Firestore:

```text
pairingSessions/{pairingId}
devices/{deviceId}
pushSubscriptions/{deviceId}
desktopStates/{desktopId}
remoteCommands/{commandId}
```

This keeps linked phones after Render sleeps, restarts, or redeploys. If
Firestore env vars are absent, the server falls back to `STORE_FILE`; Free
Render services use ephemeral disk, so that fallback can lose linked phones.

Create the base64 service account value from a downloaded Firebase service
account JSON file with PowerShell:

```powershell
[Convert]::ToBase64String([IO.File]::ReadAllBytes("firebase-service-account.json"))
```

Docker:

```bash
docker build -t app-release-center-notifications .
docker run -p 8080:8080 --env-file .env -v "%cd%/data:/app/data" app-release-center-notifications
```

After deploy, enter this in the desktop app:

```text
Serverless endpoint: https://your-public-domain.example.com/api
Desktop API token: DESKTOP_API_TOKEN
```

The API remains compatible with the desktop app:

- `POST /api/pairings`
- `GET /api/pairings/:pairingId`
- `POST /api/push-subscriptions`
- `POST /api/control-devices`
- `GET /api/devices`
- `DELETE /api/devices/:deviceId`
- `POST /api/test-notifications`
- `POST /api/command-events`
- `POST /api/desktop/heartbeat`
- `GET /api/desktop/commands`
- `POST /api/desktop/commands/:commandId/claim`
- `POST /api/desktop/commands/:commandId/events`
- `GET /api/desktop/commands/:commandId/inputs`
- `GET /api/mobile/desktop-state`
- `POST /api/mobile/commands`
- `GET /api/mobile/commands/:commandId`
- `POST /api/mobile/commands/:commandId/input`
- `POST /api/mobile/commands/:commandId/stop`
