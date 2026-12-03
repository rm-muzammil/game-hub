import { handleCreateRoom } from "../../../lib/server/run-route";

export function POST(request: Request): Promise<Response> {
  return handleCreateRoom(request);
}
