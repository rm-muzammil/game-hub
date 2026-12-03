import type { Position, WallOrientation } from "@game-hub/engine";
import type { SelectedWall } from "./selection";

export type BoardRotation = 0 | 90 | 180 | 270;

export function rotationForSeat(
  seat: number,
  playerCount: number,
): BoardRotation {
  if (playerCount === 2) {
    if (seat !== 0 && seat !== 1) {
      throw new RangeError("A two-player board requires seat 0 or 1.");
    }
    return seat === 0 ? 180 : 0;
  }
  if (playerCount === 4 && Number.isInteger(seat) && seat >= 0 && seat < 4) {
    return [180, 90, 0, 270][seat] as BoardRotation;
  }
  throw new RangeError("WallRush board orientation requires 2 or 4 players.");
}

function inverseRotation(rotation: BoardRotation): BoardRotation {
  return ((360 - rotation) % 360) as BoardRotation;
}

export function engineToView(
  position: Position,
  boardSize: number,
  rotation: BoardRotation,
): Position {
  switch (rotation) {
    case 0:
      return { ...position };
    case 90:
      return { row: position.col, col: boardSize - 1 - position.row };
    case 180:
      return {
        row: boardSize - 1 - position.row,
        col: boardSize - 1 - position.col,
      };
    case 270:
      return { row: boardSize - 1 - position.col, col: position.row };
  }
}

export function viewToEngine(
  position: Position,
  boardSize: number,
  rotation: BoardRotation,
): Position {
  return engineToView(position, boardSize, inverseRotation(rotation));
}

export function engineWallToView(
  wall: SelectedWall,
  boardSize: number,
  rotation: BoardRotation,
): SelectedWall {
  switch (rotation) {
    case 0:
      return { ...wall };
    case 90:
      return {
        row: wall.col,
        col: boardSize - 2 - wall.row,
        orientation: oppositeOrientation(wall.orientation),
      };
    case 180:
      return {
        row: boardSize - 2 - wall.row,
        col: boardSize - 2 - wall.col,
        orientation: wall.orientation,
      };
    case 270:
      return {
        row: boardSize - 2 - wall.col,
        col: wall.row,
        orientation: oppositeOrientation(wall.orientation),
      };
  }
}

export function viewWallToEngine(
  wall: SelectedWall,
  boardSize: number,
  rotation: BoardRotation,
): SelectedWall {
  return engineWallToView(wall, boardSize, inverseRotation(rotation));
}

function oppositeOrientation(orientation: WallOrientation): WallOrientation {
  return orientation === "horizontal" ? "vertical" : "horizontal";
}
