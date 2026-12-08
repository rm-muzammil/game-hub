import "server-only";

import { getGame } from "@game-hub/engine";
import { and, asc, eq, gt, lt, notExists, or, sql } from "drizzle-orm";
import type { AppDatabase } from "./db";
import { rooms, players } from "./schema";
import { checkRateLimit } from "./rate-limit";
import {
  createRoomBodySchema,
  emptyBodySchema,
  joinRoomBodySchema,
  matchmakeBodySchema,
  moveBodySchema,
  parseJson,
  versionBodySchema,
} from "./validation";
import { createRoomCode, createSeatToken, hashSeatToken } from "./tokens";
import { publishRoomUpdate } from "./realtime-notifier";

const PLAYER_ACTIVE_MS = 15_000;
const TIMEOUT_FORFEIT_STREAK = 3;
const MAX_TIMEOUT_RETRIES = 4;
const TOKEN_HEADER = "x-seat-token";
const EMPTY_WAITING_ROOM_TTL_MS = 60 * 60 * 1000;
const FINISHED_ROOM_TTL_MS = 24 * 60 * 60 * 1000;

type RoomRow = typeof rooms.$inferSelect;
type PlayerRow = typeof players.$inferSelect;

export interface RoomSnapshot {
  readonly id: string;
  readonly code: string;
  readonly gameId: string;
  readonly config: Record<string, unknown>;
  readonly maxPlayers: number;
  readonly version: number;
  readonly presenceVersion: number;
  readonly autoStart: boolean;
  readonly status: RoomRow["status"];
  readonly state: unknown | null;
  readonly currentPlayer: number | null;
  readonly deadline: number | null;
  readonly hostSeat: number | null;
  readonly winner: number | null;
  readonly players: readonly {
    readonly sessionId: string;
    readonly seat: number;
    readonly nickname: string;
    readonly host: boolean;
    readonly connected: boolean;
    readonly lastSeen: number;
  }[];
}

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly latest?: RoomSnapshot,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

function errorResponse(error: unknown): Response {
  if (error instanceof ApiError) {
    return Response.json(
      {
        error: error.message,
        ...(error.latest === undefined ? {} : { latest: error.latest }),
      },
      { status: error.status },
    );
  }
  console.error("Room API request failed.", error);
  return Response.json(
    { error: "The request could not be completed." },
    { status: 500 },
  );
}

function resultRows(result: unknown): readonly Record<string, unknown>[] {
  if (
    typeof result !== "object" ||
    result === null ||
    !("rows" in result) ||
    !Array.isArray(result.rows)
  ) {
    throw new ApiError("The database returned an unexpected result.", 500);
  }
  const rows: readonly unknown[] = result.rows;
  if (
    !rows.every(
      (row): row is Record<string, unknown> =>
        typeof row === "object" && row !== null,
    )
  ) {
    throw new ApiError("The database returned an unexpected row.", 500);
  }
  return rows;
}

async function route(operation: () => Promise<Response>): Promise<Response> {
  try {
    return await operation();
  } catch (error) {
    return errorResponse(error);
  }
}

interface QueryMetrics {
  queries: number;
  databaseMs: number;
}

function instrumentDatabase<T extends object>(
  database: T,
  metrics: QueryMetrics,
  cache = new WeakMap<object, object>(),
): T {
  const cached = cache.get(database);
  if (cached !== undefined) {
    return cached as T;
  }
  const proxy = new Proxy(database, {
    get(target, property, receiver) {
      const value: unknown = Reflect.get(target, property, receiver);
      if (typeof value !== "function") {
        return value;
      }
      if (property === "then") {
        return (...args: unknown[]) => {
          metrics.queries += 1;
          const startedAt = performance.now();
          return Promise.resolve(Reflect.apply(value, target, args)).finally(
            () => {
              metrics.databaseMs += performance.now() - startedAt;
            },
          );
        };
      }
      return (...args: unknown[]) =>
        instrumentResult(Reflect.apply(value, target, args), metrics, cache);
    },
  });
  cache.set(database, proxy);
  return proxy;
}

function instrumentResult<T>(
  value: T,
  metrics: QueryMetrics,
  cache: WeakMap<object, object>,
): T {
  if (
    typeof value !== "object" ||
    value === null ||
    value instanceof Date ||
    value instanceof Response
  ) {
    return value;
  }
  return instrumentDatabase(value, metrics, cache);
}

function timedRoute(
  database: AppDatabase,
  operation: (database: AppDatabase) => Promise<Response>,
): Promise<Response> {
  const metrics: QueryMetrics = { queries: 0, databaseMs: 0 };
  const startedAt = performance.now();
  return route(() => operation(instrumentDatabase(database, metrics))).then(
    (response) => {
      const headers = new Headers(response.headers);
      headers.set(
        "server-timing",
        `db;dur=${metrics.databaseMs.toFixed(2)}, total;dur=${(
          performance.now() - startedAt
        ).toFixed(2)}`,
      );
      headers.set("x-db-query-count", String(metrics.queries));
      return new Response(response.body, {
        status: response.status,
        statusText: response.statusText,
        headers,
      });
    },
  );
}

