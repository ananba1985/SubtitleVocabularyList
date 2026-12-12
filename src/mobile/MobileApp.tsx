import { Appearance } from "../components/Appearance";
import { UiIcon } from "../components/UiIcon";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useReducer,
  useRef,
  useState,
} from "react";
import { listen } from "@tauri-apps/api/event";
import { call, message, terminal, uid } from "../api";
import type { CommandResult } from "../commands";
import type { AppInfo, CollectionSeed, Settings, TaskSnapshot } from "../types";
import { collectionQueue } from "../collectionQueue";
import { CollectionModal } from "../components/CollectionModal";
import { LibraryView } from "../components/LibraryView";
import { TasksView } from "../components/TasksView";
import { RuntimeFeatures } from "../runtimeFeatures";
import { MobileAccount } from "./MobileAccount";
import { ReviewView } from "../components/ReviewView";
import { MobileSpeechSettings } from "./MobileSpeechSettings";
import { MobileWatch } from "./MobileWatch";
import { useAutomaticSync } from "./useAutomaticSync";
import { useMobileInputs } from "./useMobileInputs";
import { MobileOcrModal } from "./MobileOcrModal";
import { MobileServiceSettings } from "./MobileServiceSettings";
import { PracticeView, type PracticePanel } from "../components/PracticeView";
import { EpisodesView, type EpisodePanel } from "../components/EpisodesView";
import { AssessmentView } from "../components/AssessmentView";
import type { AssessmentPreparationContext } from "../components/AssessmentBankManager";
import { initialEpisodePosition } from "../episodes/useEpisodePreview";
import { SubtitleServiceSettings } from "../components/OnlineSubtitlePanel";
import "./mobile.css";

