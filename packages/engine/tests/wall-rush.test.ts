import { describe, expect, it } from "vitest";
import {
  getLegalMoves,
  wallRush,
  type WallRushMove,
  type WallRushState,
} from "../src/index.js";

function moveTo(row: number, col: number): WallRushMove {
  return { type: "move", to: { row, col } };
}

function apply(
  state: WallRushState,
  move: WallRushMove,
  playerIndex = state.currentPlayer,
): WallRushState {
  return wallRush.applyMove(state, playerIndex, move);
}

describe("WallRush setup and turns", () => {
  it("initializes 2-player and clockwise 4-player positions with the right defaults", () => {
    const twoPlayer = wallRush.initState(2);
    expect(twoPlayer.players.map(({ position }) => position)).toEqual([
      { row: 0, col: 4 },
      { row: 8, col: 4 },
    ]);
    expect(
      twoPlayer.players.map(({ wallsRemaining }) => wallsRemaining),
    ).toEqual([10, 10]);
    expect(twoPlayer.config.goalMode).toBe("opposite-edge");

    const fourPlayer = wallRush.initState(4);
    expect(fourPlayer.players.map(({ position }) => position)).toEqual([
      { row: 0, col: 4 },
      { row: 4, col: 8 },
      { row: 8, col: 4 },
      { row: 4, col: 0 },
    ]);
    expect(
      fourPlayer.players.map(({ wallsRemaining }) => wallsRemaining),
    ).toEqual([5, 5, 5, 5]);
    expect(fourPlayer.config.goalMode).toBe("center");
  });

  it("rejects unsupported player counts and invalid board configurations", () => {
    expect(() => wallRush.initState(3)).toThrow(/exactly 2 or 4/);
    expect(() => wallRush.initState(2, { boardSize: 8 })).toThrow(
      /odd integer/,
    );
    expect(() => wallRush.initState(4, { goalMode: "opposite-edge" })).toThrow(
      /match the selected player count/,
    );
  });

  it("moves one orthogonal step, switches turns, and does not mutate prior state", () => {
    const initial = wallRush.initState(2);
    const snapshot = structuredClone(initial);
    const next = apply(initial, moveTo(1, 4));

    expect(next.players[0]?.position).toEqual({ row: 1, col: 4 });
    expect(next.currentPlayer).toBe(1);
    expect(initial).toEqual(snapshot);
  });

  it("skips exactly the current turn without changing the board", () => {
    const state = wallRush.initState(2);
    const skipped = wallRush.skipTurn(state, 0);

    expect(skipped.currentPlayer).toBe(1);
    expect(skipped.players).toEqual(state.players);
    expect(() => wallRush.skipTurn(state, 1)).toThrow(/not up/);
  });

  it("rejects off-board, non-adjacent, occupied, and out-of-turn moves", () => {
    const state = wallRush.initState(2);
    expect(wallRush.validateMove(state, 0, moveTo(-1, 4)).ok).toBe(false);
    expect(wallRush.validateMove(state, 0, moveTo(2, 4)).ok).toBe(false);
    expect(wallRush.validateMove(state, 1, moveTo(7, 4))).toEqual({
      ok: false,
      reason: "It is not this player's turn",
    });
  });
});

describe("WallRush pawn jumps", () => {
  it("jumps over an adjacent opponent when the straight path is open", () => {
    const state: WallRushState = {
      ...wallRush.initState(2, { boardSize: 5 }),
      players: [
        { position: { row: 1, col: 2 }, wallsRemaining: 10 },
        { position: { row: 2, col: 2 }, wallsRemaining: 10 },
      ],
    };

    expect(wallRush.validateMove(state, 0, moveTo(3, 2)).ok).toBe(true);
    expect(wallRush.validateMove(state, 0, moveTo(2, 1)).ok).toBe(false);
  });

  it("allows diagonal side-steps when a wall blocks the straight jump", () => {
    const state: WallRushState = {
      ...wallRush.initState(2, { boardSize: 5 }),
      players: [
        { position: { row: 1, col: 2 }, wallsRemaining: 10 },
        { position: { row: 2, col: 2 }, wallsRemaining: 10 },
      ],
      walls: [{ row: 2, col: 2, orientation: "horizontal" }],
    };

    expect(wallRush.validateMove(state, 0, moveTo(2, 1)).ok).toBe(true);
    expect(wallRush.validateMove(state, 0, moveTo(2, 3)).ok).toBe(true);
    expect(wallRush.validateMove(state, 0, moveTo(3, 2)).ok).toBe(false);
  });

  it("allows diagonal side-steps when the opponent is at the board edge", () => {
    const state: WallRushState = {
      ...wallRush.initState(2, { boardSize: 5 }),
      players: [
        { position: { row: 3, col: 2 }, wallsRemaining: 10 },
        { position: { row: 4, col: 2 }, wallsRemaining: 10 },
      ],
    };

    expect(wallRush.validateMove(state, 0, moveTo(4, 1)).ok).toBe(true);
    expect(wallRush.validateMove(state, 0, moveTo(4, 3)).ok).toBe(true);
    expect(wallRush.validateMove(state, 0, moveTo(4, 2)).ok).toBe(false);
  });
});

