import { UiIcon } from "./UiIcon";
import { useLayoutEffect, useRef, useState } from "react";
import type { PlayerSnapshot } from "../generated/ipc";

const pageSize = 8;

export function WatchPlaylist({
  state,
  close,
  autoNext,
  busy,
  change,
  add,
  folderOptions,
}: {
  state: PlayerSnapshot;
  close: () => void;
  autoNext: (enabled: boolean) => void;
  busy: boolean;
  change: (
    action: string,
    index?: number,
    destination?: number,
  ) => Promise<void>;
  folderOptions: React.ReactNode;
  add: (directory: boolean) => Promise<void>;
}) {
  const items = state.playback.playlist;
  const activePage = Math.floor((state.playlistIndex ?? 0) / pageSize);
  const [page, setPage] = useState(activePage);
  const pages = Math.ceil(items.length / pageSize);
  const currentPage = Math.max(0, Math.min(page, pages - 1));
  const start = currentPage * pageSize;
  const [clearing, setClearing] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    panel.current?.scrollIntoView({ block: "nearest" });
  }, []);
  useLayoutEffect(() => {
    setPage(activePage);
  }, [state.path, state.playlistIndex, activePage]);
  useLayoutEffect(() => {
    panel.current?.querySelector("li.current")?.scrollIntoView({ block: "nearest" });
  }, [state.path, state.playlistIndex, currentPage]);
  return (
    <div className="watch-playlist" id="watch-playlist" ref={panel}>
      <div className="watch-playlist-actions">
        <strong>
          {state.playback.manualPlaylist ? "手动清单" : "播放列表"}（
          {items.length}）
        </strong>
        {items.length > 0 && (
          <>
            <button
              disabled={
                busy || !state.loaded || (state.playlistIndex ?? 0) <= 0
              }
              title="上一集（B）"
              onClick={() => void change("previous")}
            >
              上一集
            </button>
            <button
              disabled={busy || !state.loaded || state.playlistIndex === null}
              title="下一集（N）"
              onClick={() => void change("next")}
            >
              下一集
            </button>
          </>
        )}
        <label className="check-label">
          <input
            type="checkbox"
            checked={state.playback.preferences.autoNext}
            onChange={(event) => autoNext(event.target.checked)}
          />
          自动连播
        </label>
        <button disabled={busy} onClick={() => void add(false)}>
          添加视频
        </button>
        <button disabled={busy} onClick={() => void add(true)}>
          添加并导入目录
        </button>
        {folderOptions}
        {clearing && items.length > 0 ? (
          <>
            <span>将停止播放并清空 {items.length} 项，保留原文件和观看进度。</span>
            <button disabled={busy} onClick={() => setClearing(false)}>取消</button>
            <button className="record-remove" disabled={busy} onClick={() => {
              setClearing(false);
              void change("clear");
            }}>确认清空</button>
          </>
        ) : (
          <button disabled={busy || !items.length} onClick={() => setClearing(true)}>
            清空列表
          </button>
        )}
        <button
          className="icon-button"
          aria-label="收起播放列表"
          onClick={close}
        >
          <UiIcon name="close" />
        </button>
      </div>
      {pages > 1 && (
        <div className="watch-playlist-actions">
          <button disabled={!currentPage} onClick={() => setPage(currentPage - 1)}>上一页</button>
          <select aria-label="跳到播放列表范围" value={currentPage}
            onChange={(event) => setPage(Number(event.target.value))}>
            {Array.from({ length: pages }, (_, i) => (
              <option key={i} value={i}>
                第 {i * pageSize + 1}–{Math.min((i + 1) * pageSize, items.length)} 项
                {state.playlistIndex != null && i === activePage ? " · 正在播放" : ""}
              </option>
            ))}
          </select>
          <button disabled={currentPage + 1 >= pages} onClick={() => setPage(currentPage + 1)}>下一页</button>
        </div>
      )}
      {items.length ? (
        <ol>
          {items.slice(start, start + pageSize).map((item, localIndex) => {
            const index = start + localIndex;
            return (
              <li
                key={item.path}
                className={item.path === state.path ? "current" : ""}
              >
                <button
                  className="watch-playlist-title"
                  title={item.path}
                  aria-current={item.path === state.path ? "true" : undefined}
                  disabled={busy}
                  onClick={() => void change("select", index)}
                >
                  {index + 1}. {item.title}
                  {item.path === state.path ? " · 当前" : ""}
                </button>
                <button
                  className="icon-button"
                  aria-label={`上移 ${item.title}`}
                  disabled={busy || index === 0}
                  onClick={() => void change("move", index, index - 1)}
                >
                  <UiIcon name="up" />
                </button>
                <button
                  className="icon-button"
                  aria-label={`下移 ${item.title}`}
                  disabled={busy || index === items.length - 1}
                  onClick={() => void change("move", index, index + 1)}
                >
                  <UiIcon name="down" />
                </button>
                <button
                  aria-label={`移除 ${item.title}`}
                  disabled={busy}
                  onClick={() => void change("remove", index)}
                >
                  移除
                </button>
              </li>
            );
          })}
        </ol>
      ) : (
        <p>添加多个视频或一个目录，按文件名中的集数排序。</p>
      )}
    </div>
  );
}
