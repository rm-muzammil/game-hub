import { Client } from "@colyseus/sdk";
import {
  getLegalMoves,
  type WallRushState,
  type WallRushMove,
} from "@game-hub/engine";
import { z } from "zod";

interface BotArguments {
  readonly server: string;
  readonly nickname: string;
  readonly code: string | undefined;
  readonly create: boolean;
  readonly players: number;
}

interface RoomReference {
  readonly roomId: string;
  readonly code: string;
}

const positionSchema = z.object({
  row: z.number().int(),
  col: z.number().int(),
});

const wallRushStateSchema = z.object({
  config: z.object({
    boardSize: z.number().int(),
    wallCount: z.number().int(),
    goalMode: z.enum(["opposite-edge", "center"]),
  }),
  players: z.array(
    z.object({
      position: positionSchema,
      wallsRemaining: z.number().int(),
    }),
  ),
  walls: z.array(
    z.object({
      row: z.number().int(),
      col: z.number().int(),
      orientation: z.enum(["horizontal", "vertical"]),
    }),
  ),
  currentPlayer: z.number().int(),
});

const stateMessageSchema = z.object({
  version: z.number().int(),
  state: z.unknown(),
  currentPlayer: z.number().int().nullable(),
  players: z.array(
    z.object({
      sessionId: z.string(),
      nickname: z.string(),
      seat: z.number().int().nullable(),
      connected: z.boolean(),
      host: z.boolean(),
    }),
  ),
  status: z.enum(["waiting", "playing", "finished"]),
  deadline: z.number().nullable(),
});

function parseArguments(argv: readonly string[]): BotArguments {
  const values = new Map<string, string>();
  const flags = new Set<string>();
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === "--") {
      continue;
    }
    if (argument === "--create") {
      flags.add(argument);
      continue;
    }
    if (argument?.startsWith("--")) {
      const value = argv[index + 1];
      if (value === undefined || value.startsWith("--")) {
        throw new Error(`Missing value for ${argument}`);
      }
      values.set(argument, value);
      index += 1;
    }
  }

  const server = values.get("--server") ?? "http://localhost:2567";
  const nickname = values.get("--nickname") ?? `Bot-${process.pid}`;
  const players = Number(values.get("--players") ?? 4);
  const code = values.get("--code")?.trim().toUpperCase();
  const create = flags.has("--create");
  if (!server.startsWith("http://") && !server.startsWith("https://")) {
    throw new Error("--server must use http:// or https://");
  }
  if (create === (code !== undefined)) {
    throw new Error("Provide either --create or --code, but not both");
  }
  if (!Number.isInteger(players) || players < 2 || players > 4) {
    throw new Error("--players must be between 2 and 4");
  }
  if (nickname.trim().length === 0 || nickname.length > 24) {
    throw new Error("--nickname must be between 1 and 24 characters");
  }
  return { server, nickname, code, create, players };
}

async function createRoom(server: string): Promise<RoomReference> {
  const response = await fetch(new URL("/rooms", server), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      gameId: "wall-rush",
      isPublic: false,
    }),
  });
  const body: unknown = await response.json();
  const parsed = z
    .object({ roomId: z.string(), code: z.string() })
    .safeParse(body);
  if (!response.ok || !parsed.success) {
    throw new Error(`Room creation failed (${response.status})`);
  }
  return parsed.data;
}

async function lookupRoom(
  server: string,
  code: string,
): Promise<RoomReference> {
  const response = await fetch(
    new URL(`/rooms/code/${encodeURIComponent(code)}`, server),
  );
  const body: unknown = await response.json();
  const parsed = z
    .object({ roomId: z.string(), code: z.string() })
    .safeParse(body);
  if (!response.ok || !parsed.success) {
    throw new Error(`Room lookup failed (${response.status})`);
  }
  return parsed.data;
}

function isWallRushState(value: unknown): value is WallRushState {
  return wallRushStateSchema.safeParse(value).success;
}

async function main(): Promise<void> {
  const args = parseArguments(process.argv.slice(2));
  const reference = args.create
    ? await createRoom(args.server)
    : await lookupRoom(args.server, args.code ?? "");
  const client = new Client(args.server);
  const room = await client.joinById(reference.roomId, {
    nickname: args.nickname,
  });
  let startRequested = false;
  let actedVersion = -1;

  console.log(
    `${args.nickname} joined ${reference.roomId} (code ${reference.code})`,
  );
  if (args.create) {
    console.log(`Share code ${reference.code} with the other bots`);
  }

  room.onMessage("state", (payload: unknown) => {
    const parsed = stateMessageSchema.safeParse(payload);
    if (!parsed.success) {
      console.error("Received malformed state from server");
      return;
    }
    const snapshot = parsed.data;
    const ownPlayer = snapshot.players.find(
      (player) => player.sessionId === room.sessionId,
    );
    if (snapshot.status === "waiting") {
      const seatCount = snapshot.players.filter(
        (player) => player.seat !== null,
      ).length;
      if (
        args.create &&
        ownPlayer?.host === true &&
        seatCount >= args.players &&
        !startRequested
      ) {
        startRequested = true;
        room.send("start", {});
      }
      return;
    }

    if (
      snapshot.status !== "playing" ||
      snapshot.currentPlayer === null ||
      ownPlayer?.seat !== snapshot.currentPlayer ||
      snapshot.version === actedVersion
    ) {
      return;
    }
    if (!isWallRushState(snapshot.state)) {
      console.error("The bot supports random moves for WallRush only");
      return;
    }

    const moves: WallRushMove[] = getLegalMoves(
      snapshot.state,
      snapshot.currentPlayer,
    );
    const move = moves[Math.floor(Math.random() * moves.length)];
    if (move === undefined) {
      console.error("The engine returned no legal move");
      return;
    }
    actedVersion = snapshot.version;
    setTimeout(() => room.send("move", { move }), 150);
  });

  room.onMessage("error", (payload: unknown) => {
    console.error("Server rejected bot action:", payload);
  });
  room.onMessage("gameOver", (payload: unknown) => {
    const result = z.object({ winner: z.number().int() }).safeParse(payload);
    if (result.success) {
      console.log(`Game over. Winner: seat ${result.data.winner}`);
    } else {
      console.error("Received malformed gameOver message");
    }
    void room.leave();
  });
  room.onLeave((code: number) => {
    console.log(`Disconnected from room (${code})`);
  });
  room.send("sync", {});
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
