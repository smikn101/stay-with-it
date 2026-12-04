"use client";

import { useEffect, useMemo, useState } from "react";
import { addDays, FocusItem, getLocalDateKey, ItemStatus, mergeStoredState, normalizePlanningState, readStoredState, sortTasks, Subtask, Theme } from "../focus-store";
import { AppFooter } from "../shared-ui";
import { ClaudeConnect } from "../claude-connect";
import { usePlanningSync } from "../sync-client";

type Filter = "unsorted" | "later" | "short" | "done" | "released";
type EditDraft = { text: string; dueDate: string; priority: string; shortTask: boolean; subtasks: Subtask[] };
const ACTIVE_STATUSES: ItemStatus[] = ["unsorted", "today", "tomorrow", "yesterday", "later"];

const MoonIcon = () => <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M16.7 12.6A7.2 7.2 0 0 1 7.4 3.3 7.2 7.2 0 1 0 16.7 12.6Z" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" /></svg>;
const SunIcon = () => <svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="3.2" fill="none" stroke="currentColor" strokeWidth="1.6" /><path d="M10 1.8v2M10 16.2v2M1.8 10h2M16.2 10h2M4.2 4.2l1.4 1.4M14.4 14.4l1.4 1.4M15.8 4.2l-1.4 1.4M5.6 14.4l-1.4 1.4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg>;
const formatDueDate = (dateKey?: string) => {
  if (!dateKey) return "";
  const today = getLocalDateKey();
  if (dateKey === today) return "Due today";
  if (dateKey === addDays(today, 1)) return "Due tomorrow";
  const [year, month, day] = dateKey.split("-").map(Number);
  return `Due ${new Intl.DateTimeFormat("en-CA", { month: "short", day: "numeric", year: year !== new Date().getFullYear() ? "numeric" : undefined }).format(new Date(year, month - 1, day))}`;
};

