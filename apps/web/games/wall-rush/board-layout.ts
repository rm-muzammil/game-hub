import type { SelectedWall } from "./selection";

export const GUTTER_RATIO = 0.14;
export const cellSize = 80;
export const gutter = cellSize * GUTTER_RATIO;
export const boardPadding = 24;

export interface BoardRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export function boardExtent(boardSize: number): number {
  return boardSize * cellSize + (boardSize - 1) * gutter;
}

export function boardViewSize(boardSize: number): number {
  return boardExtent(boardSize) + boardPadding * 2;
}

export function cellRect(row: number, col: number): BoardRect {
  const step = cellSize + gutter;
  return {
    x: boardPadding + col * step,
    y: boardPadding + row * step,
    width: cellSize,
    height: cellSize,
  };
}

export function cellCenter(
  row: number,
  col: number,
): { readonly x: number; readonly y: number } {
  const rect = cellRect(row, col);
  return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
}

export function wallRect(wall: SelectedWall): BoardRect {
  const size = cellSize;
  const gap = gutter;
  const step = size + gap;
  if (wall.orientation === "horizontal") {
    return {
      x: boardPadding + wall.col * step,
      y: boardPadding + (wall.row + 1) * step - gap,
      width: size * 2 + gap,
      height: gap,
    };
  }
  return {
    x: boardPadding + (wall.col + 1) * step - gap,
    y: boardPadding + wall.row * step,
    width: gap,
    height: size * 2 + gap,
  };
}

export function wallCenter(wall: SelectedWall): {
  readonly x: number;
  readonly y: number;
} {
  const rect = wallRect(wall);
  return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
}