function rateLimitResponse(): Response {
  return Response.json(
    { error: "Rate limit exceeded. Please wait before trying again." },
    {
      status: 429,
      headers: { "retry-after": "60" },
    },
  );
}

function roomCode(value: string): string {
  return value.trim().toUpperCase();
}

function getToken(request: Request): string {
  const token = request.headers.get(TOKEN_HEADER);
  if (token === null || token.length < 32 || token.length > 128) {
    throw new ApiError("A valid seat token is required.", 401);
  }
  return token;
}

async function readRoom(db: AppDatabase, code: string): Promise<RoomRow> {
  const identifier = roomCode(code);
  const condition =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      identifier,
    )
      ? eq(rooms.id, identifier)
      : eq(rooms.code, identifier);
  const [room] = await db.select().from(rooms).where(condition).limit(1);
  if (room === undefined) {
    throw new ApiError("Room not found.", 404);
  }
  return room;
}

async function readRoomAndPlayers(
  db: AppDatabase,
  code: string,
  tokenHash: string,
): Promise<{ readonly room: RoomRow; readonly players: PlayerRow[] }> {
  const identifier = roomCode(code);
  const condition =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      identifier,
    )
      ? eq(rooms.id, identifier)
      : eq(rooms.code, identifier);
  const matchedRoom = db
    .$with("matched_room")
    .as(db.select({ id: rooms.id }).from(rooms).where(condition).limit(1));
  const heartbeat = db.$with("heartbeat").as(
    db
      .update(players)
      .set({ lastSeen: sql`now()` })
      .where(
        and(
          eq(players.roomId, sql`(select id from matched_room)`),
          eq(players.tokenHash, tokenHash),
          lt(players.lastSeen, sql`now() - interval '5 seconds'`),
        ),
      )
      .returning({
        roomId: players.roomId,
        seat: players.seat,
        lastSeen: players.lastSeen,
      }),
  );
  const rows = await db
    .with(matchedRoom, heartbeat)
    .select({
      room: rooms,
      player: players,
      refreshedLastSeen: heartbeat.lastSeen,
    })
    .from(rooms)
    .leftJoin(players, eq(players.roomId, rooms.id))
    .leftJoin(
      heartbeat,
      and(
        eq(heartbeat.roomId, players.roomId),
        eq(heartbeat.seat, players.seat),
      ),
    )
    .where(condition)
    .orderBy(asc(players.seat));
  const first = rows[0];
  if (first === undefined) {
    throw new ApiError("Room not found.", 404);
  }
  return {
    room: first.room,
    players: rows.flatMap((row) =>
      row.player === null
        ? []
        : [
            {
              ...row.player,
              lastSeen: row.refreshedLastSeen ?? row.player.lastSeen,
            },
          ],
    ),
  };
}

async function readPlayers(
  db: AppDatabase,
  roomId: string,
): Promise<PlayerRow[]> {
  return db
    .select()
    .from(players)
    .where(eq(players.roomId, roomId))
    .orderBy(asc(players.seat));
}

function toSnapshot(
  room: RoomRow,
  roomPlayers: readonly PlayerRow[],
  now = Date.now(),
): RoomSnapshot {
  return {
    id: room.id,
    code: room.code,
    gameId: room.gameId,
    config: room.config,
    maxPlayers: room.maxPlayers,
    version: room.version,
    presenceVersion: roomPlayers.reduce(
      (latest, player) => Math.max(latest, player.lastSeen.getTime()),
      0,
    ),
    autoStart: room.autoStart,
    status: room.status,
    state: room.state,
    currentPlayer: room.currentPlayer,
    deadline: room.deadline?.getTime() ?? null,
    hostSeat: room.hostSeat,
    winner: room.winnerSeat,
    players: roomPlayers.map((player) => ({
      sessionId: `seat-${player.seat}`,
      seat: player.seat,
      nickname: player.nickname,
      host: player.seat === room.hostSeat,
      connected: now - player.lastSeen.getTime() <= PLAYER_ACTIVE_MS,
      lastSeen: player.lastSeen.getTime(),
    })),
  };
}

async function authorize(
  db: AppDatabase,
  room: RoomRow,
  token: string,
): Promise<PlayerRow> {
  const tokenHash = hashSeatToken(token);
  const [player] = await db
    .select()
    .from(players)
    .where(and(eq(players.roomId, room.id), eq(players.tokenHash, tokenHash)))
    .limit(1);
  if (player === undefined) {
    throw new ApiError("Seat token is invalid.", 401);
  }
  return player;
}

