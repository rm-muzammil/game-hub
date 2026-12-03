export type {
  GameDefinition,
  MoveValidation,
  RegisteredGame,
} from "./game-definition.js";
export { getGame, listGames, registerGame } from "./registry.js";
export {
  getLegalMoves,
  wallRush,
  type Position,
  type ResolvedWallRushConfig,
  type Wall,
  type WallOrientation,
  type WallRushConfig,
  type WallRushMove,
  type WallRushPlayer,
  type WallRushState,
} from "./wall-rush/index.js";

import { wallRush } from "./wall-rush/wall-rush.js";
import { registerGame } from "./registry.js";

registerGame(wallRush);
