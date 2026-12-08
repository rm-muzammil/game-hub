// @vitest-environment node

import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { eq } from "drizzle-orm";
import { resolve } from "node:path";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

vi.mock("server-only", () => ({}));

import { POST as createRoomHandler } from "../../app/api/rooms/route";
import { POST as matchmakeHandler } from "../../app/api/matchmake/route";
import { GET as getLobbyHandler } from "../../app/api/lobby/route";
import { POST as joinRoomHandler } from "../../app/api/rooms/[code]/join/route";
import { GET as getRoomHandler } from "../../app/api/rooms/[code]/route";
import { POST as leaveRoomHandler } from "../../app/api/rooms/[code]/leave/route";
import { POST as startRoomHandler } from "../../app/api/rooms/[code]/start/route";
import { POST as moveRoomHandler } from "../../app/api/rooms/[code]/move/route";
import { players, rooms } from "../../lib/server/schema";
import { setTestDatabase, schema } from "../../lib/server/db";
import { resetRateLimitsForTests } from "../../lib/server/rate-limit";

const client = new PGlite();
const database = drizzle(client, { schema });
const migrationsFolder = resolve(process.cwd(), "drizzle");

interface CreatedRoom {
  readonly id: string;
  readonly code: string;
  readonly token: string;
  readonly version: number;
}

async function json<T>(response: Response): Promise<T> {
  return (await response.json()) as T;
}

async function createRoom(): Promise<CreatedRoom> {
  const response = await createRoomHandler(
    new Request("http://localhost/api/rooms", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        nickname: "Host",
        gameId: "wall-rush",
        maxPlayers: 2,
      }),
    }),
  );
  expect(response.status).toBe(201);
  const result = await json<{
    room: { id: string; code: string; version: number };
    seatToken: string;
  }>(response);
  return {
    id: result.room.id,
    code: result.room.code,
    token: result.seatToken,
    version: result.room.version,
  };
}

function request(
  method: string,
  code: string,
  token: string,
  body: unknown,
): Request {
  return new Request(
    `http://localhost/api/rooms/${code}/${method.toLowerCase()}`,
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-seat-token": token,
        "x-forwarded-for": "192.0.2.1",
      },
      body: JSON.stringify(body),
    },
  );
}

function roomContext(code: string) {
  return { params: Promise.resolve({ code }) };
}

async function joinGuest(
  code: string,
): Promise<{ token: string; version: number }> {
  const response = await joinRoomHandler(
    new Request(`http://localhost/api/rooms/${code}/join`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-forwarded-for": "192.0.2.2",
      },
      body: JSON.stringify({ nickname: "Guest" }),
    }),
    roomContext(code),
  );
  expect(response.status).toBe(201);
  const result = await json<{
    room: { version: number };
    seatToken: string;
  }>(response);
  return { token: result.seatToken, version: result.room.version };
}

async function startGame(code: string, token: string, version: number) {
  return startRoomHandler(
    request("start", code, token, { version }),
    roomContext(code),
  );
}

beforeAll(async () => {
  await migrate(database, { migrationsFolder });
  setTestDatabase(database);
}, 30_000);

afterAll(async () => {
  setTestDatabase(null);
  await client.close();
});

beforeEach(async () => {
  resetRateLimitsForTests();
  await database.delete(rooms);
});

