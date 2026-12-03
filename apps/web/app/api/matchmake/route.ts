import { handleMatchmakeRoom } from "../../../lib/server/run-route";

export function POST(request: Request): Promise<Response> {
  return handleMatchmakeRoom(request);
}
