import { describe, expect, it } from "vitest";
import { getGame, listGames } from "../src/index.js";

describe("game registry", () => {
  it("registers WallRush by id and exposes its generic metadata", () => {
    expect(getGame("wall-rush")?.name).toBe("WallRush");
    expect(listGames()).toContainEqual({
      id: "wall-rush",
      name: "WallRush",
      minPlayers: 2,
      maxPlayers: 4,
    });
  });

  it("returns undefined for unknown games", () => {
    expect(getGame("missing-game")).toBeUndefined();
  });
});
