import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { call, message, terminal } from "../api";
import { useAssessmentMutation } from "../assessmentApi";
import {
  assessmentScopeLabel,
  assessmentStateNames,
  assessmentTypeNames,
} from "../assessmentTypes";
import type {
  AssessmentConfig,
  AssessmentInventory,
  AssessmentPreview,
  AssessmentQuestionType,
  AssessmentSession,
  AssessmentSessionSummary,
  AssessmentSettings,
} from "../assessmentTypes";
import type { TaskSnapshot } from "../types";
import {
  AssessmentBankManager,
  type AssessmentPreparationContext,
} from "./AssessmentBankManager";
import { AssessmentQuestionPanel } from "./AssessmentQuestionPanel";
import { AssessmentReportPanel } from "./AssessmentReportPanel";
import { AssessmentHistory } from "./AssessmentHistory";

const quickDefaults: AssessmentConfig = {
  mode: "quick",
  content: "word",
  wordTopN: 3000,
  phraseTopN: 3000,
  questionCount: 10,
  questionTypes: ["recognition", "cloze"],
  bandSize: 1000,
  avoidRecentDays: 7,
  minimumSample: 10,
};

function isQuickPreset(config: AssessmentConfig) {
  const preset = { ...quickDefaults, questionCount: config.questionCount };
  return (
    [10, 20, 30].includes(config.questionCount) &&
    (Object.keys(preset) as (keyof AssessmentConfig)[]).every(
      (key) => JSON.stringify(config[key]) === JSON.stringify(preset[key]),
    )
  );
}

