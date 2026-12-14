import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { call, message } from "../api";
import type { RecordScope, RecordTarget } from "../generated/ipc";
import { Modal } from "./Modal";

// Paused rounds are cached separately for the regular list, special practice and individual entries.
export function pruneRounds(
  workspace: string,
  ids: string[],
  area: "library" | "review" | "leech",
) {
  const removed = new Set(ids);
  const prefix = "svl:round:";
  let keys: string[];
  try {
    keys = Object.keys(localStorage);
  } catch {
    return;
  }
  for (const key of keys) {
    if (!key.startsWith(prefix)) continue;
    try {
      const [owner, special] = JSON.parse(key.slice(prefix.length));
      if (owner !== workspace || (area === "leech" && !special)) continue;
      const round = JSON.parse(localStorage.getItem(key) ?? "null");
      const pending = round.pending.filter(
        (step: { id: string; entryId: string }) =>
          !removed.has(area === "library" ? step.entryId : step.id),
      );
      if (pending.length === round.pending.length) continue;
      if (pending.length)
        localStorage.setItem(key, JSON.stringify({ ...round, pending }));
      else localStorage.removeItem(key);
    } catch {
      // Leave unreadable or unavailable local session data alone.
    }
  }
}

const types = {
  library: [
    "词条",
    "删除",
    "词条和关联练习会从列表移除。例句、原声和学习记录保留，可在“已删除”恢复。已同步的词条将在下次同步时提交删除变更，其他设备可能需要确认。",
  ],
  review: [
    "复习题",
    "移出复习",
    "从本机复习和易忘词专项移出所选题目。保留单词本和学习进度，可随时恢复。",
  ],
  leech: ["专项练习", "移出专项", "只从本机易忘词专项移出，正常复习不受影响。"],
  history: [
    "作答记录",
    "移除",
    "从本机作答历史和词条详情移除。保留判分依据，不重置复习进度。",
  ],
  tasks: [
    "任务记录",
    "移除",
    "仅从本机任务列表移除已结束的记录。进行中的任务、已导入的资料和生成的文件不受影响。",
  ],
  known: [
    "已掌握标记",
    "取消标记",
    "以后遇到这些词句时不再自动跳过。单词本和作答记录保留。",
  ],
  videos: [
    "播放列表",
    "移除",
    "从本机播放列表移除，若包含当前视频将停止播放。原文件、预习资料和观看进度保留。",
  ],
  episodes: [
    "剧集资料",
    "删除",
    "删除本机整集音轨、字幕副本、识别结果、预习资料和播放进度，同时从播放列表移除。若正在播放所选剧集，将停止播放。原视频、外置字幕、已收录词句、原声片段和学习记录保留。",
  ],
  practice: [
    "当前练习",
    "移除",
    "清除当前材料的练习进度，返回之前的阅读材料或内置示例。保留原文件、已导入剧集和已收录的词句。",
  ],
};

type Props = {
  scope: RecordScope;
  label: string;
  range?: string;
  single?: RecordTarget;
  disabled?: boolean;
  displayNames?: Record<string, string>;
  beforeChange?: (ids: string[]) => Promise<void>;
  onChanged: (ids: string[], restored: boolean) => void | Promise<void>;
  onOpenChange?: (open: boolean) => void;
};

export function RecordManager(props: Props) {
  const [open, setOpen] = useState(false);
  function toggle(value: boolean) {
    setOpen(value);
    props.onOpenChange?.(value);
  }
  return (
    <>
      <button
        type="button"
        className={props.single ? "text-button record-remove" : "record-manage"}
        disabled={props.disabled}
        onClick={() => toggle(true)}
      >
        {props.label}
      </button>
      {open &&
        createPortal(
          <ManagerDialog {...props} close={() => toggle(false)} />,
          document.body,
        )}
    </>
  );
}

