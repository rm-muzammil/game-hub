import { handleLeaveRoom } from "../../../../../lib/server/run-route";

export async function POST(
  request: Request,
  context: { params: Promise<{ code: string }> },
): Promise<Response> {
  const { code } = await context.params;
  return handleLeaveRoom(request, code);
}