describe("serverless room route handlers", () => {
  it("creates and joins a room, starts, and accepts an engine-validated move", async () => {
    const host = await createRoom();
    const guest = await joinGuest(host.code);
    const started = await startGame(host.code, host.token, guest.version);
    expect(started.status).toBe(200);
    const state = await json<{ version: number; status: string }>(started);
    expect(state.version).toBe(2);
    expect(state.status).toBe("playing");

    const moved = await moveRoomHandler(
      request("move", host.code, host.token, {
        version: state.version,
        move: { type: "move", to: { row: 1, col: 4 } },
      }),
      roomContext(host.code),
    );
    expect(moved.status).toBe(200);
    expect(moved.headers.get("x-db-query-count")).toBe("2");
    expect(moved.headers.get("server-timing")).toMatch(/db;dur=.*total;dur=/);
    const updated = await json<{
      version: number;
      currentPlayer: number;
      deadline: number | null;
      status: string;
      state: { players: { position: { row: number; col: number } }[] };
    }>(moved);
    expect(updated.version).toBe(3);
    expect(updated).toMatchObject({
      currentPlayer: 1,
      status: "playing",
    });
    expect(updated.deadline).toEqual(expect.any(Number));
    expect(updated.state.players[0]?.position).toEqual({ row: 1, col: 4 });
  });

  it("supports joining by room id as well as by code", async () => {
    const host = await createRoom();
    const response = await joinRoomHandler(
      new Request(`http://localhost/api/rooms/${host.id}/join`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-forwarded-for": "192.0.2.3",
        },
        body: JSON.stringify({ nickname: "Guest" }),
      }),
      roomContext(host.id),
    );
    expect(response.status).toBe(201);
    await expect(json(response)).resolves.toMatchObject({
      room: { id: host.id, code: host.code },
      seat: 1,
    });
  });

  it("lists available public rooms and recently active nicknames", async () => {
    const host = await createRoom();
    const response = await getLobbyHandler(
      new Request("http://localhost/api/lobby", {
        headers: { "x-forwarded-for": "192.0.2.4" },
      }),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("x-db-query-count")).toBe("3");
    await expect(json(response)).resolves.toMatchObject({
      onlinePlayers: 1,
      recentPlayers: ["Host"],
      rooms: [
        {
          code: host.code,
          gameId: "wall-rush",
          hostName: "Host",
          players: 1,
          status: "waiting",
        },
      ],
    });
  });

  it("allocates concurrent Quick Play requests into the same room", async () => {
    const makeRequest = (nickname: string) =>
      matchmakeHandler(
        new Request("http://localhost/api/matchmake", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-forwarded-for": `192.0.2.${nickname === "Quick One" ? "10" : "11"}`,
          },
          body: JSON.stringify({
            nickname,
            gameId: "wall-rush",
            maxPlayers: 2,
          }),
        }),
      );
    const responses = await Promise.all([
      makeRequest("Quick One"),
      makeRequest("Quick Two"),
    ]);

    expect(responses.map((response) => response.status)).toEqual([201, 201]);
    const results = await Promise.all(
      responses.map((response) =>
        json<{
          room: { id: string; status: string; players: { seat: number }[] };
          seat: number;
          seatToken: string;
        }>(response),
      ),
    );
    expect(results[0]?.room.id).toBe(results[1]?.room.id);
    expect(new Set(results.map((result) => result.seat))).toEqual(
      new Set([0, 1]),
    );
    const [persistedRoom] = await database
      .select()
      .from(rooms)
      .where(eq(rooms.id, results[0]!.room.id));
    const seatedPlayers = await database
      .select()
      .from(players)
      .where(eq(players.roomId, results[0]!.room.id));
    expect(persistedRoom?.status).toBe("playing");
    expect(seatedPlayers).toHaveLength(2);
  });

  it("reassigns the host when leaving and removes rooms after the last seat leaves", async () => {
    const host = await createRoom();
    const guest = await joinGuest(host.code);
    const hostLeave = await leaveRoomHandler(
      request("leave", host.code, host.token, {}),
      roomContext(host.code),
    );
    expect(hostLeave.status).toBe(200);

    const afterHostLeave = await getRoomHandler(
      new Request(`http://localhost/api/rooms/${host.code}`, {
        headers: { "x-seat-token": guest.token },
      }),
      roomContext(host.code),
    );
    expect(afterHostLeave.headers.get("x-db-query-count")).toBe("1");
    await expect(json(afterHostLeave)).resolves.toMatchObject({
      hostSeat: 1,
      players: [{ seat: 1, host: true }],
    });

    const guestLeave = await leaveRoomHandler(
      request("leave", host.code, guest.token, {}),
      roomContext(host.code),
    );
    expect(guestLeave.status).toBe(200);
    const missingRoom = await getRoomHandler(
      new Request(`http://localhost/api/rooms/${host.code}`, {
        headers: { "x-seat-token": guest.token },
      }),
      roomContext(host.code),
    );
    expect(missingRoom.status).toBe(404);
  });

  it("rejects out-of-turn moves and unauthorized host starts", async () => {
    const host = await createRoom();
    const guest = await joinGuest(host.code);
    const notHost = await startGame(host.code, guest.token, guest.version);
    expect(notHost.status).toBe(403);

    await startGame(host.code, host.token, guest.version);
    const outOfTurn = await moveRoomHandler(
      request("move", host.code, guest.token, {
        version: guest.version + 1,
        move: { type: "move", to: { row: 7, col: 4 } },
      }),
      roomContext(host.code),
    );
    expect(outOfTurn.status).toBe(400);
    await expect(json(outOfTurn)).resolves.toMatchObject({
      error: "It is not this player's turn",
    });
  });

  it("rejects starts below or above the selected player capacity", async () => {
    const host = await createRoom();
    const tooFew = await startGame(host.code, host.token, host.version);
    expect(tooFew.status).toBe(400);

    await database.insert(players).values({
      roomId: (
        await database
          .select({ id: rooms.id })
          .from(rooms)
          .where(eq(rooms.code, host.code))
      )[0]!.id,
      seat: 1,
      nickname: "Guest",
      tokenHash: "test-seat-token-hash",
    });
    await database.insert(players).values({
      roomId: (
        await database
          .select({ id: rooms.id })
          .from(rooms)
          .where(eq(rooms.code, host.code))
      )[0]!.id,
      seat: 2,
      nickname: "Extra",
      tokenHash: "another-test-seat-token-hash",
    });
    const tooMany = await startGame(host.code, host.token, host.version);
    expect(tooMany.status).toBe(400);
  });

  it("returns 409 and the latest snapshot for a stale room version", async () => {
    const host = await createRoom();
    const guest = await joinGuest(host.code);
    await startGame(host.code, host.token, guest.version);
    const conflict = await moveRoomHandler(
      request("move", host.code, host.token, {
        version: 0,
        move: { type: "move", to: { row: 1, col: 4 } },
      }),
      roomContext(host.code),
    );
    expect(conflict.status).toBe(409);
    await expect(json(conflict)).resolves.toMatchObject({
      latest: { status: "playing", version: 2 },
    });
  });

  it("requires a seat token to read private room state", async () => {
    const host = await createRoom();
    const noToken = await getRoomHandler(
      new Request(`http://localhost/api/rooms/${host.code}`),
      roomContext(host.code),
    );
    expect(noToken.status).toBe(401);
    const wrongToken = await getRoomHandler(
      new Request(`http://localhost/api/rooms/${host.code}`, {
        headers: { "x-seat-token": "x".repeat(48) },
      }),
      roomContext(host.code),
    );
    expect(wrongToken.status).toBe(401);

    const snapshot = await getRoomHandler(
      new Request(`http://localhost/api/rooms/${host.code}`, {
        headers: { "x-seat-token": host.token },
      }),
      roomContext(host.code),
    );
    const room = await json<{ version: number; presenceVersion: number }>(
      snapshot,
    );
    const unchanged = await getRoomHandler(
      new Request(
        `http://localhost/api/rooms/${host.code}?since=${room.version}&presence=${room.presenceVersion}`,
        { headers: { "x-seat-token": host.token } },
      ),
      roomContext(host.code),
    );
    expect(unchanged.status).toBe(304);
    expect(unchanged.headers.get("x-db-query-count")).toBe("1");
    expect(unchanged.headers.get("server-timing")).toMatch(
      /db;dur=.*total;dur=/,
    );
  });

  it("applies expired turns lazily and forfeits after three consecutive timeouts", async () => {
    const response = await createRoomHandler(
      new Request("http://localhost/api/rooms", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          nickname: "Host",
          gameId: "wall-rush",
          maxPlayers: 2,
          turnTimeMs: 100,
        }),
      }),
    );
    const created = await json<{
      room: { code: string; version: number };
      seatToken: string;
    }>(response);
    const guest = await joinGuest(created.room.code);
    await startGame(created.room.code, created.seatToken, guest.version);

    let latestVersion = guest.version + 1;
    let latest: {
      version: number;
      status: string;
      winner: number | null;
    } | null = null;
    for (let turn = 0; turn < 3; turn += 1) {
      await database
        .update(rooms)
        .set({ deadline: new Date(Date.now() - 1_000) })
        .where(eq(rooms.code, created.room.code));
      const responseForExpiredTurn = await getRoomHandler(
        new Request(
          `http://localhost/api/rooms/${created.room.code}?since=${latestVersion}`,
          { headers: { "x-seat-token": created.seatToken } },
        ),
        roomContext(created.room.code),
      );
      expect(responseForExpiredTurn.status).toBe(200);
      latest = await json<{
        version: number;
        status: string;
        winner: number | null;
      }>(responseForExpiredTurn);
      latestVersion = latest.version;
    }

    if (latest === null) {
      throw new Error("No timed-out state was returned.");
    }
    expect(latest).toMatchObject({
      status: "finished",
      winner: 1,
      version: guest.version + 4,
    });
  });
});
