import { z } from "zod";

export const createRoomBodySchema = z
  .object({
    nickname: z.string().trim().min(1).max(24),
    gameId: z.string().trim().min(1).max(64),
    config: z.record(z.string(), z.unknown()).default({}),
    maxPlayers: z.number().int().min(1).max(64).optional(),
    isPublic: z.boolean().default(true),
    turnTimeMs: z.number().int().min(100).max(3_600_000).default(60_000),
  })
  .strict();

export const joinRoomBodySchema = z
  .object({ nickname: z.string().trim().min(1).max(24) })
  .strict();

export const matchmakeBodySchema = z
  .object({
    nickname: z.string().trim().min(1).max(24),
    gameId: z.string().trim().min(1).max(64),
    maxPlayers: z.number().int().min(2).max(4),
  })
  .strict();

export const versionBodySchema = z
  .object({ version: z.number().int().nonnegative() })
  .strict();

export const moveBodySchema = z
  .object({
    version: z.number().int().nonnegative(),
    move: z.unknown(),
  })
  .strict();

export const emptyBodySchema = z.object({}).strict();

export async function parseJson<T>(
  request: Request,
  schema: z.ZodType<T>,
): Promise<
  | { readonly success: true; readonly data: T }
  | {
      readonly success: false;
      readonly response: Response;
    }
> {
  let payload: unknown;
  try {
    payload = await request.json();
  } catch {
    return {
      success: false,
      response: Response.json(
        { error: "Request body must be valid JSON." },
        { status: 400 },
      ),
    };
  }
  const parsed = schema.safeParse(payload);
  if (!parsed.success) {
    return {
      success: false,
      response: Response.json(
        {
          error: parsed.error.issues[0]?.message ?? "Request body is invalid.",
        },
        { status: 400 },
      ),
    };
  }
  return { success: true, data: parsed.data };
}
