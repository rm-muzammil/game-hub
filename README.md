# Game Hub

Game Hub is a multiplayer-games monorepo. `packages/engine` provides pure game
rules behind a shared plugin interface, `apps/server` hosts generic Colyseus
rooms, and `apps/web` is the installable Next.js PWA.

## Local setup

```sh
pnpm install
pnpm test
pnpm typecheck
pnpm lint
pnpm format:check
pnpm build
```

WallRush supports two-player opposite-edge and four-player center-goal games.
The server stores game state as plain JSON and delegates all move validation,
state transitions, win detection, and skipped turns to the registered game.
Game plugins implement `skipTurn()` for the default timeout behavior and may
provide `timeoutMove()` when they need a custom automatic move.
`GameRoom.onAuth()` currently validates guest nicknames; replace that hook with
server-side token verification when Supabase auth is added.

## Run the server

Optionally copy `apps/server/.env.example` to `apps/server/.env` and adjust the
port, allowed web origins, and timers. Then start the development server:

```sh
pnpm dev:server
```

The health endpoint is `http://localhost:2567/health`. For a built server:

```sh
pnpm build
pnpm --filter @game-hub/server start
```

## Run the web app

Copy `apps/web/.env.example` to `apps/web/.env.local`, then start the server and
web app in separate terminals:

```sh
pnpm dev:server
pnpm dev:web
```

Open `http://localhost:3000`. To test from a phone on the same Wi-Fi, find the
computer's LAN IPv4 address and set `NEXT_PUBLIC_SERVER_URL` in
`apps/web/.env.local` to `http://<LAN-IP>:2567`. Add the web origin
`http://<LAN-IP>:3000` to `CORS_ALLOWED_ORIGINS` in `apps/server/.env`, and run
the web app with `pnpm --filter @game-hub/web dev -- --hostname 0.0.0.0`.
Restart both apps after changing these values. Plain HTTP works for gameplay on
a LAN; browser PWA installation and service workers require HTTPS on phones
(except localhost), so use a trusted HTTPS setup for install/offline testing.

Create a public room with `POST /rooms`, passing `{ "gameId": "wall-rush",
"isPublic": true }`. The response contains a room id and five-character code.
Resolve a code using `GET /rooms/code/:code`; clients then connect to the
`game` room by id with `{ "nickname": "Guest" }`. Join the `lobby` room to
receive live public-room and online-player updates.

## Play a four-bot game

Build once, start the server, then run one command in each of four terminals.
The first bot creates the room and starts when all four seats are filled; copy
its printed code to the other three commands.

```sh
pnpm build
pnpm --filter @game-hub/server bot -- --create --players 4 --nickname Bot1
pnpm --filter @game-hub/server bot -- --code ABCDE --nickname Bot2
pnpm --filter @game-hub/server bot -- --code ABCDE --nickname Bot3
pnpm --filter @game-hub/server bot -- --code ABCDE --nickname Bot4
```

Replace `ABCDE` with the code printed by Bot1. The sample bot currently chooses
random legal WallRush moves; game rooms themselves remain game-agnostic.

## Message protocol

| Direction       | Name       | Payload                                                          |
| --------------- | ---------- | ---------------------------------------------------------------- |
| Client → server | `move`     | `{ move: Move }`                                                 |
| Client → server | `start`    | `{}`; host only                                                  |
| Client → server | `rematch`  | `{}`; host only, after game over                                 |
| Client → server | `leave`    | `{}`                                                             |
| Client → server | `sync`     | `{}`; request the latest full state after listeners are attached |
| Server → client | `state`    | `{ version, state, currentPlayer, players, status, deadline }`   |
| Server → client | `error`    | `{ reason }`                                                     |
| Server → client | `gameOver` | `{ winner }`                                                     |
| Server → lobby  | `lobby`    | `{ rooms, onlinePlayers }`                                       |

Client messages and room-creation options are validated with Zod. Game state
and move payloads are passed through the registered `GameDefinition`; no
game-specific rules live in the server.

The web app uses Serwist for the service worker. It is selected over
`next-pwa` because it is actively maintained and has a Next.js App Router /
Turbopack integration. API fetches and WebSocket traffic are not cached.
