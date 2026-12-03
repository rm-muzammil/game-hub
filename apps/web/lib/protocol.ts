import { z } from "zod";

export const gameStateMessageSchema = z.object({
  version: z.number().int(),
  state: z.unknown().nullable(),
  currentPlayer: z.number().int().nullable(),
  players: z.array(
    z.object({
      sessionId: z.string(),
      nickname: z.string(),
      seat: z.number().int().nullable(),
      connected: z.boolean(),
      host: z.boolean(),
    }),
  ),
  status: z.enum(["waiting", "playing", "finished"]),
  deadline: z.number().nullable(),
});

export const lobbySnapshotSchema = z.object({
  rooms: z.array(
    z.object({
      id: z.string(),
      gameId: z.string(),
      hostName: z.string(),
      players: z.number().int(),
      maxPlayers: z.number().int(),
      status: z.enum(["waiting", "playing", "finished"]),
    }),
  ),
  onlinePlayers: z.number().int(),
});

export const roomReferenceSchema = z.object({
  roomId: z.string(),
  code: z.string(),
  gameId: z.string(),
  maxPlayers: z.number().int(),
});

export const errorMessageSchema = z.object({
  reason: z.string(),
});

export type GameStateMessage = z.infer<typeof gameStateMessageSchema>;
export type LobbySnapshot = z.infer<typeof lobbySnapshotSchema>;
export type RoomPlayer = GameStateMessage["players"][number];
export type PublicRoomListing = LobbySnapshot["rooms"][number];
export type RoomReference = z.infer<typeof roomReferenceSchema>;