function getCurrentPlayerIndex(room: RoomRow): number {
  if (room.currentPlayer === null || room.state === null) {
    throw new ApiError("Room has no active turn.", 409);
  }
  return room.currentPlayer;
}

async function commitTimeout(db: AppDatabase, room: RoomRow): Promise<boolean> {
  if (room.state === null || room.currentPlayer === null) {
    throw new ApiError("Playing room has no game state.", 500);
  }
  const game = getGame(room.gameId);
  if (game === undefined) {
    throw new ApiError("Room game is no longer registered.", 500);
  }

  const currentPlayer = getCurrentPlayerIndex(room);
  const timeoutStreak = room.timeoutStreak + 1;
  let nextState: unknown;
  let nextStatus: RoomRow["status"] = "playing";
  let nextWinner: number | null = null;
  let nextCurrentPlayer: number;

  if (timeoutStreak >= TIMEOUT_FORFEIT_STREAK) {
    nextCurrentPlayer = (currentPlayer + 1) % room.maxPlayers;
    nextWinner = nextCurrentPlayer;
    nextStatus = "finished";
    nextState = room.state;
  } else {
    nextState =
      game.timeoutMove === undefined
        ? game.skipTurn(room.state, currentPlayer)
        : game.timeoutMove(room.state, currentPlayer);
    nextCurrentPlayer = game.currentPlayer(nextState);
    const gameWinner = game.getWinner(nextState);
    if (gameWinner !== null) {
      nextWinner = gameWinner;
      nextStatus = "finished";
    }
  }

  const now = new Date();
  const [updated] = await db
    .update(rooms)
    .set({
      state: nextState,
      currentPlayer: nextStatus === "finished" ? null : nextCurrentPlayer,
      status: nextStatus,
      winnerSeat: nextWinner,
      deadline:
        nextStatus === "finished"
          ? null
          : new Date(now.getTime() + room.turnTimeMs),
      timeoutStreak,
      version: room.version + 1,
      updatedAt: now,
    })
    .where(and(eq(rooms.id, room.id), eq(rooms.version, room.version)))
    .returning({ id: rooms.id });
  if (updated === undefined) {
    return false;
  }
  await publishRoomUpdate(room.code, room.version + 1);
  return true;
}

async function reconcileExpiredTurn(
  db: AppDatabase,
  initialRoom: RoomRow,
): Promise<RoomRow> {
  let room = initialRoom;
  for (let attempt = 0; attempt < MAX_TIMEOUT_RETRIES; attempt += 1) {
    if (
      room.status !== "playing" ||
      room.deadline === null ||
      room.deadline.getTime() > Date.now()
    ) {
      return room;
    }
    if (!(await commitTimeout(db, room))) {
      room = await readRoom(db, room.code);
      continue;
    }
    room = await readRoom(db, room.code);
  }
  if (
    room.status === "playing" &&
    room.deadline !== null &&
    room.deadline.getTime() <= Date.now()
  ) {
    throw new ApiError(
      "Room changed concurrently; retry this request.",
      409,
      toSnapshot(room, await readPlayers(db, room.id)),
    );
  }
  return room;
}

async function authorizedSnapshot(
  db: AppDatabase,
  request: Request,
  code: string,
): Promise<{
  room: RoomRow;
  player: PlayerRow;
  roomPlayers: PlayerRow[];
  snapshot: RoomSnapshot;
}> {
  const token = getToken(request);
  if (!checkRateLimit(request, hashSeatToken(token))) {
    throw new ApiError("Rate limit exceeded.", 429);
  }
  const tokenHash = hashSeatToken(token);
  const initial = await readRoomAndPlayers(db, code, tokenHash);
  let room = initial.room;
  const roomPlayers = initial.players;
  const player = roomPlayers.find(
    (candidate) => candidate.tokenHash === tokenHash,
  );
  if (player === undefined) {
    throw new ApiError("Seat token is invalid.", 401);
  }
  if (
    room.status === "playing" &&
    room.deadline !== null &&
    room.deadline.getTime() <= Date.now()
  ) {
    room = await reconcileExpiredTurn(db, room);
  }
  return {
    room,
    player,
    roomPlayers,
    snapshot: toSnapshot(room, roomPlayers),
  };
}

async function stateConflict(
  db: AppDatabase,
  room: RoomRow,
  message = "Room state changed. The latest state is included.",
): Promise<never> {
  throw new ApiError(
    message,
    409,
    toSnapshot(room, await readPlayers(db, room.id)),
  );
}

