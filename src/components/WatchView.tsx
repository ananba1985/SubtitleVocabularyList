import { UiIcon } from "./UiIcon";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { open } from "@tauri-apps/plugin-dialog";
import { call, message, time } from "../api";
import type { CommandArgs } from "../commands";
import { SubtitleSettings } from "./SubtitleSettings";
import { PreparedEpisodeSharing } from "./PreparedEpisodeSharing";
import { WatchQuery, type WatchRequest } from "./WatchQuery";
import { WatchOcr } from "./WatchOcr";
import { WatchClip } from "./WatchClip";
import { WatchTransport } from "./WatchTransport";
import { WatchPlaylist } from "./WatchPlaylist";
import { RelatedEpisodes } from "./RelatedEpisodes";
import { SourcePicker } from "./SourcePicker";
import type { CollectionSeed, Settings, SourceSummary } from "../types";
import type {
  PlayerSnapshot,
  WatchControl,
  WatchProgress,
  WatchClipRange,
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
  const [sources, setSources] = useState<SourceSummary[]>([]);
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
        durationMs: state.duration * 1000,
        textSource: "video",
        exampleCount: 0,
        candidateCount: 0,
        importedAt: 0,
      },
    ];
  }, [sources, state?.sourceId, state?.title, state?.duration]);
  const [progress, setProgress] = useState<WatchProgress | null>(null);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const [options, setOptions] = useState(false);
  const [playlistOpen, setPlaylistOpen] = useState(false);
  useEffect(() => {
    setPlaylistOpen(false);
  }, [state?.sessionId, state?.playing]);
  useEffect(() => {
    if (state?.loaded) video.current?.focus({ preventScroll: true });
  }, [state?.sessionId, state?.loaded]);
  const [delayDraft, setDelayDraft] = useState<string | null>(null);
  const [query, setQuery] = useState<
    (WatchRequest & { revision: number; playerSession: string }) | null
  >(null);
  const [fullscreen, setFullscreen] = useState(false);
  const [manualClip, setManualClip] = useState<{
    session: string;
    revision: number;
    range: WatchClipRange;
  } | null>(null);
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
  const saveWatchPreferences = async (
    fields: CommandArgs<"watch_settings_update">,
  ) => {
    try {
      if (await savePreferences(fields)) await control("configure");
    } catch (error) {
      setError(message(error));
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
        viewport: { x: 0, y: 0, width: 1, height: 1, visible: false },
      }).catch(() => {});
    };
  }, [refresh]);
  useEffect(() => {
    // Follow actual file changes, while allowing a different episode to be
    // selected for the explicit Open action between player updates.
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
      if (event.key === "F11" || (event.key === "Escape" && fullscreen)) {
        event.preventDefault();
        if (!event.repeat) void current.setFullscreen(!fullscreen).then(update);
        return;
      }
      if (
        !fullscreen &&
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
    const update = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (disposed) return;
        const rect = element.getBoundingClientRect();
        const style = getComputedStyle(element);
        const left = parseFloat(style.borderLeftWidth) || 0,
          top = parseFloat(style.borderTopWidth) || 0;
        const right = parseFloat(style.borderRightWidth) || 0,
          bottom = parseFloat(style.borderBottomWidth) || 0;
        void call("watch_viewport_set", {
          viewport: {
            x: rect.left + left,
            y: rect.top + top,
            width: rect.width - left - right,
            height: rect.height - top - bottom,
            // Native window visibility is authoritative. WebView2 can report its
            // own surface occluded when the native fullscreen video covers it.
            visible: !collectionOpen && !!state.path,
          },
        }).catch((e) => setError(message(e)));
      });
    };
    const observer = new ResizeObserver(update);
    observer.observe(element);
    if (controls.current) observer.observe(controls.current);
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, true);
    document.addEventListener("visibilitychange", update);
    update();
    return () => {
      disposed = true;
      cancelAnimationFrame(frame);
      observer.disconnect();
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update, true);
      document.removeEventListener("visibilitychange", update);
    };
  }, [state?.sessionId, !!state?.path, collectionOpen]);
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
  ) => {
    setBusy(true);
    setError("");
    try {
      setState(
        await call("watch_playlist_update", {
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
      if (path)
        await playlistChange(
          "append",
          undefined,
          undefined,
          typeof path === "string" ? [path] : path,
        );
    } catch (e) {
      setError(message(e));
    }
  };
  const context = state?.context;
  const studying = state?.loaded && !state.playing;
  const status = state?.status;
  const statusText =
    status === "verifying"
      ? "正在校验视频，完成后显示本句资料"
      : status === "failed"
        ? "当前句资料暂不可用"
        : status === "counting"
          ? `${Math.ceil(state?.remainingSeconds ?? settings?.watchCollectDelaySeconds ?? 5)} 秒后自动收录整句`
          : status === "saving"
            ? "正在保存当前整句…"
            : status === "saved"
              ? "已自动收录"
              : status === "already_saved"
                ? "本句已收录"
                : status === "missing_translation"
                  ? "暂无已保存译文，可先在后台准备中文资料。"
                  : status === "no_subtitle"
                    ? "此处没有已导入的对白。可先导入字幕资料，或继续观看。"
                    : status === "subtitle_changed"
                      ? "字幕轨已切换，暂不使用原导入版本的译文。"
                      : status === "reading" || status === "awaiting_display"
                        ? "正在读取当前句…"
                        : status === "cancelled"
                          ? "本次不自动收录"
                          : "";
  const lookup = async (target: string, mode: "explain" | "translate") => {
    if (!context || !state || !target.trim()) return;
    await control("cancel_auto");
    setQuery({
      target: target.trim(),
      mode,
      nonce: Date.now(),
      revision: context.revision,
      playerSession: state.sessionId,
    });
  };
  const manual = async (target: string, kind: string, meaning?: string) => {
    if (!context || !target.trim()) return;
    await control("cancel_auto");
    let bound = context;
    try {
      bound = await call("watch_collection_prepare", {
        sessionId: state!.sessionId,
        expectedRevision: context.revision,
        clipRange:
          manualClip?.session === state!.sessionId &&
          manualClip.revision === context.revision
            ? manualClip.range
            : null,
      });
    } catch (e) {
      setError(message(e));
      return;
    }
    collect({
      kind,
      text: target.trim(),
      context: context.text,
      meaning: meaning ?? (kind === "sentence" ? context.translation : ""),
      sourceId: bound.sourceId,
      locationKey: bound.locationKey,
      example: bound.preciseTiming
        ? {
            id: bound.exampleId,
            text: bound.text,
            startMs: bound.startMs,
            endMs: bound.endMs,
            decision: null,
            revision: 1,
          }
        : undefined,
    });
  };
  return (
    <section className={studying ? "watch-view watch-studying" : "watch-view"}>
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
              autoSelectFirst={false}
              showCandidateCount={false}
              action={
                <button
                  className="primary"
                  disabled={busy || !selected}
                  onClick={() => void start(undefined, selected)}
                >
                  {busy ? "正在打开…" : "打开剧集"}
                </button>
              }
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
            <label className="check-label">
              <input
                type="checkbox"
                checked={settings?.watchAutoCollect ?? true}
                disabled={!settings || settingsSaving}
                onChange={(e) =>
                  void saveWatchPreferences({ autoCollect: e.target.checked })
                }
              />
              译文显示后自动收录整句
            </label>
            <label>
              等待秒数{" "}
              <input
                type="number"
                min="1"
                value={delayDraft ?? settings?.watchCollectDelaySeconds ?? 5}
                disabled={!settings || settingsSaving}
                onChange={(e) => setDelayDraft(e.target.value)}
                onBlur={async (e) => {
                  if (delayDraft !== null) {
                    const seconds = e.target.valueAsNumber;
                    if (!Number.isInteger(seconds) || seconds < 1) {
                      setError("请输入大于 0 的整数秒。");
                    } else if (seconds !== settings?.watchCollectDelaySeconds) {
                      await saveWatchPreferences({ delaySeconds: seconds });
                    }
                    setDelayDraft(null);
                  }
                }}
              />
            </label>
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
        aria-label="视频画面，单击或空格播放和暂停，双击全屏，左右键跳转，右键打开播放设置"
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
                <p>拖入视频或目录即可播放，暂停后查看原句和译文。</p>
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
                <small>播放时可直接拖入外置字幕</small>
              </>
            )}
          </div>
        )}
      </div>
      {state?.loaded && !fullscreen && !preview && (
        <WatchTransport key={state.sessionId} state={state} control={control} />
      )}
      {studying && !preview && (
        <div className="watch-caption">
          <div className="watch-caption-heading">
            <span role="status">{statusText || "已暂停 · 空格继续播放"}</span>
            {status === "counting" && (
              <button
                className="text-button"
                onClick={() =>
                  void control(
                    "cancel_auto",
                    undefined,
                    undefined,
                    state.revision,
                  )
                }
              >
                本次不收录
              </button>
            )}
          </div>
          {context && (
            <>
              <div className="watch-caption-lines">
                <div
                  className="watch-sentence"
                  onMouseUp={() => {
                    const selection = window.getSelection();
                    const target = selection?.toString().trim();
                    if (
                      target &&
                      selection?.anchorNode &&
                      selection.focusNode &&
                      selection.anchorNode.parentElement?.closest(
                        ".watch-sentence",
                      ) &&
                      selection.focusNode.parentElement?.closest(
                        ".watch-sentence",
                      )
                    )
                      void lookup(target, "explain");
                  }}
                >
                  {context.text
                    .split(/([A-Za-z]+(?:['’\-][A-Za-z]+)*)/)
                    .map((part, index) =>
                      /^[A-Za-z]/.test(part) ? (
                        <button
                          key={index}
                          className="watch-word"
                          onClick={() => {
                            if (!window.getSelection()?.toString().trim())
                              void lookup(part, "explain");
                          }}
                        >
                          {part}
                        </button>
                      ) : (
                        <span key={index}>{part}</span>
                      ),
                    )}
                </div>
                <p className="watch-translation">
                  {context.translation || "暂无已保存译文"}
                </p>
              </div>
              <div className="watch-caption-actions">
                <small>
                  {context.previous ? "上一句 · " : ""}
                  {context.preciseTiming
                    ? `${time(context.startMs)}—${time(context.endMs)}`
                    : `OCR 采集位置 ${time(context.startMs)} · 无精确原声区间`}
                </small>
                {context.preciseTiming && (
                  <button
                    className="text-button with-icon"
                    onClick={() =>
                      void control(
                        "subtitle_seek",
                        0,
                        undefined,
                        context.revision,
                      )
                    }
                  >
                    <UiIcon name="replay" /> 重播本句
                  </button>
                )}
                <button
                  className="text-button"
                  onClick={() => void manual(context.text, "sentence")}
                >
                  手动收录整句
                </button>
                {!context.translation && (
                  <button
                    className="text-button"
                    onClick={() => void lookup(context.text, "translate")}
                  >
                    翻译当前句
                  </button>
                )}
              </div>
              {!context.preciseTiming && context.textSource === "frame_ocr" && (
                <WatchClip
                  key={`${state.sessionId}:${context.revision}`}
                  context={context}
                  playerSession={state.sessionId}
                  duration={state.duration}
                  onChange={(range) =>
                    setManualClip(
                      range
                        ? {
                            session: state.sessionId,
                            revision: context.revision,
                            range,
                          }
                        : null,
                    )
                  }
                />
              )}
              {query &&
                state.sessionId === query.playerSession &&
                context.revision === query.revision && (
                  <WatchQuery
                    key={`${query.playerSession}:${query.revision}:${query.nonce}`}
                    request={query}
                    context={context}
                    playerSession={state.sessionId}
                    collect={(target, meaning) =>
                      void manual(
                        target,
                        query.mode === "translate"
                          ? "sentence"
                          : target.includes(" ")
                            ? "phrase"
                            : "word",
                        meaning,
                      )
                    }
                  />
                )}
            </>
          )}
          {state.frame && (
            <WatchOcr
              frame={state.frame}
              control={(action, text) =>
                control(action, undefined, text, state.revision)
              }
            />
          )}
        </div>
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
        />
      )}
    </section>
  );
}
