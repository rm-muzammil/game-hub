import {
  getLegalMoves,
  wallRush,
  type WallOrientation,
  type WallRushMove,
  type WallRushState,
} from "@game-hub/engine";

export interface SelectedWall {
  readonly row: number;
  readonly col: number;
  readonly orientation: WallOrientation;
}

export function getLegalPawnMoves(
  state: WallRushState,
  playerIndex: number,
): Extract<WallRushMove, { type: "move" }>[] {
  return getLegalMoves(state, playerIndex).filter(
    (move): move is Extract<WallRushMove, { type: "move" }> =>
      move.type === "move",
  );
}

export function wallPlacementResult(
  state: WallRushState,
  playerIndex: number,
  wall: SelectedWall,
): { readonly ok: true } | { readonly ok: false; readonly reason: string } {
  return wallRush.validateMove(state, playerIndex, {
    type: "wall",
    ...wall,
  });
}

export function selectWall(
  current: SelectedWall | null,
  row: number,
  col: number,
  orientation: WallOrientation,
): SelectedWall {
  if (current?.row === row && current.col === col) {
    return {
      row,
      col,
      orientation:
        current.orientation === "horizontal" ? "vertical" : "horizontal",
    };
  }
  return { row, col, orientation };
}

export function shortWallReason(reason: string): string {
  if (reason.includes("path")) {
    return "Blocks all paths";
  }
  if (reason.includes("overlap") || reason.includes("cross")) {
    return "Overlaps another wall";
  }
  if (reason.includes("No walls")) {
    return "No walls remaining";
  }
  if (reason.includes("outside")) {
    return "Outside the board";
  }
  return reason;
}