export default function MobileApp() {
  const [page, setPage] = useState<
    "library" | "watch" | "reviews" | "learning" | "account"
  >("library");
  const [learning, setLearning] = useState("practice");
  const [practicePanel, setPracticePanel] = useState<PracticePanel>(null);
  const [episodePanel, setEpisodePanel] = useState<EpisodePanel>("sources");
  const episodePosition = useRef(initialEpisodePosition);
  const [assessmentPreparation, setAssessmentPreparation] =
    useState<AssessmentPreparationContext | null>(null);
  const [accountTasksOpen, setAccountTasksOpen] = useState(false);
  const accountTasks = useRef<HTMLDetailsElement>(null);
  const [special, setSpecial] = useState(false);
  const [info, setInfo] = useState<AppInfo | null>(null);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [capabilities, setCapabilities] =
    useState<CommandResult<"app_capabilities"> | null>(null);
  const [tasks, setTasks] = useState<TaskSnapshot[]>([]);
  const activeTasks = tasks.filter((task) => !terminal(task)).length;
  const [targetId, setTargetId] = useState<string>();
  const [practiceId, setPracticeId] = useState<string>();
  const [savedId, setSavedId] = useState("");
  const [pending, setPending] = useState(0);
  const [savedNotice, setSavedNotice] = useState("");
  const [refreshKey, setRefreshKey] = useState(0);
  useEffect(() => {
    if (!savedNotice) return;
    const timer = setTimeout(() => setSavedNotice(""), 6000);
    return () => clearTimeout(timer);
  }, [savedNotice]);
  useEffect(() => {
    if (!capabilities?.synchronization) return;
    let active = true;
    void Promise.all([call("sync_status"), call("assessment_sync_status")])
      .then(([sync, tests]) => {
        if (active) setPending(sync.pending + tests.pending);
      })
      .catch(() => {
        if (active) setPending(0);
      });
    return () => {
      active = false;
    };
  }, [capabilities?.synchronization, refreshKey]);
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    let maxHeight = viewport.height;
    const update = () => {
      maxHeight = Math.max(viewport.height, maxHeight);
      const field = document.activeElement;
      const typing =
        field instanceof HTMLTextAreaElement ||
        field instanceof HTMLInputElement;
      const keyboard = typing && maxHeight - viewport.height > 100;
      document.documentElement.classList.toggle("mobile-typing", keyboard);
      document.documentElement.style.setProperty(
        "--visible-height",
        viewport.height + "px",
      );
      if (keyboard) field.scrollIntoView({ block: "nearest" });
    };
    viewport.addEventListener("resize", update);
    document.addEventListener("focusin", update);
    document.addEventListener("focusout", update);
    return () => {
      viewport.removeEventListener("resize", update);
      document.removeEventListener("focusin", update);
      document.removeEventListener("focusout", update);
      document.documentElement.classList.remove("mobile-typing");
    };
  }, []);
  const [error, setError] = useState("");
  const [resources, setResources] =
    useState<CommandResult<"mobile_resources_get"> | null>(null);
  const [queue, dispatch] = useReducer(collectionQueue, {
    current: null,
    pending: [],
  });
  const inputs = useMobileInputs(queue, dispatch, !!info);
  const draftChanged = useCallback(
    (seed: CollectionSeed) => dispatch({ type: "replace", seed }),
    [],
  );
  const [openRequest, setOpenRequest] = useState<{
    uri: string;
    nonce: string;
  }>();
  useLayoutEffect(() => {
    window.scrollTo(0, 0);
  }, [page]);
  useLayoutEffect(() => {
    if (page === "account" && accountTasksOpen)
      accountTasks.current?.querySelector("summary")?.focus();
  }, [page, accountTasksOpen]);
  const refresh = useCallback(async () => {
    await call("app_ready");
    const [nextInfo, nextSettings, nextCapabilities, nextTasks] =
      await Promise.all([
        call("app_info"),
        call("settings_get"),
        call("app_capabilities"),
        call("tasks_list"),
      ]);
    setInfo(nextInfo);
    setResources(await call("mobile_resources_get"));
    setSettings(nextSettings);
    setCapabilities(nextCapabilities);
    setTasks(nextTasks);
  }, []);
  useEffect(() => {
    refresh().catch((e) => setError(message(e)));
  }, [refresh]);
  const changed = useCallback(() => {
    setRefreshKey((value) => value + 1);
    refresh().catch((e) => setError(message(e)));
  }, [refresh]);
  const automaticSync = useAutomaticSync(!!info, changed);
  useEffect(() => {
    let disposed = false;
    const stop = listen<TaskSnapshot>("task_updated", ({ payload }) => {
      if (disposed) return;
      refresh().catch((e) => setError(message(e)));
      if (terminal(payload)) setRefreshKey((value) => value + 1);
    });
    const receive = listen<CollectionSeed>(
      "capture_completed",
      ({ payload }) => {
        if (!disposed)
          dispatch({ type: "receive", seed: { ...payload, draftId: uid() } });
      },
    );
    return () => {
      disposed = true;
      stop.then((fn) => fn());
      receive.then((fn) => fn());
    };
  }, [refresh]);
  function openEntry(id: string) {
    setTargetId(id);
    setPage("library");
    setSavedNotice("");
  }
  const collect = (seed: CollectionSeed) =>
    dispatch({
      type: "open",
      seed: { ...seed, draftId: seed.draftId ?? uid() },
    });
  async function pickImage() {
    try {
      const image = await call("mobile_image_pick");
      collect({ text: "", context: "", kind: "word", image });
    } catch (e) {
      setError(message(e));
    }
  }
  async function openSharedVideo(uri: string) {
    try {
      await call("mobile_shared_video", { uri });
      dispatch({ type: "close" });
      setOpenRequest({ uri, nonce: uid() });
      setPage("watch");
    } catch (e) {
      setError(message(e));
    }
  }
  async function setOffline(offlineMode: boolean) {
    if (!settings) return;
    try {
      setSettings(
        await call("settings_update", {
          settings: { ...settings, offlineMode },
        }),
      );
      setRefreshKey((value) => value + 1);
      if (!offlineMode) automaticSync.request();
    } catch (e) {
      setError(message(e));
    }
  }
  return (
    <RuntimeFeatures.Provider
      value={{
        mobile: true,
        systemSpeech: capabilities?.systemSpeech ?? false,
        knownTargetPreferences: capabilities?.knownTargetPreferences ?? false,
      }}
    >
      <div className="mobile-app">
        <header className="mobile-header">
          <div>
            <span className="eyebrow">SubtitleVocabularyList</span>
            <h1>
              {page === "library"
                ? "我的单词本"
                : page === "watch"
                  ? "边看边学"
                  : page === "reviews"
                    ? "复习"
                    : page === "learning"
                      ? "学习"
                      : "我的"}
            </h1>
          </div>
          <div className="actions">
            <button
              className="with-icon"
              disabled={!inputs.loaded}
              onClick={pickImage}
            >
              <UiIcon name="capture" /> 图片 OCR
            </button>
            <button
              className="with-icon"
              disabled={!inputs.loaded}
              onClick={() => collect({ text: "", context: "", kind: "word" })}
            >
              <UiIcon name="add" /> 收录
            </button>
          </div>
        </header>
        <main>
          {error && (
            <div className="error banner" role="alert">
              {error}
              <button
                onClick={() => {
                  setError("");
                  refresh().catch((e) => setError(message(e)));
                }}
              >
                重试
              </button>
            </div>
          )}
          {page !== "account" &&
            page !== "watch" &&
            (!!pending ||
              settings?.offlineMode ||
              info?.networkUnavailable) && (
              <button
                className="mobile-sync-state"
                onClick={() => setPage("account")}
              >
                {settings?.offlineMode
                  ? "手动离线"
                  : info?.networkUnavailable
                    ? "离线使用"
                    : "同步"}
                {pending ? " · " + pending + " 项待同步" : ""} ›
              </button>
            )}
          {savedNotice && (
            <div className="notice banner" role="status">
              {savedNotice}
              <button onClick={() => openEntry(savedId)}>查看词条</button>
              <button onClick={() => setSavedNotice("")}>关闭</button>
            </div>
          )}
          {inputs.error && (
            <p className="error" role="alert">
              {inputs.error}
            </p>
          )}
          {!info && !error && <p role="status">正在打开手机本地词库…</p>}
          {page === "library" && info && (
            <LibraryView
              compact
              targetId={targetId}
              onPractice={(id) => {
                setPracticeId(id);
                setSpecial(false);
                setPage("reviews");
              }}
              info={info}
              refreshKey={refreshKey}
              collect={collect}
              onChanged={() => {
                changed();
                automaticSync.request();
              }}
              report={(e) => setError(message(e))}
            />
          )}
          {page === "watch" && info && settings && (
            <MobileWatch
              collect={collect}
              covered={!!queue.current}
              settings={settings}
              saved={setSettings}
              openRequest={openRequest}
            />
          )}
          {page === "reviews" && info && (
            <>
              <div className="toolbar" aria-label="复习方式">
                <button
                  aria-pressed={!special && !practiceId}
                  onClick={() => {
                    setPracticeId(undefined);
                    setSpecial(false);
                  }}
                >
                  计划复习
                </button>
                <button
                  aria-pressed={special}
                  onClick={() => {
                    setPracticeId(undefined);
                    setSpecial(true);
                  }}
                >
                  易忘词专项
                </button>
              </div>
              <ReviewView
                workspace={info.dataDirectory}
                onLeech={!special ? () => setSpecial(true) : undefined}
                entryId={special ? undefined : practiceId}
                key={String(special) + practiceId}
                autoStart={!!practiceId && !special}
                onEntry={openEntry}
                special={special}
                refreshKey={refreshKey}
                onCollect={() =>
                  collect({ text: "", kind: "word", context: "" })
                }
                onChanged={() => {
                  changed();
                  automaticSync.request();
                }}
              />
            </>
          )}
          {page === "learning" && info && (
            <section className="mobile-learning-hub">
              <label>
                学习功能
                <select
                  aria-label="学习功能"
                  value={learning}
                  onChange={(e) => setLearning(e.target.value)}
                >
                  <option value="practice">听读与逐句输入</option>
                  <option value="preview">按词预习</option>
                  <option value="assessment">高频水平测试</option>
                </select>
              </label>
              {learning === "practice" && (
                <>
                  <button onClick={() => setPracticePanel("import")}>
                    导入阅读或课程
                  </button>
                  <PracticeView
                    dataDirectory={info.dataDirectory}
                    collect={collect}
                    review={() => setPage("reviews")}
                    panel={practicePanel}
                    onPanelChange={setPracticePanel}
                  />
                </>
              )}
              {learning === "preview" && (
                <EpisodesView
                  sourceCount={info.sourceCount}
                  refreshKey={refreshKey}
                  collect={collect}
                  report={(e) => setError(message(e))}
                  notify={setError}
                  panel={episodePanel}
                  onPanelChange={setEpisodePanel}
                  position={episodePosition}
                />
              )}
              {learning === "assessment" && (
                <AssessmentView
                  dataDirectory={info.dataDirectory}
                  tasks={tasks}
                  preparation={assessmentPreparation}
                  showTasks={(context) => {
                    setAssessmentPreparation(context);
                    setAccountTasksOpen(true);
                    setPage("account");
                  }}
                />
              )}
            </section>
          )}
          {page === "account" && (
            <>
              <details className="mobile-card mobile-account-options">
                <summary>外观设置</summary>
                <Appearance mobile />
              </details>
              <div className="mobile-account-toolbar">
                <label className="check-label">
                  <input
                    type="checkbox"
                    checked={settings?.offlineMode ?? false}
                    onChange={(e) => setOffline(e.target.checked)}
                  />
                  手动离线
                </label>
                <button
                  className="with-icon"
                  onClick={() => {
                    setAccountTasksOpen(true);
                    accountTasks.current?.querySelector("summary")?.focus();
                  }}
                >
                  <UiIcon name="tasks" /> 后台任务
                  {activeTasks ? `（${activeTasks} 个进行中）` : ""}
                </button>
              </div>
              {info && settings && capabilities?.synchronization && (
                <MobileAccount
                  settings={settings}
                  refreshKey={refreshKey}
                  changed={changed}
                  requestSync={automaticSync.request}
                  autoNotice={automaticSync.notice}
                />
              )}
              <details
                className="mobile-card mobile-account-options"
                ref={accountTasks}
                open={accountTasksOpen}
                onToggle={(event) =>
                  setAccountTasksOpen(event.currentTarget.open)
                }
              >
                <summary>任务记录</summary>
                {accountTasksOpen && (
                  <TasksView
                    tasks={tasks}
                    refreshKey={refreshKey}
                    sourceCount={info?.sourceCount ?? 0}
                    openEpisode={(sourceId) => {
                      episodePosition.current = {
                        ...initialEpisodePosition,
                        sourceId,
                      };
                      setEpisodePanel(null);
                      setLearning("preview");
                      setPage("learning");
                    }}
                    returnToPreparation={
                      assessmentPreparation
                        ? () => {
                            setLearning("assessment");
                            setPage("learning");
                          }
                        : undefined
                    }
                    cancel={(taskId) => {
                      call("task_cancel", { taskId })
                        .then(refresh)
                        .catch((e) => setError(message(e)));
                    }}
                  />
                )}
              </details>
              <details className="mobile-card mobile-account-options">
                <summary>本机资源</summary>
                <p>
                  {info?.entryCount ?? 0} 个词条 · v{info?.version ?? ""}
                </p>
                <p className="muted">
                  词库和学习记录保存在手机上，与桌面客户端独立运行。
                </p>
                {info && (
                  <p>
                    离线词库：
                    {!resources?.dictionariesReady ? "未就绪" : "已准备"} · 英语
                    OCR 资源：
                    {resources?.ocrReady ? "已准备" : "不可用，请检查离线资源"}
                  </p>
                )}
                {!!info?.dictionaryWarnings.length && (
                  <p className="notice">{info.dictionaryWarnings.join(" ")}</p>
                )}
              </details>
              {settings && capabilities?.systemSpeech && (
                <details className="mobile-card mobile-account-options">
                  <summary>离线英语声音</summary>
                  <MobileSpeechSettings
                    settings={settings}
                    saved={setSettings}
                  />
                </details>
              )}
              {settings && (
                <details className="mobile-card mobile-account-options">
                  <summary>在线服务</summary>
                  <MobileServiceSettings
                    settings={settings}
                    saved={setSettings}
                  />
                  <SubtitleServiceSettings />
                </details>
              )}
            </>
          )}
          {!queue.current && queue.pending.length > 0 && (
            <button onClick={() => dispatch({ type: "next" })}>
              继续确认待收录内容（{queue.pending.length}）
            </button>
          )}
        </main>
        <nav className="mobile-navigation" aria-label="主导航">
          <button
            aria-current={page === "library" ? "page" : undefined}
            onClick={() => {
              setTargetId(undefined);
              setPage("library");
            }}
          >
            <UiIcon name="library" /> 单词本
          </button>
          <button
            aria-current={page === "watch" ? "page" : undefined}
            onClick={() => setPage("watch")}
          >
            <UiIcon name="watch" /> 观看
          </button>
          <button
            aria-current={page === "reviews" ? "page" : undefined}
            onClick={() => {
              setPracticeId(undefined);
              setPage("reviews");
            }}
          >
            <UiIcon name="reviews" /> 复习
          </button>
          <button
            aria-current={page === "learning" ? "page" : undefined}
            onClick={() => setPage("learning")}
          >
            <UiIcon name="practice" /> 学习
          </button>
          <button
            aria-current={page === "account" ? "page" : undefined}
            onClick={() => {
              setAccountTasksOpen(false);
              setPage("account");
            }}
          >
            <UiIcon name="account" /> 我的
          </button>
        </nav>
        {queue.current &&
          (queue.current.image || queue.current.imageSource ? (
            <MobileOcrModal
              key={queue.current.draftId}
              seed={queue.current}
              changed={draftChanged}
              close={() => dispatch({ type: "close" })}
            />
          ) : queue.current.videoUri ? (
            <div className="modal-backdrop">
              <section
                className="modal"
                role="dialog"
                aria-modal="true"
                aria-label="打开分享视频"
              >
                <h2>打开分享视频</h2>
                <p>
                  系统分享的文件权限可能是临时的。以后无法重开时，请通过“打开本地视频”重新授权。
                </p>
                <footer>
                  <button onClick={() => dispatch({ type: "close" })}>
                    放弃
                  </button>
                  <button
                    onClick={() => openSharedVideo(queue.current!.videoUri!)}
                  >
                    在播放器打开
                  </button>
                </footer>
              </section>
            </div>
          ) : (
            <CollectionModal
              key={queue.current.draftId}
              seed={queue.current}
              onDraftChanged={draftChanged}
              onClose={() => dispatch({ type: "close" })}
              onMarked={() => dispatch({ type: "close" })}
              onSaved={(notice, id) => {
                setSavedId(id);
                setSavedNotice(notice);
                automaticSync.request();
                dispatch({ type: "close" });
                setRefreshKey((value) => value + 1);
                refresh().catch((e) => setError(message(e)));
              }}
            />
          ))}
      </div>
    </RuntimeFeatures.Provider>
  );
}
