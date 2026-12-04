import { and, eq } from "drizzle-orm";
import { getDb } from "./index";
import { syncSpaces } from "./schema";
import { FocusItem, mergeItems, sanitizeItems } from "../app/focus-store";

const KEY_PATTERN = /^[A-Za-z0-9_-]{32,128}$/;
const MAX_ITEMS = 5000;
const MAX_ATTEMPTS = 4;

export type SyncSpace = { items: FocusItem[]; timezone: string | null };

export class SyncError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

export const isValidSyncKey = (key: string | null | undefined): key is string => Boolean(key && KEY_PATTERN.test(key));

const hashKey = async (key: string) => {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
};

const parseData = (data: string): FocusItem[] => {
  try {
    const parsed = JSON.parse(data) as { items?: unknown };
    return sanitizeItems(parsed.items);
  } catch {
    return [];
  }
};

export const isValidTimezone = (value: unknown): value is string => {
  if (typeof value !== "string" || !value || value.length > 64) return false;
  try {
    new Intl.DateTimeFormat("en-CA", { timeZone: value });
    return true;
  } catch {
    return false;
  }
};

/** Reads a sync space. Returns an empty one if nothing has been saved yet. */
export async function readSyncSpace(key: string): Promise<SyncSpace> {
  const id = await hashKey(key);
  const [row] = await getDb().select().from(syncSpaces).where(eq(syncSpaces.id, id)).limit(1);
  return row ? { items: parseData(row.data), timezone: row.timezone } : { items: [], timezone: null };
}

/**
 * Applies `change` to a sync space and saves it. If someone else saved in the
 * meantime, the change is re-applied to their version rather than overwriting it.
 */
export async function updateSyncSpace(
  key: string,
  change: (space: SyncSpace) => SyncSpace,
): Promise<SyncSpace> {
  const db = getDb();
  const id = await hashKey(key);

  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
    const [row] = await db.select().from(syncSpaces).where(eq(syncSpaces.id, id)).limit(1);
    const current: SyncSpace = row ? { items: parseData(row.data), timezone: row.timezone } : { items: [], timezone: null };
    const next = change(current);
    if (next.items.length > MAX_ITEMS) throw new SyncError("That is more tasks than a sync space can hold.", 413);
    const data = JSON.stringify({ items: next.items });
    const now = Date.now();

    if (!row) {
      const inserted = await db.insert(syncSpaces)
        .values({ id, data, timezone: next.timezone, revision: 1, updatedAt: now })
        .onConflictDoNothing()
        .returning({ id: syncSpaces.id });
      if (inserted.length) return next;
      continue;
    }

    const updated = await db.update(syncSpaces)
      .set({ data, timezone: next.timezone, revision: row.revision + 1, updatedAt: now })
      .where(and(eq(syncSpaces.id, id), eq(syncSpaces.revision, row.revision)))
      .returning({ id: syncSpaces.id });
    if (updated.length) return next;
  }

  throw new SyncError("The task list was busy. Please try again.", 409);
}

/** Merges tasks sent from the app into the stored copy, newest edit per task winning. */
export const mergeIncoming = (incoming: unknown, timezone: unknown) => (space: SyncSpace): SyncSpace => ({
  items: mergeItems(sanitizeItems(incoming), space.items),
  timezone: isValidTimezone(timezone) ? timezone : space.timezone,
});
