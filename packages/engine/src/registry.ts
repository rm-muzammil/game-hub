import type { GameDefinition, RegisteredGame } from "./game-definition.js";

const games = new Map<string, RegisteredGame>();

export function registerGame<State, Move, Config>(
  definition: GameDefinition<State, Move, Config>,
): void {
  if (games.has(definition.id)) {
    throw new Error(`A game with id "${definition.id}" is already registered`);
  }

  const registered: RegisteredGame = {
    id: definition.id,
    name: definition.name,
    minPlayers: definition.minPlayers,
    maxPlayers: definition.maxPlayers,
    initState: (playerCount, config) =>
      definition.initState(playerCount, config as Config | undefined),
    currentPlayer: (state) => definition.currentPlayer(state as State),
    validateMove: (state, playerIndex, move) =>
      definition.validateMove(state as State, playerIndex, move as Move),
    applyMove: (state, playerIndex, move) =>
      definition.applyMove(state as State, playerIndex, move as Move),
    getWinner: (state) => definition.getWinner(state as State),
    skipTurn: (state, playerIndex) =>
      definition.skipTurn(state as State, playerIndex),
    ...(definition.timeoutMove === undefined
      ? {}
      : {
          timeoutMove: (state: unknown, playerIndex: number) =>
            definition.timeoutMove?.(state as State, playerIndex),
        }),
  };
  games.set(definition.id, registered);
}

export function getGame(id: string): RegisteredGame | undefined {
  return games.get(id);
}

export function listGames(): readonly Pick<
  RegisteredGame,
  "id" | "name" | "minPlayers" | "maxPlayers"
>[] {
  return [...games.values()].map(({ id, name, minPlayers, maxPlayers }) => ({
    id,
    name,
    minPlayers,
    maxPlayers,
  }));
}
