export interface ServerConfig {
  readonly port: number;
  readonly allowedOrigins: readonly string[];
  readonly defaultTurnTimeMs: number;
  readonly reconnectSeconds: number;
  readonly roomDisposeSeconds: number;
  readonly finishedDisposeSeconds: number;
  readonly maxMessagesPerSecond: number;
}

function positiveInteger(
  value: string | undefined,
  fallback: number,
  name: string,
): number {
  if (value === undefined || value.trim() === "") {
    return fallback;
  }
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1) {
    throw new Error(`${name} must be a positive integer`);
  }
  return parsed;
}

export function loadConfig(
  environment: NodeJS.ProcessEnv = process.env,
): ServerConfig {
  const port = positiveInteger(environment.PORT, 2567, "PORT");
  if (port > 65_535) {
    throw new Error("PORT must not exceed 65535");
  }
  const allowedOrigins = (
    environment.CORS_ALLOWED_ORIGINS ?? "http://localhost:3000"
  )
    .split(",")
    .map((origin) => origin.trim())
    .filter((origin) => origin.length > 0);

  return {
    port,
    allowedOrigins,
    defaultTurnTimeMs: positiveInteger(
      environment.DEFAULT_TURN_TIME_MS,
      60_000,
      "DEFAULT_TURN_TIME_MS",
    ),
    reconnectSeconds: positiveInteger(
      environment.RECONNECT_SECONDS,
      60,
      "RECONNECT_SECONDS",
    ),
    roomDisposeSeconds: positiveInteger(
      environment.ROOM_DISPOSE_SECONDS,
      300,
      "ROOM_DISPOSE_SECONDS",
    ),
    finishedDisposeSeconds: positiveInteger(
      environment.FINISHED_DISPOSE_SECONDS,
      120,
      "FINISHED_DISPOSE_SECONDS",
    ),
    maxMessagesPerSecond: positiveInteger(
      environment.MAX_MESSAGES_PER_SECOND,
      10,
      "MAX_MESSAGES_PER_SECOND",
    ),
  };
}
