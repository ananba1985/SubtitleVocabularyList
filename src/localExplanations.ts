import { useEffect, useSyncExternalStore } from "react";
import { call, terminal } from "./api";
import type { Explanation, TaskSnapshot } from "./types";

type Snapshot = {
  state: "idle" | "loading" | "loaded" | "error";
  value?: Explanation;
  error?: string;
};
type Entry = {
  key: string;
  text: string;
  context: string;
  snapshot: Snapshot;
  listeners: Set<() => void>;
  reading: boolean;
  refreshPending?: boolean;
};
const idle: Snapshot = { state: "idle" };
const storageKey = "svl.local-explanations.v1";
type Legacy = {
  value: Explanation;
  modelUrl: string;
  modelName: string;
  oldKey: string;
};
type Runtime = {
  entries: Map<string, Entry>;
  legacy: Map<string, Legacy>;
  loaded: boolean;
};
const runtime: Runtime = import.meta.hot?.data.preparedExplanations ?? {
  entries: new Map(),
  legacy: new Map(),
  loaded: false,
};
const { entries, legacy } = runtime;
if (import.meta.hot)
  import.meta.hot.dispose((data) => {
    data.preparedExplanations = runtime;
  });
const chinese = /[\u3400-\u9fff]/;

function valid(value: Explanation, context: string) {
  return (
    value &&
    typeof value.meaning === "string" &&
    typeof value.translation === "string" &&
    typeof value.notes === "string" &&
    [value.meaning, value.translation, value.notes].every(
      (part) => part.length <= 16000,
    ) &&
    chinese.test(value.meaning) &&
    (!context.trim() || chinese.test(value.translation))
  );
}
function loadLegacy() {
  if (runtime.loaded) return;
  runtime.loaded = true;
  try {
    const values = JSON.parse(localStorage.getItem(storageKey) ?? "[]");
    if (Array.isArray(values))
      for (const record of values) {
        try {
          const [oldKey, value] = record;
          const [model, text, context] = JSON.parse(oldKey);
          const [modelUrl, modelName] = JSON.parse(model);
          if (
            [text, context, modelUrl, modelName].every(
              (part) => typeof part === "string",
            ) &&
            text.length <= 4000 &&
            context.length <= 20000 &&
            modelUrl.length <= 4000 &&
            modelName.length <= 1000 &&
            valid(value, context)
          )
            legacy.set(JSON.stringify([text.trim(), context]), {
              value,
              modelUrl,
              modelName,
              oldKey,
            });
        } catch {
          /* Skip malformed legacy records individually. */
        }
      }
  } catch {
    /* A malformed legacy cache must not block database reads. */
  }
}
function publish(entry: Entry, snapshot: Snapshot) {
  entry.snapshot = snapshot;
  entry.listeners.forEach((listener) => listener());
}
function migrated(entry: Entry, record: Legacy) {
  legacy.delete(entry.key);
  try {
    const values = JSON.parse(localStorage.getItem(storageKey) ?? "[]");
    if (Array.isArray(values))
      localStorage.setItem(
        storageKey,
        JSON.stringify(values.filter((item) => item?.[0] !== record.oldKey)),
      );
  } catch {
    /* The database has committed; a leftover legacy copy is harmless. */
  }
}
async function read(entry: Entry, refresh = false) {
  if (entry.reading) {
    if (refresh) entry.refreshPending = true;
    return;
  }
  entry.reading = true;
  if (entry.snapshot.state === "idle") publish(entry, { state: "loading" });
  try {
    let value: Explanation | null = await call("explanation_get", {
      text: entry.text,
      context: entry.context,
    });
    const record = legacy.get(entry.key);
    if (!value?.meaning && record)
      value = await call("explanation_import", {
        text: entry.text,
        context: entry.context,
        value: record.value,
        modelUrl: record.modelUrl,
        modelName: record.modelName,
      });
    if (value && record) migrated(entry, record);
    publish(entry, { state: "loaded", value: value ?? undefined });
  } catch {
    publish(entry, {
      state: "error",
      value: entry.snapshot.value,
      error: "本地解释资料暂时无法读取，请重试。",
    });
  } finally {
    entry.reading = false;
    // A task may finish while an older database read is still in flight.
    if (entry.refreshPending) {
      entry.refreshPending = false;
      if (entry.listeners.size) void read(entry);
    }
  }
}

// Updated files can replace already complete translations, including inactive episodes.
export function refreshImportedTranslations() {
  for (const [key, entry] of entries) {
    if (entry.listeners.size) void read(entry, true);
    else entries.delete(key);
  }
}

export function useLocalExplanation(
  text: string,
  context: string,
  _model: string,
  active = true,
  includeTranslation = true,
) {
  loadLegacy();
  const key = JSON.stringify([text.trim(), context]);
  let entry = entries.get(key);
  if (!entry) {
    entry = {
      key,
      text: text.trim(),
      context,
      reading: false,
      listeners: new Set(),
      snapshot: idle,
    };
    entries.set(key, entry);
  }
  const current = entry;
  const snapshot = useSyncExternalStore(
    (listener) => {
      if (!active) return () => {};
      current.listeners.add(listener);
      return () => {
        current.listeners.delete(listener);
      };
    },
    () => current.snapshot,
  );
  const complete = !!snapshot.value?.meaning &&
    (!includeTranslation || !current.context.trim() || !!snapshot.value.translation);
  useEffect(() => {
    if (!active || !current.text || complete) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const refresh = () => {
      if (document.hidden || timer) return;
      timer = setTimeout(() => { timer = undefined; void read(current, true); }, 1500);
    };
    const reload = () => {
      clearTimeout(timer);
      timer = undefined;
      void read(current, true);
    };
    const updated = (event: Event) => {
      const task = (event as CustomEvent<TaskSnapshot>).detail;
      if (task.kind === "explanation_batch" && terminal(task) && !document.hidden) {
        reload();
      } else if (["explanation", "explanation_batch", "import"].includes(task.kind)) refresh();
    };
    window.addEventListener("svl_task_updated", updated);
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    void read(current);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("svl_task_updated", updated);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [current, active, complete]);
  return { ...snapshot, complete, reload: () => void read(current, true) };
}
