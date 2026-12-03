import { handleMoveRoom } from "../../../../../lib/server/run-route";

export async function POST(
  request: Request,
  context: { params: Promise<{ code: string }> },
): Promise<Response> {
  const { code } = await context.params;
  return handleMoveRoom(request, code);
}
