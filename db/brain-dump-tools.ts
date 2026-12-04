import { addDays, FocusItem, ItemStatus, sortTasks, Subtask } from "../app/focus-store";
import { readSyncSpace, SyncSpace, updateSyncSpace } from "./sync-space";

const DEFAULT_TIMEZONE = "America/Vancouver";
const ACTIVE_STATUSES: ItemStatus[] = ["unsorted", "today", "tomorrow", "yesterday", "later"];
const VIEWS = ["overview", "today", "tomorrow", "unsorted", "later", "short", "thought_shelf", "done", "released", "all"] as const;
const MOVES = ["today", "tomorrow", "later", "unsorted", "done", "released"] as const;
type View = typeof VIEWS[number];
type Move = typeof MOVES[number];

export class ToolInputError extends Error {}

const todayIn = (timezone: string | null) => {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone: timezone || DEFAULT_TIMEZONE, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  } catch {
    return new Intl.DateTimeFormat("en-CA", { timeZone: DEFAULT_TIMEZONE, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  }
};

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

// ---- Reading -------------------------------------------------------------

const describeTask = (item: FocusItem, today: string) => ({
  id: item.id,
  text: item.text,
  list: item.status === "shelf" ? "thought_shelf" : item.status,
  completed: Boolean(item.completed),
  due_date: item.dueDate ?? null,
  overdue: Boolean(item.dueDate && item.dueDate < today && !item.completed),
  priority: item.priority ?? null,
  short_task: Boolean(item.shortTask),
  started_today: item.startedOn === today,
  subtasks: (item.subtasks ?? []).map((step) => ({ id: step.id, text: step.text, completed: step.completed })),
});

/** The same Today's Focus the timer page shows: pinned tasks first, then due date, then priority. */
const todaysFocus = (items: FocusItem[], today: string) => sortTasks(items.filter((item) =>
  item.status !== "done" && item.status !== "released" && item.status !== "shelf" &&
  (item.dueDate ? item.dueDate <= today : item.status === "today"),
)).sort((a, b) => Number(b.startedOn === today) - Number(a.startedOn === today));

const tomorrowsTasks = (items: FocusItem[], tomorrow: string) => sortTasks(items.filter((item) =>
  ACTIVE_STATUSES.includes(item.status) && (item.dueDate === tomorrow || (!item.dueDate && item.status === "tomorrow")),
));

const viewItems = (items: FocusItem[], view: View, today: string) => {
  const tomorrow = addDays(today, 1);
  switch (view) {
    case "today": return todaysFocus(items, today);
    case "tomorrow": return tomorrowsTasks(items, tomorrow);
    case "unsorted": return sortTasks(items.filter((item) => item.status === "unsorted" && !item.completed));
    case "later": return sortTasks(items.filter((item) => item.status === "later" && !item.completed && (!item.dueDate || item.dueDate > tomorrow)));
    case "short": return sortTasks(items.filter((item) => item.shortTask && !item.completed && ACTIVE_STATUSES.includes(item.status)));
    case "thought_shelf": return sortTasks(items.filter((item) => item.status === "shelf"));
    case "done": return sortTasks(items.filter((item) => item.status === "done" || item.completed));
    case "released": return sortTasks(items.filter((item) => item.status === "released"));
    default: return sortTasks(items);
  }
};

export function readBrainDump(space: SyncSpace, view: View) {
  const today = todayIn(space.timezone);
  const describe = (list: FocusItem[]) => list.map((item) => describeTask(item, today));
  if (view !== "overview") return { today, view, tasks: describe(viewItems(space.items, view, today)) };

  const focus = todaysFocus(space.items, today);
  const tomorrow = tomorrowsTasks(space.items, addDays(today, 1));
  const yesterday = space.items.filter((item) => item.status === "yesterday" && !item.dueDate && !item.completed);
  return {
    today,
    todays_focus: describe(focus.slice(0, 3)),
    also_due_today: describe(focus.slice(3)),
    tomorrows_top_3: describe(tomorrow.slice(0, 3)),
    more_due_tomorrow: describe(tomorrow.slice(3)),
    yesterdays_unfinished: describe(yesterday),
    unsorted: describe(viewItems(space.items, "unsorted", today)),
    later: describe(viewItems(space.items, "later", today)),
    thought_shelf_count: space.items.filter((item) => item.status === "shelf").length,
    done_count: space.items.filter((item) => item.status === "done" || item.completed).length,
    released_count: space.items.filter((item) => item.status === "released").length,
  };
}

// ---- Writing -------------------------------------------------------------

const cleanText = (value: unknown, field: string) => {
  if (typeof value !== "string" || !value.trim()) throw new ToolInputError(`${field} must be non-empty text.`);
  if (value.length > 500) throw new ToolInputError(`${field} is too long (500 characters at most).`);
  return value.trim();
};

const cleanDate = (value: unknown) => {
  if (value === null || value === "") return undefined;
  if (typeof value !== "string" || !DATE_PATTERN.test(value)) throw new ToolInputError("due_date must look like 2026-12-04, or be empty to clear it.");
  return value;
};

const cleanPriority = (value: unknown) => {
  if (value === null || value === 0) return undefined;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > 9) throw new ToolInputError("priority must be a whole number from 1 (highest) to 9 (lowest), or 0 to clear it.");
  return value;
};