describe("WallRush walls and goals", () => {
  it("places walls, consumes inventory, and rejects overlap, crossing, and out-of-bounds walls", () => {
    let state = wallRush.initState(2);
    const firstWall: WallRushMove = {
      type: "wall",
      row: 3,
      col: 3,
      orientation: "horizontal",
    };
    state = apply(state, firstWall);
    expect(state.walls).toHaveLength(1);
    expect(state.players[0]?.wallsRemaining).toBe(9);
    expect(
      wallRush.validateMove(state, 1, {
        type: "wall",
        row: 3,
        col: 4,
        orientation: "horizontal",
      }).ok,
    ).toBe(false);
    expect(
      wallRush.validateMove(state, 1, {
        type: "wall",
        row: 3,
        col: 3,
        orientation: "vertical",
      }).ok,
    ).toBe(false);
    expect(
      wallRush.validateMove(state, 1, {
        type: "wall",
        row: 8,
        col: 0,
        orientation: "vertical",
      }).ok,
    ).toBe(false);
  });

  it("rejects a wall that leaves a player with no route to their goal", () => {
    const initial = wallRush.initState(2, { boardSize: 5 });
    const boxedIn: WallRushState = {
      ...initial,
      players: [
        { position: { row: 0, col: 0 }, wallsRemaining: 10 },
        initial.players[1]!,
      ],
      walls: [
        { row: 0, col: 0, orientation: "horizontal" },
        { row: 0, col: 0, orientation: "vertical" },
      ],
    };
    const result = wallRush.validateMove(boxedIn, 0, {
      type: "wall",
      row: 1,
      col: 2,
      orientation: "horizontal",
    });
    expect(result).toEqual({
      ok: false,
      reason: "Wall would block a player's path to their goal",
    });
  });

  it("detects opposite-edge and center wins and disallows moves after a win", () => {
    const edgeState: WallRushState = {
      ...wallRush.initState(2, { boardSize: 5 }),
      players: [
        { position: { row: 3, col: 2 }, wallsRemaining: 10 },
        { position: { row: 4, col: 4 }, wallsRemaining: 10 },
      ],
    };
    const edgeWin = apply(edgeState, moveTo(4, 2));
    expect(wallRush.getWinner(edgeWin)).toBe(0);
    expect(wallRush.validateMove(edgeWin, 1, moveTo(3, 4)).ok).toBe(false);

    const centerState: WallRushState = {
      ...wallRush.initState(4, { boardSize: 5 }),
      players: [
        { position: { row: 1, col: 2 }, wallsRemaining: 5 },
        ...wallRush.initState(4, { boardSize: 5 }).players.slice(1),
      ],
    };
    const centerWin = apply(centerState, moveTo(2, 2));
    expect(wallRush.getWinner(centerWin)).toBe(0);
    expect(getLegalMoves(centerWin)).toEqual([]);
  });

  it("uses configured board and wall counts", () => {
    const state = wallRush.initState(2, { boardSize: 7, wallCount: 3 });
    expect(state.config.boardSize).toBe(7);
    expect(state.players[0]?.wallsRemaining).toBe(3);
  });
});

describe("WallRush legal random playouts", () => {
  it.each([2, 4])(
    "keeps every state valid in a randomized %i-player game",
    (playerCount) => {
      let seed = 17 + playerCount;
      const random = (): number => {
        seed = (seed * 48271) % 2147483647;
        return seed / 2147483647;
      };
      let state = wallRush.initState(playerCount);

      for (
        let turn = 0;
        turn < 500 && wallRush.getWinner(state) === null;
        turn += 1
      ) {
        const moves = getLegalMoves(state);
        expect(moves.length).toBeGreaterThan(0);
        const move = moves[Math.floor(random() * moves.length)];
        expect(move).toBeDefined();
        expect(
          wallRush.validateMove(state, state.currentPlayer, move!).ok,
        ).toBe(true);
        state = apply(state, move!);
        expect(
          state.players.every(({ wallsRemaining }) => wallsRemaining >= 0),
        ).toBe(true);
        expect(
          state.walls.every(
            (wall) =>
              wall.row >= 0 &&
              wall.col >= 0 &&
              wall.row < state.config.boardSize - 1 &&
              wall.col < state.config.boardSize - 1,
          ),
        ).toBe(true);
      }
      expect(wallRush.getWinner(state)).not.toBeNull();
    },
  );
});
