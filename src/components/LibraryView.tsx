import { pruneRounds, RecordManager } from "./RecordManager";
import { UiIcon } from "./UiIcon";
import {
  Fragment,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { call, message, time } from "../api";
import type { AppInfo, AudioAsset, CollectionSeed, Entry } from "../types";
import { AudioPlayer } from "./AudioPlayer";
import { EntryEditor } from "./EntryEditor";
import { SystemSpeech } from "./SystemSpeech";
import { OnlineLookup } from "./OnlineLookup";
import { EntryLearningHistory } from "./EntryLearningHistory";

import type { LibraryRow, LibrarySource } from "../generated/ipc";

function Highlight({ text, query }: { text: string; query: string }) {
  const needle = query.trim().toLowerCase();
  const i = needle ? text.toLowerCase().indexOf(needle) : -1;
  if (i < 0) return <>{text}</>;
  return (
    <>
      {text.slice(0, i)}
      <mark>{text.slice(i, i + needle.length)}</mark>
      {text.slice(i + needle.length)}
    </>
  );
}

const defaults = { kind: "", filter: "", order: "updated", sourceId: "" };
export type ReplayClip = { sourceId: string; startMs: number; endMs: number };
export function replayClip(
  example: Entry["examples"][number],
  sources: LibrarySource[],
): ReplayClip | undefined {
  const { sourceId, startMs, endMs } = example;
  if (
    sourceId &&
    startMs !== null &&
    endMs !== null &&
    endMs > startMs &&
    sources.some((s) => s.id === sourceId && s.video)
  )
    return { sourceId, startMs, endMs };
}

function LearningStatus({ entryId }: { entryId: string }) {
  const [items, setItems] = useState<import("../types").ReviewUnit[]>([]);
  useEffect(() => {
    let alive = true;
    call("review_units", {
      entryId,
      mode: "all",
      dimension: "",
      limit: 100,
      offset: 0,
    })
      .then((units) => {
        if (alive) setItems(units);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [entryId]);
  return (
    <div className="learning-status">
      {["meaning", "listening"].map((d) => {
        const units = items.filter((u) => u.dimension === d);
        if (!units.length) return null;
        const next = units[0];
        return (
          <span key={d}>
            <b>{d === "meaning" ? "词义" : "听力"}</b> ·{" "}
            {!next.available
              ? "待补充"
              : !next.state.lastReviewedAt
                ? "尚未测验"
                : next.state.dueAt <= Date.now()
                  ? "待复习"
                  : "下次 " +
                    new Date(next.state.dueAt).toLocaleDateString()}{" "}
            · 连续独立答对 {next.state.streak} 次
          </span>
        );
      })}
    </div>
  );
}
export type LibraryPosition = {
  filters?: typeof defaults;
  search: string;
  offset: number;
  top: number;
  anchorId: string | null;
};

export function LibraryView({
  info,
  refreshKey,
  collect,
  report,
  compact = false,
  onChanged,
  actions,
  position,
  targetId,
  onPractice,
  onReplay,
}: {
  onReplay?: (clip: ReplayClip) => void;
  targetId?: string;
  onPractice?: (entryId: string) => void;
  info: AppInfo | null;
  refreshKey: number;
  collect: (seed: CollectionSeed) => void;
  report: (error: unknown) => void;
  compact?: boolean;
  onChanged?: () => void;
  actions?: ReactNode;
  position?: RefObject<LibraryPosition>;
}) {
  const [search, setSearch] = useState(position?.current.search ?? ""),
    [offset, setOffset] = useState(position?.current.offset ?? 0),
    [entries, setEntries] = useState<LibraryRow[]>([]),
    [filters, setFilters] = useState(position?.current.filters ?? defaults),
    [filterOpen, setFilterOpen] = useState(
      !!position?.current.filters &&
        Object.entries(position.current.filters).some(
          ([k, v]) => defaults[k as keyof typeof defaults] !== v,
        ),
    ),
    [sources, setSources] = useState<LibrarySource[]>([]),
    [hasMore, setHasMore] = useState(false),
    [entry, setEntry] = useState<Entry | null>(null),
    [audioPath, setAudioPath] = useState("");
  const [editing, setEditing] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [playbackKey, setPlaybackKey] = useState(0);
  const [retry, setRetry] = useState(0);
  const [load, setLoad] = useState<"loading" | "ready" | "error">("loading");
  const [loadError, setLoadError] = useState("");
  const listPanel = useRef<HTMLElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const selectedRow = useRef<HTMLButtonElement>(null);
  const detailHeading = useRef<HTMLHeadingElement>(null);
  const returnTo = useRef<{ row: HTMLButtonElement; top: number } | null>(null);
  const restore = useRef(position ? { ...position.current } : null);
  const activeEntryId = useRef(entry?.id);
  const [opening, setOpening] = useState("");
  function openEntry(entryId: string) {
    activeEntryId.current = entryId;
    setOpening(entryId);
    setAudioPath("");
    call("entry_get", { entryId })
      .then((value) => {
        if (activeEntryId.current === entryId) setEntry(value);
      })
      .catch(report)
      .finally(() => {
        if (activeEntryId.current === entryId) setOpening("");
      });
  }
  useEffect(() => {
    if (!filterOpen && !entry) return;
    let alive = true;
    call("library_sources")
      .then((rows) => {
        if (alive) setSources(rows);
      })
      .catch(report);
    return () => {
      alive = false;
    };
  }, [filterOpen, refreshKey, !!entry]);
  useEffect(() => {
    if (targetId) openEntry(targetId);
  }, [targetId]);
  // The main workspace owns scrolling, including when a row is expanded.
  const inline = !compact && !!entry && load === "ready" &&
    entries.some((row) => row.id === entry.id);
  const detailOnly = !!entry && !inline;
  function scrollRoot() {
    return compact ? document.scrollingElement : listPanel.current?.closest(".workspace");
  }
  function closeEntry() {
    activeEntryId.current = undefined;
    setOpening("");
    setEntry(null);
    setAudioPath("");
  }
  useLayoutEffect(() => {
    const root = scrollRoot();
    if (entry) {
      if (inline) {
        const row = selectedRow.current;
        const top = row?.getBoundingClientRect().top ?? 0;
        if (top < 40 || top > window.innerHeight * 0.2)
          row?.scrollIntoView({ block: "start" });
      } else if (root) root.scrollTop = 0;
      detailHeading.current?.focus({ preventScroll: true });
    } else if (returnTo.current) {
      const { row, top } = returnTo.current;
      returnTo.current = null;
      if (root) root.scrollTop = top;
      (row.isConnected ? row : searchInput.current)?.focus({ preventScroll: true });
    }
  }, [compact, entry?.id, inline]);
  useLayoutEffect(() => {
    const root = scrollRoot();
    if (!position || !root || entry || load !== "ready") return;
    const remember = () => { position.current.top = root.scrollTop; };
    root.addEventListener("scroll", remember);
    return () => root.removeEventListener("scroll", remember);
  }, [position, compact, entry, load]);
  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(
      () =>
        void call("library_rows", { search, offset, ...filters })
          .then((value) => {
            if (cancelled) return;
            setEntries(value.slice(0, 40));
            setHasMore(value.length > 40);
            setLoad("ready");
          })
          .catch((error) => {
            if (cancelled) return;
            setLoadError(message(error));
            setLoad("error");
          }),
      search ? 140 : 0,
    );
    return () => {
      clearTimeout(timer);
      cancelled = true;
    };
  }, [search, offset, refreshKey, retry, filters]);
  useEffect(() => {
    if (!entry) return;
    const id = entry.id;
    let live = true;
    call("entry_get", { entryId: id })
      .then((value) => {
        if (live && activeEntryId.current === id) setEntry(value);
      })
      .catch(report);
    return () => {
      live = false;
    };
  }, [refreshKey]);
  useLayoutEffect(() => {
    if (load !== "ready" || !restore.current || !listPanel.current || entry) return;
    const { top, anchorId } = restore.current;
    restore.current = null;
    const panel = listPanel.current;
    const root = scrollRoot();
    if (root) root.scrollTop = top;
    const row = panel.querySelector<HTMLButtonElement>(
      `[data-entry-id="${CSS.escape(anchorId ?? "")}"]`,
    );
    row?.focus({ preventScroll: true });
  }, [load, entry]);
  function changeFilters(next: Partial<typeof defaults>) {
    const value = { ...filters, ...next };
    setFilters(value);
    navigateList(search, 0, value);
  }
  function navigateList(
    nextSearch: string,
    nextOffset: number,
    applied = filters,
  ) {
    restore.current = null;
    if (position) {
      position.current = {
        search: nextSearch,
        offset: nextOffset,
        top: 0,
        anchorId: null,
        filters: applied,
      };
    }
    returnTo.current = null;
    closeEntry();
    const root = scrollRoot();
    if (root) root.scrollTop = 0;
    setLoad("loading");
    setSearch(nextSearch);
    setOffset(nextOffset);
  }
  const scope = {
    area: "library", search, kind: filters.kind, filter: filters.filter,
    source: filters.sourceId, order: filters.order,
  } as const;
  function updateLibrary(ids: string[], restored: boolean) {
    if (!restored) pruneRounds(info?.dataDirectory ?? "", ids, "library");
    setEditing(false);
    navigateList(search, 0);
    setRetry((n) => n + 1);
    onChanged?.();
  }
  async function play(asset: AudioAsset, rate = 1) {
    const selectedEntryId = activeEntryId.current;
    try {
      const path = await call("media_path", { assetId: asset.id });
      if (selectedEntryId !== activeEntryId.current) return;
      setSpeed(rate);
      setAudioPath(path);
      setPlaybackKey((value) => value + 1);
    } catch (error) {
      report(error);
    }
  }
  const detail = entry && (
    <div className={inline ? "library-expanded" : "library-standalone"}>
      <div className="toolbar library-toolbar">
        <button
          className="with-icon"
          onClick={closeEntry}
        >
          <UiIcon name="back" /> {inline ? "收起详情" : "返回列表"}
        </button>
        <button onClick={() => setEditing(true)}>修改词条</button>
        <RecordManager label="删除词条" scope={scope} onChanged={updateLibrary}
          single={{ id: entry.id, title: entry.text, detail: entry.meanings.map((m) => m.text).join("、") }} />
        {onPractice && (
          <button className="primary" onClick={() => onPractice(entry.id)}>
            练习这个词条
          </button>
        )}
      </div>
      <section
        className="detail-panel library-detail"
        aria-label="词条详情"
      >
        <span className="badge">
          {{ word: "单词", phrase: "短语", sentence: "整句" }[entry.kind]}
        </span>
        <h2 className="entry-title" tabIndex={-1} ref={detailHeading}>
          {entry.text}
        </h2>
        <SystemSpeech
          key={`word-${entry.id}`}
          text={entry.text}
          label="朗读词条（系统语音）"
        />
        {entry.meanings.map((value) => (
          <p className="meaning" key={value.id}>
            {value.text}
          </p>
        ))}
        <p className="muted">
          来源出现 {entry.occurrenceCount} 次 · 主动收录{" "}
          {entry.collectionCount} 次
        </p>
        <LearningStatus key={entry.id} entryId={entry.id} />
        <details className="library-lookup">
          <summary>在线查词与翻译</summary>
          <OnlineLookup key={`${entry.id}:${entry.text}`} text={entry.text} />
        </details>
        <h3>例句与原声</h3>
        {entry.examples.map((example) => (
          <article className="example-card" key={example.id}>
            <p className="quote">{example.text}</p>
            {example.contexts.map((context) => (
              <p key={context.scopeKey}>
                {context.contextMeaning || "此语境释义待补充"}
              </p>
            ))}
            <small>
              {example.sourceTitle ?? "手动收录"}
              {example.startMs !== null && ` · ${time(example.startMs)}`}
            </small>
            <div className="actions">
              {example.audio.map((asset) => (
                <span className="clip-actions" key={asset.id}>
                  <button onClick={() => play(asset)}>
                    播放原声 · {time(asset.durationMs)}
                  </button>
                  <button onClick={() => play(asset, 0.75)}>
                    慢速 0.75×
                  </button>
                </span>
              ))}
              {onReplay && replayClip(example, sources) && (
                <button
                  onClick={() => onReplay(replayClip(example, sources)!)}
                >
                  回到原片
                </button>
              )}
            </div>
            {!example.audio.length && <SystemSpeech text={example.text} />}
          </article>
        ))}
        {audioPath && (
          <AudioPlayer
            path={audioPath}
            playbackKey={playbackKey}
            speed={speed}
          />
        )}
        <EntryLearningHistory key={entry.id} entryId={entry.id} />
      </section>
      {inline && <button className="text-button" onClick={closeEntry}>收起详情</button>}
    </div>
  );
  return (
    <div className="library-view">
      {!detailOnly && (
        <div className="toolbar library-toolbar library-filter-bar">
          <input
            ref={searchInput}
            type="search"
            aria-label="搜索词条"
            placeholder="搜索英文、中文释义、例句或来源"
            value={search}
            onChange={(event) => navigateList(event.target.value, 0)}
          />
          <button
            aria-expanded={filterOpen}
            onClick={() => setFilterOpen((v) => !v)}
          >
            筛选
            {JSON.stringify(filters) !== JSON.stringify(defaults)
              ? " · 已应用"
              : ""}
          </button>
          <RecordManager label="管理词条" scope={scope}
            range={search || filters.kind || filters.filter || filters.sourceId ? "当前筛选的词条" : "整个单词本"}
            onChanged={updateLibrary} />
          {actions}
        </div>
      )}
      {!detailOnly && filterOpen && (
        <div className="library-filters">
          <select
            aria-label="词条类型"
            value={filters.kind}
            onChange={(e) => changeFilters({ kind: e.target.value })}
          >
            <option value="">全部类型</option>
            <option value="word">单词</option>
            <option value="phrase">短语</option>
            <option value="sentence">整句</option>
          </select>
          <select
            aria-label="学习状态"
            value={filters.filter}
            onChange={(e) => changeFilters({ filter: e.target.value })}
          >
            <option value="">全部状态</option>
            <option value="leech">易忘词</option>
            <option value="audio">缺少原声</option>
            <option value="meaning">缺少释义</option>
          </select>
          <select
            aria-label="来源剧集"
            value={filters.sourceId}
            onChange={(e) => changeFilters({ sourceId: e.target.value })}
          >
            <option value="">全部来源</option>
            {sources.map((s) => (
              <option key={s.id} value={s.id}>
                {s.title}
              </option>
            ))}
          </select>
          <select
            aria-label="排序方式"
            value={filters.order}
            onChange={(e) => changeFilters({ order: e.target.value })}
          >
            <option value="updated">最近更新</option>
            <option value="new">最近新增</option>
            <option value="studied">最近复习</option>
            <option value="collected">主动收录次数</option>
            <option value="forgotten">遗忘次数</option>
          </select>
          <button onClick={() => changeFilters(defaults)}>重置</button>
        </div>
      )}
      {editing && entry && (
        <EntryEditor
          entry={entry}
          onClose={() => setEditing(false)}
          onSaved={(updated) => {
            setEntry(updated);
            setRetry((n) => n + 1);
            setEditing(false);
            onChanged?.();
          }}
        />
      )}
      <section
        className="list-panel library-list"
        aria-label="词条列表"
        hidden={detailOnly}
        ref={listPanel}
        aria-busy={load === "loading"}
      >
        {load === "loading" && (
          <p className="empty" role="status">
            正在读取词条…
          </p>
        )}
        {load === "ready" && entries.length > 0 && (
          <div className="library-columns" aria-hidden="true">
            <span>词条</span>
            <span>释义</span>
            <span>例句与收录</span>
          </div>
        )}
        {load === "error" && (
          <div className="error banner" role="alert">
            <span>{loadError}</span>
            <button
              onClick={() => {
                setLoad("loading");
                setRetry((value) => value + 1);
              }}
            >
              重试
            </button>
          </div>
        )}
        {load === "ready" &&
          entries.map((value) => (
            <Fragment key={value.id}>
              <button
                className={
                  value.id === entry?.id ? "entry-row selected" : "entry-row"
                }
                ref={entry?.id === value.id ? selectedRow : null}
                aria-expanded={compact ? undefined : value.id === entry?.id}
                data-entry-id={value.id}
                onFocus={() => {
                  if (position) position.current.anchorId = value.id;
                }}
                onClick={(event) => {
                  if (entry?.id === value.id) {
                    closeEntry();
                    return;
                  }
                  const root = scrollRoot();
                  const row = event.currentTarget;
                  const previous = listPanel.current?.querySelector(".library-expanded");
                  // Closing an earlier row removes its height above the new selection.
                  const removed = previous &&
                    (previous.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING)
                    ? previous.getBoundingClientRect().height : 0;
                  returnTo.current = { row, top: Math.max(0, (root?.scrollTop ?? 0) - removed) };
                  if (position) {
                    position.current.top = returnTo.current.top;
                    position.current.anchorId = value.id;
                  }
                  openEntry(value.id);
                }}
              >
                <span className="word">
                  <Highlight text={value.text} query={search} />
                </span>
                <span className="definition">
                  <Highlight
                    text={
                      value.matchedContext || value.definition || "释义待补充"
                    }
                    query={search}
                  />
                </span>
                <small>
                  {opening === value.id
                    ? "正在打开…"
                    : value.exampleCount + " 条例句"}{" "}
                  · 主动收录 {value.collectionCount} 次
                </small>
              </button>
              {inline && value.id === entry?.id && detail}
            </Fragment>
          ))}
        {load === "ready" && !entries.length && (
          <div className="empty">
            <h3>
              {search.trim() ||
              filters.kind ||
              filters.filter ||
              filters.sourceId
                ? "没有匹配的词条"
                : offset
                  ? "这一页没有词条"
                  : "还没有收录词条"}
            </h3>
            {!search.trim() &&
              !filters.kind &&
              !filters.filter &&
              !filters.sourceId &&
              offset === 0 && (
                <button
                  onClick={() =>
                    collect({ text: "", kind: "word", context: "" })
                  }
                >
                  收录词条
                </button>
              )}
          </div>
        )}
      </section>
      {!detailOnly && (
        <div className="pagination">
          <button
            disabled={offset === 0}
            onClick={() => navigateList(search, Math.max(0, offset - 40))}
          >
            上一页
          </button>
          <span>
            第 {Math.floor(offset / 40) + 1} 页
            {!search.trim() &&
            !filters.kind &&
            !filters.sourceId &&
            !filters.filter &&
            info
              ? ` · 共 ${info.entryCount} 条`
              : ""}
          </span>
          <button
            disabled={load !== "ready" || !hasMore}
            onClick={() => navigateList(search, offset + 40)}
          >
            下一页
          </button>
        </div>
      )}
      {detailOnly && detail}
    </div>
  );
}
