export const STORAGE_KEY = "stay-with-it-state-v1";

export type Theme = "light" | "dark";
export type ItemStatus = "shelf" | "unsorted" | "today" | "tomorrow" | "yesterday" | "later" | "done" | "released";
export type Subtask = { id: string; text: string; completed: boolean };

export type FocusItem = {
  id: string;
  text: string;
  status: ItemStatus;
  createdAt: number;
  shortTask?: boolean;
  completed?: boolean;
  completedAt?: number;
  dueDate?: string;
  priority?: number;
  subtasks?: Subtask[];
  startedOn?: string;
};

export type PlanningState = {
  items: FocusItem[];
  planningDate: string;
  pendingTomorrowPrompt: boolean;
};

export const getLocalDateKey = (date = new Date()) => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
};

const VALID_STATUSES: ItemStatus[] = ["shelf", "unsorted", "today", "tomorrow", "yesterday", "later", "done", "released"];

export const normalizePlanningState = (raw: Record<string, unknown>): PlanningState => {
  const today = getLocalDateKey();
  const hadPlanningDate = typeof raw.planningDate === "string";
  const savedDate = hadPlanningDate ? String(raw.planningDate) : today;
  const source = Array.isArray(raw.items) ? raw.items : [];
  let items: FocusItem[] = source.flatMap((entry) => {
    if (!entry || typeof entry !== "object") return [];
    const item = entry as Record<string, unknown>;
    const text = typeof item.text === "string" ? item.text.trim() : "";
    if (!text) return [];
    const originalStatus = typeof item.status === "string" ? item.status : "unsorted";
    const status: ItemStatus = !hadPlanningDate && originalStatus === "later"
      ? "shelf"
      : VALID_STATUSES.includes(originalStatus as ItemStatus) ? originalStatus as ItemStatus : "unsorted";
    return [{
      id: typeof item.id === "string" ? item.id : crypto.randomUUID(),
      text,
      status,
      createdAt: typeof item.createdAt === "number" ? item.createdAt : Date.now(),
      shortTask: Boolean(item.shortTask),
      completed: Boolean(item.completed),
      completedAt: typeof item.completedAt === "number" ? item.completedAt : undefined,
      dueDate: typeof item.dueDate === "string" ? item.dueDate : undefined,
      priority: typeof item.priority === "number" && item.priority >= 1 && item.priority <= 9 ? item.priority : undefined,
      subtasks: Array.isArray(item.subtasks) ? item.subtasks.flatMap((entry) => {
        if (!entry || typeof entry !== "object") return [];
        const subtask = entry as Record<string, unknown>;
        const subtaskText = typeof subtask.text === "string" ? subtask.text.trim() : "";
        return subtaskText ? [{ id: typeof subtask.id === "string" ? subtask.id : crypto.randomUUID(), text: subtaskText, completed: Boolean(subtask.completed) }] : [];
      }) : [],
      startedOn: typeof item.startedOn === "string" ? item.startedOn : undefined,
    }];
  });

  let pendingTomorrowPrompt = Boolean(raw.pendingTomorrowPrompt);
  items = items.map((item) => item.completed && item.dueDate && item.dueDate < today ? { ...item, status: "done" as const } : item);
  if (savedDate !== today) {
    items = items.map((item) => {
      if (item.status !== "today") return item;
      return item.completed
        ? { ...item, status: "done" as const, completed: true, completedAt: item.completedAt ?? Date.now() }
        : { ...item, status: "yesterday" as const, completed: false };
    });
    pendingTomorrowPrompt = items.some((item) => item.status === "tomorrow");
  }

  return { items, planningDate: today, pendingTomorrowPrompt };
};

export const addDays = (dateKey: string, days: number) => {
  const [year, month, day] = dateKey.split("-").map(Number);
  const date = new Date(year, month - 1, day);
  date.setDate(date.getDate() + days);
  return getLocalDateKey(date);
};

export const sortTasks = (tasks: FocusItem[]) => [...tasks].sort((a, b) => {
  const dateA = a.dueDate || "9999-12-31";
  const dateB = b.dueDate || "9999-12-31";
  if (dateA !== dateB) return dateA.localeCompare(dateB);
  const priorityA = a.priority ?? 10;
  const priorityB = b.priority ?? 10;
  if (priorityA !== priorityB) return priorityA - priorityB;
  return a.createdAt - b.createdAt;
});

export const tasksForDate = (items: FocusItem[], dateKey: string, manualStatus?: "today" | "tomorrow") => sortTasks(items.filter((item) => {
  if (item.status === "done" || item.status === "released" || item.status === "shelf" || item.completed) return false;
  if (item.dueDate) return item.dueDate === dateKey;
  return manualStatus ? item.status === manualStatus : false;
}));

export const readStoredState = (): Record<string, unknown> => {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? JSON.parse(raw) as Record<string, unknown> : {};
  } catch {
    return {};
  }
};

export const mergeStoredState = (patch: Record<string, unknown>) => {
  const current = readStoredState();
  localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...current, ...patch }));
};
