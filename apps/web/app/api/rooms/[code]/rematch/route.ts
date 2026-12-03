import { handleRematchRoom } from "../../../../../lib/server/run-route";

export async function POST(
  request: Request,
  context: { params: Promise<{ code: string }> },
): Promise<Response> {
  const { code } = await context.params;
  return handleRematchRoom(request, code);
}
