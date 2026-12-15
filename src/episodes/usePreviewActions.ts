import { useLayoutEffect, useRef, useState } from "react";
import { call, message, uid, waitTask } from "../api";
import type { Candidate } from "../types";

const rowId = (row: Candidate) => row.kind + ":" + row.key;

async function saveFirstExample(sourceId: string, { key, kind, text }: Candidate) {
  const [example] = await call("candidate_examples", { sourceId, key });
  if (!example) throw new Error("未找到原句");
  const local = await call("explanation_get", { text, context: example.text });
  const draft = await call("collection_from_example", {
    sourceId, exampleId: example.id, text, kind, operationId: uid(),
    meaning: local?.meaning ?? "", translation: local?.translation,
  });
  if (draft.matches.length) throw new Error("已有同名词条，请展开详情选择合并");
  await waitTask(await call("collection_commit", {
    draftId: draft.draftId, targetEntryId: null, expectedRevision: null, saveAudio: true,
  }));
}

export function usePreviewActions({
  sourceId, candidates, scope, notify, report, refreshCandidates,
}: {
  sourceId: string;
  candidates: Candidate[];
  scope: string;
  notify: (text: string) => void;
  report: (error: unknown) => void;
  refreshCandidates: () => void;
}) {
  const [ids, setIds] = useState<string[]>([]);
  const [progress, setProgress] = useState("");
  const focus = useRef<{ button: HTMLButtonElement; index: number } | null>(null);
  const clear = () => setIds([]);
  useLayoutEffect(() => {
    clear();
    focus.current = null;
  }, [scope]);
  useLayoutEffect(() => {
    const target = focus.current;
    focus.current = null;
    if (!target || target.button.isConnected || document.activeElement !== document.body) return;
    const rows = document.querySelectorAll<HTMLButtonElement>(".preview-line .entry-row");
    rows[Math.min(target.index, rows.length - 1)]?.focus();
  }, [candidates]);

  const checked = (row: Candidate) => ids.includes(rowId(row));
  const selected = candidates.filter(checked);
  const all = !!candidates.length && selected.length === candidates.length;
  function toggle(row: Candidate) {
    const id = rowId(row);
    setIds((old) => old.includes(id) ? old.filter((v) => v !== id) : [...old, id]);
  }
  async function run(action: "know" | "save", rows: Candidate[], button?: HTMLButtonElement) {
    if (progress || !rows.length) return;
    const label = action === "save" ? "收录" : "标记已掌握";
    const done = new Set<string>();
    let failure = "";
    for (const [i, row] of rows.entries()) {
      setProgress(label + " " + (i + 1) + "/" + rows.length);
      try {
        if (action === "save") await saveFirstExample(sourceId, row);
        else await call("known_target_set", { kind: row.kind, text: row.text, known: true });
        done.add(rowId(row));
      } catch (error) {
        failure ||= row.text + "：" + message(error);
      }
    }
    setProgress("");
    setIds((old) => old.filter((id) => !done.has(id)));
    if (button && button === document.activeElement)
      focus.current = { button, index: candidates.indexOf(rows[0]) };
    refreshCandidates();
    const summary = label + " " + done.size + " 个";
    if (failure) report(new Error(summary + "，未完成 " + (rows.length - done.size) + " 个。" + failure));
    else notify(summary);
  }
  return {
    selected, checked, all, toggle, clear, run, progress, busy: !!progress,
    toggleLoaded: () => setIds(all ? [] : candidates.map(rowId)),
    toSave: selected.filter((v) => !v.existingEntryCount),
    toKnow: selected.filter((v) => !v.isKnown),
  };
}
