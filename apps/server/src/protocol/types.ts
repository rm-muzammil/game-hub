export type GameStatus = "waiting" | "playing" | "finished";

export interface RoomPlayer {
  readonly sessionId: string;
  readonly nickname: string;
  readonly seat: number | null;
  readonly connected: boolean;
  readonly host: boolean;
}

export interface GameStateMessage {
  readonly version: number;
  readonly state: unknown | null;
  readonly currentPlayer: number | null;
  readonly players: readonly RoomPlayer[];
  readonly status: GameStatus;
  readonly deadline: number | null;
}

export interface PublicRoomListing {
  readonly id: string;
  readonly gameId: string;
  readonly hostName: string;
  readonly players: number;
  readonly maxPlayers: number;
  readonly status: GameStatus;
}

export interface LobbySnapshot {
  readonly rooms: readonly PublicRoomListing[];
  readonly onlinePlayers: number;
}
