import type { GameDefinition, MoveValidation } from "../game-definition.js";
import type {
  Position,
  ResolvedWallRushConfig,
  Wall,
  WallOrientation,
  WallRushConfig,
  WallRushMove,
  WallRushPlayer,
  WallRushState,
} from "./types.js";

const DIRECTIONS: readonly Position[] = [
  { row: -1, col: 0 },
  { row: 1, col: 0 },
  { row: 0, col: -1 },
  { row: 0, col: 1 },
];

const success: MoveValidation = { ok: true };

function resolveConfig(
  playerCount: number,
  config: WallRushConfig | undefined,
): ResolvedWallRushConfig {
  if (playerCount !== 2 && playerCount !== 4) {
    throw new Error("WallRush supports exactly 2 or 4 players");
  }

  const boardSize = config?.boardSize ?? 9;
  const goalMode =
    config?.goalMode ?? (playerCount === 2 ? "opposite-edge" : "center");
  const wallCount = config?.wallCount ?? (playerCount === 2 ? 10 : 5);

  if (!Number.isInteger(boardSize) || boardSize < 5 || boardSize % 2 === 0) {
    throw new Error("boardSize must be an odd integer of at least 5");
  }
  if (!Number.isInteger(wallCount) || wallCount < 0) {
    throw new Error("wallCount must be a non-negative integer");
  }
  if (
    (playerCount === 2 && goalMode !== "opposite-edge") ||
    (playerCount === 4 && goalMode !== "center")
  ) {
    throw new Error("goalMode must match the selected player count");
  }

  return { boardSize, wallCount, goalMode };
}

function initialPositions(playerCount: number, boardSize: number): Position[] {
  const midpoint = Math.floor(boardSize / 2);
  if (playerCount === 2) {
    return [
      { row: 0, col: midpoint },
      { row: boardSize - 1, col: midpoint },
    ];
  }

  return [
    { row: 0, col: midpoint },
    { row: midpoint, col: boardSize - 1 },
    { row: boardSize - 1, col: midpoint },
    { row: midpoint, col: 0 },
  ];
}

function insideBoard(position: Position, boardSize: number): boolean {
  return (
    Number.isInteger(position.row) &&
    Number.isInteger(position.col) &&
    position.row >= 0 &&
    position.col >= 0 &&
    position.row < boardSize &&
    position.col < boardSize
  );
}

function samePosition(left: Position, right: Position): boolean {
  return left.row === right.row && left.col === right.col;
}

function isEdgeBlocked(
  from: Position,
  to: Position,
  walls: readonly Wall[],
): boolean {
  for (const wall of walls) {
    if (
      wall.orientation === "horizontal" &&
      from.row !== to.row &&
      Math.min(from.row, to.row) === wall.row &&
      (from.col === wall.col || from.col === wall.col + 1)
    ) {
      return true;
    }
    if (
      wall.orientation === "vertical" &&
      from.col !== to.col &&
      Math.min(from.col, to.col) === wall.col &&
      (from.row === wall.row || from.row === wall.row + 1)
    ) {
      return true;
    }
  }
  return false;
}

function goalReached(
  state: WallRushState,
  playerIndex: number,
  position: Position,
): boolean {
  if (state.config.goalMode === "center") {
    const midpoint = Math.floor(state.config.boardSize / 2);
    return position.row === midpoint && position.col === midpoint;
  }
  return position.row === (playerIndex === 0 ? state.config.boardSize - 1 : 0);
}

function hasPathToGoal(
  state: WallRushState,
  playerIndex: number,
  walls: readonly Wall[],
): boolean {
  const player = state.players[playerIndex];
  if (player === undefined) {
    return false;
  }

  const queue: Position[] = [player.position];
  const visited = new Uint8Array(state.config.boardSize ** 2);
  const indexOf = (position: Position): number =>
    position.row * state.config.boardSize + position.col;
  visited[indexOf(player.position)] = 1;

  for (let cursor = 0; cursor < queue.length; cursor += 1) {
    const position = queue[cursor];
    if (position === undefined) {
      continue;
    }
    if (goalReached(state, playerIndex, position)) {
      return true;
    }

    for (const direction of DIRECTIONS) {
      const next = {
        row: position.row + direction.row,
        col: position.col + direction.col,
      };
      if (
        !insideBoard(next, state.config.boardSize) ||
        isEdgeBlocked(position, next, walls)
      ) {
        continue;
      }

      const nextIndex = indexOf(next);
      if (visited[nextIndex] === 0) {
        visited[nextIndex] = 1;
        queue.push(next);
      }
    }
  }
  return false;
}

