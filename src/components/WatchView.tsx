import { UiIcon } from "./UiIcon";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { open } from "@tauri-apps/plugin-dialog";
import { call, message, time } from "../api";
import type { CommandArgs } from "../commands";
import { SubtitleSettings } from "./SubtitleSettings";
import { PreparedEpisodeSharing } from "./PreparedEpisodeSharing";
import { WatchPauseMenu } from "./WatchPauseMenu";
import { WatchTransport } from "./WatchTransport";
import { WatchAutoCollect } from "./WatchAutoCollect";
import { WatchPlaylist } from "./WatchPlaylist";
import { chooseTranslationDirectory } from "../episodes/offlineTranslation";
import { RelatedEpisodes } from "./RelatedEpisodes";
import { SourcePicker } from "./SourcePicker";
import type { CollectionSeed, Settings, SourceListItem } from "../types";
import type {
  PlayerSnapshot,
  WatchControl,
  WatchProgress,
} from "../generated/ipc";

import type { ReplayClip } from "./LibraryView";
export function WatchView({
  preview,
  onReturn,
  openSource,
  settings,
  settingsSaving,
  savePreferences,
  collect,
  collectionOpen,
  onFullscreenChange,
}: {
  preview?: ReplayClip;
  onReturn?: () => void;
  openSource?: { sourceId?: string; path?: string };
  settings: Settings | null;
  settingsSaving: boolean;
  savePreferences: (
    fields: CommandArgs<"watch_settings_update">,
  ) => Promise<boolean>;
  collect: (seed: CollectionSeed) => void;
  collectionOpen: boolean;
  onFullscreenChange: (value: boolean) => void;
}) {
  const [state, setState] = useState<PlayerSnapshot | null>(null);
  const [sources, setSources] = useState<SourceListItem[]>([]);
  const [selected, setSelected] = useState("");
  const [sourcePickerOpen, setSourcePickerOpen] = useState(false);
  const selectionSources = useMemo(() => {
    if (
      !state?.sourceId ||
      sources.some((source) => source.id === state.sourceId)
    )
      return sources;
    // Keep the actual video's source visible while its import/list refresh finishes.
    return [
      ...sources,
      {
        id: state.sourceId,
        title: state.title,
        textSource: "video",
        importedAt: 0,
        offlineTranslation: false,
      },
    ];
  }, [sources, state?.sourceId, state?.title]);
  const [progress, setProgress] = useState<WatchProgress | null>(null);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const [options, setOptions] = useState(false);
  const [folderOffline, setFolderOffline] = useState(false);
  const [includeExisting, setIncludeExisting] = useState(false);
  const [playlistOpen, setPlaylistOpen] = useState(false);
  useEffect(() => {
    setPlaylistOpen(false);
  }, [state?.sessionId, state?.playing]);
  useEffect(() => {
    if (state?.loaded) video.current?.focus({ preventScroll: true });
  }, [state?.sessionId, state?.loaded]);
  const [fullscreen, setFullscreen] = useState(false);
  const menu = useRef<HTMLDivElement>(null);
  const showMenu = !!(
    state?.loaded &&
    !state.playing &&
    !preview &&
    (state.context ||
      state.frame ||
      ["verifying", "failed", "no_subtitle", "subtitle_changed"].includes(
        state.status,
      ))
  );
  const controls = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLDivElement>(null),
    request = useRef(0);
  const refresh = useCallback(async () => {
    const id = ++request.current;
    const next = await call("watch_state_get");
    if (id === request.current) setState(next);
  }, []);
  useEffect(() => {
    if (preview) return;
    let disposed = false,
      running = false,
      wake = false;
    const receive = async () => {
      wake = true;
      if (running) return;
      running = true;
      try {
        do {
          wake = false;
          while (!disposed) {
            try {
              const next = await call("watch_files_open_next");
              if (!next) break;
              if (!disposed) {
                setError("");
                setState(next);
              }
            } catch (e) {
              if (!disposed) setError(message(e));
              break;
            }
          }
        } while (wake && !disposed);
      } finally {
        running = false;
      }
    };
    const stop = listen("watch_files_pending", () => {
      void receive();
    })
      .then((unlisten) => {
        if (disposed) unlisten();
        else void receive();
        return unlisten;
      })
      .catch((e) => {
        if (!disposed) setError(message(e));
      });
    return () => {
      disposed = true;
      void stop.then((unlisten) => unlisten?.());
    };
  }, []);
  const control = async (
    action: string,
    value?: number,
    text?: string,
    expectedRevision?: number,
  ) => {
    setError("");
    try {
      const next = await call("watch_control", {
        control: {
          action,
          value: value ?? null,
          text: text ?? null,
          expectedRevision: expectedRevision ?? null,
        } satisfies WatchControl,
      });
      ++request.current;
      setState(next);
    } catch (e) {
      setError(message(e));
    }
  };
  useEffect(() => {
    let disposed = false;
    const stop = listen<Pick<PlayerSnapshot, "revision">>(
      "watch_subtitle_file_requested",
      async (event) => {
        try {
          const path = await open({
            filters: [
              { name: "字幕", extensions: ["srt", "ass", "ssa", "vtt", "sup"] },
            ],
          });
          if (!disposed && typeof path === "string")
            await control(
              "subtitle_file",
              undefined,
              path,
              event.payload.revision,
            );
        } catch (e) {
          if (!disposed) setError(message(e));
        } finally {
          await call("watch_control", {
            control: {
              action: "subtitle_dialog_closed",
              value: null,
              text: null,
              expectedRevision: null,
            },
          }).catch((e) => {
            if (!disposed) setError(message(e));
          });
        }
      },
    );
    return () => {
      disposed = true;
      void stop.then((fn) => fn());
    };
  }, []);
  useEffect(() => {
    let disposed = false;
    let sourceRequest = 0;
    const loadSources = () => {
      const id = ++sourceRequest;
      return call("sources_list")
        .then((value) => {
          if (!disposed && id === sourceRequest) {
            setSources(value);
          }
        })
        .catch((e) => {
          if (!disposed) setError(message(e));
        });
    };
    void loadSources();
    const sourcesStop = listen("watch_sources_updated", () => {
      void loadSources();
    });
    call("watch_progress_get")
      .then((value) => {
        if (!disposed) setProgress(value);
      })
      .catch(() => {});
    void refresh().catch((e) => {
      if (!disposed) setError(message(e));
    });
    const stop = listen("watch_updated", () => {
      if (!disposed) void refresh().catch((e) => setError(message(e)));
    });
    return () => {
      disposed = true;
      ++request.current;
      void stop.then((fn) => fn());
      void sourcesStop.then((fn) => fn());
      void call("watch_control", {
        control: {
          action: "hide",
          value: null,
          text: null,
          expectedRevision: null,
        },
      }).catch(() => {});
      void call("watch_viewport_set", {
        viewport: {
          x: 0,
          y: 0,
          width: 1,
          height: 1,
          visible: false,
          pauseMenu: null,
        },
      }).catch(() => {});
    };
  }, [refresh]);
  useEffect(() => {
    // Keep the browsed season stable during ordinary playback updates.
    setSelected(state?.path ? (state.sourceId ?? "") : "");
    if (state?.path) setSourcePickerOpen(false);
  }, [state?.path, state?.sourceId, state?.sessionId]);
  useEffect(() => {
    const current = getCurrentWindow();
    let disposed = false;
    const update = async () => {
      const value = await current.isFullscreen();
      if (!disposed) {
        setFullscreen(value);
        onFullscreenChange(value);
        if (value && !fullscreen) video.current?.focus({ preventScroll: true });
      }
    };
    void update();
    const stop = current.onResized(() => {
      void update();
    });
    const key = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        collectionOpen ||
        event.ctrlKey ||
        event.altKey ||
        event.metaKey ||
        (event.target instanceof Element &&
          event.target.closest(
            'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"]',
          ))
      )
        return;
      if (!state?.loaded && !fullscreen) return;
      const inMenu =
        event.target instanceof Node && menu.current?.contains(event.target);
      if (
        inMenu &&
        event.key === "Escape" &&
        menu.current?.querySelector('[aria-expanded="true"]')
      )
        return;
      if (state?.loaded && (event.code === "KeyN" || event.code === "KeyB")) {
        event.preventDefault();
        event.stopPropagation();
        if (!event.repeat)
          void control(event.code === "KeyN" ? "playlist_next" : "playlist_previous");
        return;
      }
      const enterOnVideo =
        event.key === "Enter" &&
        !event.shiftKey &&
        state?.loaded &&
        event.target === video.current;
      if (
        enterOnVideo ||
        event.key === "F11" ||
        (event.key === "Escape" && fullscreen)
      ) {
        event.preventDefault();
        if (!event.repeat) void current.setFullscreen(!fullscreen).then(update);
        return;
      }
      if (
        !fullscreen &&
        !inMenu &&
        event.target instanceof Element &&
        event.target.closest('button, a, summary, [role="button"]')
      )
        return;
      if (event.code === "Space") {
        event.preventDefault();
        event.stopPropagation();
        if (!event.repeat) void control("toggle");
        return;
      }
      if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
        event.preventDefault();
        void control(
          "seek_relative",
          (event.key === "ArrowLeft" ? -1 : 1) * (event.shiftKey ? 1 : 5),
        );
      } else if (event.code === "KeyM" && !event.repeat) {
        event.preventDefault();
        void control("mute", state?.playback.preferences.muted ? 0 : 1);
      } else if (event.code === "KeyF" && !event.repeat) {
        event.preventDefault();
        void current.setFullscreen(!fullscreen).then(update);
      }
    };
    document.addEventListener("keydown", key, true);
    return () => {
      disposed = true;
      void stop.then((fn) => fn());
      document.removeEventListener("keydown", key, true);
    };
  }, [
    fullscreen,
    collectionOpen,
    onFullscreenChange,
    state?.loaded,
    state?.playback.preferences.muted,
  ]);
  useEffect(
    () => () => {
      onFullscreenChange(false);
      void getCurrentWindow().setFullscreen(false);
    },
    [onFullscreenChange],
  );
  useEffect(() => {
    const element = video.current;
    if (!element || !state?.sessionId) return;
    let disposed = false,
      frame = 0;
    let lastViewport = "";
    const syncViewport = () => {
      if (disposed) return;
      const rect = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      const left = parseFloat(style.borderLeftWidth) || 0,
        top = parseFloat(style.borderTopWidth) || 0;
      const right = parseFloat(style.borderRightWidth) || 0,
        bottom = parseFloat(style.borderBottomWidth) || 0;
      const x = rect.left + left,
        y = rect.top + top;
      const box = menu.current?.getBoundingClientRect();
      const viewport: CommandArgs<"watch_viewport_set">["viewport"] = {
        x,
        y,
        pauseMenu:
          box && box.width && box.height
            ? [box.left - x, box.top - y, box.right - x, box.bottom - y]
            : null,
        width: rect.width - left - right,
        height: rect.height - top - bottom,
        // Native window visibility is authoritative. WebView2 can report its
        // own surface occluded when the native fullscreen video covers it.
        visible: !collectionOpen && !!state.path,
      };
      const next = JSON.stringify(viewport);
      if (lastViewport === next) return;
      lastViewport = next;
      void call("watch_viewport_set", { viewport }).catch((e) =>
        setError(message(e)),
      );
    };
    const update = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(syncViewport);
    };
    const observer = new ResizeObserver(syncViewport);
    observer.observe(element);
    if (menu.current) observer.observe(menu.current);
    if (controls.current) observer.observe(controls.current);
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, true);
    document.addEventListener("visibilitychange", update);
    // A fullscreen native video can occlude the entire WebView and throttle rAF.
    // Expose the first menu rectangle immediately on pause.
    syncViewport();
    return () => {
      disposed = true;
      cancelAnimationFrame(frame);
      observer.disconnect();
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update, true);
      document.removeEventListener("visibilitychange", update);
    };
  }, [
    state?.sessionId,
    !!state?.path,
    collectionOpen,
    showMenu,
    showMenu ? state?.revision : null,
    state?.pauseMenuBelow,
    fullscreen,
  ]);
  useEffect(() => {
    if (!preview && !openSource) return;
    let disposed = false;
    let requested = false;
    const stop = preview
      ? listen("watch_preview_ended", () => {
          if (!disposed) onReturn?.();
        })
      : undefined;
    void Promise.resolve(stop)
      .then(async () => {
        if (disposed) return;
        requested = true;
        const next = await call("watch_open", {
          path: openSource?.path ?? null,
          sourceId: preview?.sourceId ?? openSource?.sourceId ?? null,
          preview: preview
            ? { startMs: preview.startMs, endMs: preview.endMs }
            : null,
        });
        if (!disposed) setState(next);
      })
      .catch((e) => {
        if (!disposed) setError(message(e));
      });
    return () => {
      disposed = true;
      void stop?.then((fn) => fn());
      if (preview && requested)
        void call("watch_control", {
          control: {
            action: "preview_close",
            value: null,
            text: null,
            expectedRevision: null,
          },
        }).catch(() => {});
    };
  }, [preview, openSource]);
  const start = async (path?: string, sourceId?: string) => {
    setBusy(true);
    setError("");
    try {
      setState(
        await call("watch_open", {
          path: path ?? null,
          sourceId: sourceId ?? null,
        }),
      );
      if (sourceId) setSourcePickerOpen(false);
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  };
  const playlistChange = async (
    action: string,
    index?: number,
    destination?: number,
    paths: string[] = [],
    offlineDirectory: string | null = null,
  ) => {
    setBusy(true);
    setError("");
    try {
      setState(
        await call("watch_playlist_update", {
          offlineDirectory,
          includeExisting: !!offlineDirectory && includeExisting,
          change: {
            action,
            paths,
            index: index ?? null,
            destination: destination ?? null,
          },
        }),
      );
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  };
  const chooseVideo = async (directory = false) => {
    try {
      const path = await open({
        multiple: !directory,
        directory,
        filters: directory
          ? undefined
          : [
              {
                name: "本地视频",
                extensions: [
                  "mkv",
                  "mp4",
                  "avi",
                  "mov",
                  "webm",
                  "m4v",
                  "ts",
                  "mts",
                  "m2ts",
                  "wmv",
                  "flv",
                ],
              },
            ],
      });
      if (path) {
        const output = directory && folderOffline ? await chooseTranslationDirectory() : null;
        if (directory && folderOffline && !output) return;
        await playlistChange(
          "append",
          undefined,
          undefined,
          typeof path === "string" ? [path] : path,
          output,
        );
      }
    } catch (e) {
      setError(message(e));
    }
  };
  const folderOptions = (
    <div className="watch-folder-options">
      <label className="check-label">
        <input type="checkbox" checked={folderOffline} disabled={busy}
          onChange={(e) => { setFolderOffline(e.target.checked); setIncludeExisting(false); }} />
        目录离线翻译 · 合并导出一个 JSON
      </label>
      {folderOffline && (
        <label className="check-label">
          <input type="checkbox" checked={includeExisting} disabled={busy}
            onChange={(e) => setIncludeExisting(e.target.checked)} />
          包含已翻译的原文
        </label>
      )}
    </div>
  );
  const status = state?.status;
  const skipCurrent = () => {
    if (state && (status === "counting" || status === "awaiting_display")) {
      void control("cancel_auto", undefined, undefined, state.revision);
    }
  };
  const autoCollect = settings && (
    <WatchAutoCollect
      enabled={settings.watchAutoCollect}
      seconds={settings.watchCollectDelaySeconds}
      saving={settingsSaving}
      onEdit={skipCurrent}
      save={savePreferences}
    />
  );
  return (
    <section className="watch-view">
      <div className="watch-controls" ref={controls}>
        <div className="watch-toolbar">
          <strong className="watch-title" title={state?.path || undefined}>
            {state?.path ? state.title : "边看边学"}
          </strong>
          {preview ? (
            <button onClick={onReturn}>返回学习</button>
          ) : (
            <>
              {state?.path && (
                <button
                  className="with-icon"
                  disabled={busy}
                  onClick={() => void chooseVideo()}
                >
                  <UiIcon name="add" /> 添加视频
                </button>
              )}
              {!!selectionSources.length && (
                <button
                  aria-expanded={sourcePickerOpen}
                  aria-controls="watch-source-picker"
                  onClick={() => setSourcePickerOpen((value) => !value)}
                >
                  {sourcePickerOpen
                    ? "收起选择"
                    : state?.path
                      ? "切换剧集"
                      : "选择已导入剧集"}
                </button>
              )}
              {!state?.loaded && !!state?.playback.playlist.length && (
                <button
                  disabled={busy}
                  onClick={() => void playlistChange("restore")}
                >
                  继续上次列表
                </button>
              )}
              {!state?.loaded &&
                !state?.playback.playlist.length &&
                progress && (
                  <button
                    disabled={busy}
                    onClick={() =>
                      void start(progress.path, progress.sourceId ?? undefined)
                    }
                  >
                    继续上次观看 · {time(progress.position * 1000)}
                  </button>
                )}
              {state && (
                <button
                  className="with-icon"
                  aria-expanded={playlistOpen}
                  aria-controls="watch-playlist"
                  onClick={() => setPlaylistOpen((open) => !open)}
                >
                  <UiIcon name="tasks" /> 播放列表{" "}
                  {state.playback.playlist.length || ""}
                </button>
              )}
              <button
                aria-expanded={options}
                onClick={() => setOptions((open) => !open)}
              >
                学习设置
              </button>
              {state?.path && (
                <button
                  className="with-icon"
                  disabled={busy}
                  onClick={() => void control("close")}
                  title="停止并关闭当前视频，保留播放列表和观看进度"
                >
                  <UiIcon name="stop" /> 停止播放
                </button>
              )}
            </>
          )}
        </div>
        {!!selectionSources.length && sourcePickerOpen && (
          <div id="watch-source-picker" className="watch-source-picker">
            <SourcePicker
              sources={selectionSources}
              sourceId={selected}
              onSelect={setSelected}
              onRemoved={(ids) => {
                setSources((values) => values.filter((source) => !ids.has(source.id)));
                if (ids.has(selected)) setSelected("");
                setSourcePickerOpen(false);
                void call("watch_progress_get").then(setProgress).catch(() => setProgress(null));
                void refresh().catch((e) => setError(message(e)));
              }}
              autoSelectFirst={false}
              showCandidateCount={false}
              opening={busy}
              onPlay={(id) => void start(undefined, id)}
            />
          </div>
        )}
        {state?.path && state.importStatus?.message && (
          <p role="status" className="muted">
            {state.importStatus.message}
          </p>
        )}
        {(error || state?.error) && (
          <p role="alert" className="error">
            {error || state?.error}
          </p>
        )}
        {options && (
          <div className="watch-options">
            <label className="check-label" title="保留原字幕，按对白时间显示已有中文译文。关闭后仍可暂停查看译文。">
              <input
                type="checkbox"
                checked={state?.playback.preferences.showTranslationWhilePlaying ?? false}
                onChange={(e) => void control("playback_translation", e.target.checked ? 1 : 0)}
              />
              播放时显示中文译文
            </label>
            {state?.playback.preferences.showTranslationWhilePlaying && (
              <label title="中文比原字幕晚出现、晚消失，暂停时立即显示当前句译文。">
                译文延时
                <select
                  value={state.playback.preferences.translationDelayMs}
                  onChange={(e) => void control("translation_delay", Number(e.target.value))}
                >
                  {[0, 500, 1000, 1500, 2000, 2500, 3000].map((ms) => (
                    <option key={ms} value={ms}>{ms ? `${ms / 1000} 秒` : "立即显示"}</option>
                  ))}
                </select>
              </label>
            )}
            {autoCollect}
            <SubtitleSettings
              key={state?.loaded ? (state.sourceId ?? "") : selected}
              sourceId={state?.loaded ? (state.sourceId ?? "") : selected}
              onChanged={async () => {
                await control("refresh_subtitles");
              }}
            />
            <PreparedEpisodeSharing
              key={`shared:${state?.loaded ? (state.sourceId ?? "") : selected}`}
              sourceId={state?.loaded ? (state.sourceId ?? "") : selected}
            />
            <button
              disabled={!state?.loaded}
              onClick={() => void control("subtitle_dialog")}
            >
              加载外置字幕
            </button>
          </div>
        )}
      </div>
      <div
        className="watch-stage"
        ref={video}
        tabIndex={state?.loaded ? 0 : -1}
        aria-label="视频画面，单击或空格播放和暂停，双击或回车切换全屏，左右键跳转，N 下一集，B 上一集，右键打开播放设置"
      >
        {!state?.loaded && (
          <div className="watch-empty">
            {preview ? (
              <strong>{error || state?.error || "正在定位原片…"}</strong>
            ) : status === "loading" ? (
              <strong role="status">正在打开视频…</strong>
            ) : (
              <>
                <UiIcon name="watch" />
                <strong>打开本地视频</strong>
                <p>打开目录将整批导入视频，包含子文件夹，可边看边处理。</p>
                <div className="watch-open">
                  <button
                    disabled={busy}
                    className="with-icon"
                    onClick={() => void chooseVideo()}
                  >
                    <UiIcon name="play" /> 打开视频
                  </button>
                  <button
                    disabled={busy}
                    className="with-icon"
                    onClick={() => void chooseVideo(true)}
                  >
                    <UiIcon name="folder" /> 打开目录
                  </button>
                </div>
                {folderOptions}
                <small>拖入目录按常规模式导入，播放时可拖入外置字幕</small>
              </>
            )}
          </div>
        )}
        {showMenu && state && (
          <WatchPauseMenu
            key={state.sessionId + ":" + state.revision}
            ref={menu}
            state={state}
            control={control}
            collect={collect}
            autoCollect={autoCollect}
            skipCurrent={skipCurrent}
            onError={setError}
          />
        )}
      </div>
      {state?.loaded && !fullscreen && !preview && (
        <WatchTransport key={state.sessionId} state={state} control={control} />
      )}
      {!preview && (
        <RelatedEpisodes
          path={state?.path ?? ""}
          loaded={state?.loaded ?? false}
        />
      )}
      {state?.loaded &&
        (state.playback.preferences.loopMode !== "none" ||
          state.loopA !== null) && (
          <small className="watch-loop-status" role="status">
            {state.playback.preferences.loopMode === "file"
              ? "单集循环"
              : state.playback.preferences.loopMode === "playlist"
                ? "列表循环"
                : ""}
            {state.loopA !== null
              ? ` · A–B：${time(state.loopA * 1000)}—${state.loopB === null ? "等待设置 B" : time(state.loopB * 1000)}`
              : ""}
          </small>
        )}
      {state && playlistOpen && (
        <WatchPlaylist
          state={state}
          close={() => setPlaylistOpen(false)}
          autoNext={(enabled) => void control("auto_next", enabled ? 1 : 0)}
          busy={busy}
          change={playlistChange}
          add={chooseVideo}
          folderOptions={folderOptions}
        />
      )}
    </section>
  );
}
