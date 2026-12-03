import { z } from "zod";

export const joinOptionsSchema = z
  .object({
    nickname: z.string().trim().min(1).max(24),
  })
  .strict();

export const createRoomSchema = z
  .object({
    gameId: z.string().trim().min(1).max(64),
    config: z.record(z.string(), z.unknown()).optional(),
    isPublic: z.boolean().default(true),
    maxPlayers: z.number().int().min(1).max(64).optional(),
    turnTimeMs: z.number().int().min(100).max(3_600_000).optional(),
  })
  .strict();

export const moveMessageSchema = z
  .object({
    move: z.unknown(),
  })
  .strict()
  .refine((value) => Object.hasOwn(value, "move"), {
    message: "Move payload is required",
  });

export const emptyMessageSchema = z.object({}).strict();

export type JoinOptions = z.infer<typeof joinOptionsSchema>;
export type CreateRoomOptions = z.infer<typeof createRoomSchema>;