function ManagerDialog({
  scope,
  range,
  single,
  displayNames,
  beforeChange,
  onChanged,
  close,
}: Props & { close: () => void }) {
  const area =
    scope.area === "review" && scope.mode === "leech" ? "leech" : scope.area;
  const [name, verb, effect] = types[area];
  const reversible = [
    "library",
    "review",
    "leech",
    "history",
    "tasks",
  ].includes(area);
  const [removed, setRemoved] = useState(false);
  const [rows, setRows] = useState<RecordTarget[]>([]);
  const [selected, setSelected] = useState(new Set<string>());
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(!single);
  const [error, setError] = useState("");
  const [confirm, setConfirm] = useState(single ? [single] : null);
  const dialogBody = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const dialog = dialogBody.current?.closest("dialog");
    if (dialog) dialog.scrollTop = 0;
  }, [page, removed, confirm]);
  const scopeKey = JSON.stringify(scope);
  useEffect(() => {
    if (single) return;
    let alive = true;
    setLoading(true);
    setError("");
    setRows([]);
    setSelected(new Set());
    setPage(0);
    setQuery("");
    call("records_list", { scope, removed })
      .then((items) => {
        if (alive)
          setRows(
            items.map((row) => ({
              ...row,
              title: displayNames?.[row.title] ?? row.title,
            })),
          );
      })
      .catch((e) => {
        if (alive) setError(message(e));
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [scopeKey, removed]);
  const needle = query.trim().toLowerCase();
  const matches = needle
    ? rows.filter((r) =>
        (r.title + " " + r.detail).toLowerCase().includes(needle),
      )
    : rows;
  const pageSize = 30;
  const visible = matches.slice(page * pageSize, (page + 1) * pageSize);
  const clearing =
    !single &&
    !removed &&
    confirm &&
    confirm.length === matches.length &&
    confirm.length > 1;
  const action = removed
    ? "恢复"
    : clearing && area !== "known"
      ? "清空"
      : verb;
  const baseSection = removed
    ? area === "library"
      ? "已删除"
      : "已移除"
    : (range ?? "全部" + name);
  const section = needle
    ? baseSection + " · 搜索“" + query.trim() + "”"
    : baseSection;
  const title = confirm ? "确认" + action : "管理" + name;
  async function submit() {
    if (!confirm || busy) return;
    setBusy(true);
    setError("");
    const ids = confirm.map((row) => row.id);
    try {
      await beforeChange?.(ids);
      if (area === "episodes") await call("sources_remove", { sourceIds: ids });
      else await call("records_change", { area, ids, restore: removed });
      await onChanged(ids, removed);
      close();
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal label={title} busy={busy} onClose={close}>
      <section className="record-dialog" ref={dialogBody}>
        <header>
          <h2>{title}</h2>
          {!confirm && reversible && (
            <button
              className="text-button"
              onClick={() => setRemoved(!removed)}
            >
              {removed ? "返回列表" : area === "library" ? "已删除" : "已移除"}
            </button>
          )}
        </header>
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        {confirm ? (
          <>
            <strong>
              {confirm.length === 1
                ? confirm[0].title
                : section + " · 共 " + confirm.length + " 项"}
            </strong>
            {confirm.length === 1 ? (
              <small>{confirm[0].detail}</small>
            ) : (
              <p className="muted">
                {confirm
                  .slice(0, 3)
                  .map((r) => r.title)
                  .join("、")}
                {confirm.length > 3 ? " 等" : ""}
              </p>
            )}
            <p>{removed ? "所选记录将重新显示在相应列表中。" : effect}</p>
            <div className="actions">
              <button
                data-modal-autofocus
                disabled={busy}
                onClick={() => {
                  if (single) close();
                  else {
                    setError("");
                    setConfirm(null);
                  }
                }}
              >
                取消
              </button>
              <button
                className={removed ? "primary" : "record-remove"}
                disabled={busy}
                onClick={submit}
              >
                {busy
                  ? "处理中…"
                  : "确认" +
                    action +
                    (confirm.length > 1 ? " " + confirm.length + " 项" : "")}
              </button>
            </div>
          </>
        ) : (
          <>
            <span className="muted">
              {section} · {loading ? "正在读取…" : matches.length + " 项"}
            </span>
            {rows.length > 0 && (
              <input
                type="search"
                placeholder="在这些记录中查找"
                aria-label="查找记录"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setSelected(new Set());
                  setPage(0);
                }}
              />
            )}
            {visible.length > 0 ? (
              <div className="record-rows" key={page + query}>
                {visible.map((row) => (
                  <label key={row.id}>
                    <input
                      type="checkbox"
                      checked={selected.has(row.id)}
                      onChange={() => {
                        const next = new Set(selected);
                        if (next.has(row.id)) next.delete(row.id);
                        else next.add(row.id);
                        setSelected(next);
                      }}
                    />
                    <span>
                      {row.title}
                      {row.detail && <small>{row.detail}</small>}
                    </span>
                  </label>
                ))}
              </div>
            ) : (
              !loading && !error && <p className="muted">这里没有记录。</p>
            )}
            {matches.length > pageSize && (
              <nav>
                <button disabled={!page} onClick={() => setPage(page - 1)}>
                  上一页
                </button>
                <span>
                  {page + 1} / {Math.ceil(matches.length / pageSize)}
                </span>
                <button
                  disabled={(page + 1) * pageSize >= matches.length}
                  onClick={() => setPage(page + 1)}
                >
                  下一页
                </button>
              </nav>
            )}
            <footer>
              {!!matches.length && (
                <button
                  className="text-button record-remove"
                  onClick={() => setConfirm(matches)}
                >
                  {removed
                    ? "恢复当前范围"
                    : area === "known"
                      ? "全部取消标记"
                      : needle || range
                        ? "清空当前范围"
                        : "清空全部"}
                  （{matches.length}）
                </button>
              )}
              <div className="actions">
                <button onClick={close}>关闭</button>
                <button
                  className="primary"
                  disabled={!selected.size}
                  onClick={() =>
                    setConfirm(matches.filter((r) => selected.has(r.id)))
                  }
                >
                  {removed
                    ? "恢复所选"
                    : area === "known"
                      ? "取消所选标记"
                      : area === "library" || area === "episodes"
                        ? "删除所选"
                        : "移除所选"}
                  {selected.size ? " " + selected.size : ""}
                </button>
              </div>
            </footer>
          </>
        )}
      </section>
    </Modal>
  );
}