export function AssessmentView({
  dataDirectory,
  tasks,
  showTasks,
  preparation,
}: {
  dataDirectory: string;
  tasks: TaskSnapshot[];
  showTasks: (context: AssessmentPreparationContext) => void;
  preparation?: AssessmentPreparationContext | null;
}) {
  const [inventory, setInventory] = useState<AssessmentInventory | null>(null),
    [settings, setSettings] = useState<AssessmentSettings | null>(null);
  const [custom, setCustom] = useState(!!preparation);
  const [quick, setQuick] = useState(quickDefaults);
  const [customConfig, setConfig] = useState<AssessmentConfig | null>(null);
  const config = custom ? customConfig : quick;
  const [previewError, setPreviewError] = useState("");
  const [preview, setPreview] = useState<AssessmentPreview | null>(null),
    [session, setSession] = useState<AssessmentSession | null>(null);
  const [unfinished, setUnfinished] = useState<AssessmentSessionSummary[]>([]),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [previewBusy, setPreviewBusy] = useState(false),
    [bankOpen, setBankOpen] = useState(!!preparation);
  const [previewRefresh, setPreviewRefresh] = useState(0);
  const [reportId, setReportId] = useState<string | null>(null);
  const preparationButton = useRef<HTMLButtonElement>(null);
  const preparationHeading = useRef<HTMLHeadingElement>(null);
  const showPreparation = !!(
    bankOpen &&
    inventory &&
    config &&
    !session &&
    !reportId
  );
  useLayoutEffect(() => {
    if (showPreparation) preparationHeading.current?.focus();
  }, [showPreparation]);
  const mutate = useAssessmentMutation();
  const refresh = useCallback(async () => {
    const [catalog, sessions] = await Promise.all([
      call("assessment_catalog_get"),
      call("assessment_session_list", {
        unfinishedOnly: true,
        offset: 0,
        limit: 20,
      }),
    ]);
    setInventory(catalog);
    setUnfinished(sessions.items);
    setPreviewRefresh((v) => v + 1);
  }, []);
  useEffect(() => {
    let disposed = false;
    Promise.all([call("assessment_settings_get"), refresh()])
      .then(([saved]) => {
        if (!disposed) {
          setSettings(saved);
          if (saved.revision > 0 || preparation) setCustom(true);
          setConfig(
            saved.revision > 0 || preparation
              ? saved.config
              : { ...quickDefaults, mode: "specified" },
          );
        }
      })
      .catch((e) => {
        if (!disposed) setError(message(e));
      });
    return () => {
      disposed = true;
    };
  }, [refresh]);
  const completedBanks = tasks
    .filter((t) => t.kind === "assessment_bank" && terminal(t))
    .map((t) => `${t.id}:${t.updatedAt}`)
    .join(",");
  useEffect(() => {
    if (completedBanks) void refresh().catch((e) => setError(message(e)));
  }, [completedBanks, refresh]);
  useLayoutEffect(() => {
    setPreview(null);
    setPreviewError("");
    if (!settings || !config || !inventory?.indexReady || session || reportId)
      return;
    let disposed = false;
    setPreviewBusy(true);
    const timer = setTimeout(
      () => {
        call("assessment_preview", { config })
          .then((next) => {
            if (!disposed) setPreview(next);
          })
          .catch((e) => {
            if (!disposed) setPreviewError(message(e));
          })
          .finally(() => {
            if (!disposed) setPreviewBusy(false);
          });
      },
      custom ? 220 : 0,
    );
    return () => {
      disposed = true;
      clearTimeout(timer);
    };
  }, [
    config,
    custom,
    inventory?.indexReady,
    previewRefresh,
    session?.id,
    reportId,
    !!settings,
  ]);
  function change<K extends keyof AssessmentConfig>(
    key: K,
    value: AssessmentConfig[K],
  ) {
    setConfig((old) =>
      old ? { ...old, mode: "specified", [key]: value } : old,
    );
  }
  async function start() {
    if (!config || !preview?.canStart || busy || previewBusy) return;
    setBusy(true);
    setError("");
    try {
      setSession(
        await mutate("assessment_start", {
          config,
          expectedInventoryRevision: preview.inventoryRevision,
        }),
      );
    } catch (e) {
      setError(message(e));
      setPreviewRefresh((v) => v + 1);
    } finally {
      setBusy(false);
    }
  }
  async function resume(id: string) {
    setBusy(true);
    setError("");
    try {
      const current = await call("assessment_session_get", { sessionId: id });
      setSession(
        current.state === "paused"
          ? await mutate("assessment_session_transition", {
              sessionId: id,
              expectedRevision: current.revision,
              action: "resume",
              itemId: null,
              draftText: "",
              draftOption: null,
            })
          : current,
      );
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  async function save() {
    if (!settings || !config) return;
    setBusy(true);
    setError("");
    try {
      setSettings(
        await call("assessment_settings_update", {
          settings: { revision: settings.revision, config },
          operationId: crypto.randomUUID(),
        }),
      );
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  const terminalSession =
    session && ["completed", "ended_early"].includes(session.state)
      ? session
      : null;
  if (reportId || terminalSession)
    return (
      <AssessmentReportPanel
        key={reportId ?? terminalSession!.id}
        sessionId={reportId ?? terminalSession!.id}
        onExit={() => {
          setReportId(null);
          setSession(null);
          void refresh().catch((e) => setError(message(e)));
        }}
        onRetest={(original) => {
          if (isQuickPreset(original)) {
            setQuick(original);
            setCustom(false);
          } else {
            setConfig(original);
            setCustom(true);
          }
          setReportId(null);
          setSession(null);
          setPreviewRefresh((v) => v + 1);
        }}
      />
    );
  if (session)
    return (
      <div className="assessment-view">
        <AssessmentQuestionPanel
          key={session.id}
          session={session}
          onChanged={setSession}
          onExit={() => {
            setSession(null);
            void refresh().catch((e) => setError(message(e)));
          }}
        />
      </div>
    );
  if (!settings || !config || !inventory)
    return <p role="status">{error || "正在读取水平测试资料…"}</p>;
  const types = Object.keys(assessmentTypeNames) as AssessmentQuestionType[];
  const available = preview?.coverage.reduce(
    (total, group) => total + group.preparedTargets,
    0,
  );
  const gaps = types.flatMap((type) => {
    const missing = preview?.quotas.reduce(
      (total, q) => total + (q.questionType === type ? q.unfilled : 0),
      0,
    );
    return missing ? [assessmentTypeNames[type] + " " + missing + " 题"] : [];
  });
  return (
    <div className="assessment-view">
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {!!unfinished.length && (
        <div className="assessment-continue">
          <strong>上次测到第 {unfinished[0].position + 1} 题</strong>
          <button
            className="primary"
            disabled={busy}
            onClick={() => void resume(unfinished[0].id)}
          >
            继续测试 · 共 {unfinished[0].config.questionCount} 题
          </button>
          {unfinished.length > 1 && (
            <details>
              <summary>其他未完成测试（{unfinished.length - 1}）</summary>
              {unfinished.slice(1).map((s) => (
                <button
                  key={s.id}
                  disabled={busy}
                  onClick={() => void resume(s.id)}
                >
                  {new Date(s.createdAt).toLocaleString()} ·{" "}
                  {assessmentStateNames[s.state]} · {s.position}/
                  {s.config.questionCount}
                </button>
              ))}
            </details>
          )}
        </div>
      )}
      <section className="assessment-home">
        <div className="assessment-picker" role="group" aria-label="测试方式">
          <button
            aria-pressed={!custom}
            disabled={busy}
            onClick={() => setCustom(false)}
          >
            快速摸底
          </button>
          <button
            aria-pressed={custom}
            disabled={busy}
            onClick={() => setCustom(true)}
          >
            自选测试
          </button>
        </div>
        {custom ? (
          <section className="assessment-settings" aria-label="自选范围与题型">
            <div className="assessment-config-grid">
              <label>
                内容类别
                <select
                  value={config.content}
                  onChange={(e) =>
                    change(
                      "content",
                      e.target.value as AssessmentConfig["content"],
                    )
                  }
                >
                  <option value="word">单词</option>
                  <option value="phrase">短语与组合</option>
                  <option value="mixed">单词＋组合</option>
                </select>
              </label>
              <label>
                题目数量
                <input
                  type="number"
                  min={1}
                  max={300}
                  value={config.questionCount}
                  onChange={(e) =>
                    change("questionCount", Number(e.target.value))
                  }
                />
              </label>
            </div>
            <div className="actions">
              {[1000, 3000, 5000].map((n) => (
                <button
                  key={n}
                  onClick={() =>
                    setConfig((old) =>
                      old
                        ? {
                            ...old,
                            mode: "specified",
                            wordTopN: Math.min(
                              n,
                              inventory.catalogs.find((c) => c.kind === "word")
                                ?.maxRank ?? n,
                            ),
                            phraseTopN: Math.min(
                              n,
                              inventory.catalogs.find(
                                (c) => c.kind === "phrase",
                              )?.maxRank ?? n,
                            ),
                          }
                        : old,
                    )
                  }
                >
                  Top {n}
                </button>
              ))}
            </div>
            <div className="assessment-config-grid">
              {config.content !== "phrase" && (
                <label>
                  单词原排名上限
                  <input
                    type="number"
                    min={1}
                    max={
                      inventory.catalogs.find((c) => c.kind === "word")?.maxRank
                    }
                    value={config.wordTopN}
                    onChange={(e) => change("wordTopN", Number(e.target.value))}
                  />
                </label>
              )}
              {config.content !== "word" && (
                <label>
                  组合原排名上限
                  <input
                    type="number"
                    min={1}
                    max={
                      inventory.catalogs.find((c) => c.kind === "phrase")
                        ?.maxRank
                    }
                    value={config.phraseTopN}
                    onChange={(e) =>
                      change("phraseTopN", Number(e.target.value))
                    }
                  />
                </label>
              )}
            </div>
            <fieldset className="assessment-types">
              <legend>题型</legend>
              {types.map((t) => (
                <label key={t} className="assessment-check">
                  <input
                    type="checkbox"
                    checked={config.questionTypes.includes(t)}
                    onChange={(e) =>
                      change(
                        "questionTypes",
                        e.target.checked
                          ? [...config.questionTypes, t]
                          : config.questionTypes.filter((v) => v !== t),
                      )
                    }
                  />
                  {assessmentTypeNames[t]}
                </label>
              ))}
            </fieldset>
            <details>
              <summary>高级抽样参数</summary>
              <div className="assessment-config-grid">
                <label>
                  每个频段的排名跨度
                  <input
                    type="number"
                    min={1}
                    max={10000}
                    value={config.bandSize}
                    onChange={(e) => change("bandSize", Number(e.target.value))}
                  />
                </label>
                <label>
                  优先避开近期目标（天）
                  <input
                    type="number"
                    min={0}
                    max={365}
                    value={config.avoidRecentDays}
                    onChange={(e) =>
                      change("avoidRecentDays", Number(e.target.value))
                    }
                  />
                </label>
                <label>
                  样本不足提示阈值（题）
                  <input
                    type="number"
                    min={1}
                    value={config.minimumSample}
                    onChange={(e) =>
                      change("minimumSample", Number(e.target.value))
                    }
                  />
                </label>
              </div>
              <p className="muted">
                初始策略未校准；仅展示本次已测结果，不换算精确词汇量或语言等级。
              </p>
            </details>
            <div className="actions">
              <button disabled={busy} onClick={() => void save()}>
                保存为默认方案
              </button>
              <button
                onClick={() => {
                  setConfig(
                    settings.revision
                      ? settings.config
                      : { ...quickDefaults, mode: "specified" },
                  );
                }}
              >
                恢复默认方案
              </button>
            </div>
          </section>
        ) : (
          <div className="assessment-quick">
            <h2>高频单词摸底</h2>
            <p>从词频排名前 3,000 的单词中抽题，看看哪些词能认出、能写出。</p>
            <div
              className="assessment-length"
              role="group"
              aria-label="测试题量"
            >
              {[10, 20, 30].map((count) => (
                <button
                  key={count}
                  aria-pressed={count === quick.questionCount}
                  disabled={busy}
                  onClick={() =>
                    setQuick({ ...quickDefaults, questionCount: count })
                  }
                >
                  {count} 题
                </button>
              ))}
            </div>
            <p className="assessment-summary">
              词义辨识 {quick.questionCount / 2} 题　·　语境填空{" "}
              {quick.questionCount / 2} 题
            </p>
            <p className="muted">
              每题提交后看解析。可以随时暂停，下次接着答。
            </p>
          </div>
        )}
        {custom && (
          <p className="assessment-summary">
            {assessmentScopeLabel(config)} ·{" "}
            {config.questionTypes.map((t) => assessmentTypeNames[t]).join("／")}
          </p>
        )}
        <div className="assessment-launch" aria-live="polite">
          {!inventory.indexReady ? (
            <p>缺少本地词频目录，请先准备基础词库。</p>
          ) : previewError ? (
            <p className="error">{previewError}</p>
          ) : previewBusy ? (
            <p className="muted">正在核对可用题目…</p>
          ) : preview?.canStart ? (
            <>
              <div>
                <p className="muted">
                  从 {available} 个可测{custom ? "词或短语" : "单词"}中抽取{" "}
                  {config.questionCount} 题
                  {!!preview.repeatCount &&
                    "，预计有 " + preview.repeatCount + " 个近期测过"}
                </p>
              </div>
              <button
                className={unfinished.length ? "secondary" : "primary"}
                disabled={busy}
                onClick={() => void start()}
              >
                {busy
                  ? "请稍候…"
                  : unfinished.length
                    ? "开始新测试"
                    : "开始测试"}
              </button>
            </>
          ) : (
            preview && (
              <>
                <div>
                  <strong>
                    当前能出 {config.questionCount - preview.missingSlots} /{" "}
                    {config.questionCount} 题
                  </strong>
                  <p>还缺{gaps.join("、")}。可调整题型和题量，或补充题库。</p>
                </div>
                {custom && (
                  <button
                    className="primary"
                    disabled={busy}
                    onClick={() => {
                      setQuick(quickDefaults);
                      setCustom(false);
                    }}
                  >
                    改用快速摸底 · 10 题
                  </button>
                )}
              </>
            )
          )}
        </div>
      </section>
      <AssessmentHistory onOpen={setReportId} />
      {preview && (
        <details className="assessment-preview">
          <summary>查看出题范围与分布</summary>
          {preview.coverage.map((c) => (
            <p key={c.catalogId}>
              {preview.catalogs.find((x) => x.id === c.catalogId)?.title} ·
              原范围 {c.topN} · 词频目标 {c.rawTargets}／归并词元{" "}
              {c.lexemeTargets} · 有已批准题目的目标 {c.preparedTargets} ·
              缺题目标 {c.missingTargets}
            </p>
          ))}
          {preview.warnings.map((w) => (
            <p className="muted" key={w}>
              {w}
            </p>
          ))}
          <div className="assessment-table">
            <table>
              <thead>
                <tr>
                  <th>类别／频段</th>
                  <th>题型</th>
                  <th>计划</th>
                  <th>可用</th>
                  <th>缺额</th>
                </tr>
              </thead>
              <tbody>
                {preview.quotas
                  .filter((q) => q.planned > 0)
                  .map((q) => (
                    <tr key={`${q.catalogId}:${q.fromRank}:${q.questionType}`}>
                      <td>
                        {q.content === "word" ? "单词" : "组合"} · {q.fromRank}–
                        {q.toRank}
                      </td>
                      <td>{assessmentTypeNames[q.questionType]}</td>
                      <td>{q.planned}</td>
                      <td>{q.available}</td>
                      <td>{q.unfilled}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </details>
      )}
      <button
        ref={preparationButton}
        onClick={() => setBankOpen((v) => !v)}
        aria-expanded={bankOpen}
        aria-controls={bankOpen ? "assessment-bank-panel" : undefined}
        className="text-button"
      >
        {inventory.indexReady ? "管理题库" : "查看词频目录准备方法"}
      </button>
      {bankOpen && (
        <section className="assessment-bank-panel" id="assessment-bank-panel">
          <div className="assessment-line">
            <h2 tabIndex={-1} ref={preparationHeading}>
              题库准备与核对
            </h2>
            <button
              className="text-button"
              onClick={() => {
                setBankOpen(false);
                preparationButton.current?.focus();
              }}
            >
              收起
            </button>
          </div>
          <AssessmentBankManager
            inventory={inventory}
            config={config}
            dataDirectory={dataDirectory}
            tasks={tasks}
            onChanged={refresh}
            showTasks={showTasks}
            preparation={preparation}
          />
        </section>
      )}
    </div>
  );
}