export function createRoom(
  request: Request,
  db: AppDatabase,
): Promise<Response> {
  return route(async () => {
    if (!checkRateLimit(request)) {
      return rateLimitResponse();
    }
    const parsed = await parseJson(request, createRoomBodySchema);
    if (!parsed.success) {
      return parsed.response;
    }
    const input = parsed.data;
    const game = getGame(input.gameId);
    if (game === undefined) {
      throw new ApiError("Unknown game id.", 404);
    }
    const maxPlayers = input.maxPlayers ?? game.maxPlayers;
    if (maxPlayers < game.minPlayers || maxPlayers > game.maxPlayers) {
      throw new ApiError(
        `maxPlayers must be between ${game.minPlayers} and ${game.maxPlayers}.`,
        400,
      );
    }
    const validatedConfig =
      input.config.goalMode === undefined && maxPlayers === 2
        ? { ...input.config, goalMode: "opposite-edge" }
        : input.config.goalMode === undefined && maxPlayers === 4
          ? { ...input.config, goalMode: "center" }
          : input.config;
    try {
      game.initState(maxPlayers, validatedConfig);
    } catch (error) {
      throw new ApiError(
        error instanceof Error
          ? error.message
          : "Game configuration is invalid.",
        400,
      );
    }

    for (let attempt = 0; attempt < 5; attempt += 1) {
      const code = createRoomCode();
      const id = crypto.randomUUID();
      const token = createSeatToken();
      try {
        const inserted = await db.execute(sql`
          WITH created_room AS (
            INSERT INTO rooms (
              id, code, game_id, config, max_players, turn_time_ms,
              is_public, host_seat
            )
            VALUES (
              ${id}::uuid, ${code}, ${game.id},
              ${JSON.stringify(validatedConfig)}::jsonb, ${maxPlayers},
              ${input.turnTimeMs}, ${input.isPublic}, 0
            )
            RETURNING id
          ), created_player AS (
            INSERT INTO players (room_id, seat, nickname, token_hash)
            SELECT id, 0, ${input.nickname}, ${hashSeatToken(token)}
            FROM created_room
            RETURNING room_id
          )
          SELECT room_id FROM created_player
        `);
        if (resultRows(inserted).length !== 1) {
          throw new ApiError("Could not create the room.", 503);
        }
        const room = await readRoom(db, code);
        const snapshot = toSnapshot(room, await readPlayers(db, id));
        return Response.json(
          { room: snapshot, seatToken: token, seat: 0 },
          { status: 201 },
        );
      } catch (error) {
        if (
          error !== null &&
          typeof error === "object" &&
          "code" in error &&
          error.code === "23505"
        ) {
          continue;
        }
        throw error;
      }
    }
    throw new ApiError("Could not allocate a unique room code.", 503);
  });
}

async function startFullMatchmadeRoom(
  db: AppDatabase,
  roomId: string,
): Promise<RoomRow> {
  for (let attempt = 0; attempt < MAX_TIMEOUT_RETRIES; attempt += 1) {
    const room = await readRoom(db, roomId);
    if (!room.autoStart || room.status !== "waiting") {
      return room;
    }
    const roomPlayers = await readPlayers(db, room.id);
    if (roomPlayers.length < room.maxPlayers) {
      return room;
    }
    if (roomPlayers.length > room.maxPlayers) {
      throw new ApiError("Room has more players than its capacity.", 500);
    }
    const game = getGame(room.gameId);
    if (game === undefined) {
      throw new ApiError("Room game is no longer registered.", 500);
    }
    const state = game.initState(roomPlayers.length, room.config);
    const now = new Date();
    const [started] = await db
      .update(rooms)
      .set({
        state,
        status: "playing",
        currentPlayer: game.currentPlayer(state),
        deadline: new Date(now.getTime() + room.turnTimeMs),
        timeoutStreak: 0,
        version: room.version + 1,
        updatedAt: now,
      })
      .where(
        and(
          eq(rooms.id, room.id),
          eq(rooms.version, room.version),
          eq(rooms.status, "waiting"),
        ),
      )
      .returning({ id: rooms.id });
    if (started !== undefined) {
      const updatedRoom = await readRoom(db, room.id);
      await publishRoomUpdate(updatedRoom.code, updatedRoom.version);
      return updatedRoom;
    }
  }
  throw new ApiError("Could not start the full room; retry matchmaking.", 409);
}

