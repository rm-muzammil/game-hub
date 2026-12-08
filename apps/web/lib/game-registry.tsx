import type { ComponentType } from "react";
import { wallRush } from "@game-hub/engine";
import { WallRushRenderer } from "../games/wall-rush/WallRushRenderer";

export interface GameRendererProps {
  state: unknown;
  mySeat: number;
  isMyTurn: boolean;
  isMovePending?: boolean;
  pendingMove?: unknown;
  onMove: (move: unknown) => void;
}

export interface ClientGameDefinition {
  readonly id: string;
  readonly name: string;
  readonly minPlayers: number;
  readonly maxPlayers: number;
  readonly supportedPlayerCounts: readonly number[];
  readonly Renderer: ComponentType<GameRendererProps>;
  startDisabledReason(seatedPlayers: number, maxPlayers: number): string | null;
}

const wallRushClient: ClientGameDefinition = {
  id: wallRush.id,
  name: wallRush.name,
  minPlayers: wallRush.minPlayers,
  maxPlayers: wallRush.maxPlayers,
  supportedPlayerCounts: [2, 4],
  Renderer: WallRushRenderer,
  startDisabledReason(seatedPlayers, maxPlayers) {
    if (seatedPlayers !== maxPlayers) {
      return `Waiting for exactly ${maxPlayers} players.`;
    }
    return null;
  },
};

const clientGames: ReadonlyMap<string, ClientGameDefinition> = new Map([
  [wallRushClient.id, wallRushClient],
]);

export function listClientGames(): readonly ClientGameDefinition[] {
  return [...clientGames.values()];
}

export function getClientGame(
  gameId: string | null | undefined,
): ClientGameDefinition | undefined {
  return gameId === undefined || gameId === null
    ? undefined
    : clientGames.get(gameId);
}
