import { handleGetRoom } from "../../../../lib/server/run-route";

export async function GET(
  request: Request,
  context: { params: Promise<{ code: string }> },
): Promise<Response> {
  const { code } = await context.params;
  return handleGetRoom(request, code);
}
