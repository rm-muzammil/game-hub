import "server-only";

import { getDatabase } from "./db";
import {
  createRoom,
  getLobby,
  getRoom,
  joinRoom,
  matchmakeRoom,
  leaveRoom,
  moveRoom,
  rematchRoom,
  startRoom,
} from "./room-service";

async function run(
  operation: (database: ReturnType<typeof getDatabase>) => Promise<Response>,
): Promise<Response> {
  try {
    return await operation(getDatabase());
  } catch (error) {
    console.error("API database initialization failed.", error);
    return Response.json(
      { error: "The service is temporarily unavailable." },
      { status: 503 },
    );
  }
}

export function handleCreateRoom(request: Request): Promise<Response> {
  return run((database) => createRoom(request, database));
}

export function handleJoinRoom(
  request: Request,
  code: string,
): Promise<Response> {
  return run((database) => joinRoom(request, database, code));
}

export function handleMatchmakeRoom(request: Request): Promise<Response> {
  return run((database) => matchmakeRoom(request, database));
}

export function handleGetRoom(
  request: Request,
  code: string,
): Promise<Response> {
  return run((database) => getRoom(request, database, code));
}

export function handleStartRoom(
  request: Request,
  code: string,
): Promise<Response> {
  return run((database) => startRoom(request, database, code));
}

export function handleMoveRoom(
  request: Request,
  code: string,
): Promise<Response> {
  return run((database) => moveRoom(request, database, code));
}

export function handleRematchRoom(
  request: Request,
  code: string,
): Promise<Response> {
  return run((database) => rematchRoom(request, database, code));
}

export function handleLeaveRoom(
  request: Request,
  code: string,
): Promise<Response> {
  return run((database) => leaveRoom(request, database, code));
}

export function handleGetLobby(request: Request): Promise<Response> {
  return run((database) => getLobby(request, database));
}
