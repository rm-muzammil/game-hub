import { wallRush } from "@game-hub/engine";
import { describe, expect, it } from "vitest";
import type { GameStateMessage } from "../../lib/protocol";
import { OptimisticRoomStore } from "../../lib/optimistic-room-store";

function playingRoom(): GameStateMessage {
  return {
    id: "room-id",
    code: "ABCDE",
    gameId: "wall-rush",
    config: {},
    maxPlayers: 2,
    version: 3,
    presenceVersion: 1,
    autoStart: false,
    state: wallRush.initState(2),
    currentPlayer: 0,
    status: "playing",
    deadline: Date.now() + 60_000,
    hostSeat: 0,
    winner: null,
    players: [
      {
        sessionId: "seat-0",
        nickname: "A",
        seat: 0,
        connected: true,
        lastSeen: 1,
        host: true,
      },
      {
        sessionId: "seat-1",
        nickname: "B",
        seat: 1,
        connected: true,
        lastSeen: 1,
        host: false,
      },
    ],
  };
}

describe("OptimisticRoomStore", () => {
  it("applies a legal move immediately to a copied room state", () => {
    const store = new OptimisticRoomStore();
    const server = playingRoom();
    store.applyServer(server);
    const optimistic = store.beginMove(
      { type: "move", to: { row: 1, col: 4 } },
      0,
      wallRush,
    );

    expect(optimistic?.version).toBe(4);
    expect(
      (optimistic?.state as ReturnType<typeof wallRush.initState>).players[0]
        ?.position,
    ).toEqual({ row: 1, col: 4 });
    expect(
      (server.state as ReturnType<typeof wallRush.initState>).players[0]
        ?.position,
    ).toEqual({ row: 0, col: 4 });
    expect(store.pending).toBe(true);
  });

  it("reconciles an accepted move with the authoritative response", () => {
    const store = new OptimisticRoomStore();
    store.applyServer(playingRoom());
    store.beginMove({ type: "move", to: { row: 1, col: 4 } }, 0, wallRush);
    const baseState = wallRush.initState(2);
    const authoritative = {
      ...playingRoom(),
      version: 4,
      state: wallRush.applyMove(baseState, 0, {
        type: "move",
        to: { row: 1, col: 4 },
      }),
      currentPlayer: 1,
    };

    expect(store.reconcileOwnMove(authoritative)).toBe(true);
    expect(store.current).toBe(authoritative);
    expect(store.pending).toBe(false);
  });

  it("accepts its own response even when its version trails the optimistic view", () => {
    const store = new OptimisticRoomStore();
    const state = wallRush.initState(2);
    const initial = { ...playingRoom(), state };
    store.applyServer(initial);
    const optimistic = store.beginMove(
      { type: "move", to: { row: 1, col: 4 } },
      0,
      wallRush,
    );
    const serverResponse = {
      ...initial,
      state: wallRush.applyMove(state, 0, {
        type: "move",
        to: { row: 1, col: 4 },
      }),
    };

    expect(optimistic?.version).toBeGreaterThan(serverResponse.version);
    expect(store.reconcileOwnMove(serverResponse)).toBe(true);
    expect(store.current).toBe(serverResponse);
  });

  it("rolls back a rejected move to the latest conflict state", () => {
    const store = new OptimisticRoomStore();
    store.applyServer(playingRoom());
    store.beginMove({ type: "move", to: { row: 1, col: 4 } }, 0, wallRush);
    const latest = { ...playingRoom(), version: 5 };
    store.rollback(latest);

    expect(store.current).toBe(latest);
    expect(store.pending).toBe(false);
  });

  it("ignores stale poll responses", () => {
    const store = new OptimisticRoomStore();
    const latest = { ...playingRoom(), version: 5 };
    store.applyServer(latest);

    expect(store.applyServer({ ...playingRoom(), version: 4 })).toBe(false);
    expect(store.current).toBe(latest);
  });

  it("blocks a second move while one is pending", () => {
    const store = new OptimisticRoomStore();
    store.applyServer(playingRoom());
    const move = { type: "move", to: { row: 1, col: 4 } };

    expect(store.beginMove(move, 0, wallRush)).not.toBeNull();
    expect(store.beginMove(move, 0, wallRush)).toBeNull();
  });
});