const newSubtasks = (value: unknown): Subtask[] => {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new ToolInputError("subtasks must be a list of text.");
  return value.map((text) => ({ id: crypto.randomUUID(), text: cleanText(text, "Each subtask"), completed: false }));
};

const idList = (value: unknown, field: string): string[] => {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.some((id) => typeof id !== "string")) throw new ToolInputError(`${field} must be a list of subtask ids.`);
  return value as string[];
};

type NewTask = { text?: unknown; due_date?: unknown; priority?: unknown; short_task?: unknown; subtasks?: unknown };

export async function addTasks(key: string, tasks: unknown) {
  if (!Array.isArray(tasks) || tasks.length === 0) throw new ToolInputError("tasks must be a list with at least one task.");
  if (tasks.length > 50) throw new ToolInputError("Add 50 tasks at most at a time.");
  const now = Date.now();
  const created: FocusItem[] = (tasks as NewTask[]).map((task, index) => {
    const dueDate = task.due_date === undefined ? undefined : cleanDate(task.due_date);
    return {
      id: crypto.randomUUID(),
      text: cleanText(task.text, "text"),
      // Same rule as the Brain Dump: a task with a due date is sorted, the rest wait in Unsorted.
      status: dueDate ? "later" : "unsorted",
      createdAt: now + index,
      shortTask: Boolean(task.short_task),
      completed: false,
      dueDate,
      priority: task.priority === undefined ? undefined : cleanPriority(task.priority),
      subtasks: newSubtasks(task.subtasks),
      updatedAt: now,
    };
  });
  const space = await updateSyncSpace(key, (current) => ({ ...current, items: [...created, ...current.items] }));
  const today = todayIn(space.timezone);
  return { added: created.map((item) => describeTask(item, today)) };
}

type TaskChanges = {
  text?: unknown; due_date?: unknown; priority?: unknown; short_task?: unknown; completed?: unknown;
  move_to?: unknown; add_subtasks?: unknown; complete_subtasks?: unknown; reopen_subtasks?: unknown; remove_subtasks?: unknown;
};

const applyMove = (item: FocusItem, move: Move, today: string): FocusItem => {
  const reopen = { completed: false, completedAt: undefined };
  switch (move) {
    case "today": return { ...item, ...reopen, dueDate: today, status: "later" };
    case "tomorrow": return { ...item, ...reopen, dueDate: addDays(today, 1), status: "later" };
    case "later": return { ...item, ...reopen, dueDate: undefined, status: "later" };
    case "unsorted": return { ...item, ...reopen, status: "unsorted" };
    case "done": return { ...item, status: "done", completed: true, completedAt: item.completedAt ?? Date.now() };
    case "released": return { ...item, status: "released", completed: false, completedAt: undefined };
  }
};

const findTask = (items: FocusItem[], id: unknown) => {
  if (typeof id !== "string" || !id) throw new ToolInputError("id is required. Get task ids from get_brain_dump.");
  const item = items.find((entry) => entry.id === id);
  if (!item) throw new ToolInputError(`No task has the id ${id}. Call get_brain_dump for current ids.`);
  return item;
};

export async function updateTask(key: string, id: unknown, changes: TaskChanges) {
  if (changes.move_to !== undefined && !MOVES.includes(changes.move_to as Move)) throw new ToolInputError(`move_to must be one of: ${MOVES.join(", ")}.`);
  let result: FocusItem | undefined;
  const space = await updateSyncSpace(key, (current) => {
    const today = todayIn(current.timezone);
    const original = findTask(current.items, id);
    let item: FocusItem = { ...original, subtasks: [...(original.subtasks ?? [])] };

    if (changes.text !== undefined) item.text = cleanText(changes.text, "text");
    if (changes.due_date !== undefined) {
      item.dueDate = cleanDate(changes.due_date);
      if (item.dueDate && item.status === "unsorted") item.status = "later";
    }
    if (changes.priority !== undefined) item.priority = cleanPriority(changes.priority);
    if (changes.short_task !== undefined) item.shortTask = Boolean(changes.short_task);
    if (changes.move_to !== undefined) item = applyMove(item, changes.move_to as Move, today);
    if (changes.completed !== undefined) {
      item.completed = Boolean(changes.completed);
      item.completedAt = item.completed ? item.completedAt ?? Date.now() : undefined;
      if (!item.completed && item.status === "done") item.status = "later";
    }

    const complete = new Set(idList(changes.complete_subtasks, "complete_subtasks"));
    const reopen = new Set(idList(changes.reopen_subtasks, "reopen_subtasks"));
    const remove = new Set(idList(changes.remove_subtasks, "remove_subtasks"));
    const known = new Set((item.subtasks ?? []).map((step) => step.id));
    const unknown = [...complete, ...reopen, ...remove].filter((stepId) => !known.has(stepId));
    if (unknown.length) throw new ToolInputError(`This task has no subtask with the id ${unknown[0]}.`);
    item.subtasks = (item.subtasks ?? [])
      .filter((step) => !remove.has(step.id))
      .map((step) => complete.has(step.id) ? { ...step, completed: true } : reopen.has(step.id) ? { ...step, completed: false } : step)
      .concat(newSubtasks(changes.add_subtasks));

    item.updatedAt = Date.now();
    result = item;
    return { ...current, items: current.items.map((entry) => entry.id === item.id ? item : entry) };
  });
  return { updated: describeTask(result!, todayIn(space.timezone)) };
}

