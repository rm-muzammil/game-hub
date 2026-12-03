import { wallRush } from "@game-hub/engine";
import { describe, expect, it } from "vitest";
import {
  engineToView,
  engineWallToView,
  rotationForSeat,
  viewToEngine,
  viewWallToEngine,
} from "../../games/wall-rush/coordinate-transform";

const rotations = [0, 90, 180, 270] as const;

describe("WallRush coordinate transforms", () => {
  it.each(rotations)("round-trips cells at %i degrees", (rotation) => {
    for (let row = 0; row < 9; row += 1) {
      for (let col = 0; col < 9; col += 1) {
        const cell = { row, col };
        expect(
          viewToEngine(engineToView(cell, 9, rotation), 9, rotation),
        ).toEqual(cell);
      }
    }
  });

  it.each(rotations)("round-trips wall slots at %i degrees", (rotation) => {
    for (let row = 0; row < 8; row += 1) {
      for (let col = 0; col < 8; col += 1) {
        for (const orientation of ["horizontal", "vertical"] as const) {
          const wall = { row, col, orientation };
          expect(
            viewWallToEngine(engineWallToView(wall, 9, rotation), 9, rotation),
          ).toEqual(wall);
        }
      }
    }
  });

  it("places each local starting pawn at the bottom-center cell", () => {
    for (const playerCount of [2, 4]) {
      const state = wallRush.initState(playerCount);
      for (let seat = 0; seat < playerCount; seat += 1) {
        const player = state.players[seat];
        expect(player).toBeDefined();
        expect(
          engineToView(
            player!.position,
            state.config.boardSize,
            rotationForSeat(seat, playerCount),
          ),
        ).toEqual({ row: state.config.boardSize - 1, col: 4 });
      }
    }
  });

  it("swaps wall orientation under quarter-turn rotations", () => {
    expect(
      engineWallToView({ row: 1, col: 2, orientation: "horizontal" }, 9, 90)
        .orientation,
    ).toBe("vertical");
    expect(
      engineWallToView({ row: 1, col: 2, orientation: "vertical" }, 9, 270)
        .orientation,
    ).toBe("horizontal");
  });
});