export function matchmakeRoom(
  request: Request,
  db: AppDatabase,
): Promise<Response> {
  return route(async () => {
    if (!checkRateLimit(request)) {
      return rateLimitResponse();
    }
    const parsed = await parseJson(request, matchmakeBodySchema);
    if (!parsed.success) {
      return parsed.response;
    }
    const game = getGame(parsed.data.gameId);
    if (game === undefined) {
      throw new ApiError("Unknown game id.", 404);
    }
    const playerCount = parsed.data.maxPlayers;
    if (playerCount < game.minPlayers || playerCount > game.maxPlayers) {
      throw new ApiError(
        `maxPlayers must be between ${game.minPlayers} and ${game.maxPlayers}.`,
        400,
      );
    }
    try {
      game.initState(playerCount);
    } catch (error) {
      throw new ApiError(
        error instanceof Error
          ? error.message
          : "Game configuration is invalid.",
        400,
      );
    }

    for (let attempt = 0; attempt < 3; attempt += 1) {
      const id = crypto.randomUUID();
      const code = createRoomCode();
      const seatToken = createSeatToken();
      try {
        const allocation = await db.execute(sql`
          WITH matchmaking_lock AS MATERIALIZED (
            SELECT pg_advisory_xact_lock(
              hashtext(${game.id}),
              ${playerCount}
            )
          ), eligible_room AS MATERIALIZED (
            SELECT r.id, r.version, r.max_players
            FROM rooms AS r
            CROSS JOIN matchmaking_lock
            WHERE r.game_id = ${game.id}
              AND r.max_players = ${playerCount}
              AND r.is_public = true
              AND r.status = 'waiting'
              AND EXISTS (
                SELECT 1 FROM players AS active
                WHERE active.room_id = r.id
                  AND active.last_seen > now() - interval '15 seconds'
              )
              AND NOT EXISTS (
                SELECT 1 FROM players AS stale
                WHERE stale.room_id = r.id
                  AND stale.last_seen <= now() - interval '15 seconds'
              )
              AND (
                SELECT count(*) FROM players AS seated
                WHERE seated.room_id = r.id
              ) < r.max_players
            ORDER BY r.created_at ASC, r.id ASC
            LIMIT 1
          ), changed_room AS (
            UPDATE rooms AS r
            SET version = r.version + 1,
                auto_start = true,
                updated_at = now()
            FROM eligible_room
            WHERE r.id = eligible_room.id
              AND r.version = eligible_room.version
              AND r.status = 'waiting'
            RETURNING r.id, r.max_players
          ), next_seat AS (
            SELECT changed_room.id, candidate.seat
            FROM changed_room
            CROSS JOIN LATERAL generate_series(
              0,
              changed_room.max_players - 1
            ) AS candidate(seat)
            WHERE NOT EXISTS (
              SELECT 1 FROM players AS occupied
              WHERE occupied.room_id = changed_room.id
                AND occupied.seat = candidate.seat
            )
            ORDER BY candidate.seat ASC
            LIMIT 1
          ), joined_player AS (
            INSERT INTO players (room_id, seat, nickname, token_hash)
            SELECT id, seat, ${parsed.data.nickname}, ${hashSeatToken(seatToken)}
            FROM next_seat
            RETURNING room_id, seat
          ), created_room AS (
            INSERT INTO rooms (
              id, code, game_id, config, status, version, host_seat,
              is_public, max_players, auto_start
            )
            SELECT
              ${id}::uuid, ${code}, ${game.id}, '{}'::jsonb, 'waiting',
              0, 0, true, ${playerCount}, true
            WHERE NOT EXISTS (SELECT 1 FROM eligible_room)
              AND NOT EXISTS (SELECT 1 FROM joined_player)
            RETURNING id
          ), created_player AS (
            INSERT INTO players (room_id, seat, nickname, token_hash)
            SELECT id, 0, ${parsed.data.nickname}, ${hashSeatToken(seatToken)}
            FROM created_room
            RETURNING room_id, seat
          )
          SELECT room_id, seat FROM joined_player
          UNION ALL
          SELECT room_id, seat FROM created_player
        `);
        const row = resultRows(allocation)[0];
        if (
          row === undefined ||
          typeof row.room_id !== "string" ||
          typeof row.seat !== "number"
        ) {
          continue;
        }
        const room = await startFullMatchmadeRoom(db, row.room_id);
        if (room.status === "waiting") {
          await publishRoomUpdate(room.code, room.version);
        }
        return Response.json(
          {
            room: toSnapshot(room, await readPlayers(db, room.id)),
            seatToken,
            seat: row.seat,
          },
          { status: 201 },
        );
      } catch (error) {
        if (
          error !== null &&
          typeof error === "object" &&
          "code" in error &&
          (error.code === "23505" ||
            error.code === "40001" ||
            error.code === "40P01")
        ) {
          continue;
        }
        throw error;
      }
    }
    throw new ApiError("Could not allocate a matchmaking seat.", 503);
  });
}