/** Same as "Start this" in the app: pins the task into Today's Focus without changing its priority. */
export async function startTask(key: string, id: unknown) {
  let result: FocusItem | undefined;
  const space = await updateSyncSpace(key, (current) => {
    const today = todayIn(current.timezone);
    const original = findTask(current.items, id);
    const item: FocusItem = { ...original, dueDate: today, status: "later", completed: false, completedAt: undefined, startedOn: today, updatedAt: Date.now() };
    result = item;
    return { ...current, items: current.items.map((entry) => entry.id === item.id ? item : entry) };
  });
  const today = todayIn(space.timezone);
  return { started: describeTask(result!, today), todays_focus: todaysFocus(space.items, today).slice(0, 3).map((item) => describeTask(item, today)) };
}

// ---- Tool definitions ----------------------------------------------------

const taskInput = {
  type: "object",
  properties: {
    text: { type: "string", description: "The task name." },
    due_date: { type: "string", description: "Optional due date as YYYY-MM-DD. A due date of today or tomorrow puts the task in that day's list." },
    priority: { type: "integer", minimum: 1, maximum: 9, description: "Optional. 1 is the highest priority and 9 is the lowest." },
    short_task: { type: "boolean", description: "Tag as a short task." },
    subtasks: { type: "array", items: { type: "string" }, description: "Optional small steps." },
  },
  required: ["text"],
};

export const TOOLS = [
  {
    name: "get_brain_dump",
    title: "Read the Brain Dump",
    description: "Read tasks from the Stay With It Brain Dump. The default overview shows Today's Focus (the top 3 shown on the timer), anything else due today, Tomorrow's Top 3, yesterday's unfinished tasks, Unsorted and Later. Each task has an id to use with the other tools. Priority 1 is the highest and 9 the lowest.",
    inputSchema: { type: "object", properties: { view: { type: "string", enum: [...VIEWS], description: "Which list to read. Defaults to overview." } } },
    annotations: { readOnlyHint: true },
  },
  {
    name: "add_tasks",
    title: "Add tasks to the Brain Dump",
    description: "Add one or more tasks to the Brain Dump. Tasks without a due date land in Unsorted.",
    inputSchema: { type: "object", properties: { tasks: { type: "array", items: taskInput, minItems: 1, maxItems: 50 } }, required: ["tasks"] },
    annotations: { readOnlyHint: false, destructiveHint: false },
  },
  {
    name: "start_task",
    title: "Start a task",
    description: "Pull a task into Today's Focus on the timer, the same as choosing Start this in the app. It is pinned for today and shown first; its priority number is not changed.",
    inputSchema: { type: "object", properties: { id: { type: "string", description: "Task id from get_brain_dump." } }, required: ["id"] },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
  },
  {
    name: "update_task",
    title: "Update a task",
    description: "Edit a task: rename it, set or clear its due date or priority, tag it as short, complete it, move it, or add, check off and remove subtasks. Moving to today or tomorrow sets the due date to that day, as the app does. Done and Released tasks can be restored by moving them to later.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Task id from get_brain_dump." },
        text: { type: "string" },
        due_date: { type: "string", description: "YYYY-MM-DD, or an empty string to clear." },
        priority: { type: "integer", minimum: 0, maximum: 9, description: "1 is highest, 9 is lowest, 0 clears it." },
        short_task: { type: "boolean" },
        completed: { type: "boolean" },
        move_to: { type: "string", enum: [...MOVES] },
        add_subtasks: { type: "array", items: { type: "string" } },
        complete_subtasks: { type: "array", items: { type: "string" }, description: "Subtask ids to check off." },
        reopen_subtasks: { type: "array", items: { type: "string" }, description: "Subtask ids to uncheck." },
        remove_subtasks: { type: "array", items: { type: "string" }, description: "Subtask ids to remove." },
      },
      required: ["id"],
    },
    annotations: { readOnlyHint: false, destructiveHint: false },
  },
];

export async function callTool(key: string, name: string, args: Record<string, unknown>) {
  switch (name) {
    case "get_brain_dump": {
      const view = (args.view ?? "overview") as View;
      if (!VIEWS.includes(view)) throw new ToolInputError(`view must be one of: ${VIEWS.join(", ")}.`);
      return readBrainDump(await readSyncSpace(key), view);
    }
    case "add_tasks": return addTasks(key, args.tasks);
    case "start_task": return startTask(key, args.id);
    case "update_task": { const { id, ...changes } = args; return updateTask(key, id, changes as TaskChanges); }
    default: throw new ToolInputError(`Unknown tool: ${name}`);
  }
}
