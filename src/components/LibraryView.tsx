import { UiIcon } from "./UiIcon";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { call, message, time } from "../api";
import type { AppInfo, AudioAsset, CollectionSeed, Entry } from "../types";
import { AudioPlayer } from "./AudioPlayer";
import { EntryEditor } from "./EntryEditor";
import { SystemSpeech } from "./SystemSpeech";
import { OnlineLookup } from "./OnlineLookup";
import { EntryLearningHistory } from "./EntryLearningHistory";
export function LibraryView({
  info,
  refreshKey,
  collect,
  report,
  compact = false,
  onChanged,
  actions,
}: {
  info: AppInfo | null;
  refreshKey: number;
  collect: (seed: CollectionSeed) => void;
  report: (error: unknown) => void;
  compact?: boolean;
  onChanged?: () => void;
  actions?: ReactNode;
}) {
  const [search, setSearch] = useState(""),
    [offset, setOffset] = useState(0),
    [entries, setEntries] = useState<Entry[]>([]),
    [entry, setEntry] = useState<Entry | null>(null),
    [audioPath, setAudioPath] = useState("");
  const [editing, setEditing] = useState(false);
  const [playbackKey, setPlaybackKey] = useState(0);
  const [retry, setRetry] = useState(0);
  const [load, setLoad] = useState<"loading" | "ready" | "error">("loading");
  const [loadError, setLoadError] = useState("");
  const listPanel = useRef<HTMLElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const detailPanel = useRef<HTMLElement>(null);
  const detailHeading = useRef<HTMLHeadingElement>(null);
  const returnTo = useRef<{ row: HTMLButtonElement; top: number } | null>(null);
  const activeEntryId = useRef(entry?.id);
  activeEntryId.current = entry?.id;
  const detailOpen = !!entry;
  useLayoutEffect(() => {
    const scrollRoot = compact ? document.scrollingElement : listPanel.current;
    if (detailOpen) {
      if (compact && scrollRoot) scrollRoot.scrollTop = 0;
      if (detailPanel.current) detailPanel.current.scrollTop = 0;
      detailHeading.current?.focus({ preventScroll: true });
    } else if (returnTo.current) {
      const { row, top } = returnTo.current;
      returnTo.current = null;
      if (scrollRoot) scrollRoot.scrollTop = top;
      (row.isConnected ? row : searchInput.current)?.focus({
        preventScroll: true,
      });
    }
  }, [compact, detailOpen]);
  useEffect(() => {
    let cancelled = false;
    call("entries_list", { search, offset, limit: 40 })
      .then((value) => {
        if (cancelled) return;
        setEntries(value);
        setEntry(
          (current) => value.find((item) => item.id === current?.id) ?? current,
        );
        setLoad("ready");
      })
      .catch((error) => {
        if (cancelled) return;
        setLoadError(message(error));
        setLoad("error");
      });
    return () => {
      cancelled = true;
    };
  }, [search, offset, refreshKey, retry]);
  useLayoutEffect(() => {
    if (listPanel.current) listPanel.current.scrollTop = 0;
  }, [search, offset]);
  async function play(asset: AudioAsset) {
    const selectedEntryId = activeEntryId.current;
    try {
      const path = await call("media_path", { assetId: asset.id });
      if (selectedEntryId !== activeEntryId.current) return;
      setAudioPath(path);
      setPlaybackKey((value) => value + 1);
    } catch (error) {
      report(error);
    }
  }
  return (
    <div className="library-view">
      {!detailOpen && (
        <div className="toolbar library-toolbar library-filter-bar">
          <input
            ref={searchInput}
            type="search"
            aria-label="搜索词条"
            placeholder="搜索单词、短语或整句"
            value={search}
            onChange={(event) => {
              setLoad("loading");
              setSearch(event.target.value);
              setOffset(0);
            }}
          />
          {actions}
        </div>
      )}
      {entry && (
        <div className="toolbar library-toolbar">
          <button
            className="with-icon"
            onClick={() => {
              activeEntryId.current = undefined;
              setEntry(null);
              setAudioPath("");
            }}
          >
            <UiIcon name="back" /> 返回列表
          </button>
          <button onClick={() => setEditing(true)}>修改词条</button>
        </div>
      )}
      {editing && entry && (
        <EntryEditor
          entry={entry}
          onClose={() => setEditing(false)}
          onSaved={(updated) => {
            setEntry(updated);
            setEntries((values) =>
              values.map((value) =>
                value.id === updated.id ? updated : value,
              ),
            );
            setEditing(false);
            onChanged?.();
          }}
        />
      )}
      <section
        className="list-panel library-list"
        aria-label="词条列表"
        hidden={detailOpen}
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
            <button
              className="entry-row"
              key={value.id}
              onClick={(event) => {
                const scrollRoot = compact
                  ? document.scrollingElement
                  : listPanel.current;
                returnTo.current = {
                  row: event.currentTarget,
                  top: scrollRoot?.scrollTop ?? 0,
                };
                activeEntryId.current = value.id;
                setEntry(value);
                setAudioPath("");
              }}
            >
              <span className="word">{value.text}</span>
              <span className="definition">
                {value.meanings.map((meaning) => meaning.text).join("；") ||
                  "释义待补充"}
              </span>
              <small>
                {value.examples.length} 条例句 · 主动收录{" "}
                {value.collectionCount} 次
              </small>
            </button>
          ))}
        {load === "ready" && !entries.length && (
          <div className="empty">
            <h3>
              {search.trim()
                ? "没有匹配的词条"
                : offset
                  ? "这一页没有词条"
                  : "还没有收录词条"}
            </h3>
            {!search.trim() && offset === 0 && (
              <button
                onClick={() => collect({ text: "", kind: "word", context: "" })}
              >
                收录词条
              </button>
            )}
          </div>
        )}
      </section>
      {!detailOpen && (
        <div className="pagination">
          <button
            disabled={offset === 0}
            onClick={() => {
              setLoad("loading");
              setOffset(Math.max(0, offset - 40));
            }}
          >
            上一页
          </button>
          <span>
            第 {Math.floor(offset / 40) + 1} 页
            {!search.trim() && info ? ` · 共 ${info.entryCount} 条` : ""}
          </span>
          <button
            disabled={load !== "ready" || entries.length < 40}
            onClick={() => {
              setLoad("loading");
              setOffset(offset + 40);
            }}
          >
            下一页
          </button>
        </div>
      )}
      {entry && (
        <section
          className="detail-panel library-detail"
          aria-label="词条详情"
          ref={detailPanel}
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
                  <button
                    className="secondary"
                    key={asset.id}
                    onClick={() => play(asset)}
                  >
                    播放原声 · {time(asset.durationMs)}
                  </button>
                ))}
              </div>
              {!example.audio.length && <SystemSpeech text={example.text} />}
            </article>
          ))}
          {audioPath && (
            <AudioPlayer path={audioPath} playbackKey={playbackKey} />
          )}
          <EntryLearningHistory key={entry.id} entryId={entry.id} />
        </section>
      )}
    </div>
  );
}