export default function BrainDump() {
  const [hydrated, setHydrated] = useState(false);
  const [theme, setTheme] = useState<Theme>("light");
  const [items, setItems] = useState<FocusItem[]>([]);
  const [planningDate, setPlanningDate] = useState("");
  const [pendingTomorrowPrompt, setPendingTomorrowPrompt] = useState(false);
  const [draft, setDraft] = useState("");
  const [filter, setFilter] = useState<Filter>("unsorted");
  const [notice, setNotice] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState<EditDraft | null>(null);
  const [newStep, setNewStep] = useState("");

  useEffect(() => {
    const raw = readStoredState(); const planning = normalizePlanningState(raw);
    setItems(planning.items); setPlanningDate(planning.planningDate); setPendingTomorrowPrompt(planning.pendingTomorrowPrompt);
    setTheme(raw.theme === "dark" ? "dark" : "light"); setHydrated(true);
  }, []);
  useEffect(() => { if (hydrated) mergeStoredState({ items, planningDate, pendingTomorrowPrompt, theme }); }, [hydrated, items, pendingTomorrowPrompt, planningDate, theme]);

  const sync = usePlanningSync(hydrated, items, setItems);

  const today = getLocalDateKey(); const tomorrow = addDays(today, 1);
  const activeItems = items.filter((item) => ACTIVE_STATUSES.includes(item.status));
  const todayCandidates = sortTasks(activeItems.filter((item) => item.dueDate ? item.dueDate <= today : item.status === "today"));
  const tomorrowCandidates = sortTasks(activeItems.filter((item) => item.dueDate === tomorrow || (!item.dueDate && item.status === "tomorrow")));
  const todayItems = todayCandidates.slice(0, 3); const tomorrowItems = tomorrowCandidates.slice(0, 3);
  const additionalToday = todayCandidates.slice(3); const additionalTomorrow = tomorrowCandidates.slice(3);
  const overdueItems = todayCandidates.filter((item) => item.dueDate && item.dueDate < today);
  const yesterdayItems = items.filter((item) => item.status === "yesterday" && !item.dueDate);
  const counts = useMemo(() => ({
    unsorted: items.filter((item) => item.status === "unsorted").length,
    later: items.filter((item) => item.status === "later" && (!item.dueDate || item.dueDate > tomorrow)).length,
    short: items.filter((item) => item.shortTask && ACTIVE_STATUSES.includes(item.status)).length,
    done: items.filter((item) => item.status === "done" || item.completed).length,
    released: items.filter((item) => item.status === "released").length,
  }), [items, tomorrow]);
  const visibleItems = sortTasks(items.filter((item) => {
    if (filter === "short") return item.shortTask && ACTIVE_STATUSES.includes(item.status);
    if (filter === "done") return item.status === "done" || Boolean(item.completed);
    if (filter === "later") return item.status === "later" && (!item.dueDate || item.dueDate > tomorrow);
    return item.status === filter;
  }));

  const setGentleNotice = (message: string) => { setNotice(message); window.setTimeout(() => setNotice(""), 4000); };
  const updateItem = (id: string, patch: Partial<FocusItem>) => setItems((all) => all.map((item) => item.id === id ? { ...item, ...patch } : item));
  const moveItem = (id: string, status: ItemStatus) => updateItem(id, { status, completed: status === "done", completedAt: status === "done" ? Date.now() : undefined });
  const quickMove = (id: string, action: string) => {
    if (action === "today") updateItem(id, { dueDate: today, status: "later" });
    else if (action === "tomorrow") updateItem(id, { dueDate: tomorrow, status: "later" });
    else if (action === "later") updateItem(id, { dueDate: undefined, status: "later" });
    else if (action === "released") moveItem(id, "released");
  };
  const addThoughts = () => {
    const lines = draft.split(/\n+/).map((line) => line.trim()).filter(Boolean); if (!lines.length) return;
    const now = Date.now();
    setItems((current) => [...lines.map((text, index) => ({ id: crypto.randomUUID(), text, status: "unsorted" as const, createdAt: now + index, subtasks: [] })), ...current]);
    setDraft(""); setFilter("unsorted"); setGentleNotice(`${lines.length} ${lines.length === 1 ? "thought is" : "thoughts are"} safely out of your head.`);
  };
  const toggleComplete = (id: string) => setItems((all) => all.map((item) => item.id === id ? { ...item, completed: !item.completed, completedAt: item.completed ? undefined : Date.now() } : item));
  const toggleSubtask = (itemId: string, subtaskId: string) => setItems((all) => all.map((item) => {
    if (item.id !== itemId) return item;
    const subtasks = (item.subtasks || []).map((step) => step.id === subtaskId ? { ...step, completed: !step.completed } : step);
    const allDone = subtasks.length > 0 && subtasks.every((step) => step.completed);
    return { ...item, subtasks, completed: allDone, completedAt: allDone ? Date.now() : undefined };
  }));
  const bringTomorrowForward = () => { setItems((all) => all.map((item) => item.status === "tomorrow" && !item.dueDate ? { ...item, status: "today" } : item)); setPendingTomorrowPrompt(false); };
  const openEditor = (item: FocusItem) => { setEditingId(item.id); setNewStep(""); setEditDraft({ text: item.text, dueDate: item.dueDate || "", priority: item.priority ? String(item.priority) : "", shortTask: Boolean(item.shortTask), subtasks: (item.subtasks || []).map((step) => ({ ...step })) }); };
  const saveEditor = (returnToTimer = false) => {
    if (!editingId || !editDraft || !editDraft.text.trim()) return;
    const updated = items.map((item) => item.id === editingId ? { ...item, text: editDraft.text.trim(), dueDate: returnToTimer ? today : editDraft.dueDate || undefined, priority: editDraft.priority ? Number(editDraft.priority) : undefined, shortTask: editDraft.shortTask, subtasks: editDraft.subtasks, status: returnToTimer || (editDraft.dueDate && item.status === "unsorted") ? "later" as const : item.status, completed: returnToTimer ? false : item.completed, completedAt: returnToTimer ? undefined : item.completedAt, startedOn: returnToTimer ? today : item.startedOn } : item);
    setItems(updated); setEditingId(null); setEditDraft(null);
    if (returnToTimer) { mergeStoredState({ items: updated, planningDate, pendingTomorrowPrompt, theme }); window.location.href = "/"; }
  };

  const TaskRow = ({ item, priority = false }: { item: FocusItem; priority?: boolean }) => {
    const doneSteps = (item.subtasks || []).filter((step) => step.completed).length;
    const moveValue = item.dueDate === today ? "today" : item.dueDate === tomorrow ? "tomorrow" : item.dueDate ? "scheduled" : item.status === "later" ? "later" : "";
    return <article className={`brain-task ${item.completed ? "completed" : ""}`}>
      <button className="brain-check" onClick={() => priority ? toggleComplete(item.id) : moveItem(item.id, "done")} aria-label={`${item.completed ? "Uncheck" : "Complete"} ${item.text}`}>{item.completed ? "✓" : ""}</button>
      <div className="brain-task-copy"><p>{item.text}</p><div className="task-meta">{item.dueDate && <span className={item.dueDate < today ? "overdue" : ""}>{item.dueDate < today ? "Carried forward" : formatDueDate(item.dueDate)}</span>}{item.priority && <span>Priority {item.priority}</span>}{item.shortTask && <span>Short task</span>}{Boolean(item.subtasks?.length) && <span>{doneSteps}/{item.subtasks?.length} steps</span>}</div></div>
      <button className="edit-task" onClick={() => openEditor(item)}>Edit</button>
      <select aria-label={`Move ${item.text}`} value={moveValue} onChange={(event) => quickMove(item.id, event.target.value)}><option value="">Move to…</option><option value="today">Today</option><option value="tomorrow">Tomorrow</option>{moveValue === "scheduled" && <option value="scheduled">{formatDueDate(item.dueDate)}</option>}<option value="later">Later</option><option value="released">Release</option></select>
      {Boolean(item.subtasks?.length) && <details className="subtask-preview"><summary>Show steps</summary>{item.subtasks?.map((step) => <label key={step.id}><input type="checkbox" checked={step.completed} onChange={() => toggleSubtask(item.id, step.id)} /><span>{step.text}</span></label>)}</details>}
    </article>;
  };

  return <main className="app-shell brain-shell" data-theme={theme}>
    <header className="topbar brain-topbar"><div className="brand-wrap"><a className="brand" href="/" aria-label="Stay With It timer"><span className="brand-mark" aria-hidden="true">◌</span><span>Stay With It</span></a><p>Made for gentle focus, not perfect productivity.</p></div><div className="header-controls"><nav className="mode-nav" aria-label="App sections"><a className="mode-link" href="/">Focus Timer</a><a className="mode-link mode-secondary" href="/updates">What’s new</a></nav><button className="theme-toggle" onClick={() => setTheme((current) => current === "light" ? "dark" : "light")} aria-label={`Switch to ${theme === "light" ? "dark" : "light"} mode`}>{theme === "light" ? <MoonIcon /> : <SunIcon />}</button></div></header>
    <div className="brain-workspace">
      <section className="brain-intro"><p className="eyebrow">A little room to think</p><h1>Clear some space.</h1><p>Put everything here without deciding what matters yet. Once it’s out of your head, gently add only the details that help. The app will bring the right things forward.</p></section>
      {pendingTomorrowPrompt && items.some((item) => item.status === "tomorrow" && !item.dueDate) && <section className="new-day-prompt"><div><p className="eyebrow">A new day is here</p><h2>Bring tomorrow’s priorities into today?</h2></div><div><button className="primary-button" onClick={bringTomorrowForward}>Bring into today</button><button className="quiet-button" onClick={() => setPendingTomorrowPrompt(false)}>Not now</button></div></section>}
      <section className="dump-card"><label htmlFor="brain-dump-input">What’s taking up space?</label><textarea id="brain-dump-input" value={draft} onChange={(event) => setDraft(event.target.value)} placeholder={"Write freely. Put each thought on a new line…\nEmail the printer\nReview the proposal\nBook the appointment"} /><div className="dump-submit"><small>One thought per line. Spelling and details can be fixed later.</small><button className="primary-button" onClick={addThoughts}>Set these down</button></div></section>
      {overdueItems.length > 0 && <div className="carried-note">A few things are still here from an earlier date. They’ve been carried forward gently.</div>}
      <div className="priority-grid">
        <section className="priority-card"><div className="priority-heading"><div><p className="eyebrow">What matters now</p><h2>Today’s Top 3</h2></div><span>{todayItems.length}/3</span></div>{todayItems.length ? todayItems.map((item) => <TaskRow key={item.id} item={item} priority />) : <p className="gentle-empty">Nothing chosen yet. Your day does not have to hold everything.</p>}{additionalToday.length > 0 && <details className="additional-tasks"><summary>{additionalToday.length} also due today</summary>{additionalToday.map((item) => <TaskRow key={item.id} item={item} priority />)}</details>}</section>
        <section className="priority-card"><div className="priority-heading"><div><p className="eyebrow">A place for next</p><h2>Tomorrow’s Top 3</h2></div><span>{tomorrowItems.length}/3</span></div>{tomorrowItems.length ? tomorrowItems.map((item) => <TaskRow key={item.id} item={item} priority />) : <p className="gentle-empty">Leave tomorrow some breathing room.</p>}{additionalTomorrow.length > 0 && <details className="additional-tasks"><summary>{additionalTomorrow.length} more due tomorrow</summary>{additionalTomorrow.map((item) => <TaskRow key={item.id} item={item} priority />)}</details>}</section>
      </div>
      {yesterdayItems.length > 0 && <section className="yesterday-card"><div><p className="eyebrow">A gentle review</p><h2>Yesterday’s unfinished</h2><p>They are not failures. Just choose where they belong now.</p></div><div>{yesterdayItems.map((item) => <article className="review-task" key={item.id}><p>{item.text}</p><div><button onClick={() => quickMove(item.id, "today")}>Today</button><button onClick={() => quickMove(item.id, "tomorrow")}>Tomorrow</button><button onClick={() => quickMove(item.id, "later")}>Later</button><button onClick={() => moveItem(item.id, "released")}>Release</button></div></article>)}</div></section>}
      <section className="sort-card"><div className="sort-heading"><div><p className="eyebrow">Everything has a place</p><h2>Sort what’s left</h2></div><p className="inline-notice" aria-live="polite">{notice}</p></div><p className="edit-help">Choose <strong>Edit</strong> on any task to fix its name, add a due date or priority, mark it as a short task, or break it into smaller steps.</p><div className="brain-tabs" role="tablist">{(["unsorted", "later", "short", "done", "released"] as Filter[]).map((tab) => <button key={tab} className={filter === tab ? "active" : ""} onClick={() => setFilter(tab)}>{tab === "short" ? "Short tasks" : tab[0].toUpperCase() + tab.slice(1)} <span>{counts[tab]}</span></button>)}</div><div className="brain-list">{visibleItems.length ? visibleItems.map((item) => item.status === "done" || item.status === "released" || item.completed ? <article className="archived-brain-task" key={item.id}><span>{item.status === "released" ? "~" : "✓"}</span><p>{item.text}</p><button onClick={() => updateItem(item.id, { status: "later", completed: false, completedAt: undefined })}>Restore to Later</button></article> : <TaskRow key={item.id} item={item} />) : <p className="gentle-empty list-empty">Nothing here right now.</p>}</div></section>
      <ClaudeConnect syncKey={sync.syncKey} status={sync.status} onConnected={() => { void sync.syncNow(); }} />
    </div>
    <AppFooter />
    <div className={`task-modal-backdrop ${editingId ? "open" : ""}`} onClick={() => { setEditingId(null); setEditDraft(null); }} />
    {editingId && editDraft && <section className="task-modal" role="dialog" aria-modal="true" aria-labelledby="edit-task-title"><div className="task-modal-heading"><div><p className="eyebrow">Only what helps</p><h2 id="edit-task-title">Edit task</h2></div><button onClick={() => { setEditingId(null); setEditDraft(null); }} aria-label="Close">×</button></div><div className="task-name-editor"><div className="task-name-label-row"><label htmlFor="edit-task-name">Task name</label><label className="inline-short-label">This is a short task <input type="checkbox" checked={editDraft.shortTask} onChange={(event) => setEditDraft({ ...editDraft, shortTask: event.target.checked })} /></label></div><input id="edit-task-name" type="text" value={editDraft.text} onChange={(event) => setEditDraft({ ...editDraft, text: event.target.value })} /></div><div className="task-detail-grid"><label>Due date <span>optional</span><input type="date" value={editDraft.dueDate} onChange={(event) => setEditDraft({ ...editDraft, dueDate: event.target.value })} /></label><label>Priority <span>1 is highest · 9 is lowest</span><select value={editDraft.priority} onChange={(event) => setEditDraft({ ...editDraft, priority: event.target.value })}><option value="">No priority</option>{[1,2,3,4,5,6,7,8,9].map((value) => <option key={value} value={value}>Priority {value}</option>)}</select></label></div><div className="subtask-editor"><div><h3>Small steps</h3><span>{editDraft.subtasks.filter((step) => step.completed).length}/{editDraft.subtasks.length}</span></div>{editDraft.subtasks.map((step) => <div className="edit-step" key={step.id}><input type="checkbox" checked={step.completed} onChange={() => setEditDraft({ ...editDraft, subtasks: editDraft.subtasks.map((entry) => entry.id === step.id ? { ...entry, completed: !entry.completed } : entry) })} /><input value={step.text} onChange={(event) => setEditDraft({ ...editDraft, subtasks: editDraft.subtasks.map((entry) => entry.id === step.id ? { ...entry, text: event.target.value } : entry) })} /><button onClick={() => setEditDraft({ ...editDraft, subtasks: editDraft.subtasks.filter((entry) => entry.id !== step.id) })} aria-label="Remove step">×</button></div>)}<div className="add-step"><input value={newStep} onChange={(event) => setNewStep(event.target.value)} placeholder="Add one small step…" onKeyDown={(event) => { if (event.key === "Enter" && newStep.trim()) { event.preventDefault(); setEditDraft({ ...editDraft, subtasks: [...editDraft.subtasks, { id: crypto.randomUUID(), text: newStep.trim(), completed: false }] }); setNewStep(""); } }} /><button onClick={() => { if (newStep.trim()) { setEditDraft({ ...editDraft, subtasks: [...editDraft.subtasks, { id: crypto.randomUUID(), text: newStep.trim(), completed: false }] }); setNewStep(""); } }}>Add step</button></div></div><div className="task-modal-actions"><button className="quiet-button" onClick={() => saveEditor(true)}>Start this</button><button className="primary-button" onClick={() => saveEditor()}>Save task</button></div></section>}
  </main>;
}
