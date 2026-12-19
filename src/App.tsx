import { Appearance, startPage } from "./components/Appearance";
import { HomeView } from "./components/HomeView";
import { UiIcon } from "./components/UiIcon";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useReducer,
  useRef,
  useState,
} from "react";
import { listen } from "@tauri-apps/api/event";
import { call, message, terminal } from "./api";
import type {
  AppInfo,
  CollectionSeed,
  Settings,
  TaskSnapshot,
  NativeStatus,
  SystemVoice,
} from "./types";
import { CollectionModal } from "./components/CollectionModal";
import { LibraryView, type LibraryPosition } from "./components/LibraryView";
import { EpisodesView, type EpisodePanel } from "./components/EpisodesView";
import { ReviewView } from "./components/ReviewView";
import { AssessmentView } from "./components/AssessmentView";
import { SyncView } from "./components/SyncView";
import { TasksView } from "./components/TasksView";
import { KnownTargetsManager } from "./components/KnownTargetsManager";
import { PracticeView, type PracticePanel } from "./components/PracticeView";
import { collectionQueue } from "./collectionQueue";
import { ReplacementSettings } from "./components/ReplacementSettings";
import { StartupSettings } from "./components/StartupSettings";
import { WatchView } from "./components/WatchView";
import { SubtitleServiceSettings } from "./components/OnlineSubtitlePanel";
import { applyTaskUpdate, type TaskUpdate } from "./taskUpdates";
import { initialEpisodePosition } from "./episodes/useEpisodePreview";

import {
  WorkspaceNavigation,
  workspaceLabels,
  type WorkspaceTab,
} from "./components/WorkspaceNavigation";

import { Modal } from "./components/Modal";
import type { StudyCounts } from "./generated/ipc";

