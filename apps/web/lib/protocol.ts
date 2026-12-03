import { z } from "zod";

export const gameStateMessageSchema = z.object({
  id: z.string(),
  code: z.string(),
  gameId: z.string(),
  config: z.record(z.string(), z.unknown()),
  maxPlayers: z.number().int(),
  version: z.number().int(),
  presenceVersion: z.number().int(),
  autoStart: z.boolean(),
  state: z.unknown().nullable(),
  currentPlayer: z.number().int().nullable(),
  status: z.enum(["waiting", "playing", "finished"]),
  deadline: z.number().nullable(),
  hostSeat: z.number().int().nullable(),
  winner: z.number().int().nullable(),
  players: z.array(
    z.object({
      sessionId: z.string(),
      nickname: z.string(),
      seat: z.number().int(),
      connected: z.boolean(),
      lastSeen: z.number().int(),
      host: z.boolean(),
    }),
  ),
});

export const lobbySnapshotSchema = z.object({
  rooms: z.array(
    z.object({
      id: z.string(),
      code: z.string(),
      gameId: z.string(),
      hostName: z.string(),
      players: z.number().int(),
      maxPlayers: z.number().int(),
      status: z.enum(["waiting", "playing", "finished"]),
    }),
  ),
  onlinePlayers: z.number().int(),
  recentPlayers: z.array(z.string()),
});

export const roomResponseSchema = z.object({
  room: gameStateMessageSchema,
  seatToken: z.string().optional(),
  seat: z.number().int().optional(),
});

export const errorMessageSchema = z.object({
  error: z.string(),
  latest: gameStateMessageSchema.optional(),
});

export type GameStateMessage = z.infer<typeof gameStateMessageSchema>;
export type LobbySnapshot = z.infer<typeof lobbySnapshotSchema>;
export type RoomPlayer = GameStateMessage["players"][number];
export type PublicRoomListing = LobbySnapshot["rooms"][number];
export type RoomReference = Pick<
  GameStateMessage,
  "id" | "code" | "gameId" | "maxPlayers"
> & { readonly roomId: string };