function legalPawnDestinations(
  state: WallRushState,
  playerIndex: number,
): Position[] {
  const player = state.players[playerIndex];
  if (player === undefined) {
    return [];
  }

  const destinations: Position[] = [];
  for (const direction of DIRECTIONS) {
    const adjacent = {
      row: player.position.row + direction.row,
      col: player.position.col + direction.col,
    };
    if (
      !insideBoard(adjacent, state.config.boardSize) ||
      isEdgeBlocked(player.position, adjacent, state.walls)
    ) {
      continue;
    }

    const adjacentPlayer = state.players.findIndex(
      (other, index) =>
        index !== playerIndex && samePosition(other.position, adjacent),
    );
    if (adjacentPlayer < 0) {
      destinations.push(adjacent);
      continue;
    }

    const beyond = {
      row: adjacent.row + direction.row,
      col: adjacent.col + direction.col,
    };
    if (
      insideBoard(beyond, state.config.boardSize) &&
      !isEdgeBlocked(adjacent, beyond, state.walls) &&
      !state.players.some((other) => samePosition(other.position, beyond))
    ) {
      destinations.push(beyond);
      continue;
    }

    const sideDirections =
      direction.row === 0
        ? [
            { row: -1, col: 0 },
            { row: 1, col: 0 },
          ]
        : [
            { row: 0, col: -1 },
            { row: 0, col: 1 },
          ];
    for (const side of sideDirections) {
      const sideStep = {
        row: adjacent.row + side.row,
        col: adjacent.col + side.col,
      };
      if (
        insideBoard(sideStep, state.config.boardSize) &&
        !isEdgeBlocked(adjacent, sideStep, state.walls) &&
        !state.players.some((other) => samePosition(other.position, sideStep))
      ) {
        destinations.push(sideStep);
      }
    }
  }
  return destinations;
}

function wallIsInBounds(row: number, col: number, boardSize: number): boolean {
  return (
    Number.isInteger(row) &&
    Number.isInteger(col) &&
    row >= 0 &&
    col >= 0 &&
    row < boardSize - 1 &&
    col < boardSize - 1
  );
}

function wallsOverlap(left: Wall, right: Wall): boolean {
  if (left.orientation !== right.orientation) {
    return left.row === right.row && left.col === right.col;
  }
  if (left.orientation === "horizontal") {
    return left.row === right.row && Math.abs(left.col - right.col) <= 1;
  }
  return left.col === right.col && Math.abs(left.row - right.row) <= 1;
}

function validateWallPlacement(
  state: WallRushState,
  playerIndex: number,
  move: Extract<WallRushMove, { type: "wall" }>,
): MoveValidation {
  const player = state.players[playerIndex];
  if (player === undefined) {
    return { ok: false, reason: "Unknown player" };
  }
  if (move.orientation !== "horizontal" && move.orientation !== "vertical") {
    return { ok: false, reason: "Unknown wall orientation" };
  }
  if (!wallIsInBounds(move.row, move.col, state.config.boardSize)) {
    return { ok: false, reason: "Wall is outside the board" };
  }
  if (player.wallsRemaining < 1) {
    return { ok: false, reason: "No walls remaining" };
  }

  const wall: Wall = {
    row: move.row,
    col: move.col,
    orientation: move.orientation,
  };
  if (state.walls.some((existing) => wallsOverlap(existing, wall))) {
    return { ok: false, reason: "Wall overlaps or crosses another wall" };
  }

  const walls = [...state.walls, wall];
  for (let index = 0; index < state.players.length; index += 1) {
    if (!hasPathToGoal(state, index, walls)) {
      return {
        ok: false,
        reason: "Wall would block a player's path to their goal",
      };
    }
  }
  return success;
}

function isValidMoveObject(move: WallRushMove): boolean {
  if (move === null || typeof move !== "object") {
    return false;
  }
  if (move.type === "move") {
    return (
      move.to !== null &&
      typeof move.to === "object" &&
      Number.isInteger(move.to.row) &&
      Number.isInteger(move.to.col)
    );
  }
  return (
    move.type === "wall" &&
    Number.isInteger(move.row) &&
    Number.isInteger(move.col) &&
    (move.orientation === "horizontal" || move.orientation === "vertical")
  );
}

