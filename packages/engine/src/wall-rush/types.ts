export type WallRushGoalMode = "opposite-edge" | "center";
export type WallOrientation = "horizontal" | "vertical";

export interface WallRushConfig {
  readonly boardSize?: number;
  readonly wallCount?: number;
  readonly goalMode?: WallRushGoalMode;
}

export interface ResolvedWallRushConfig {
  readonly boardSize: number;
  readonly wallCount: number;
  readonly goalMode: WallRushGoalMode;
}

export interface Position {
  readonly row: number;
  readonly col: number;
}

export interface Wall {
  readonly row: number;
  readonly col: number;
  readonly orientation: WallOrientation;
}

export interface WallRushPlayer {
  readonly position: Position;
  readonly wallsRemaining: number;
}

export interface WallRushState {
  readonly config: ResolvedWallRushConfig;
  readonly players: readonly WallRushPlayer[];
  readonly walls: readonly Wall[];
  readonly currentPlayer: number;
}

export type WallRushMove =
  | { readonly type: "move"; readonly to: Position }
  | {
      readonly type: "wall";
      readonly row: number;
      readonly col: number;
      readonly orientation: WallOrientation;
    };
