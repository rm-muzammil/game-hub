import { wallRush, type WallRushState } from "@game-hub/engine";
import { describe, expect, it } from "vitest";
import {
  getLegalPawnMoves,
  selectWall,
  wallPlacementResult,
} from "../../games/wall-rush/selection";

describe("WallRush selection helpers", () => {
  it("returns legal pawn destinations for the active seat only", () => {
    const state = wallRush.initState(2);
    expect(getLegalPawnMoves(state, 0).map(({ to }) => to)).toContainEqual({
      row: 1,
      col: 4,
    });
    expect(getLegalPawnMoves(state, 1)).toEqual([]);
  });

  it("keeps a selected wall position and rotates when tapped again", () => {
    const first = selectWall(null, 2, 3, "horizontal");
    expect(first).toEqual({ row: 2, col: 3, orientation: "horizontal" });
    expect(selectWall(first, 2, 3, "horizontal")).toEqual({
      row: 2,
      col: 3,
      orientation: "vertical",
    });
    expect(selectWall(first, 2, 4, "horizontal")).toEqual({
      row: 2,
      col: 4,
      orientation: "horizontal",
    });
  });

  it("uses the engine's wall validation for placement previews", () => {
    const initial = wallRush.initState(2);
    const withWall = wallRush.applyMove(initial, 0, {
      type: "wall",
      row: 3,
      col: 3,
      orientation: "horizontal",
    }) as WallRushState;
    expect(
      wallPlacementResult(withWall, 1, {
        row: 3,
        col: 3,
        orientation: "vertical",
      }),
    ).toEqual({
      ok: false,
      reason: "Wall overlaps or crosses another wall",
    });
  });
});
