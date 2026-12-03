export type MoveValidation =
  { readonly ok: true } | { readonly ok: false; readonly reason: string };

export interface GameDefinition<State, Move, Config> {
  readonly id: string;
  readonly name: string;
  readonly minPlayers: number;
  readonly maxPlayers: number;
  initState(playerCount: number, config?: Config): State;
  currentPlayer(state: State): number;
  validateMove(state: State, playerIndex: number, move: Move): MoveValidation;
  applyMove(state: State, playerIndex: number, move: Move): State;
  getWinner(state: State): number | null;
  skipTurn(state: State, playerIndex: number): State;
  timeoutMove?(state: State, playerIndex: number): State;
}

export interface RegisteredGame {
  readonly id: string;
  readonly name: string;
  readonly minPlayers: number;
  readonly maxPlayers: number;
  initState(playerCount: number, config?: unknown): unknown;
  currentPlayer(state: unknown): number;
  validateMove(
    state: unknown,
    playerIndex: number,
    move: unknown,
  ): MoveValidation;
  applyMove(state: unknown, playerIndex: number, move: unknown): unknown;
  getWinner(state: unknown): number | null;
  skipTurn(state: unknown, playerIndex: number): unknown;
  timeoutMove?(state: unknown, playerIndex: number): unknown;
}
