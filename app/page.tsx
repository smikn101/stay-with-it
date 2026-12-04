"use client";
/* eslint-disable react-hooks/set-state-in-effect */

import { FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { FocusItem, ItemStatus, getLocalDateKey, normalizePlanningState, sortTasks, STORAGE_KEY, Theme } from "./focus-store";
import { usePlanningSync } from "./sync-client";
import { AppFooter } from "./shared-ui";

type Phase = "work" | "shortRest" | "longRest";
type TimerStatus = "waiting" | "running" | "paused";
type TimerPreset = "gentle" | "classic";
type SoundLevel = "soft" | "medium" | "loud";
type WakeLockHandle = { released?: boolean; release: () => Promise<void>; addEventListener?: (type: "release", listener: () => void) => void };
type SavedState = { phase: Phase; round: number; status: TimerStatus; remaining: number; endsAt: number | null; completedRounds: number; focus: string; items: FocusItem[]; planningDate?: string; pendingTomorrowPrompt?: boolean; sessionStartedAt: number | null; timerPreset?: TimerPreset; theme?: Theme; soundLevel?: SoundLevel; notificationsEnabled?: boolean; wakeEnabled?: boolean; sessionFocusMs?: number; roundFocusMs?: number; lastCompletedRoundFocusMs?: number; completedFocusRounds?: number; lastRoundCompleted?: boolean; workStartedAt?: number | null };

const PRESETS: Record<TimerPreset, Record<Phase, number>> = {
  gentle: { work: 15 * 60, shortRest: 3 * 60, longRest: 15 * 60 },
  classic: { work: 25 * 60, shortRest: 5 * 60, longRest: 15 * 60 },
};
const PHASE_COPY = {
  work: { eyebrow: "Focus time", title: "Stay with this.", note: "You don’t need to finish it all. Just stay until the timer ends." },
  shortRest: { eyebrow: "A small pause", title: "Let your mind soften.", note: "" },
  longRest: { eyebrow: "A proper rest", title: "You stayed with it.", note: "Take fifteen minutes. Stretch, sip something, look away." },
};
const SOUND_GAINS: Record<SoundLevel, number> = { soft: 0.055, medium: 0.17, loud: 0.38 };
const formatTime = (seconds: number) => `${Math.floor(Math.max(0, seconds) / 60)}:${(Math.max(0, seconds) % 60).toString().padStart(2, "0")}`;
const formatTrackedTime = (milliseconds: number) => {
  const totalSeconds = Math.max(0, Math.round(milliseconds / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return hours > 0 ? `${hours}h ${minutes.toString().padStart(2, "0")}m ${seconds.toString().padStart(2, "0")}s` : `${minutes}m ${seconds.toString().padStart(2, "0")}s`;
};

const PlayIcon = () => <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4.5 2.8v10.4L13 8 4.5 2.8Z" fill="currentColor" /></svg>;
const PauseIcon = () => <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 3.2h2.7v9.6H4V3.2Zm5.3 0H12v9.6H9.3V3.2Z" fill="currentColor" /></svg>;
const MoonIcon = () => <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M16.7 12.6A7.2 7.2 0 0 1 7.4 3.3 7.2 7.2 0 1 0 16.7 12.6Z" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" /></svg>;
const SunIcon = () => <svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="3.2" fill="none" stroke="currentColor" strokeWidth="1.6" /><path d="M10 1.8v2M10 16.2v2M1.8 10h2M16.2 10h2M4.2 4.2l1.4 1.4M14.4 14.4l1.4 1.4M15.8 4.2l-1.4 1.4M5.6 14.4l-1.4 1.4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg>;
const ArchiveIcon = () => <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3.2 6.5h13.6v9.3a1.5 1.5 0 0 1-1.5 1.5H4.7a1.5 1.5 0 0 1-1.5-1.5V6.5Z" fill="none" stroke="currentColor" strokeWidth="1.55" strokeLinejoin="round" /><path d="M2.5 3.1h15v3.4h-15V3.1Zm5 7h5" fill="none" stroke="currentColor" strokeWidth="1.55" strokeLinecap="round" strokeLinejoin="round" /></svg>;

export default function Home() {
  const [hydrated, setHydrated] = useState(false);
  const [timerPreset, setTimerPreset] = useState<TimerPreset>("gentle");
  const [theme, setTheme] = useState<Theme>("light");
  const [soundLevel, setSoundLevel] = useState<SoundLevel>("medium");
  const [notificationsEnabled, setNotificationsEnabled] = useState(false);
  const [notificationSupport, setNotificationSupport] = useState<NotificationPermission | "unsupported">("default");
  const [phase, setPhase] = useState<Phase>("work");
  const [round, setRound] = useState(1);
  const [status, setStatus] = useState<TimerStatus>("waiting");
  const [remaining, setRemaining] = useState(PRESETS.gentle.work);
  const [endsAt, setEndsAt] = useState<number | null>(null);
  const [completedRounds, setCompletedRounds] = useState(0);
  const [focus, setFocus] = useState("");
  const [items, setItems] = useState<FocusItem[]>([]);
  const [planningDate, setPlanningDate] = useState(getLocalDateKey());
  const [pendingTomorrowPrompt, setPendingTomorrowPrompt] = useState(false);
  const [shelfNotice, setShelfNotice] = useState("");
  const [draft, setDraft] = useState("");
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [archiveTab, setArchiveTab] = useState<"done" | "released">("done");
  const [sessionStartedAt, setSessionStartedAt] = useState<number | null>(null);
  const [finished, setFinished] = useState(false);
  const [cycleComplete, setCycleComplete] = useState(false);
  const [wakeEnabled, setWakeEnabled] = useState(false);
  const [refocusing, setRefocusing] = useState(false);
  const [shelvedFlash, setShelvedFlash] = useState(false);
  const [sessionFocusMs, setSessionFocusMs] = useState(0);
  const [roundFocusMs, setRoundFocusMs] = useState(0);
  const [lastCompletedRoundFocusMs, setLastCompletedRoundFocusMs] = useState(0);
  const [completedFocusRounds, setCompletedFocusRounds] = useState(0);
  const [lastRoundCompleted, setLastRoundCompleted] = useState(false);
  const [workStartedAt, setWorkStartedAt] = useState<number | null>(null);
  const previousPhase = useRef<{ phase: Phase; round: number } | null>(null);
  const timerDetails = useRef<HTMLDetailsElement | null>(null);
  const soundDetails = useRef<HTMLDetailsElement | null>(null);
  const audioContext = useRef<AudioContext | null>(null);
  const wakeLock = useRef<WakeLockHandle | null>(null);
  const chimeInterval = useRef<ReturnType<typeof setInterval> | null>(null);
  const advancedEndsAt = useRef<number | null>(null);
  const durations = PRESETS[timerPreset];

  useEffect(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        let saved = JSON.parse(raw) as SavedState;
        // The Brain Dump can save tasks before the timer has ever run. Start the timer fresh in that case.
        if (!["work", "shortRest", "longRest"].includes(saved.phase)) {
          saved = { ...saved, phase: "work", round: 1, status: "waiting", remaining: PRESETS[saved.timerPreset ?? "gentle"].work, endsAt: null, completedRounds: 0, sessionStartedAt: null };
        }
        const planning = normalizePlanningState(saved as unknown as Record<string, unknown>);
        const savedPreset = saved.timerPreset ?? "gentle";
        setTimerPreset(savedPreset); setTheme(saved.theme ?? "light"); setSoundLevel(saved.soundLevel ?? "medium"); setWakeEnabled(saved.wakeEnabled ?? false);
        if ("Notification" in window) { setNotificationSupport(Notification.permission); setNotificationsEnabled(Boolean(saved.notificationsEnabled && Notification.permission === "granted")); }
        else { setNotificationSupport("unsupported"); }
        setPhase(saved.phase); setRound(saved.round); setStatus(saved.status);
        setCompletedRounds(saved.completedRounds); setFocus(saved.focus ?? ""); setItems(planning.items); setPlanningDate(planning.planningDate); setPendingTomorrowPrompt(planning.pendingTomorrowPrompt);
        setSessionStartedAt(saved.sessionStartedAt ?? null);
        setSessionFocusMs(saved.sessionFocusMs ?? 0); setRoundFocusMs(saved.roundFocusMs ?? 0); setLastCompletedRoundFocusMs(saved.lastCompletedRoundFocusMs ?? 0);
        setCompletedFocusRounds(saved.completedFocusRounds ?? saved.completedRounds ?? 0); setLastRoundCompleted(saved.lastRoundCompleted ?? saved.completedRounds > 0);
        setWorkStartedAt(saved.phase === "work" && saved.status === "running" ? saved.workStartedAt ?? Date.now() : null);
        if (saved.status === "running" && saved.endsAt) {
          setEndsAt(saved.endsAt); setRemaining(Math.max(0, Math.ceil((saved.endsAt - Date.now()) / 1000)));
        } else {
          setEndsAt(null);
          const savedRemaining = saved.remaining ?? PRESETS[savedPreset][saved.phase];
          if (savedRemaining > 0) setRemaining(savedRemaining);
          else if (saved.phase === "work") {
            const nextPhase = saved.round === 4 ? "longRest" : "shortRest";
            setPhase(nextPhase); setStatus("waiting"); setRemaining(PRESETS[savedPreset][nextPhase]); setCompletedRounds(Math.max(saved.completedRounds, saved.round));
          } else if (saved.phase === "shortRest") {
            setPhase("work"); setRound(Math.min(4, saved.round + 1)); setStatus("waiting"); setRemaining(PRESETS[savedPreset].work);
          } else { setStatus("waiting"); setRemaining(0); setCycleComplete(true); }
        }
      }
    } catch { /* Start clean if local data was corrupted. */ }
    setHydrated(true);
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    const saved: SavedState = { phase, round, status, remaining, endsAt, completedRounds, focus, items, planningDate, pendingTomorrowPrompt, sessionStartedAt, timerPreset, theme, soundLevel, notificationsEnabled, wakeEnabled, sessionFocusMs, roundFocusMs, lastCompletedRoundFocusMs, completedFocusRounds, lastRoundCompleted, workStartedAt };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(saved));
  }, [hydrated, phase, round, status, remaining, endsAt, completedRounds, focus, items, planningDate, pendingTomorrowPrompt, sessionStartedAt, timerPreset, theme, soundLevel, notificationsEnabled, wakeEnabled, sessionFocusMs, roundFocusMs, lastCompletedRoundFocusMs, completedFocusRounds, lastRoundCompleted, workStartedAt]);

  usePlanningSync(hydrated, items, setItems);

  const playChime = useCallback(() => {
    try {
      const Context = window.AudioContext || (window as typeof window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Context) return;
      const ctx = audioContext.current ?? new Context(); audioContext.current = ctx;
      if (ctx.state === "suspended") void ctx.resume();
      const now = ctx.currentTime;
      [0, 0.34].forEach((delay, index) => {
        const oscillator = ctx.createOscillator(); const gain = ctx.createGain();
        oscillator.type = "sine"; oscillator.frequency.setValueAtTime(index === 0 ? 523.25 : 659.25, now + delay);
        gain.gain.setValueAtTime(0.0001, now + delay); gain.gain.exponentialRampToValueAtTime(SOUND_GAINS[soundLevel], now + delay + 0.05); gain.gain.exponentialRampToValueAtTime(0.0001, now + delay + 0.85);
        oscillator.connect(gain).connect(ctx.destination); oscillator.start(now + delay); oscillator.stop(now + delay + 0.9);
      });
    } catch { /* The visual transition still works if sound is blocked. */ }
  }, [soundLevel]);

  const sendNotification = useCallback((completedPhase: Phase) => {
    if (!notificationsEnabled || Notification.permission !== "granted") return;
    const body = completedPhase === "work" ? "Focus round complete. Your rest is ready." : completedPhase === "shortRest" ? "Your rest is complete. Come back when you’re ready." : "Your cycle is complete. You stayed with it.";
    new Notification("Stay With It", { body, icon: "/stay-with-it-mark.svg", tag: "stay-with-it-timer" });
  }, [notificationsEnabled]);

  const stopChime = useCallback(() => { if (chimeInterval.current) clearInterval(chimeInterval.current); chimeInterval.current = null; }, []);
  const beginChime = useCallback(() => { stopChime(); playChime(); chimeInterval.current = setInterval(playChime, 5000); }, [playChime, stopChime]);
  const activeWorkSegmentMs = useCallback((now = Date.now()) => {
    if (phase !== "work" || status !== "running" || workStartedAt === null) return 0;
    return Math.max(0, Math.min(now, endsAt ?? now) - workStartedAt);
  }, [endsAt, phase, status, workStartedAt]);

  const advance = useCallback((options: { silent?: boolean; skipped?: boolean } = {}) => {
    const skipped = options.skipped ?? false;
    if (phase === "work") {
      const completedFocusMs = roundFocusMs + activeWorkSegmentMs();
      setSessionFocusMs((total) => total + completedFocusMs);
      setLastCompletedRoundFocusMs(completedFocusMs);
      setLastRoundCompleted(!skipped);
      if (!skipped) { setCompletedRounds((count) => Math.max(count, round)); setCompletedFocusRounds((count) => count + 1); }
      setRoundFocusMs(0); setWorkStartedAt(null);
    }
    if (!options.silent) sendNotification(phase);
    setStatus("waiting"); setEndsAt(null);
    if (refocusing && previousPhase.current) {
      const destination = previousPhase.current; setPhase(destination.phase); setRound(destination.round); setRemaining(durations[destination.phase]);
      setRefocusing(false); previousPhase.current = null; if (!options.silent) beginChime(); return;
    }
    if (phase === "work") {
      if (round === 4) { setPhase("longRest"); setRemaining(durations.longRest); }
      else { setPhase("shortRest"); setRemaining(durations.shortRest); }
      if (!options.silent) beginChime(); return;
    }
    if (phase === "shortRest") {
      setPhase("work"); setRound((value) => Math.min(4, value + 1)); setRemaining(durations.work); if (!options.silent) beginChime(); return;
    }
    if (!options.silent) beginChime(); setCycleComplete(true);
  }, [activeWorkSegmentMs, beginChime, durations, phase, refocusing, round, roundFocusMs, sendNotification]);

  useEffect(() => {
    if (!hydrated || status !== "running" || !endsAt) return;
    const update = () => { const next = Math.max(0, Math.ceil((endsAt - Date.now()) / 1000)); setRemaining(next); if (next <= 0 && advancedEndsAt.current !== endsAt) { advancedEndsAt.current = endsAt; advance(); } };
    update(); const interval = setInterval(update, 250); return () => clearInterval(interval);
  }, [advance, endsAt, hydrated, status]);
  useEffect(() => () => stopChime(), [stopChime]);

  useEffect(() => {
    const closeSettings = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!timerDetails.current?.contains(target)) timerDetails.current?.removeAttribute("open");
      if (!soundDetails.current?.contains(target)) soundDetails.current?.removeAttribute("open");
    };
    document.addEventListener("pointerdown", closeSettings);
    return () => document.removeEventListener("pointerdown", closeSettings);
  }, []);

  useEffect(() => {
    let active = true;
    const manageWakeLock = async () => {
      const nav = navigator as Navigator & { wakeLock?: { request: (type: "screen") => Promise<WakeLockHandle> } };
      const shouldHold = wakeEnabled && status === "running" && document.visibilityState === "visible";
      if (shouldHold && nav.wakeLock && !wakeLock.current) {
        try {
          const handle = await nav.wakeLock.request("screen");
          if (!active) { await handle.release(); return; }
          wakeLock.current = handle;
          handle.addEventListener?.("release", () => { if (wakeLock.current === handle) wakeLock.current = null; });
        } catch { /* Keep the preference and try again when the tab becomes visible. */ }
      } else if (!shouldHold && wakeLock.current) {
        const handle = wakeLock.current; wakeLock.current = null;
        try { await handle.release(); } catch { /* It may already have been released by the browser. */ }
      }
    };
    const handleVisibilityChange = () => { void manageWakeLock(); };
    document.addEventListener("visibilitychange", handleVisibilityChange);
    void manageWakeLock();
    return () => {
      active = false; document.removeEventListener("visibilitychange", handleVisibilityChange);
      if (wakeLock.current) { const handle = wakeLock.current; wakeLock.current = null; void handle.release(); }
    };
  }, [status, wakeEnabled]);

  const startTimer = () => {
    stopChime(); setArchiveOpen(false); setFinished(false); setCycleComplete(false); setSessionStartedAt((value) => value ?? Date.now());
    try {
      const Context = window.AudioContext || (window as typeof window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (Context) { audioContext.current = audioContext.current ?? new Context(); void audioContext.current.resume(); }
    } catch { /* Audio can remain unavailable without blocking the timer. */ }
    const now = Date.now();
    if (phase === "work") setWorkStartedAt(now);
    advancedEndsAt.current = null;
    setStatus("running"); setEndsAt(now + remaining * 1000);
  };
  const pauseTimer = () => {
    if (status === "paused") { const now = Date.now(); if (phase === "work") setWorkStartedAt(now); setStatus("running"); setEndsAt(now + remaining * 1000); }
    else if (status === "running" && endsAt) { const now = Date.now(); if (phase === "work") { setRoundFocusMs((total) => total + activeWorkSegmentMs(now)); setWorkStartedAt(null); } setRemaining(Math.max(0, Math.ceil((endsAt - now) / 1000))); setStatus("paused"); setEndsAt(null); }
  };
  const refocusRound = () => { stopChime(); if (phase !== "work") { previousPhase.current = { phase, round }; setSessionFocusMs((total) => Math.max(0, total - lastCompletedRoundFocusMs)); if (lastRoundCompleted) setCompletedFocusRounds((count) => Math.max(0, count - 1)); setLastCompletedRoundFocusMs(0); setLastRoundCompleted(false); } setRoundFocusMs(0); setWorkStartedAt(null); setRefocusing(phase !== "work"); setPhase("work"); setRemaining(durations.work); setEndsAt(null); setStatus("waiting"); setCycleComplete(false); };
  const finishNow = () => { stopChime(); if (phase === "work" && status === "running") { setRoundFocusMs((total) => total + activeWorkSegmentMs()); setWorkStartedAt(null); } setStatus("waiting"); setEndsAt(null); setFinished(true); setCycleComplete(false); };
  const skipTimer = () => { stopChime(); if (endsAt) advancedEndsAt.current = endsAt; advance({ silent: true, skipped: true }); };
  const freshCycle = () => { stopChime(); setPhase("work"); setRound(1); setStatus("waiting"); setRemaining(durations.work); setEndsAt(null); setCompletedRounds(0); setSessionStartedAt(null); setSessionFocusMs(0); setRoundFocusMs(0); setLastCompletedRoundFocusMs(0); setCompletedFocusRounds(0); setLastRoundCompleted(false); setWorkStartedAt(null); setFinished(false); setCycleComplete(false); setRefocusing(false); previousPhase.current = null; };
  const changePreset = (nextPreset: TimerPreset) => {
    if (status !== "waiting" || nextPreset === timerPreset) return;
    setTimerPreset(nextPreset); setRemaining(PRESETS[nextPreset][phase]);
  };
  const toggleNotifications = async () => {
    if (notificationsEnabled) { setNotificationsEnabled(false); return; }
    if (!("Notification" in window)) { setNotificationSupport("unsupported"); return; }
    const permission = Notification.permission === "default" ? await Notification.requestPermission() : Notification.permission;
    setNotificationSupport(permission); setNotificationsEnabled(permission === "granted");
  };
  const addItem = (event: FormEvent) => {
    event.preventDefault(); const text = draft.trim(); if (!text) return;
    setItems((current) => [{ id: crypto.randomUUID(), text, status: "shelf", createdAt: Date.now() }, ...current]); setDraft("");
    setShelvedFlash(true); window.setTimeout(() => setShelvedFlash(false), 1800);
  };
  const updateItem = (id: string, nextStatus: ItemStatus) => setItems((current) => current.map((item) => item.id === id ? { ...item, status: nextStatus, completed: nextStatus === "done", completedAt: nextStatus === "done" ? Date.now() : undefined } : item));
  const moveShelfItem = (id: string, nextStatus: ItemStatus) => {
    if (nextStatus === "shelf") return;
    if ((nextStatus === "today" || nextStatus === "tomorrow") && items.filter((item) => item.status === nextStatus).length >= 3) {
      setShelfNotice(`${nextStatus === "today" ? "Today" : "Tomorrow"} already has three priorities. You can make room in the Brain Dump.`);
      window.setTimeout(() => setShelfNotice(""), 4000);
      return;
    }
    updateItem(id, nextStatus);
  };
  const togglePriority = (id: string) => setItems((current) => current.map((item) => item.id === id ? { ...item, completed: !item.completed, completedAt: item.completed ? undefined : Date.now() } : item));
  const togglePriorityStep = (itemId: string, stepId: string) => setItems((current) => current.map((item) => {
    if (item.id !== itemId) return item;
    const subtasks = (item.subtasks || []).map((step) => step.id === stepId ? { ...step, completed: !step.completed } : step);
    const completed = subtasks.length > 0 && subtasks.every((step) => step.completed);
    return { ...item, subtasks, completed, completedAt: completed ? Date.now() : undefined };
  }));
  const bringTomorrowForward = () => {
    const openSlots = Math.max(0, 3 - items.filter((item) => item.status === "today").length);
    if (!openSlots) { setShelfNotice("Today already has three priorities. They are all safely held."); return; }
    const tomorrow = items.filter((item) => item.status === "tomorrow");
    const ids = new Set(tomorrow.slice(0, openSlots).map((item) => item.id));
    setItems((current) => current.map((item) => ids.has(item.id) ? { ...item, status: "today", completed: false } : item));
    setPendingTomorrowPrompt(false);
  };

  const shelfItems = items.filter((item) => item.status === "shelf");
  const todayKey = getLocalDateKey();
  const todayItems = sortTasks(items.filter((item) => item.status !== "done" && item.status !== "released" && item.status !== "shelf" && (item.dueDate ? item.dueDate <= todayKey : item.status === "today"))).sort((a, b) => Number(b.startedOn === todayKey) - Number(a.startedOn === todayKey)).slice(0, 3);
  const completedPriorities = todayItems.filter((item) => item.completed).length;
  const archivedItems = items.filter((item) => item.status === archiveTab);
  const phaseCopy = PHASE_COPY[phase]; const progress = phase === "work" ? round : phase === "longRest" ? 4 : round;
  const phaseNote = phase === "shortRest" ? `Step away for ${durations.shortRest / 60} minutes. Your work will still be here.` : phaseCopy.note;
  const startLabel = phase === "work" ? (status === "paused" ? "Resume focus" : "Start focus") : (status === "paused" ? "Resume rest" : "Start rest");
  const ringStyle = { "--progress": `${Math.max(0, Math.min(1, 1 - remaining / durations[phase])) * 360}deg` } as React.CSSProperties;
  const completionView = finished || cycleComplete;
  const showThoughts = phase !== "work" || completionView;
  const trackedWorkMs = sessionFocusMs + roundFocusMs + activeWorkSegmentMs();

  return (
    <main className="app-shell" data-theme={theme}>
      <header className="topbar">
        <div className="brand-wrap">
          <a className="brand" href="#timer" aria-label="Stay With It timer"><span className="brand-mark" aria-hidden="true">◌</span><span>Stay With It</span></a>
          <p>Made for gentle focus, not perfect productivity.</p>
        </div>
        <div className="header-controls">
          <nav className="mode-nav" aria-label="App sections"><a className="mode-link" href="/brain-dump">Brain Dump</a></nav>
          <details className="timer-control" ref={timerDetails}>
            <summary aria-label="Timer rhythm settings" title="Timer rhythm settings">{timerPreset === "gentle" ? "15" : "25"}</summary>
            <div className="timer-popover">
              <p className="eyebrow">Timer rhythm</p>
              <div className="timer-levels" aria-label="Timer length">
                <button className={timerPreset === "gentle" ? "active" : ""} onClick={() => changePreset("gentle")} disabled={status !== "waiting"}>Gentle<small>15 focus · 3 rest</small></button>
                <button className={timerPreset === "classic" ? "active" : ""} onClick={() => changePreset("classic")} disabled={status !== "waiting"}>Classic<small>25 focus · 5 rest</small></button>
              </div>
              <p className="settings-note">Both rhythms use a 15 minute long rest after four focus rounds.{status !== "waiting" ? " You can switch when this timer ends." : ""}</p>
            </div>
          </details>
          <details className="sound-control" ref={soundDetails}>
            <summary aria-label="Sound and notification settings" title="Sound and notification settings">♪</summary>
            <div className="sound-popover">
              <p className="eyebrow">Sound &amp; alerts</p>
              <div className="sound-levels" aria-label="Chime volume">
                {(["soft", "medium", "loud"] as SoundLevel[]).map((level) => <button key={level} className={soundLevel === level ? "active" : ""} onClick={() => setSoundLevel(level)}>{level}</button>)}
              </div>
              <button className="test-chime" onClick={playChime}>Test chime</button>
              <button className={`notification-setting ${notificationsEnabled ? "on" : ""}`} onClick={toggleNotifications} disabled={notificationSupport === "unsupported" || notificationSupport === "denied"}>
                <span className="switch-track" aria-hidden="true" />
                <span>Desktop notifications<small>{notificationSupport === "denied" ? "Blocked in browser settings" : notificationSupport === "unsupported" ? "Not available here" : notificationsEnabled ? "On" : "Off"}</small></span>
              </button>
              <label className="wake-toggle popover-wake"><input type="checkbox" checked={wakeEnabled} onChange={(event) => setWakeEnabled(event.target.checked)} /><span aria-hidden="true" /> Keep screen awake</label>
            </div>
          </details>
          <button className="theme-toggle" onClick={() => setTheme((current) => current === "light" ? "dark" : "light")} aria-label={`Switch to ${theme === "light" ? "dark" : "light"} mode`} title={`Switch to ${theme === "light" ? "dark" : "light"} mode`}>{theme === "light" ? <MoonIcon /> : <SunIcon />}</button>
          <span className="focus-mode-label">{showThoughts ? "Rest mode" : "Focus mode"}</span>
        </div>
      </header>

      <div className="workspace">
        <section className="timer-panel" id="timer">
          {completionView ? (
            <div className="completion-card">
              <div className="completion-symbol" aria-hidden="true">✦</div>
              <p className="eyebrow">{cycleComplete ? "Cycle complete" : "Finished for now"}</p>
              <h1>{cycleComplete ? "You stayed with it." : "You listened to yourself."}</h1>
              <p>{completedFocusRounds > 0 ? `You made space for ${completedFocusRounds} focused ${completedFocusRounds === 1 ? "round" : "rounds"}. That counts.` : "Choosing what you need is part of staying with yourself."}</p>
              {todayItems.length > 0 && <div className="priority-progress"><strong>{completedPriorities === todayItems.length ? "You completed all of your top priorities today." : `You completed ${completedPriorities} of ${todayItems.length} priorities today.`}</strong><span>{completedPriorities === todayItems.length ? "You did what mattered." : "That progress counts."}</span></div>}
              <div className="focus-total">
                <span>Active work time</span>
                <strong>{formatTrackedTime(trackedWorkMs)}</strong>
                <small>Only actively running focus time — ready for your time tracking.</small>
              </div>
              <div className="completion-actions">
                {cycleComplete && <button className="primary-button" onClick={freshCycle}>Continue another cycle</button>}
                {cycleComplete ? <button className="soft-button" onClick={finishNow}>Finish for now</button> : <button className="primary-button" onClick={freshCycle}>Begin fresh cycle</button>}
              </div>
            </div>
          ) : (
            <>
              <div className="focus-area">
                <div className="focus-area-heading"><label htmlFor="today-focus">Today’s focus</label></div>
                {pendingTomorrowPrompt && items.some((item) => item.status === "tomorrow") && <div className="timer-day-prompt"><span>A new day is here. Bring tomorrow’s priorities into today?</span><button onClick={bringTomorrowForward}>Bring them forward</button><button onClick={() => setPendingTomorrowPrompt(false)}>Not now</button></div>}
                {todayItems.length > 0 ? <div className="timer-priorities">{todayItems.map((item) => <div className={`timer-priority-task ${item.completed ? "completed" : ""}`} key={item.id}><label><input type="checkbox" checked={Boolean(item.completed)} onChange={() => togglePriority(item.id)} /><span className="priority-checkbox" aria-hidden="true">{item.completed ? "✓" : ""}</span><span>{item.text}</span>{item.shortTask && <small>Short task</small>}</label>{Boolean(item.subtasks?.length) && <details className="timer-subtask-details"><summary>Steps {item.subtasks?.filter((step) => step.completed).length}/{item.subtasks?.length}</summary><div className="timer-subtasks">{item.subtasks?.map((step) => <label key={step.id} className={step.completed ? "completed" : ""}><input type="checkbox" checked={step.completed} onChange={() => togglePriorityStep(item.id, step.id)} /><span className="priority-checkbox" aria-hidden="true">{step.completed ? "✓" : ""}</span><span>{step.text}</span></label>)}</div></details>}</div>)}{completedPriorities === todayItems.length && <p>You completed all of your top priorities today. You did what mattered.</p>}</div> : <div className="focus-line"><label htmlFor="today-focus">Optional</label><input id="today-focus" value={focus} onChange={(event) => setFocus(event.target.value)} placeholder="What would feel good to stay with?" /></div>}
              </div>
              <div className="phase-heading">
                <p className="eyebrow">{refocusing ? "A gentle refocus" : phaseCopy.eyebrow}</p>
                <h1>{refocusing ? "Come back to this." : phaseCopy.title}</h1>
                <p>{refocusing ? "The last block wandered. This one is a fresh place to begin." : phaseNote}</p>
              </div>
              <button
                type="button"
                className={`timer-ring ${phase !== "work" ? "rest-ring" : ""}`}
                style={ringStyle}
                onClick={status === "running" ? pauseTimer : status === "paused" ? pauseTimer : startTimer}
                aria-label={status === "running" ? "Pause timer" : status === "paused" ? "Resume timer" : startLabel}
                title={status === "running" ? "Pause timer" : status === "paused" ? "Resume timer" : startLabel}
              >
                <div className="timer-inner">
                  <span className="timer-time" aria-live="polite">{formatTime(remaining)}</span>
                  <span className="timer-label">{status === "paused" ? "paused" : phase === "work" ? "focus" : "rest"}</span>
                  <span className="timer-action-label" aria-hidden="true">{status === "running" ? <><PauseIcon /> Pause</> : status === "paused" ? <><PlayIcon /> Resume</> : <><PlayIcon /> Start</>}</span>
                </div>
              </button>
              <div className="rounds" aria-label={`Round ${progress} of 4`}>
                {[1, 2, 3, 4].map((step) => <span key={step} className={step < progress || step <= completedRounds ? "complete" : step === progress ? "current" : ""}>{step < progress || step <= completedRounds ? "✓" : step}</span>)}
                <p>Round {progress} of 4</p>
              </div>
              <div className="timer-actions decision-actions">
                <button className="refocus-button" onClick={refocusRound}><span aria-hidden="true">↺</span> Refocus this round</button>
                <button className="finish-button" onClick={finishNow}>Finish for now</button>
                <button className="skip-button" onClick={skipTimer} aria-label={`Skip this ${phase === "work" ? "focus" : "rest"} timer`}>Skip this timer</button>
              </div>
            </>
          )}
        </section>

        <aside className={`shelf-panel ${showThoughts ? "shelf-revealed" : "shelf-hidden"}`}>
          <div className="shelf-heading"><div><p className="eyebrow">Set it down safely</p><h2>Thought Shelf</h2></div>{showThoughts && <span className="shelf-count">{shelfItems.length}</span>}</div>
          <p className="shelf-intro">{showThoughts ? "Your side quests are back in view. Choose what still deserves your attention." : "A side quest appeared? Write it down, then let it leave your mind. It will return during your next break or when you choose Finish for now."}</p>
          <form className="thought-form" onSubmit={addItem}><input value={draft} onChange={(event) => setDraft(event.target.value)} placeholder="Write the thought, urge, or task…" aria-label="New thought" /><button type="submit" aria-label="Add to Thought Shelf">+</button></form>
          {!showThoughts && <div className={`shelved-message ${shelvedFlash ? "show" : ""}`} aria-live="polite">✓ Shelved until your break.</div>}
          {showThoughts && <div className="thought-list">
            {shelfItems.length === 0 ? <div className="empty-shelf"><span aria-hidden="true">☁</span><p>Your shelf is clear.</p><small>Side quests can wait here when they arrive.</small></div> : shelfItems.map((item) => (
              <article className="thought-item shelf-task" key={item.id}><button className="check-button" onClick={() => updateItem(item.id, "done")} aria-label={`Mark ${item.text} done`} /><div className="shelf-task-copy"><p>{item.text}</p><button className={item.shortTask ? "active" : ""} onClick={() => setItems((current) => current.map((entry) => entry.id === item.id ? { ...entry, shortTask: !entry.shortTask } : entry))}>Short task</button></div><select value="shelf" onChange={(event) => moveShelfItem(item.id, event.target.value as ItemStatus)} aria-label={`Move ${item.text}`}><option value="shelf">Move to…</option><option value="today">Today’s Top 3</option><option value="tomorrow">Tomorrow’s Top 3</option><option value="later">Later</option><option value="released">Release</option></select></article>
            ))}
          </div>}
          {showThoughts && <><p className="shelf-notice" aria-live="polite">{shelfNotice}</p><a className="open-brain-dump" href="/brain-dump">Open Brain Dump <span aria-hidden="true">→</span></a><button className="open-archive" onClick={() => setArchiveOpen(true)}>View done &amp; released <span>{items.filter((item) => item.status === "done" || item.status === "released").length}</span></button></>}
        </aside>
      </div>

      <AppFooter />
      <div className={`drawer-backdrop ${archiveOpen ? "open" : ""}`} onClick={() => setArchiveOpen(false)} aria-hidden={!archiveOpen} />
      <aside className={`archive-drawer ${archiveOpen ? "open" : ""}`} aria-hidden={!archiveOpen} aria-label="Done and Released archive">
        <div className="drawer-header"><div><p className="eyebrow">Nothing is lost</p><h2>Done &amp; Released</h2></div><button onClick={() => setArchiveOpen(false)} aria-label="Close archive">×</button></div>
        <div className="archive-tabs"><button className={archiveTab === "done" ? "active" : ""} onClick={() => setArchiveTab("done")}>Done ({items.filter((item) => item.status === "done").length})</button><button className={archiveTab === "released" ? "active" : ""} onClick={() => setArchiveTab("released")}>Released ({items.filter((item) => item.status === "released").length})</button></div>
        <div className="archive-list">{archivedItems.length === 0 ? <p className="archive-empty">Nothing here yet.</p> : archivedItems.map((item) => <article key={item.id}><span aria-hidden="true">{archiveTab === "done" ? "✓" : "~"}</span><p>{item.text}</p><button onClick={() => updateItem(item.id, "later")}>Restore to Later</button></article>)}</div>
      </aside>
    </main>
  );
}
