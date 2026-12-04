import { isValidSyncKey, mergeIncoming, readSyncSpace, SyncError, updateSyncSpace } from "../../../db/sync-space";

export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 2_000_000;
const noStore = { "cache-control": "no-store" };

const errorResponse = (error: unknown) => {
  const status = error instanceof SyncError ? error.status : 500;
  const message = error instanceof Error ? error.message : "Sync is unavailable right now.";
  return Response.json({ error: message }, { status, headers: noStore });
};

export async function GET(request: Request) {
  const key = request.headers.get("x-sync-key");
  if (!isValidSyncKey(key)) return Response.json({ error: "A valid sync key is required." }, { status: 401, headers: noStore });
  try {
    const space = await readSyncSpace(key);
    return Response.json({ items: space.items }, { headers: noStore });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function PUT(request: Request) {
  const key = request.headers.get("x-sync-key");
  if (!isValidSyncKey(key)) return Response.json({ error: "A valid sync key is required." }, { status: 401, headers: noStore });
  try {
    const body = await request.text();
    if (body.length > MAX_BODY_BYTES) throw new SyncError("That task list is too large to sync.", 413);
    const payload = JSON.parse(body) as { items?: unknown; timezone?: unknown };
    const space = await updateSyncSpace(key, mergeIncoming(payload.items, payload.timezone));
    return Response.json({ items: space.items }, { headers: noStore });
  } catch (error) {
    if (error instanceof SyntaxError) return Response.json({ error: "Invalid JSON." }, { status: 400, headers: noStore });
    return errorResponse(error);
  }
}
