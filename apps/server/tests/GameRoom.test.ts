import { boot, type ColyseusTestServer } from "@colyseus/testing";
import type { Room as ClientRoom } from "@colyseus/sdk";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createGameHubServer } from "../src/index.js";
import type { GameStateMessage, LobbySnapshot } from "../src/protocol/types.js";
import { roomDirectory } from "../src/rooms/roomDirectory.js";

const errorSchema = {
  parse(value: unknown): { reason: string } {
    if (
      value === null ||
      typeof value !== "object" ||
      !("reason" in value) ||
      typeof value.reason !== "string"
    ) {
      throw new Error("Malformed error message");
    }
    return { reason: value.reason };
  },
};

let testServer: ColyseusTestServer;
const originalEnvironment = {
  reconnect: process.env.RECONNECT_SECONDS,
  dispose: process.env.ROOM_DISPOSE_SECONDS,
  finishedDispose: process.env.FINISHED_DISPOSE_SECONDS,
};

function nextMessage<T>(
  room: ClientRoom,
  type: string,
  predicate: (payload: T) => boolean = () => true,
  timeoutMs = 5_000,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      unbind();
      reject(new Error(`Timed out waiting for "${type}" message`));
    }, timeoutMs);
    const unbind = room.onMessage(type, (payload: T) => {
      if (!predicate(payload)) {
        return;
      }
      clearTimeout(timer);
      unbind();
      resolve(payload);
    });
  });
}

async function createRoom(
  options: Record<string, unknown> = {},
): Promise<{ roomId: string; code: string }> {
  const room = await testServer.createRoom("game", {
    gameId: "wall-rush",
    isPublic: true,
    ...options,
  });
  const entry = roomDirectory.findById(room.roomId);
  if (entry === undefined) {
    throw new Error("Created room not present in the directory");
  }
  return { roomId: room.roomId, code: entry.roomCode };
}

async function join(roomId: string, nickname: string): Promise<ClientRoom> {
  const room = await testServer.sdk.joinById(roomId, { nickname });
  room.onMessage("state", () => undefined);
  room.onMessage("gameOver", () => undefined);
  return room;
}

async function startGame(host: ClientRoom): Promise<GameStateMessage> {
  const started = nextMessage<GameStateMessage>(
    host,
    "state",
    (message) => message.status === "playing",
  );
  host.send("start", {});
  return started;
}

async function finishTwoPlayerGame(
  host: ClientRoom,
  guest: ClientRoom,
): Promise<void> {
  let version = (await startGame(host)).version;
  const moves = [
    [host, { type: "move", to: { row: 1, col: 2 } }],
    [guest, { type: "move", to: { row: 4, col: 1 } }],
    [host, { type: "move", to: { row: 2, col: 2 } }],
    [guest, { type: "move", to: { row: 3, col: 1 } }],
    [host, { type: "move", to: { row: 3, col: 2 } }],
    [guest, { type: "move", to: { row: 3, col: 0 } }],
  ] as const;

  for (const [player, move] of moves) {
    const nextState = nextMessage<GameStateMessage>(
      host,
      "state",
      (message) => message.version > version,
    );
    player.send("move", { move });
    version = (await nextState).version;
  }

  const gameOver = nextMessage<{ winner: number }>(host, "gameOver");
  const finishedState = nextMessage<GameStateMessage>(
    host,
    "state",
    (message) => message.status === "finished",
  );
  host.send("move", {
    move: { type: "move", to: { row: 4, col: 2 } },
  });
  await expect(finishedState).resolves.toMatchObject({ status: "finished" });
  await expect(gameOver).resolves.toEqual({ winner: 0 });
}

beforeAll(async () => {
  process.env.RECONNECT_SECONDS = "1";
  process.env.ROOM_DISPOSE_SECONDS = "1";
  process.env.FINISHED_DISPOSE_SECONDS = "1";
  testServer = await boot(createGameHubServer());
});

afterAll(async () => {
  await testServer.cleanup();
  await testServer.shutdown();
  if (originalEnvironment.reconnect === undefined) {
    delete process.env.RECONNECT_SECONDS;
  } else {
    process.env.RECONNECT_SECONDS = originalEnvironment.reconnect;
  }
  if (originalEnvironment.dispose === undefined) {
    delete process.env.ROOM_DISPOSE_SECONDS;
  } else {
    process.env.ROOM_DISPOSE_SECONDS = originalEnvironment.dispose;
  }
  if (originalEnvironment.finishedDispose === undefined) {
    delete process.env.FINISHED_DISPOSE_SECONDS;
  } else {
    process.env.FINISHED_DISPOSE_SECONDS = originalEnvironment.finishedDispose;
  }
});

