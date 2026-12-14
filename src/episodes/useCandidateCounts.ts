import { useEffect, useState } from "react";
import { call, message } from "../api";
import type { SourceListItem } from "../types";

// A progress update can recreate the task list without changing the requested IDs.
export function useCandidateCounts(ids: string[], catalog: SourceListItem[] | null) {
  const key = JSON.stringify([...new Set(ids)].sort());
  const [counts, setCounts] = useState(new Map<string, number>());
  const [error, setError] = useState("");
  useEffect(() => {
    let disposed = false;
    const requested: string[] = JSON.parse(key);
    setError("");
    setCounts(new Map());
    async function load() {
      // Release the shared database connection between chunks of a long season.
      const result = new Map<string, number>();
      for (let i = 0; i < requested.length; i += 24) {
        const rows = await call("source_candidate_counts", {
          sourceIds: requested.slice(i, i + 24),
        });
        if (disposed) return;
        for (const [id, count] of rows) result.set(id, count);
        setCounts(new Map(result));
      }
    }
    void load().catch((err) => {
      if (!disposed) setError(message(err));
    });
    return () => { disposed = true; };
  }, [key, catalog]);
  return { counts, error };
}
