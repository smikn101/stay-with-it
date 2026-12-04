"use client";

import { Dispatch, SetStateAction, useCallback, useEffect, useRef, useState } from "react";
import { FocusItem, mergeItems, sanitizeItems } from "./focus-store";

const SYNC_KEY_STORAGE = "stay-with-it-sync-key";
const SYNC_EVENT = "stay-with-it-sync-key-changed";
const POLL_MS = 45_000;
const PUSH_DELAY_MS = 800;

export type SyncStatus = "off" | "syncing" | "synced" | "offline";

const KEY_PATTERN = /^[A-Za-z0-9_-]{32,128}$/;

export const readSyncKey = (): string | null => {
  try {
    const value = localStorage.getItem(SYNC_KEY_STORAGE);
    return value && KEY_PATTERN.test(value) ? value : null;
  } catch {
    return null;
  }
};

export const writeSyncKey = (value: string | null) => {
  try {
    if (value) localStorage.setItem(SYNC_KEY_STORAGE, value);
    else localStorage.removeItem(SYNC_KEY_STORAGE);
  } catch {
    // Storage can be unavailable in some private windows; sync just stays off.
  }
  window.dispatchEvent(new Event(SYNC_EVENT));
};

export const createSyncKey = () => {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};

/** Accepts a bare sync key or a full connector link and returns the key. */
export const parseSyncKey = (input: string): string | null => {
  const trimmed = input.trim();
  if (KEY_PATTERN.test(trimmed)) return trimmed;
  const match = trimmed.match(/\/api\/mcp\/([A-Za-z0-9_-]{32,128})\/?$/);
  return match ? match[1] : null;
};

export const connectorUrl = (key: string) => `${window.location.origin}/api/mcp/${key}`;

const fingerprint = (item: FocusItem) => JSON.stringify({ ...item, updatedAt: undefined });

/**
 * Keeps the task list in step with the private sync space on the server, so
 * tasks added or changed through the Claude connector appear in the app.
 * Every local change is stamped with `updatedAt`; the server and this hook both
 * merge task by task, keeping the newest version, so neither side overwrites
 * the other wholesale.
 */
export function usePlanningSync(hydrated: boolean, items: FocusItem[], setItems: Dispatch<SetStateAction<FocusItem[]>>) {
  const [syncKey, setSyncKey] = useState<string | null>(null);
  const [status, setStatus] = useState<SyncStatus>("off");
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(null);
  const known = useRef<Map<string, string> | null>(null);
  const itemsRef = useRef(items);
  const inFlight = useRef(false);
  const queued = useRef(false);
  const syncRef = useRef<() => Promise<void>>(async () => {});
  useEffect(() => { itemsRef.current = items; }, [items]);

  useEffect(() => {
    const refresh = () => setSyncKey(readSyncKey());
    refresh();
    window.addEventListener(SYNC_EVENT, refresh);
    window.addEventListener("storage", refresh);
    return () => { window.removeEventListener(SYNC_EVENT, refresh); window.removeEventListener("storage", refresh); };
  }, []);

  // Stamp tasks that changed locally so the newest edit wins when merging.
  useEffect(() => {
    if (!hydrated) return;
    if (!known.current) {
      known.current = new Map(items.map((item) => [item.id, fingerprint(item)]));
      return;
    }
    const map = known.current;
    const now = Date.now();
    let changed = false;
    const stamped = items.map((item) => {
      const print = fingerprint(item);
      if (map.get(item.id) === print) return item;
      map.set(item.id, print);
      changed = true;
      return { ...item, updatedAt: now };
    });
    if (changed) setItems(stamped);
  }, [hydrated, items, setItems]);

  const syncNow = useCallback(async () => {
    const key = readSyncKey();
    if (!key) return;
    if (inFlight.current) { queued.current = true; return; }
    inFlight.current = true;
    setStatus("syncing");
    try {
      const response = await fetch("/api/sync", {
        method: "PUT",
        headers: { "content-type": "application/json", "x-sync-key": key },
        body: JSON.stringify({ items: itemsRef.current, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone }),
      });
      if (!response.ok) throw new Error(`Sync failed with ${response.status}`);
      const payload = await response.json() as { items?: unknown };
      const remote = sanitizeItems(payload.items);
      setItems((current) => {
        const merged = mergeItems(current, remote);
        const map = known.current ?? new Map<string, string>();
        merged.forEach((item) => map.set(item.id, fingerprint(item)));
        known.current = map;
        const same = merged.length === current.length && merged.every((item, index) => item === current[index]);
        return same ? current : merged;
      });
      setStatus("synced");
      setLastSyncedAt(Date.now());
    } catch {
      setStatus("offline");
    } finally {
      inFlight.current = false;
      if (queued.current) { queued.current = false; void syncRef.current(); }
    }
  }, [setItems]);
  useEffect(() => { syncRef.current = syncNow; }, [syncNow]);

  // Push local changes shortly after they happen.
  useEffect(() => {
    if (!hydrated || !syncKey) return;
    const timer = window.setTimeout(() => { void syncNow(); }, PUSH_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [hydrated, items, syncKey, syncNow]);

  // Pick up changes made elsewhere: on return to the tab and every so often.
  useEffect(() => {
    if (!hydrated || !syncKey) return;
    const onVisible = () => { if (document.visibilityState === "visible") void syncNow(); };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);
    const interval = window.setInterval(onVisible, POLL_MS);
    return () => { document.removeEventListener("visibilitychange", onVisible); window.removeEventListener("focus", onVisible); window.clearInterval(interval); };
  }, [hydrated, syncKey, syncNow]);

  return { syncKey, status: syncKey ? status : "off" as SyncStatus, lastSyncedAt, syncNow };
}