export function joinRoom(
  request: Request,
  db: AppDatabase,
  code: string,
): Promise<Response> {
  return route(async () => {
    const token = request.headers.get(TOKEN_HEADER) ?? undefined;
    if (
      !checkRateLimit(
        request,
        token === undefined ? undefined : hashSeatToken(token),
      )
    ) {
      return rateLimitResponse();
    }
    const parsed = await parseJson(request, joinRoomBodySchema);
    if (!parsed.success) {
      return parsed.response;
    }
    let room = await readRoom(db, code);
    if (token !== undefined) {
      const player = await authorize(db, room, token);
      room = await reconcileExpiredTurn(db, room);
      await db
        .update(players)
        .set({ lastSeen: new Date() })
        .where(and(eq(players.roomId, room.id), eq(players.seat, player.seat)));
      if (room.autoStart) {
        room = await startFullMatchmadeRoom(db, room.id);
      } else {
        await publishRoomUpdate(room.code, room.version);
      }
      return Response.json({
        room: toSnapshot(room, await readPlayers(db, room.id)),
        seat: player.seat,
      });
    }
    if (room.status !== "waiting") {
      throw new ApiError("This room has already started.", 409);
    }
    const tokenForSeat = createSeatToken();
    const joined = await db.execute(sql`
      WITH changed_room AS (
        UPDATE rooms
        SET version = version + 1, updated_at = now()
        WHERE id = ${room.id}::uuid
          AND version = ${room.version}
          AND status = 'waiting'
          AND (
            SELECT count(*) FROM players
            WHERE players.room_id = rooms.id
          ) < rooms.max_players
        RETURNING id, max_players
      ), next_seat AS (
        SELECT changed_room.id, candidate.seat
        FROM changed_room
        CROSS JOIN LATERAL generate_series(0, changed_room.max_players - 1)
          AS candidate(seat)
        WHERE NOT EXISTS (
          SELECT 1 FROM players
          WHERE players.room_id = changed_room.id
            AND players.seat = candidate.seat
        )
        ORDER BY candidate.seat
        LIMIT 1
      ), added_player AS (
        INSERT INTO players (room_id, seat, nickname, token_hash)
        SELECT id, seat, ${parsed.data.nickname}, ${hashSeatToken(tokenForSeat)}
        FROM next_seat
        RETURNING seat
      )
      SELECT seat FROM added_player
    `);
    const seat = resultRows(joined)[0]?.seat;
    if (typeof seat !== "number") {
      const latest = await readRoom(db, room.code);
      const seatedPlayers = await readPlayers(db, room.id);
      if (latest.status !== "waiting") {
        throw new ApiError("This room has already started.", 409);
      }
      if (seatedPlayers.length >= latest.maxPlayers) {
        throw new ApiError("This room is full.", 409);
      }
      return stateConflict(
        db,
        latest,
        "Room changed concurrently; retry joining.",
      );
    }
    room = await readRoom(db, room.code);
    if (room.autoStart) {
      room = await startFullMatchmadeRoom(db, room.id);
    } else {
      await publishRoomUpdate(room.code, room.version);
    }
    return Response.json(
      {
        room: toSnapshot(room, await readPlayers(db, room.id)),
        seatToken: tokenForSeat,
        seat,
      },
      { status: 201 },
    );
  });
}

export function getRoom(
  request: Request,
  db: AppDatabase,
  code: string,
): Promise<Response> {
  return timedRoute(db, async (db) => {
    const { room, snapshot } = await authorizedSnapshot(db, request, code);
    const sinceRaw = new URL(request.url).searchParams.get("since");
    const since = sinceRaw === null ? null : Number(sinceRaw);
    const presenceRaw = new URL(request.url).searchParams.get("presence");
    const presence = presenceRaw === null ? null : Number(presenceRaw);
    if (
      sinceRaw !== null &&
      (!Number.isSafeInteger(since) || Number(since) < 0)
    ) {
      throw new ApiError("since must be a non-negative integer.", 400);
    }
    if (
      presenceRaw !== null &&
      (!Number.isSafeInteger(presence) || Number(presence) < 0)
    ) {
      throw new ApiError("presence must be a non-negative integer.", 400);
    }
    if (
      since !== null &&
      Number.isSafeInteger(since) &&
      since === room.version &&
      presence === snapshot.presenceVersion
    ) {
      return new Response(null, {
        status: 304,
        headers: {
          etag: `"${room.version}"`,
          "cache-control": "no-store",
        },
      });
    }
    return Response.json(snapshot, {
      headers: { etag: `"${room.version}"`, "cache-control": "no-store" },
    });
  });
}