export default function App() {
  const [counts, setCounts] = useState<StudyCounts>();
  const [collapsed, setCollapsed] = useState(
    () => localStorage.getItem("svl:collapsed") === "1",
  );
  const [help, setHelp] = useState(false);
  const [preview, setPreview] =
    useState<import("./components/LibraryView").ReplayClip>();
  const [openSource, setOpenSource] = useState<{
    sourceId?: string;
    path?: string;
  }>();
  const [targetEntry, setTargetEntry] = useState<string>();
  const [practiceEntry, setPracticeEntry] = useState<string>();
  const [autoReview, setAutoReview] = useState(false);
  function watchSource(source: { sourceId?: string; path?: string }) {
    setOpenSource(source);
    setTab("watch");
  }
  function openEpisode(sourceId: string) {
    episodePosition.current = { ...initialEpisodePosition, sourceId };
    setEpisodePanel(null);
    setTab("episodes");
  }
  const [startDictation, setStartDictation] = useState(false);
  async function practiceEpisode(sourceId: string, dictation = false) {
    try {
      await call("practice_episode", { sourceId });
      setStartDictation(dictation);
      setPracticePanel(null);
      setTab("practice");
    } catch (e) {
      report(e);
    }
  }
  function openLibrary(id: string) {
    setTargetEntry(id);
    setTab("library");
  }
  const [savedId, setSavedId] = useState("");
  const [tab, setTab] = useState<WorkspaceTab>(startPage),
    [info, setInfo] = useState<AppInfo | null>(null),
    [tasks, setTasks] = useState<TaskSnapshot[]>([]),
    [settings, setSettings] = useState<Settings | null>(null);
  const [settingsQuery, setSettingsQuery] = useState("");
  const [noSettings, setNoSettings] = useState(false);
  const settingsFields = useRef<HTMLFieldSetElement>(null);
  useEffect(() => {
    const groupList =
      settingsFields.current?.querySelectorAll<HTMLDetailsElement>(
        ":scope > details",
      );
    if (!groupList) return;
    const q = settingsQuery.trim().toLowerCase();
    let found = false;
    groupList.forEach((group) => {
      if (q && group.dataset.wasOpen === undefined)
        group.dataset.wasOpen = String(group.open);
      group.hidden =
        !!q &&
        !((group.textContent ?? "") + " " + (group.dataset.keywords ?? ""))
          .toLowerCase()
          .includes(q);
      if (!group.hidden) found = true;
      if (q && !group.hidden) group.open = true;
      else if (!q && group.dataset.wasOpen !== undefined) {
        group.open = group.dataset.wasOpen === "true";
        delete group.dataset.wasOpen;
      }
    });
    setNoSettings(!found);
  }, [settingsQuery, tab, !!settings]);
  const [settingsEdits, setSettingsEdits] = useState<Partial<Settings>>({});
  const [settingsSaving, setSettingsSaving] = useState(false);
  const settingsSaveInFlight = useRef(false);
  const settingsDraft = settings && { ...settings, ...settingsEdits };
  const settingsDirty = Object.keys(settingsEdits).length > 0;
  useLayoutEffect(() => {
    if (settingsDirty) {
      settingsFields.current
        ?.querySelector(":focus")
        ?.scrollIntoView({ block: "nearest" });
    }
  }, [settingsDirty]);
  const editSettings = (fields: Partial<Settings>) => {
    if (!settings || settingsSaveInFlight.current) return;
    setSettingsEdits((current) => {
      const next = { ...current, ...fields };
      for (const key of Object.keys(fields) as (keyof Settings)[]) {
        if (next[key] === settings[key]) delete next[key];
      }
      return next;
    });
  };
  const persistSettings = async (write: () => Promise<Settings>) => {
    if (settingsSaveInFlight.current) return false;
    settingsSaveInFlight.current = true;
    setSettingsSaving(true);
    try {
      const saved = await write();
      setSettings(saved);
      // The native player survives navigation to the local settings page.
      if (
        saved.watchAutoCollect !== settings?.watchAutoCollect ||
        saved.watchCollectDelaySeconds !== settings?.watchCollectDelaySeconds
      ) {
        await call("watch_control", {
          control: {
            action: "configure",
            value: null,
            text: null,
            expectedRevision: null,
          },
        });
      }
      return true;
    } finally {
      settingsSaveInFlight.current = false;
      setSettingsSaving(false);
    }
  };
  const [collection, dispatchCollection] = useReducer(collectionQueue, {
    current: null,
    pending: [],
  });
  const seed = collection.current,
    pendingSeed = collection.pending[0];
  const setSeed = (value: CollectionSeed | null) =>
    dispatchCollection(
      value ? { type: "open", seed: value } : { type: "close" },
    );
  const [error, setError] = useState(""),
    [notice, showNotice] = useState(""),
    [selectionHint, setSelectionHint] = useState(false),
    [refreshKey, setRefreshKey] = useState(0);
  function setNotice(text: string) {
    setSavedId("");
    showNotice(text);
  }
  useEffect(() => {
    if (!notice) return;
    const timeout = setTimeout(() => setNotice(""), 6000);
    return () => clearTimeout(timeout);
  }, [notice]);
  useEffect(() => {
    if (!info) return;
    let live = true;
    call("study_counts")
      .then((v) => {
        if (live) setCounts(v);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [refreshKey, info?.dataDirectory, tab]);
  const [watchFullscreen, setWatchFullscreen] = useState(false);
  const [voices, setVoices] = useState<SystemVoice[]>([]),
    [native, setNative] = useState<NativeStatus | null>(null);
  const [skippedCapture, setSkippedCapture] = useState<CollectionSeed | null>(
    null,
  );
  const [episodePanel, setEpisodePanel] = useState<EpisodePanel>(null);
  const [practicePanel, setPracticePanel] = useState<PracticePanel>(null);
  const libraryPosition = useRef<LibraryPosition>({
    search: "",
    offset: 0,
    top: 0,
    anchorId: null,
  });
  const episodePosition = useRef(initialEpisodePosition);
  const shortcutsFor = (values: Settings | null) =>
    values
      ? [
          ["划词", values.selectionShortcut],
          ["截图", values.ocrShortcut],
          ["查词", values.inputShortcut],
          ["翻译并替换", values.replacementShortcut],
        ]
      : [];
  const seen = new Map<string, string>();
  const collisions = shortcutsFor(settingsDraft).flatMap(([label, key]) => {
    if (!key) return [];
    const id = key
      .toLowerCase()
      .replace(/control/g, "ctrl")
      .split("+")
      .map((s) => s.trim())
      .sort()
      .join("+");
    const other = seen.get(id);
    seen.set(id, label);
    return other ? [other + "与" + label + "重复使用 " + key] : [];
  });
  useEffect(() => {
    function handle(e: KeyboardEvent) {
      if (
        e.key !== "F1" ||
        e.repeat ||
        watchFullscreen ||
        seed ||
        document.querySelector("dialog[open]")
      )
        return;
      e.preventDefault();
      setHelp(true);
    }
    window.addEventListener("keydown", handle);
    return () => window.removeEventListener("keydown", handle);
  }, [watchFullscreen, seed]);
  const [taskNotice, setTaskNotice] = useState<TaskUpdate>();
  useEffect(() => {
    if (!taskNotice || taskNotice.state === "failed") return;
    const timer = setTimeout(() => setTaskNotice(undefined), 5000);
    return () => clearTimeout(timer);
  }, [taskNotice]);
  const taskBuffer = useRef<Map<string, TaskUpdate> | null>(null);
  const startupReported = useRef(false);
  useEffect(() => {
    if (!info || !settings || startupReported.current) return;
    startupReported.current = true;
    void call("app_ready").catch((error) =>
      console.warn("启动后维护未开始", error),
    );
  }, [info, settings]);
  useEffect(() => {
    let disposed = false;
    const receive = () => {
      if (!disposed) {
        setPreview(undefined);
        setOpenSource(undefined);
        setTab("watch");
      }
    };
    const stop = listen("watch_files_pending", receive)
      .then(async (unlisten) => {
        if (disposed) {
          unlisten();
          return;
        }
        if (await call("watch_files_pending")) receive();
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
  const refresh = useCallback(async () => {
    const updates = new Map<string, TaskUpdate>();
    taskBuffer.current = updates;
    try {
      const [nextInfo, nextTasks] = await Promise.all([
        call("app_info"),
        call("tasks_list"),
      ]);
      if (taskBuffer.current !== updates) return;
      setInfo(nextInfo);
      setTasks([...updates.values()].reduce(applyTaskUpdate, nextTasks));
      for (const task of nextTasks)
        window.dispatchEvent(
          new CustomEvent("svl_task_updated", { detail: task }),
        );
    } finally {
      if (taskBuffer.current === updates) taskBuffer.current = null;
    }
  }, []);
  useEffect(() => {
    setNotice("");
    call("settings_get")
      .then(setSettings)
      .catch((error) => setError(message(error)));
    call("native_status")
      .then(setNative)
      .catch((error) => setError(message(error)));
  }, [refresh]);
  useEffect(() => {
    if (tab !== "settings") return;
    let disposed = false;
    call("speech_voices")
      .then((value) => {
        if (!disposed) setVoices(value);
      })
      .catch(() => {
        if (!disposed) setVoices([]);
      });
    return () => {
      disposed = true;
    };
  }, [tab]);
  useEffect(() => {
    let disposed = false;
    const stops: (() => void)[] = [];
    const keep = (stop: () => void) => {
      if (disposed) stop();
      else stops.push(stop);
    };
    listen<CollectionSeed>("capture_completed", (event) => {
      setError("");
      if (event.payload.alreadyKnown) {
        setSkippedCapture(event.payload);
        return;
      }
      dispatchCollection({ type: "receive", seed: event.payload });
    })
      .then(keep)
      .catch((error) => setError(message(error)));
    listen<unknown>("capture_failed", (event) =>
      setError(message(event.payload)),
    )
      .then(keep)
      .catch((error) => setError(message(error)));
    const receiveTrayAction = async () => {
      try {
        const action = await call("tray_action_get");
        if (disposed || !action) return;
        setError("");
        setNotice("");
        setEpisodePanel(action === "import" ? "import" : null);
        setStartDictation(false);
        setPracticeEntry(undefined);
        setPreview(undefined);
        setTargetEntry(undefined);
        setOpenSource(undefined);
        setAutoReview(false);
        if (action === "collect") {
          setTab("library");
          dispatchCollection({
            type: "open",
            seed: { text: "", kind: "word", context: "" },
          });
        } else {
          setTab(action === "import" ? "episodes" : action);
        }
      } catch (error) {
        if (!disposed) setError(message(error));
      }
    };
    listen("tray_action", receiveTrayAction)
      .then((stop) => {
        keep(stop);
        if (!disposed) void receiveTrayAction();
      })
      .catch((error) => setError(message(error)));
    return () => {
      disposed = true;
      stops.forEach((stop) => stop());
    };
  }, []);
  useEffect(() => {
    let disposed = false;
    let stop: (() => void) | undefined;
    let infoTimer: ReturnType<typeof setTimeout> | undefined;
    let hintTimer: ReturnType<typeof setTimeout> | undefined;
    const resume = () => {
      if (!document.hidden)
        refresh().catch((error) => setError(message(error)));
    };
    listen<TaskUpdate>("task_updated", ({ payload: task }) => {
      if (disposed) return;
      if (task.kind === "selection" && task.error?.code === "empty_selection") {
        if (document.hasFocus()) {
          setSelectionHint(true);
          clearTimeout(hintTimer);
          hintTimer = setTimeout(() => setSelectionHint(false), 2000);
        }
        return;
      }
      taskBuffer.current?.set(task.id, task);
      setTasks((current) => applyTaskUpdate(current, task));
      window.dispatchEvent(
        new CustomEvent("svl_task_updated", { detail: task }),
      );
      if (
        terminal(task) &&
        task.visibleInList &&
        ["import", "sync", "explanation_batch"].includes(
          task.kind,
        )
      ) {
        if (task.state === "succeeded" || task.state === "failed")
          setTaskNotice(task);
        if (task.kind === "import" || task.kind === "sync")
          setRefreshKey((n) => n + 1);
      }
      if (terminal(task) && !infoTimer) {
        infoTimer = setTimeout(() => {
          infoTimer = undefined;
          call("app_info")
            .then((value) => {
              if (!disposed) setInfo(value);
            })
            .catch(() => {});
        }, 300);
      }
    })
      .then((unlisten) => {
        if (disposed) unlisten();
        else stop = unlisten;
      })
      .catch((error) => {
        if (!disposed) setError(message(error));
      })
      .finally(() => {
        if (!disposed) resume();
      });
    window.addEventListener("focus", resume);
    document.addEventListener("visibilitychange", resume);
    return () => {
      disposed = true;
      stop?.();
      clearTimeout(infoTimer);
      clearTimeout(hintTimer);
      taskBuffer.current = null;
      window.removeEventListener("focus", resume);
      document.removeEventListener("visibilitychange", resume);
    };
  }, [refresh]);
  useEffect(() => {
    if (document.hidden || !tasks.some((task) => !terminal(task))) return;
    const timer = setTimeout(() => {
      if (!document.hidden) refresh().catch(() => {});
    }, 10_000);
    return () => clearTimeout(timer);
  }, [tasks, refresh]);
  const active = tasks.filter((task) => !terminal(task));
  const report = (error: unknown) => setError(message(error));
  useEffect(() => {
    const stop = listen("watch_collected", () => {
      setRefreshKey((value) => value + 1);
      refresh().catch(() => {});
    });
    return () => {
      void stop.then((unlisten) => unlisten());
    };
  }, [refresh]);
  const saved = (receipt: string, entryId: string) => {
    setSeed(null);
    setNotice(receipt);
    setSavedId(entryId);
    setRefreshKey((value) => value + 1);
    refresh().catch(report);
  };
  return (
    <div
      className={`app-shell${collapsed ? " nav-mini" : ""}${(tab === "watch" || preview) && watchFullscreen ? " watch-fullscreen" : ""}`}
    >
      <WorkspaceNavigation
        current={tab}
        onSelect={(next) => {
          setPreview(undefined);
          if (tab === next && !practiceEntry) return;
          setOpenSource(undefined);
          setTargetEntry(undefined);
          setPracticeEntry(undefined);
          setAutoReview(false);
          setStartDictation(false);
          setTab(next);
          if (next === "tasks") setTaskNotice(undefined);
          setEpisodePanel(null);
          setPracticePanel(null);
          setError("");
          setNotice("");
        }}
        activeTasks={active.length}
        due={counts?.due ?? 0}
        failed={Math.max(
          tasks.filter((t) => t.state === "failed").length,
          taskNotice?.state === "failed" ? 1 : 0,
        )}
        collapsed={collapsed}
        onCollapse={() => {
          localStorage.setItem("svl:collapsed", collapsed ? "0" : "1");
          setCollapsed(!collapsed);
        }}
        onHelp={() => setHelp(true)}
        network={
          !settings
            ? "正在读取设置"
            : settings.offlineMode
              ? "手动离线"
              : info?.networkUnavailable
                ? "联网失败，离线使用"
                : "在线模式"
        }
        offline={!!(settings?.offlineMode || info?.networkUnavailable)}
        version={info?.version}
      />
      {help && (
        <Modal label="快捷键说明" busy={false} onClose={() => setHelp(false)}>
          <div className="toolbar">
            <h2>快捷键说明</h2>
            <button onClick={() => setHelp(false)}>关闭</button>
          </div>
          <dl className="shortcut-list">
            {[
              ...shortcutsFor(settings),
              ["播放或暂停", "空格"],
              ["前后定位", "← / →"],
              ["下一集 / 上一集", "N / B"],
              ["切换全屏（视频画面）", "Enter / F11"],
              ["退出全屏或弹窗", "Esc"],
              ["提交或下一题", "Ctrl + Enter"],
              ["复习提示 / 重听", "Alt + H / Alt + R"],
            ].map(([label, key]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>
                  <kbd>{key || "未启用"}</kbd>
                </dd>
              </div>
            ))}
          </dl>
          <small>
            全局快捷键可在本地设置中修改。播放快捷键请在视频画面使用。
          </small>
        </Modal>
      )}
      {preview && (
        <main className="workspace workspace-watch">
          <WatchView
            preview={preview}
            onReturn={() => setPreview(undefined)}
            settings={settings}
            settingsSaving={false}
            savePreferences={async () => false}
            collect={setSeed}
            collectionOpen={help}
            onFullscreenChange={setWatchFullscreen}
          />
        </main>
      )}
      <main
        style={preview ? { display: "none" } : undefined}
        key={tab}
        className={`workspace workspace-${tab}`}
      >
        <header className="workspace-header">
          <h1>{workspaceLabels[tab]}</h1>
          {(tab === "episodes" || tab === "practice") && (
            <div className="actions">
              {tab === "practice" && (
                <button
                  className="secondary"
                  aria-expanded={practicePanel === "import"}
                  aria-controls="practice-panel"
                  onClick={() =>
                    setPracticePanel((current) =>
                      current === "import" ? null : "import",
                    )
                  }
                >
                  导入阅读或课程
                </button>
              )}
              {tab === "episodes" && (
                <button
                  className="secondary"
                  aria-expanded={episodePanel === "import"}
                  aria-controls="episode-import"
                  onClick={() =>
                    setEpisodePanel((current) =>
                      current === "import" ? null : "import",
                    )
                  }
                >
                  导入剧集
                </button>
              )}
            </div>
          )}
        </header>
        {selectionHint && <span className="selection-hint" role="status">请先选中文字</span>}
        {error && (
          <div className="error banner" role="alert">
            {error}
            <button className="text-button" onClick={() => setError("")}>
              关闭
            </button>
          </div>
        )}
        {taskNotice && tab !== "watch" && tab !== "tasks" && !preview && (
          <div
            className={
              (taskNotice.state === "failed" ? "error" : "notice") + " banner"
            }
            role="status"
          >
            {
              (
                {
                  import: "剧集导入",
                  sync: "资料同步",
                  explanation_batch: "预习资料准备",
                } as Record<string, string>
              )[taskNotice.kind]
            }
            {taskNotice.state === "failed"
              ? "失败，" + (taskNotice.error?.message ?? taskNotice.message)
              : "已完成"}
            <button
              onClick={() => {
                setTaskNotice(undefined);
                setTab("tasks");
              }}
            >
              查看任务
            </button>
            <button onClick={() => setTaskNotice(undefined)}>关闭</button>
          </div>
        )}
        {notice && (
          <div className="notice banner" role="status">
            {notice}
            {savedId && (
              <button
                onClick={() => {
                  openLibrary(savedId);
                  setNotice("");
                }}
              >
                查看词条
              </button>
            )}
            <button className="text-button" onClick={() => setNotice("")}>
              关闭
            </button>
          </div>
        )}
        {!!info?.dictionaryWarnings?.length && (
          <div className="notice banner" role="status">
            <span>{info.dictionaryWarnings.join(" ")}</span>
          </div>
        )}
        {skippedCapture && (
          <div className="notice banner" role="status">
            <span>已跳过已掌握内容：{skippedCapture.text.slice(0, 80)}</span>
            <button
              onClick={() => {
                setSeed(skippedCapture);
                setSkippedCapture(null);
              }}
            >
              仍要查看
            </button>
            <button
              className="text-button"
              onClick={() => setSkippedCapture(null)}
            >
              关闭
            </button>
          </div>
        )}
        {pendingSeed && !seed && (
          <div className="notice banner">
            <span>
              有 {collection.pending.length} 条采集结果待确认：
              {pendingSeed.text.slice(0, 80)}
            </span>
            <button
              onClick={() => {
                dispatchCollection({ type: "next" });
              }}
            >
              打开确认
            </button>
            <button onClick={() => dispatchCollection({ type: "discard" })}>
              放弃这一条
            </button>
          </div>
        )}
        {tab === "home" && info && (
          <HomeView
            counts={counts}
            refreshKey={refreshKey}
            active={active.length}
            failed={tasks.filter((t) => t.state === "failed").length}
            go={(next) => {
              setAutoReview(next === "reviews" || next === "leech");
              setTab(next);
            }}
            entry={openLibrary}
            watch={watchSource}
            episode={openEpisode}
            practice={(id) => practiceEpisode(id, true)}
            lookup={() => void call("translation_open").catch(report)}
            add={() => setSeed({ text: "", kind: "word", context: "" })}
          />
        )}
        {tab === "library" && (
          <LibraryView
            info={info}
            refreshKey={refreshKey}
            collect={setSeed}
            report={report}
            position={libraryPosition}
            onChanged={() => {
              setTargetEntry(undefined);
              setSavedId("");
              setRefreshKey((n) => n + 1);
              refresh().catch(report);
            }}
            targetId={targetEntry}
            onReplay={setPreview}
            onPractice={(id) => {
              setPracticeEntry(id);
              setTab("reviews");
            }}
            actions={
              <>
                <button
                  className="with-icon"
                  onClick={() => call("capture_ocr").catch(report)}
                >
                  <UiIcon name="capture" /> 截图收录
                </button>
                <button
                  className="primary with-icon"
                  onClick={() =>
                    setSeed({ text: "", kind: "word", context: "" })
                  }
                >
                  <UiIcon name="add" /> 收录词条
                </button>
              </>
            }
          />
        )}
        {tab === "watch" && (
          <WatchView
            openSource={openSource}
            settings={settings}
            settingsSaving={settingsSaving}
            savePreferences={(fields) =>
              persistSettings(() => call("watch_settings_update", fields))
            }
            collect={setSeed}
            collectionOpen={!!seed || help}
            onFullscreenChange={setWatchFullscreen}
          />
        )}
        {tab === "episodes" && (
          <EpisodesView
            imports={active.filter((task) => task.kind === "import")}
            onTasks={() => setTab("tasks")}
            sourceCount={info?.sourceCount ?? 0}
            preparing={active.some((task) => task.kind === "explanation_batch")}
            refreshKey={refreshKey}
            collect={setSeed}
            report={report}
            notify={setNotice}
            panel={episodePanel}
            onPanelChange={setEpisodePanel}
            position={episodePosition}
          />
        )}
        {(tab === "reviews" || tab === "leech") && (
          <ReviewView
            key={tab + info?.dataDirectory + practiceEntry}
            autoStart={autoReview || !!practiceEntry}
            entryId={tab === "reviews" ? practiceEntry : undefined}
            onEntry={openLibrary}
            onReplay={setPreview}
            workspace={info?.dataDirectory ?? ""}
            onLeech={tab === "reviews" ? () => setTab("leech") : undefined}
            onChanged={() => setRefreshKey((k) => k + 1)}
            special={tab === "leech"}
            refreshKey={refreshKey}
            onCollect={() => setSeed({ text: "", kind: "word", context: "" })}
          />
        )}
        {tab === "assessment" && <AssessmentView />}
        {tab === "practice" && info && (
          <PracticeView
            initialDictation={startDictation}
            dataDirectory={info.dataDirectory}
            collect={setSeed}
            review={() => setTab("library")}
            panel={practicePanel}
            onPanelChange={setPracticePanel}
          />
        )}
        {tab === "practice" && !info && !error && (
          <p className="muted" role="status">
            正在读取学习资料…
          </p>
        )}
        {tab === "sync" && (
          <SyncView
            onChanged={() => {
              setRefreshKey((k) => k + 1);
              refresh().catch(report);
            }}
          />
        )}
        {tab === "tasks" && (
          <TasksView
            onChanged={() => {
              setTaskNotice(undefined);
              refresh().catch(report);
            }}
            tasks={tasks}
            refreshKey={refreshKey}
            sourceCount={info?.sourceCount ?? 0}
            openEpisode={openEpisode}
            actions={{
              watch: (sourceId) => watchSource({ sourceId }),
              practice: practiceEpisode,
              recover: (kind) => {
                if (kind === "import") {
                  setEpisodePanel("import");
                  setTab("episodes");
                } else setTab("sync");
              },
            }}
            cancel={(id) =>
              call("task_cancel", { taskId: id }).then(refresh).catch(report)
            }
          />
        )}
        {tab === "settings" && !settings && !error && (
          <p className="muted" role="status">
            正在读取设置…
          </p>
        )}
        {tab === "settings" && settingsDraft && (
          <section className="settings-panel">
            <input
              type="search"
              aria-label="搜索设置"
              placeholder="搜索设置，例如 字幕、快捷键、发音"
              value={settingsQuery}
              onChange={(e) => setSettingsQuery(e.target.value)}
            />
            {noSettings && (
              <p className="muted">没有匹配的设置，请换个关键词或清空搜索。</p>
            )}
            <fieldset
              ref={settingsFields}
              className="settings-fields"
              disabled={settingsSaving}
            >
              <details className="settings-group" open>
                <summary>常规与外观</summary>
                <Appearance />
                <StartupSettings />
                <label>
                  点击关闭按钮时
                  <select
                    value={settingsDraft.closeToTray ? "tray" : "exit"}
                    onChange={(event) =>
                      editSettings({
                        closeToTray: event.target.value === "tray",
                      })
                    }
                  >
                    <option value="exit">完全退出程序</option>
                    <option value="tray">常驻托盘，保留取词快捷键</option>
                  </select>
                </label>
                <p className="muted">
                  保存设置后生效。完全退出会停止后台任务并释放快捷键；托盘菜单始终可以完全退出。
                </p>
              </details>
              <details className="settings-group">
                <summary>快捷键与取词</summary>
                <p className="muted">
                  在原应用选择文字后按快捷键，本次文字将在收录窗口中确认。选择常驻托盘时，关闭主窗口后快捷键仍可使用。
                </p>
                <label>
                  划词快捷键
                  <input
                    value={settingsDraft.selectionShortcut}
                    onChange={(event) =>
                      editSettings({
                        selectionShortcut: event.target.value,
                      })
                    }
                  />
                </label>
                <p className={native?.error ? "error" : "muted"}>
                  {native?.error ??
                    (native?.selectionRegistered
                      ? "划词快捷键已注册"
                      : "划词快捷键未启用")}
                  。留空可禁用快捷键。
                </p>
                <label>
                  截图快捷键
                  <input
                    value={settingsDraft.ocrShortcut}
                    onChange={(event) =>
                      editSettings({
                        ocrShortcut: event.target.value,
                      })
                    }
                  />
                </label>
                <p className="muted">
                  {native?.ocrRegistered
                    ? "截图快捷键已注册"
                    : "截图快捷键未启用"}
                  。识别在本机执行；拖选区域后进入收录确认。
                </p>
                <label>
                  输入翻译 / 收录快捷键
                  <input
                    value={settingsDraft.inputShortcut}
                    onChange={(event) =>
                      editSettings({
                        inputShortcut: event.target.value,
                      })
                    }
                  />
                </label>
                <p className="muted">
                  {native?.inputRegistered
                    ? "输入快捷键已注册"
                    : "输入快捷键未启用"}
                  。打开输入窗口后，可查询释义、朗读并按需收录；留空可禁用。
                </p>
                <ReplacementSettings
                  settings={settingsDraft}
                  native={native}
                  onChange={editSettings}
                />
                <button
                  className="secondary"
                  onClick={() =>
                    editSettings({
                      selectionShortcut: "Alt+C",
                      ocrShortcut: "Alt+E",
                      inputShortcut: "Alt+D",
                    })
                  }
                >
                  使用 Pot 快捷键
                </button>
                <p className="muted">
                  划词 Alt+C、截图 Alt+E、输入 Alt+D。采用后点“保存设置”；
                  切换前先退出 Pot，释放相同快捷键。
                </p>
              </details>
              <details className="settings-group">
                <summary>视频与字幕</summary>
                <label className="check-label">
                  <input
                    type="checkbox"
                    checked={settingsDraft.watchAutoCollect}
                    onChange={(e) =>
                      editSettings({ watchAutoCollect: e.target.checked })
                    }
                  />
                  暂停时自动收录有译文的对白
                </label>
                <label>
                  自动收录等待秒数
                  <input
                    type="number"
                    min="1"
                    value={settingsDraft.watchCollectDelaySeconds || ""}
                    disabled={!settingsDraft.watchAutoCollect}
                    onChange={(e) =>
                      editSettings({
                        watchCollectDelaySeconds: Number(e.target.value),
                      })
                    }
                  />
                </label>
                <SubtitleServiceSettings />
              </details>
              <details className="settings-group">
                <summary>发音与音频</summary>
                <label>
                  Windows 英语声音
                  <select
                    value={settingsDraft.systemVoice}
                    onChange={(event) =>
                      editSettings({
                        systemVoice: event.target.value,
                      })
                    }
                  >
                    <option value="">使用可用的本地英语声音</option>
                    {voices.map((voice) => (
                      <option key={voice.id} value={voice.id}>
                        {voice.name}
                      </option>
                    ))}
                  </select>
                </label>
                {!voices.length && (
                  <p className="muted">
                    未发现可用的系统英语声音。已有原声仍可播放。
                  </p>
                )}
              </details>
              <details className="settings-group">
                <summary>学习与复习</summary>
                <label>
                  每轮练习上限
                  <select
                    defaultValue={localStorage.getItem("svl:roundSize") ?? "30"}
                    onChange={(e) =>
                      localStorage.setItem("svl:roundSize", e.target.value)
                    }
                  >
                    {[5, 10, 20, 30].map((n) => (
                      <option value={n} key={n}>
                        {n} 题
                      </option>
                    ))}
                  </select>
                </label>
                <small>下次新开一轮时生效，未完成的练习保留原有进度。</small>
              </details>
              <details className="settings-group">
                <summary>本地模型与网络</summary>
                <p className="muted">
                  解释通过本机服务执行；服务不可用时仍可收录原文和浏览已有资料。
                </p>
                <label>
                  服务地址
                  <input
                    value={settingsDraft.modelUrl}
                    onChange={(event) =>
                      editSettings({ modelUrl: event.target.value })
                    }
                  />
                </label>
                <label>
                  模型标识
                  <input
                    value={settingsDraft.modelName}
                    onChange={(event) =>
                      editSettings({ modelName: event.target.value })
                    }
                  />
                </label>
                <label>
                  模型并发请求数
                  <input
                    type="number"
                    min={1}
                    max={16}
                    step={1}
                    value={settingsDraft.modelConcurrency}
                    onChange={(event) =>
                      editSettings({
                        modelConcurrency: Number(event.target.value),
                      })
                    }
                  />
                </label>
                <p className="muted">
                  1 表示串行，最多可设为
                  16。保存后应用新上限，已开始的请求会继续完成；实际速度取决于模型服务的并行能力。
                </p>
                <label>
                  每次请求最多词条或句子数
                  <input
                    type="number"
                    min={1}
                    max={64}
                    step={1}
                    value={settingsDraft.modelBatchSize}
                    onChange={(event) =>
                      editSettings({
                        modelBatchSize: Number(event.target.value),
                      })
                    }
                  />
                </label>
                <p className="muted">
                  默认 8，可设为
                  1～64。只合并同一句对白中的待解释词，不足时按实际数量请求； 1
                  表示逐词处理。保存后调整待执行请求，正在执行的请求继续完成。
                </p>

                <label className="check-label">
                  <input
                    type="checkbox"
                    checked={settingsDraft.offlineMode}
                    onChange={(event) =>
                      editSettings({
                        offlineMode: event.target.checked,
                      })
                    }
                  />
                  手动离线，禁止外网请求；本机模型仍可使用
                </label>
                <p className="muted">
                  默认允许在线查询和同步，由你主动发起。联网失败时继续使用本地词库、原声和测验，可随时重试；重试成功后恢复在线状态。
                </p>
              </details>
              <details className="settings-group">
                <summary>数据与同步</summary>
                <label>
                  英语练习站点地址
                  <input
                    value={settingsDraft.siteUrl}
                    onChange={(event) =>
                      editSettings({ siteUrl: event.target.value })
                    }
                  />
                </label>
                <p>数据位置</p>
                <p className="directory">{info?.dataDirectory}</p>
                <p className="muted">原声独立保存在资料目录中。</p>
              </details>
              <KnownTargetsManager
                refreshKey={refreshKey}
                onChanged={() => setRefreshKey((value) => value + 1)}
              />
            </fieldset>
            {!!collisions.length && (
              <div className="error banner" role="alert">
                {collisions.join("，")}，请修改后保存。
              </div>
            )}
            {settingsDirty && (
              <div className="settings-save">
                <p className="muted" role="status">
                  有未保存的设置，保存后生效。
                </p>
                <button
                  disabled={settingsSaving}
                  onClick={() => setSettingsEdits({})}
                >
                  放弃修改
                </button>
                <button
                  className="primary"
                  disabled={settingsSaving || !!collisions.length}
                  onClick={() =>
                    persistSettings(() =>
                      call("settings_update", { settings: settingsDraft }),
                    )
                      .then((saved) => {
                        if (!saved) return;
                        setSettingsEdits({});
                        setNotice("本地设置已保存。");
                        call("native_status").then(setNative).catch(report);
                      })
                      .catch(report)
                  }
                >
                  {settingsSaving ? "正在保存…" : "保存设置"}
                </button>
              </div>
            )}
          </section>
        )}
      </main>
      {seed && (
        <CollectionModal
          seed={seed}
          onClose={() => setSeed(null)}
          onSaved={saved}
          onMarked={() => {
            setSeed(null);
            setNotice("已标记我已掌握，后续候选与采集确认默认跳过。");
            setRefreshKey((value) => value + 1);
          }}
        />
      )}
    </div>
  );
}
