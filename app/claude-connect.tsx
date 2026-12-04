"use client";

import { useState } from "react";
import { connectorUrl, createSyncKey, parseSyncKey, SyncStatus, writeSyncKey } from "./sync-client";

const STATUS_LABEL: Record<SyncStatus, string> = {
  off: "Off",
  syncing: "Syncing…",
  synced: "Synced",
  offline: "Can’t reach sync",
};

type Props = { syncKey: string | null; status: SyncStatus; onConnected: () => void };

export function ClaudeConnect({ syncKey, status, onConnected }: Props) {
  const [pasted, setPasted] = useState("");
  const [message, setMessage] = useState("");

  const turnOn = () => { writeSyncKey(createSyncKey()); setMessage(""); onConnected(); };
  const joinExisting = () => {
    const key = parseSyncKey(pasted);
    if (!key) { setMessage("That doesn’t look like a sync link. Copy it again from the other device."); return; }
    writeSyncKey(key); setPasted(""); setMessage("Connected. Your tasks from both places are being combined."); onConnected();
  };
  const copyLink = async () => {
    if (!syncKey) return;
    try { await navigator.clipboard.writeText(connectorUrl(syncKey)); setMessage("Link copied."); }
    catch { setMessage("Select the link and copy it."); }
  };
  const turnOff = () => { writeSyncKey(null); setMessage("Sync is off on this device. Your synced tasks are still saved for when you reconnect."); };

  return <details className="claude-connect sort-card">
    <summary>
      <div><p className="eyebrow">Optional</p><h2>Connect to Claude</h2></div>
      <span className={`sync-pill ${status}`}>{STATUS_LABEL[status]}</span>
    </summary>
    {!syncKey ? <div className="connect-body">
      <p>Turn on private sync so Claude can read your Brain Dump, add tasks, and pull them into Today’s Focus for you. Your tasks still stay in this browser too.</p>
      <button className="primary-button" onClick={turnOn}>Turn on sync</button>
      <div className="connect-join">
        <label htmlFor="sync-link-input">Already set up on another device? Paste its link here.</label>
        <div><input id="sync-link-input" value={pasted} onChange={(event) => setPasted(event.target.value)} placeholder="https://timer.goldencedarcollective.ca/api/mcp/…" /><button className="soft-button" onClick={joinExisting}>Connect</button></div>
      </div>
    </div> : <div className="connect-body">
      <label htmlFor="connector-link">Your connector link</label>
      <div className="connect-link"><input id="connector-link" readOnly value={connectorUrl(syncKey)} onFocus={(event) => event.currentTarget.select()} /><button className="soft-button" onClick={copyLink}>Copy</button></div>
      <ol className="connect-steps">
        <li>In Claude, open Settings → Connectors and add a custom connector.</li>
        <li>Name it Stay With It and paste this link as the URL.</li>
        <li>To use the same tasks on another device, open the Brain Dump there and paste this link under Connect to Claude.</li>
      </ol>
      <p className="connect-warning">Keep this link private. Anyone who has it can see and change your tasks.</p>
      <button className="quiet-button" onClick={turnOff}>Turn off sync on this device</button>
    </div>}
    <p className="inline-notice connect-notice" aria-live="polite">{message}</p>
  </details>;
}