export function getLobby(request: Request, db: AppDatabase): Promise<Response> {
  return timedRoute(db, async (db) => {
    if (!checkRateLimit(request)) {
      return rateLimitResponse();
    }
    const now = new Date();
    await db.delete(rooms).where(
      or(
        and(
          eq(rooms.status, "finished"),
          lt(rooms.updatedAt, new Date(now.getTime() - FINISHED_ROOM_TTL_MS)),
        ),
        and(
          eq(rooms.status, "waiting"),
          lt(
            rooms.updatedAt,
            new Date(now.getTime() - EMPTY_WAITING_ROOM_TTL_MS),
          ),
          notExists(
            db
              .select({ one: sql`1` })
              .from(players)
              .where(eq(players.roomId, rooms.id)),
          ),
        ),
      ),
    );
    const activePlayers = await db
      .select({ nickname: players.nickname })
      .from(players)
      .where(gt(players.lastSeen, new Date(now.getTime() - PLAYER_ACTIVE_MS)));
    const listingRows = await db
      .select({
        id: rooms.id,
        code: rooms.code,
        gameId: rooms.gameId,
        maxPlayers: rooms.maxPlayers,
        hostSeat: rooms.hostSeat,
        seat: players.seat,
        nickname: players.nickname,
      })
      .from(rooms)
      .leftJoin(players, eq(players.roomId, rooms.id))
      .where(and(eq(rooms.isPublic, true), eq(rooms.status, "waiting")))
      .orderBy(asc(rooms.createdAt), asc(players.seat));
    const roomsById = new Map<
      string,
      {
        id: string;
        code: string;
        gameId: string;
        maxPlayers: number;
        hostSeat: number | null;
        hostName: string | null;
        players: number;
      }
    >();
    for (const row of listingRows) {
      let listing = roomsById.get(row.id);
      if (listing === undefined) {
        listing = {
          id: row.id,
          code: row.code,
          gameId: row.gameId,
          maxPlayers: row.maxPlayers,
          hostSeat: row.hostSeat,
          hostName: null,
          players: 0,
        };
        roomsById.set(row.id, listing);
      }
      if (row.seat !== null) {
        listing.players += 1;
        if (row.seat === row.hostSeat) {
          listing.hostName = row.nickname;
        }
      }
    }
    const openRooms = [...roomsById.values()]
      .filter((listing) => listing.players < listing.maxPlayers)
      .map((listing) => ({
        id: listing.id,
        code: listing.code,
        gameId: listing.gameId,
        maxPlayers: listing.maxPlayers,
        hostName: listing.hostName ?? "Waiting for host",
        players: listing.players,
        status: "waiting" as const,
      }));
    return Response.json(
      {
        rooms: openRooms,
        onlinePlayers: activePlayers.length,
        recentPlayers: [
          ...new Set(activePlayers.map((player) => player.nickname)),
        ],
      },
      { headers: { "cache-control": "no-store" } },
    );
  });
}

export function startRoom(
  request: Request,
  db: AppDatabase,
  code: string,
): Promise<Response> {
  return route(async () => {
    const { room, player } = await authorizedSnapshot(db, request, code);
    if (player.seat !== room.hostSeat) {
      throw new ApiError("Only the host can start the game.", 403);
    }
    const parsed = await parseJson(request, versionBodySchema);
    if (!parsed.success) {
      return parsed.response;
    }
    if (room.status !== "waiting") {
      throw new ApiError("The room is not waiting to start.", 409);
    }
    if (parsed.data.version !== room.version) {
      return stateConflict(db, room);
    }
    const game = getGame(room.gameId);
    if (game === undefined) {
      throw new ApiError("Room game is no longer registered.", 500);
    }
    const roomPlayers = await readPlayers(db, room.id);
    if (
      roomPlayers.length < game.minPlayers ||
      roomPlayers.length !== room.maxPlayers
    ) {
      throw new ApiError(
        `Start requires exactly ${room.maxPlayers} players.`,
        400,
      );
    }
    let state: unknown;
    try {
      state = game.initState(roomPlayers.length, room.config);
    } catch (error) {
      throw new ApiError(
        error instanceof Error
          ? error.message
          : "Game configuration is invalid.",
        400,
      );
    }
    const [updated] = await db
      .update(rooms)
      .set({
        state,
        status: "playing",
        currentPlayer: game.currentPlayer(state),
        deadline: new Date(Date.now() + room.turnTimeMs),
        timeoutStreak: 0,
        version: room.version + 1,
        updatedAt: new Date(),
      })
      .where(and(eq(rooms.id, room.id), eq(rooms.version, room.version)))
      .returning({ id: rooms.id });
    if (updated === undefined) {
      return stateConflict(db, await readRoom(db, room.code));
    }
    const latest = await readRoom(db, room.code);
    await publishRoomUpdate(latest.code, latest.version);
    return Response.json(toSnapshot(latest, await readPlayers(db, room.id)));
  });
}

export function moveRoom(
  request: Request,
  db: AppDatabase,
  code: string,
): Promise<Response> {
  return timedRoute(db, async (db) => {
    const { room, player, roomPlayers } = await authorizedSnapshot(
      db,
      request,
      code,
    );
    const parsed = await parseJson(request, moveBodySchema);
    if (!parsed.success) {
      return parsed.response;
    }
    if (room.status !== "playing" || room.state === null) {
      throw new ApiError("The game is not in progress.", 409);
    }
    if (parsed.data.version !== room.version) {
      return stateConflict(db, room);
    }
    const game = getGame(room.gameId);
    if (game === undefined) {
      throw new ApiError("Room game is no longer registered.", 500);
    }
    const validation = game.validateMove(
      room.state,
      player.seat,
      parsed.data.move,
    );
    if (!validation.ok) {
      throw new ApiError(validation.reason, 400);
    }
    let state: unknown;
    try {
      state = game.applyMove(room.state, player.seat, parsed.data.move);
    } catch (error) {
      throw new ApiError(
        error instanceof Error ? error.message : "Move could not be applied.",
        400,
      );
    }
    const winner = game.getWinner(state);
    const [updated] = await db
      .update(rooms)
      .set({
        state,
        currentPlayer: winner === null ? game.currentPlayer(state) : null,
        status: winner === null ? "playing" : "finished",
        winnerSeat: winner,
        deadline:
          winner === null ? new Date(Date.now() + room.turnTimeMs) : null,
        timeoutStreak: 0,
        version: room.version + 1,
        updatedAt: new Date(),
      })
      .where(and(eq(rooms.id, room.id), eq(rooms.version, room.version)))
      .returning();
    if (updated === undefined) {
      return stateConflict(db, await readRoom(db, room.code));
    }
    await publishRoomUpdate(updated.code, updated.version);
    return Response.json(toSnapshot(updated, roomPlayers));
  });
}

