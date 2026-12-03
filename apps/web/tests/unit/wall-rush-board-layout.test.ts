import { describe, expect, it } from "vitest";
import {
  boardViewSize,
  cellRect,
  cellSize,
  gutter,
  wallRect,
} from "../../games/wall-rush/board-layout";

describe("WallRush board layout", () => {
  it("scales board proportions with the viewBox", () => {
    expect(cellSize).toBe(80);
    expect(gutter / cellSize).toBeCloseTo(0.14);
    expect(boardViewSize(9)).toBeGreaterThan(boardViewSize(5));
  });

  it.each([
    { row: 0, col: 0 },
    { row: 3, col: 4 },
    { row: 7, col: 7 },
  ])(
    "lays horizontal walls fully within the cell gutters at $row,$col",
    (slot) => {
      const rect = wallRect({ ...slot, orientation: "horizontal" });
      expect(rect.width).toBe(2 * cellSize + gutter);
      expect(rect.height).toBe(gutter);
      for (const col of [slot.col, slot.col + 1]) {
        const cell = cellRect(slot.row, col);
        expect(rect.y).toBeGreaterThanOrEqual(cell.y + cell.height);
        expect(rect.y + rect.height).toBeLessThanOrEqual(
          cellRect(slot.row + 1, col).y,
        );
      }
    },
  );

  it.each([
    { row: 0, col: 0 },
    { row: 3, col: 4 },
    { row: 7, col: 7 },
  ])(
    "lays vertical walls fully within the cell gutters at $row,$col",
    (slot) => {
      const rect = wallRect({ ...slot, orientation: "vertical" });
      expect(rect.width).toBe(gutter);
      expect(rect.height).toBe(2 * cellSize + gutter);
      for (const row of [slot.row, slot.row + 1]) {
        const cell = cellRect(row, slot.col);
        expect(rect.x).toBeGreaterThanOrEqual(cell.x + cell.width);
        expect(rect.x + rect.width).toBeLessThanOrEqual(
          cellRect(row, slot.col + 1).x,
        );
      }
    },
  );
});