function winnerIndex(state: WallRushState): number | null {
  const index = state.players.findIndex((player, playerIndex) =>
    goalReached(state, playerIndex, player.position),
  );
  return index < 0 ? null : index;
}

function validateMove(
  state: WallRushState,
  playerIndex: number,
  move: WallRushMove,
): MoveValidation {
  if (
    !Number.isInteger(playerIndex) ||
    playerIndex < 0 ||
    playerIndex >= state.players.length
  ) {
    return { ok: false, reason: "Unknown player" };
  }
  if (playerIndex !== state.currentPlayer) {
    return { ok: false, reason: "It is not this player's turn" };
  }
  if (winnerIndex(state) !== null) {
    return { ok: false, reason: "The game is already over" };
  }
  if (!isValidMoveObject(move)) {
    return { ok: false, reason: "Malformed move" };
  }

  if (move.type === "move") {
    if (!insideBoard(move.to, state.config.boardSize)) {
      return { ok: false, reason: "Destination is outside the board" };
    }
    if (
      !legalPawnDestinations(state, playerIndex).some((destination) =>
        samePosition(destination, move.to),
      )
    ) {
      return { ok: false, reason: "Illegal pawn move" };
    }
    return success;
  }

  return validateWallPlacement(state, playerIndex, move);
}

export const wallRush: GameDefinition<
  WallRushState,
  WallRushMove,
  WallRushConfig
> = {
  id: "wall-rush",
  name: "WallRush",
  minPlayers: 2,
  maxPlayers: 4,

  initState(playerCount, config) {
    const resolved = resolveConfig(playerCount, config);
    return {
      config: resolved,
      players: initialPositions(playerCount, resolved.boardSize).map(
        (position) => ({
          position,
          wallsRemaining: resolved.wallCount,
        }),
      ),
      walls: [],
      currentPlayer: 0,
    };
  },

  currentPlayer(state) {
    return state.currentPlayer;
  },

  validateMove(state, playerIndex, move) {
    return validateMove(state, playerIndex, move);
  },

  applyMove(state, playerIndex, move) {
    const validation = validateMove(state, playerIndex, move);
    if (!validation.ok) {
      throw new Error(`Invalid WallRush move: ${validation.reason}`);
    }

    const players: WallRushPlayer[] = state.players.map((player, index) => {
      if (index !== playerIndex) {
        return player;
      }
      if (move.type === "move") {
        return { ...player, position: { ...move.to } };
      }
      return { ...player, wallsRemaining: player.wallsRemaining - 1 };
    });

    const walls =
      move.type === "wall"
        ? [
            ...state.walls,
            { row: move.row, col: move.col, orientation: move.orientation },
          ]
        : state.walls;
    return {
      ...state,
      players,
      walls,
      currentPlayer: (playerIndex + 1) % state.players.length,
    };
  },

  getWinner(state) {
    return winnerIndex(state);
  },

  skipTurn(state, playerIndex) {
    if (playerIndex !== state.currentPlayer) {
      throw new Error("Cannot skip a turn for a player who is not up");
    }
    return {
      ...state,
      currentPlayer: (playerIndex + 1) % state.players.length,
    };
  },
};

export function getLegalMoves(
  state: WallRushState,
  playerIndex: number = state.currentPlayer,
): WallRushMove[] {
  if (
    playerIndex !== state.currentPlayer ||
    playerIndex < 0 ||
    playerIndex >= state.players.length ||
    winnerIndex(state) !== null
  ) {
    return [];
  }

  const moves: WallRushMove[] = legalPawnDestinations(state, playerIndex).map(
    (to) => ({
      type: "move",
      to,
    }),
  );
  const player = state.players[playerIndex];
  if (player === undefined || player.wallsRemaining < 1) {
    return moves;
  }

  for (const orientation of [
    "horizontal",
    "vertical",
  ] as const satisfies readonly WallOrientation[]) {
    for (let row = 0; row < state.config.boardSize - 1; row += 1) {
      for (let col = 0; col < state.config.boardSize - 1; col += 1) {
        const move: WallRushMove = { type: "wall", row, col, orientation };
        if (validateMove(state, playerIndex, move).ok) {
          moves.push(move);
        }
      }
    }
  }
  return moves;
}
