import { handleGetLobby } from "../../../lib/server/run-route";

export function GET(request: Request): Promise<Response> {
  return handleGetLobby(request);
}