export function rematchRoom(
  request: Request,
  db: AppDatabase,
  code: string,
): Promise<Response> {
  return route(async () => {
    const { room, player } = await authorizedSnapshot(db, request, code);
    if (player.seat !== room.hostSeat) {
      throw new ApiError("Only the host can start a rematch.", 403);
    }
    const parsed = await parseJson(request, versionBodySchema);
    if (!parsed.success) {
      return parsed.response;
    }
    if (room.status !== "finished") {
      throw new ApiError(
        "A rematch is only available after the game ends.",
        409,
      );
    }
    if (parsed.data.version !== room.version) {
      return stateConflict(db, room);
    }
    const game = getGame(room.gameId);
    if (game === undefined) {
      throw new ApiError("Room game is no longer registered.", 500);
    }
    const roomPlayers = await readPlayers(db, room.id);
    try {
      game.initState(roomPlayers.length, room.config);
    } catch (error) {
      throw new ApiError(
        error instanceof Error
          ? error.message
          : "Game configuration is invalid.",
        400,
      );
    }
    const [updated] = await db
      .update(rooms)
      .set({
        state: null,
        currentPlayer: null,
        status: "waiting",
        winnerSeat: null,
        deadline: null,
        timeoutStreak: 0,
        version: room.version + 1,
        updatedAt: new Date(),
      })
      .where(and(eq(rooms.id, room.id), eq(rooms.version, room.version)))
      .returning({ id: rooms.id });
    if (updated === undefined) {
      return stateConflict(db, await readRoom(db, room.code));
    }
    const latest = await readRoom(db, room.code);
    await publishRoomUpdate(latest.code, latest.version);
    return Response.json(toSnapshot(latest, await readPlayers(db, room.id)));
  });
}

export function leaveRoom(
  request: Request,
  db: AppDatabase,
  code: string,
): Promise<Response> {
  return route(async () => {
    const { room, player } = await authorizedSnapshot(db, request, code);
    const parsed = await parseJson(request, emptyBodySchema);
    if (!parsed.success) {
      return parsed.response;
    }
    const replacementTokenHash = hashSeatToken(createSeatToken());
    if (room.status === "waiting") {
      const left = await db.execute(sql`
        WITH changed_room AS (
          UPDATE rooms
          SET host_seat = CASE
            WHEN host_seat = ${player.seat} THEN (
              SELECT min(seat) FROM players
              WHERE room_id = ${room.id}::uuid AND seat <> ${player.seat}
            )
            ELSE host_seat
          END,
          version = version + 1,
          updated_at = now()
          WHERE id = ${room.id}::uuid AND version = ${room.version}
          RETURNING id
        ), removed_player AS (
          DELETE FROM players
          WHERE room_id IN (SELECT id FROM changed_room)
            AND seat = ${player.seat}
          RETURNING room_id, seat
        )
        SELECT seat FROM removed_player
      `);
      if (resultRows(left).length === 0) {
        return stateConflict(
          db,
          await readRoom(db, room.code),
          "Room state changed. Retry leaving.",
        );
      }
      await db.delete(rooms).where(
        and(
          eq(rooms.id, room.id),
          notExists(
            db
              .select({ one: sql`1` })
              .from(players)
              .where(eq(players.roomId, rooms.id)),
          ),
        ),
      );
    } else {
      const left = await db.execute(sql`
        WITH changed_room AS (
          UPDATE rooms
          SET version = version + 1, updated_at = now()
          WHERE id = ${room.id}::uuid AND version = ${room.version}
          RETURNING id
        ), marked_player AS (
          UPDATE players
          SET token_hash = ${replacementTokenHash},
              last_seen = now() - interval '1 hour'
          WHERE room_id = ${room.id}::uuid
            AND seat = ${player.seat}
            AND EXISTS (SELECT 1 FROM changed_room)
          RETURNING seat
        )
        SELECT seat FROM marked_player
      `);
      if (resultRows(left).length === 0) {
        return stateConflict(db, await readRoom(db, room.code));
      }
    }
    await publishRoomUpdate(room.code, room.version + 1);
    return Response.json({ status: "left" });
  });
}