describe("generic GameRoom", () => {
  it("serves health and updates the lobby with public room activity", async () => {
    const health = await fetch("http://127.0.0.1:2568/health");
    await expect(health.json()).resolves.toEqual({ status: "ok" });

    const lobbyServerRoom = await testServer.createRoom("lobby");
    const lobby = await testServer.sdk.joinById(lobbyServerRoom.roomId);
    lobby.onMessage("lobby", () => undefined);
    const listingUpdate = nextMessage<LobbySnapshot>(
      lobby,
      "lobby",
      (snapshot) => snapshot.rooms.some((room) => room.gameId === "wall-rush"),
    );
    const { roomId } = await createRoom();
    const playerUpdate = nextMessage<LobbySnapshot>(
      lobby,
      "lobby",
      (snapshot) =>
        snapshot.onlinePlayers >= 2 &&
        snapshot.rooms.some((room) => room.id === roomId),
    );
    const host = await join(roomId, "Lobby player");
    const snapshot = await listingUpdate;
    expect(snapshot.rooms.some((room) => room.id === roomId)).toBe(true);
    expect((await playerUpdate).onlinePlayers).toBeGreaterThanOrEqual(2);
    await host.leave();
  });

  it("creates rooms with a short code and resolves the code to a joinable room id", async () => {
    const response = await fetch("http://127.0.0.1:2568/rooms", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ gameId: "wall-rush", isPublic: true }),
    });
    expect(response.status).toBe(201);
    const created = (await response.json()) as {
      roomId: string;
      code: string;
    };
    expect(created.code).toMatch(/^[A-HJKMNP-Z2-9]{5}$/);

    const lookup = await fetch(
      `http://127.0.0.1:2568/rooms/code/${created.code.toLowerCase()}`,
    );
    expect(lookup.status).toBe(200);
    await expect(lookup.json()).resolves.toEqual({
      roomId: created.roomId,
      code: created.code,
      gameId: "wall-rush",
      maxPlayers: 4,
    });

    const player = await join(created.roomId, "First");
    expect(player.sessionId).toBeTruthy();
  });

  it("enforces host-only start and rejects starts with too few players", async () => {
    const { roomId } = await createRoom();
    const host = await join(roomId, "Host");
    const guest = await join(roomId, "Guest");

    const hostOnlyError = nextMessage<unknown>(guest, "error");
    guest.send("start", {});
    expect(errorSchema.parse(await hostOnlyError).reason).toMatch(/host/);

    await guest.leave();
    const tooFewError = nextMessage<unknown>(host, "error");
    host.send("start", {});
    expect(errorSchema.parse(await tooFewError).reason).toMatch(
      /requires 2-4 players/,
    );
  });

  it("limits seats to the requested capacity while allowing spectators", async () => {
    const { roomId } = await createRoom({ maxPlayers: 2 });
    const players: ClientRoom[] = [];
    for (const nickname of ["Host", "Guest", "Spectator"]) {
      players.push(await join(roomId, nickname));
    }

    const stateMessage = nextMessage<GameStateMessage>(
      players[0]!,
      "state",
      (message) => message.players.length === 3,
    );
    players[0]!.send("sync", {});
    const snapshot = await stateMessage;
    expect(
      snapshot.players.filter((player) => player.seat !== null),
    ).toHaveLength(2);
    expect(
      snapshot.players.find((player) => player.nickname === "Spectator")?.seat,
    ).toBeNull();
  });

  it("seats no more than the game's maximum and treats additional joiners as spectators", async () => {
    const { roomId } = await createRoom();
    const nicknames = ["Host", "Player 2", "Player 3", "Player 4", "Spectator"];
    const players: ClientRoom[] = [];
    for (const nickname of nicknames) {
      players.push(await join(roomId, nickname));
    }
    const hostName = roomDirectory.findById(roomId)?.hostName;
    const host = players[nicknames.indexOf(hostName ?? "")];
    if (host === undefined) {
      throw new Error("Host did not join");
    }
    const started = await startGame(host);
    expect(
      started.players.filter((player) => player.seat !== null),
    ).toHaveLength(4);
    expect(
      started.players.find((player) => player.nickname === "Spectator")?.seat,
    ).toBeNull();
  });

  it("validates moves on the server, rejects out-of-turn/illegal moves, and applies legal moves", async () => {
    const { roomId } = await createRoom();
    const host = await join(roomId, "Host");
    const guest = await join(roomId, "Guest");
    await startGame(host);

    const outOfTurnError = nextMessage<unknown>(guest, "error");
    guest.send("move", {
      move: { type: "move", to: { row: 7, col: 4 } },
    });
    expect(errorSchema.parse(await outOfTurnError).reason).toMatch(/turn/);

    const invalidMoveError = nextMessage<unknown>(host, "error");
    host.send("move", {
      move: { type: "move", to: { row: 2, col: 4 } },
    });
    expect(errorSchema.parse(await invalidMoveError).reason).toMatch(/Illegal/);

    const updatedState = nextMessage<GameStateMessage>(
      host,
      "state",
      (message) => {
        const state = message.state as {
          players?: { position?: { row?: number; col?: number } }[];
        } | null;
        return (
          message.status === "playing" &&
          state?.players?.[0]?.position?.row === 1 &&
          state.players[0]?.position?.col === 4
        );
      },
    );
    host.send("move", {
      move: { type: "move", to: { row: 1, col: 4 } },
    });
    expect((await updatedState).version).toBeGreaterThan(0);
  });

  it("rejects extra fields in client messages", async () => {
    const { roomId } = await createRoom();
    const host = await join(roomId, "Host");
    const error = nextMessage<unknown>(host, "error");
    host.send("start", { winner: 0 });
    expect(errorSchema.parse(await error).reason).toMatch(/Malformed start/);
  });

  it("skips a timed-out turn and broadcasts the next deadline", async () => {
    const { roomId } = await createRoom({ turnTimeMs: 250 });
    const host = await join(roomId, "Host");
    await join(roomId, "Guest");
    const started = await startGame(host);
    expect(started.deadline).toBeTypeOf("number");

    const timedOut = await nextMessage<GameStateMessage>(
      host,
      "state",
      (message) =>
        message.status === "playing" &&
        message.currentPlayer === 1 &&
        message.version > started.version,
      3_000,
    );
    expect(timedOut.deadline).toBeGreaterThan(Date.now());
  });

  it("announces a winner and lets the host rematch with the same players", async () => {
    const { roomId } = await createRoom({ config: { boardSize: 5 } });
    const host = await join(roomId, "Host");
    const guest = await join(roomId, "Guest");
    await finishTwoPlayerGame(host, guest);

    const rematchState = nextMessage<GameStateMessage>(
      host,
      "state",
      (message) => message.status === "waiting",
    );
    host.send("rematch", {});
    const rematch = await rematchState;
    expect(rematch.state).toBeNull();
    expect(
      rematch.players.filter((player) => player.seat !== null),
    ).toHaveLength(2);
  });

  it("disposes finished rooms after the configured delay", async () => {
    const { roomId } = await createRoom({ config: { boardSize: 5 } });
    const host = await join(roomId, "Host");
    const guest = await join(roomId, "Guest");
    await finishTwoPlayerGame(host, guest);

    await new Promise((resolve) => setTimeout(resolve, 1_200));
    expect(roomDirectory.findById(roomId)).toBeUndefined();
  });

  it("reconnects a dropped player within the configured window and restores their seat", async () => {
    const { roomId } = await createRoom();
    const host = await join(roomId, "Host");
    const guest = await join(roomId, "Guest");
    const reconnectionToken = host.reconnectionToken;
    const dropped = nextMessage<GameStateMessage>(guest, "state", (message) =>
      message.players.some((player) => !player.connected),
    );
    host.connection.reconnect = () => undefined;
    host.connection.close(4001, "simulate network drop");
    await dropped;
    const reconnected = await testServer.sdk.reconnect(reconnectionToken);
    expect(reconnected.sessionId).toBe(host.sessionId);
    const restoredState = nextMessage<GameStateMessage>(
      reconnected,
      "state",
      (message) => message.players.length === 2,
    );
    reconnected.send("sync", {});
    expect((await restoredState).players).toHaveLength(2);
    expect(roomDirectory.findById(roomId)?.players).toBe(2);
  });

  it("expires reconnection after the window and disposes an empty room", async () => {
    const { roomId } = await createRoom();
    const host = await join(roomId, "Host");
    const guest = await join(roomId, "Guest");
    const reconnectionToken = host.reconnectionToken;
    const dropped = nextMessage<GameStateMessage>(guest, "state", (message) =>
      message.players.some((player) => !player.connected),
    );
    host.connection.reconnect = () => undefined;
    host.connection.close(4001, "simulate unrecoverable network drop");
    await dropped;
    await new Promise((resolve) => setTimeout(resolve, 1_200));

    await expect(testServer.sdk.reconnect(reconnectionToken)).rejects.toThrow();

    const emptyRoom = await testServer.createRoom("game", {
      gameId: "wall-rush",
      isPublic: false,
    });
    await new Promise((resolve) => setTimeout(resolve, 1_200));
    expect(roomDirectory.findById(emptyRoom.roomId)).toBeUndefined();
  });
});
