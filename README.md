# Game Hub

Game Hub is a serverless multiplayer-games PWA. `packages/engine` contains pure
game rules behind a shared plugin interface. `apps/web` is a Next.js App Router
application deployed to Vercel; its route handlers store room state in Neon
Postgres using Drizzle and Neon's HTTP driver. There are no WebSockets or
long-running game servers. The former Colyseus server is preserved in
[`archive/colyseus-server`](./archive/colyseus-server) and at the
`colyseus-version` Git tag.

## Local development

Install dependencies and configure a Neon database:

```sh
pnpm install
cp apps/web/.env.example apps/web/.env.local
# Set DATABASE_URL in apps/web/.env.local and in the shell for Drizzle Kit:
export DATABASE_URL='postgresql://user:password@host/database?sslmode=require'
pnpm db:migrate
pnpm dev:web
```

Open `http://localhost:3000`. To run the checks:

```sh
pnpm test
pnpm typecheck
pnpm lint
pnpm format:check
pnpm build
```

The route-handler tests use an in-memory PGlite database and apply the checked-in
Drizzle migration; they do not need a Neon account. The Playwright room-flow
test mocks the HTTP API, while the route tests exercise the real database
handlers.

## Neon and Vercel deployment

1. Create a project in [Neon](https://neon.tech/) and copy its pooled PostgreSQL
   connection string. Keep the SSL options Neon supplies.
2. Set `DATABASE_URL` in `apps/web/.env.local` for local work. For deployment,
   add the same variable to the Vercel project's **Production**, **Preview**,
   and **Development** environments as needed. Do not expose it with a
   `NEXT_PUBLIC_` prefix.
3. Apply migrations against the intended database before deploying:

   ```sh
   DATABASE_URL='postgresql://…' pnpm db:migrate
   ```

4. Import the repository into Vercel and set the project root directory to
   `apps/web`. Keep the pnpm workspace lockfile at the repository root. Deploy
   after setting `DATABASE_URL`; the web app and its `/api` route handlers run
   as Vercel functions.

`pnpm db:generate` creates a migration from schema changes. Review and commit the
generated SQL, then run `pnpm db:migrate` locally and in the deployment
database. The checked-in initial migration is under
[`apps/web/drizzle`](./apps/web/drizzle).

## Database and API

The `rooms` table stores game-independent room metadata, JSON configuration and
state, a monotonically increasing state version, current turn and deadline.
`players` stores seats, nicknames, hashed seat tokens and last activity. The
schema also includes capacity, turn duration, timeout streak and winner fields
needed for the room lifecycle.

| Method | Route                             | Purpose                                                        |
| ------ | --------------------------------- | -------------------------------------------------------------- |
| `POST` | `/api/rooms`                      | Create a room and its host seat                                |
| `POST` | `/api/rooms/[code]/join`          | Join by code/room id or resume with a seat token               |
| `POST` | `/api/rooms/[code]/start`         | Start as host                                                  |
| `POST` | `/api/rooms/[code]/move`          | Validate and apply a move                                      |
| `POST` | `/api/rooms/[code]/rematch`       | Reset a finished room as host                                  |
| `POST` | `/api/rooms/[code]/leave`         | Leave or relinquish a seat                                     |
| `GET`  | `/api/rooms/[code]?since=version` | Read state; return `304` when state and presence are unchanged |
| `GET`  | `/api/lobby`                      | List open public rooms and recently active nicknames           |

Clients receive a random seat token once and send it in `x-seat-token` on later
requests. Only its hash is stored. Moves are validated by the registered engine
definition, and updates use a version compare-and-swap; conflicts return `409`
with the newest snapshot. Expired turns are reconciled lazily on room reads and
writes. Empty waiting rooms are cleaned up after an hour and finished rooms
after 24 hours when the lobby is queried.

The rate limiter is an in-memory per-instance best effort. It keeps routine
traffic cheap but does not coordinate limits across Vercel instances or survive
cold starts; it is not a substitute for a distributed abuse-prevention service.
Seat tokens provide guest seat continuity, not user authentication.

## Polling and free-tier expectations

Visible open rooms poll every 2.5 seconds; hidden tabs and finished rooms poll
every 8 seconds, and offline tabs pause until connectivity returns. The client
constants are `VISIBLE_POLL_MS` and `BACKGROUND_POLL_MS` in
[`useGameConnection`](./apps/web/hooks/useGameConnection.ts). Increase them to
reduce database and function usage, for example to 5,000 ms and 15,000 ms for
lower-activity rooms.

At 15 continuously active clients, a 2.5-second interval is about 360 room
polls per minute (21,600 per hour), before lobby refreshes and game actions.
This is intended for small, occasional friend games; it is not a promise that
continuous play will fit any provider's free allowance. Check the current Neon
and Vercel quotas and usage dashboards, and increase polling intervals if needed.
The optional push adapter is not enabled; polling remains the sole update
transport.

## Phone testing on the same Wi-Fi

Run `pnpm dev:web`, find the computer's LAN IPv4 address, and open
`http://<LAN-IP>:3000` on the phone. No separate game-server URL or CORS setting
is needed because the app and API share the same origin. Plain HTTP is suitable
for gameplay testing on a local network, but service workers and PWA
installation generally require HTTPS on phones; use a trusted HTTPS tunnel or
deployment for install/offline testing.

## Known limitations

- Guest nicknames and seat tokens are not account authentication.
- Presence and room updates use polling; there is no realtime push service.
- Rate limiting is best effort per function instance.
- Timer reconciliation, room cleanup and presence updates are lazy and happen
  when API requests arrive; there is no background worker.
- There is no match history, persistent profile, or second game yet.
