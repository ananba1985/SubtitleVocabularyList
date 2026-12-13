import { pruneRounds, RecordManager } from "./RecordManager";
import { useCallback, useEffect, useRef, useState } from "react";
import { call, message, uid, waitTask } from "../api";
import type {
  Explanation,
  ReviewAttempt,
  ReviewOutcome,
  ReviewQuestion,
  ReviewUnit,
} from "../types";
import { replayClip, type ReplayClip } from "./LibraryView";
import { AudioPlayer } from "./AudioPlayer";
import { useRuntimeFeatures } from "../runtimeFeatures";

const outcomeNames: Record<ReviewOutcome, string> = {
  correct: "独立回忆正确",
  correct_with_hint: "借助提示正确",
  incorrect: "需要重学",
  needs_confirmation: "请核对答案并确认判分",
};
const dimensionName = (value: string) =>
  value === "meaning" ? "词义回忆" : "听力识别";
const date = (value: number) =>
  value ? new Date(value).toLocaleString() : "现在";

type Step = Pick<ReviewUnit, "id" | "revision" | "entryId">;
type Round = { pending: Step[]; done: ReviewOutcome[] };
const emptyRound: Round = { pending: [], done: [] };
function resumeRound(key: string): Round {
  try {
    const stored = JSON.parse(localStorage.getItem(key) ?? "null");
    if (Array.isArray(stored?.pending) && Array.isArray(stored.done))
      return stored;
  } catch {
    /* A session can still run in memory. */
  }
  return emptyRound;
}

export function ReviewView({
  special,
  refreshKey,
  onChanged,
  onCollect,
  workspace,
  entryId,
  onLeech,
  onEntry,
  onReplay,
  autoStart = false,
}: {
  workspace: string;
  onReplay?: (clip: ReplayClip) => void;
  entryId?: string;
  autoStart?: boolean;
  onLeech?: () => void;
  onEntry?: (id: string) => void;
  special: boolean;
  refreshKey: number;
  onChanged?: () => void;
  onCollect: () => void;
}) {
  const { mobile } = useRuntimeFeatures();
  const roundKey =
    "svl:round:" + JSON.stringify([workspace, special, entryId ?? ""]);
  const [round, setRound] = useState(() => resumeRound(roundKey));
  const [summary, setSummary] = useState<ReviewOutcome[] | null>(null);
  const [activeStep, setActiveStep] = useState<Step>();
  const auto = useRef(autoStart);
  const [mode, setMode] = useState(entryId ? "all" : "due"),
    [dimension, setDimension] = useState("");
  const [units, setUnits] = useState<ReviewUnit[]>([]),
    [history, setHistory] = useState<ReviewAttempt[]>([]);
  const [listLoading, setListLoading] = useState(true);
  const [listError, setListError] = useState("");
  const listRequest = useRef(0);
  const modePicker = useRef<HTMLSelectElement>(null);
  const [question, setQuestion] = useState<ReviewQuestion | null>(null),
    [result, setResult] = useState<ReviewAttempt | null>(null);
  const [clip, setClip] = useState<ReplayClip>();
  const [replaying, setReplaying] = useState(false);
  useEffect(() => {
    let alive = true;
    setClip(undefined);
    setReplaying(false);
    if (result && onReplay)
      void Promise.all([
        call("entry_get", { entryId: result.question.entryId }),
        call("library_sources"),
      ])
        .then(([entry, sources]) => {
          const example = entry.examples.find((e) =>
            result.question.assetId
              ? e.audio.some((a) => a.id === result.question.assetId)
              : e.text === result.question.context,
          );
          if (alive && example) setClip(replayClip(example, sources));
        })
        .catch(() => {});
    return () => {
      alive = false;
    };
  }, [result?.id]);
  const [answer, setAnswer] = useState(""),
    [hint, setHint] = useState(""),
    [error, setError] = useState("");
  const [busy, setBusy] = useState(false),
    [audio, setAudio] = useState<{ path: string; kind: string } | null>(null);
  const [played, setPlayed] = useState(false),
    [playKey, setPlayKey] = useState(0),
    [offset, setOffset] = useState(0);
  const [reason, setReason] = useState("我已对照语境与参考答案核对本次回答。"),
    [explanation, setExplanation] = useState<Explanation | null>(null);
  const generation = useRef(0);
  const submitReceipt = useRef<{ signature: string; id: string } | null>(null);
  const correctionReceipt = useRef<{ signature: string; id: string } | null>(
    null,
  );
  const refresh = useCallback(async () => {
    const request = ++listRequest.current;
    setListLoading(true);
    setListError("");
    try {
      if (mode === "history" && !special) {
        const value = await call("review_history", {
          unitId: null,
          offset,
          limit: 30,
        });
        if (request === listRequest.current) setHistory(value);
      } else {
        const value = await call("review_units", {
          mode: special ? "leech" : mode,
          entryId,
          dimension,
          offset,
          limit: 30,
        });
        if (request === listRequest.current) setUnits(value);
      }
    } catch (error) {
      if (request === listRequest.current) setListError(message(error));
    } finally {
      if (request === listRequest.current) setListLoading(false);
    }
  }, [mode, special, dimension, offset, entryId]);
  useEffect(() => {
    void refresh();
    return () => {
      listRequest.current++;
    };
  }, [refresh, refreshKey]);
  const hasPage =
    (mode === "history" ? history : units).length > 0 || offset > 0;
  useEffect(
    () => () => {
      generation.current++;
    },
    [],
  );

  function remember(next: Round) {
    setRound(next);
    try {
      if (next.pending.length)
        localStorage.setItem(roundKey, JSON.stringify(next));
      else localStorage.removeItem(roundKey);
    } catch {
      /* Navigation within this session still works. */
    }
  }
  const scope = mode === "history" && !special
    ? { area: "history" as const, entry: "" }
    : { area: "review" as const, mode: special ? "leech" : mode, dimension, entry: entryId ?? "" };
  const range = scope.area === "history" ? "全部作答记录" :
    (special ? "易忘词专项" : entryId ? "当前词条" : mode === "due" ? "到期复习" : "全部复习题") +
    " · " + (dimension ? dimensionName(dimension) : "词义与听力");
  function updateRecords(ids: string[], restored: boolean) {
    if (!restored && scope.area === "review") {
      pruneRounds(workspace, ids, special ? "leech" : "review");
      const removed = new Set(ids);
      const pending = round.pending.filter((step) => !removed.has(step.id));
      remember(pending.length ? { ...round, pending } : emptyRound);
    }
    setOffset(0);
    setReason("");
    onChanged?.();
  }
  const ready = units.filter((u) => u.available);
  const limit = Number(localStorage.getItem("svl:roundSize")) || 30;
  function begin(first?: ReviewUnit) {
    const rows = first
      ? [first, ...ready.filter((u) => u.id !== first.id)]
      : ready;
    const pending = rows
      .slice(0, limit)
      .map(({ id, revision, entryId }) => ({ id, revision, entryId }));
    if (pending.length) void start({ pending, done: [] });
  }
  useEffect(() => {
    if (auto.current && !listLoading && !listError) {
      auto.current = false;
      if (round.pending.length) void start(round);
      else begin();
    }
  }, [listLoading, listError]);
  function resetQuestion() {
    generation.current++;
    setQuestion(null);
    setResult(null);
    setAnswer("");
    setHint("");
    setAudio(null);
    setPlayed(false);
    setExplanation(null);
    setError("");
    submitReceipt.current = null;
    correctionReceipt.current = null;
    setActiveStep(undefined);
  }
  function closeQuestion() {
    resetQuestion();
    void refresh();
  }
  function nextQuestion() {
    if (round.pending.length) void start(round);
    else {
      setSummary(round.done);
      closeQuestion();
    }
  }
  async function start(batch: Round) {
    const unit = batch.pending[0];
    if (!unit || busy) return;
    setBusy(true);
    setError("");
    try {
      const q = await call("review_question", {
        unitId: unit.id,
        expectedRevision: unit.revision,
      });
      resetQuestion();
      remember(batch);
      setActiveStep(unit);
      setQuestion(q);
    } catch (e) {
      if (
        batch === round &&
        ["conflict", "not_found"].includes((e as { code?: string })?.code ?? "")
      ) {
        resetQuestion();
        remember({ ...batch, pending: batch.pending.slice(1) });
      }
      setError(message(e));
      void refresh();
    } finally {
      setBusy(false);
    }
  }
  async function play() {
    if (!question) return;
    if (audio) {
      setPlayKey((k) => k + 1);
      return;
    }
    const version = generation.current;
    setBusy(true);
    setError("");
    try {
      const task = await call("review_audio_start", {
        questionId: question.id,
        operationId: uid(),
      });
      const value = await waitTask(task);
      if (version === generation.current) setAudio(value);
    } catch (e) {
      if (version === generation.current) setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  async function submit(unable: boolean) {
    if (!question) return;
    setBusy(true);
    setError("");
    const signature = JSON.stringify({
      questionId: question.id,
      answer,
      unable,
    });
    if (submitReceipt.current?.signature !== signature)
      submitReceipt.current = { signature, id: uid() };
    try {
      const attempt = await call("review_submit", {
        input: {
          operationId: submitReceipt.current.id,
          questionId: question.id,
          answer,
          unable,
        },
      });
      setResult(attempt);
      remember({
        pending: round.pending.slice(1),
        done: [...round.done, attempt.outcome],
      });
      onChanged?.();
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  async function correct(attempt: ReviewAttempt, outcome: ReviewOutcome) {
    setBusy(true);
    setError("");
    const signature = JSON.stringify({
      id: attempt.id,
      revision: attempt.revision,
      outcome,
      reason,
    });
    if (correctionReceipt.current?.signature !== signature)
      correctionReceipt.current = { signature, id: uid() };
    try {
      const next = await call("review_correct", {
        input: {
          operationId: correctionReceipt.current.id,
          attemptId: attempt.id,
          expectedRevision: attempt.revision,
          outcome,
          reason,
        },
      });
      if (result?.id === next.id) {
        setResult(next);
        remember({
          ...round,
          done: [...round.done.slice(0, -1), next.outcome],
        });
      }
      onChanged?.();
      await refresh();
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  async function explain(attempt: ReviewAttempt) {
    setBusy(true);
    setError("");
    try {
      const task = await call("explain_start", {
        text: attempt.question.target,
        context: attempt.question.context,
        operationId: uid(),
      });
      setExplanation(await waitTask(task));
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }

  async function showHint() {
    if (!question || hint || result || busy) return;
    setBusy(true);
    try {
      setHint(await call("review_hint", { questionId: question.id }));
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  const canSubmit =
    !!answer.trim() && (question?.dimension !== "listening" || played);
  return (
    <section
      className="review-view"
      onKeyDown={(e) => {
        if (!question || busy || e.nativeEvent.isComposing || e.repeat) return;
        if (e.ctrlKey && e.key === "Enter") {
          e.preventDefault();
          if (result) nextQuestion();
          else if (canSubmit) void submit(false);
        } else if (
          e.altKey &&
          e.code === "KeyR" &&
          question.dimension === "listening"
        ) {
          e.preventDefault();
          if (result) setReplaying(true);
          void play();
        } else if (e.altKey && e.code === "KeyH") {
          e.preventDefault();
          void showHint();
        }
      }}
    >
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {summary && (
        <article className="review-card" role="status">
          <h2>本轮完成 {summary.length} 题</h2>
          <div className="actions">
            {(Object.keys(outcomeNames) as ReviewOutcome[]).map((name) => (
              <span key={name}>
                {outcomeNames[name]} {summary.filter((o) => o === name).length}
              </span>
            ))}
          </div>
          <div className="actions">
            <button onClick={() => setSummary(null)}>返回练习</button>
            {onLeech && <button onClick={onLeech}>易忘词专项</button>}
          </div>
        </article>
      )}
      {summary ? null : question ? (
        <article className="review-card">
          <div className="toolbar">
            <span className="badge">{dimensionName(question.dimension)}</span>
            <button disabled={busy} onClick={closeQuestion}>
              {result ? "返回列表" : "暂停本轮"}
            </button>
            <span>
              已完成 {round.done.length} /{" "}
              {round.pending.length + round.done.length}
            </span>
            {result && (
              <button
                autoFocus
                disabled={busy}
                className="primary"
                title="继续（Ctrl+Enter）"
                aria-keyshortcuts="Control+Enter"
                onClick={nextQuestion}
              >
                {round.pending.length ? "下一题" : "本轮小结"}
              </button>
            )}
          </div>
          <h2>{question.prompt}</h2>
          {question.context &&
            question.context !== question.prompt &&
            (question.dimension !== "listening" ||
              (!result && question.context.includes("____"))) && (
              <p className="quote">{question.context}</p>
            )}
          {!result && (
            <>
              {question.dimension === "listening" && (
                <>
                  <button
                    disabled={busy}
                    className="secondary"
                    title="播放听力（Alt+R）"
                    aria-keyshortcuts="Alt+R"
                    onClick={play}
                  >
                    {audio
                      ? "再次播放"
                      : `播放${question.audioKind === "original" ? "原声" : "系统语音"}`}
                  </button>
                  {audio && (
                    <AudioPlayer
                      path={audio.path}
                      label={audio.kind === "original" ? "原声" : "系统语音"}
                      playbackKey={playKey}
                      onPlayed={() => setPlayed(true)}
                      onFailed={() => setPlayed(false)}
                    />
                  )}
                  <p className="muted">
                    先播放音频，再提交回答。音频不可用时可退出，本次不计学习失败。
                  </p>
                </>
              )}
              <label className="review-answer">
                {question.dimension === "meaning"
                  ? "用自己的话写出这个语境中的含义"
                  : "写出听到的目标内容"}
                <textarea
                  rows={3}
                  autoFocus
                  value={answer}
                  onChange={(e) => setAnswer(e.target.value)}
                  disabled={busy}
                />
              </label>
              {hint && (
                <p className="notice banner">
                  {hint} 使用提示会保留在学习记录中。
                </p>
              )}
              <div className="actions">
                <button
                  disabled={busy || !!hint}
                  title="首字提示（Alt+H）"
                  aria-keyshortcuts="Alt+H"
                  onClick={showHint}
                >
                  首字提示
                </button>
                <button
                  className="primary"
                  disabled={busy || !canSubmit}
                  title="提交回答（Ctrl+Enter）"
                  aria-keyshortcuts="Control+Enter"
                  onClick={() => submit(false)}
                >
                  提交回答
                </button>
                <button
                  disabled={
                    busy || (question.dimension === "listening" && !played)
                  }
                  onClick={() => submit(true)}
                >
                  暂时想不起来
                </button>
              </div>
            </>
          )}
          {result && (
            <div className="review-feedback" role="status">
              <h3>{outcomeNames[result.outcome]}</h3>
              <p>
                你的回答：{result.answer || "暂时想不起来"}
                {result.hinted && "（已使用提示）"}
              </p>
              {result.answer !== result.question.expected.join("；") && (
                <p>参考答案：{result.question.expected.join("；")}</p>
              )}
              {question.dimension === "listening" &&
                result.question.context &&
                result.question.context !== result.question.target && (
                  <p className="quote">{result.question.context}</p>
                )}
              <p className="muted">
                {result.outcome === "needs_confirmation"
                  ? "当前回答已保存，等待确认；复习安排暂未改变。"
                  : `下次复习：${date(result.state.dueAt)}。${result.state.leechActive ? "仍在专项中，需要三次到期独立回忆通过。" : ""}`}
              </p>
              <div className="actions">
                {activeStep && onEntry && (
                  <button onClick={() => onEntry(activeStep.entryId)}>
                    查看词条与原声
                  </button>
                )}
                {clip && onReplay && (
                  <button onClick={() => onReplay(clip)}>回到原片</button>
                )}
                {question.dimension === "listening" && (
                  <button
                    title="再听一次（Alt+R）"
                    aria-keyshortcuts="Alt+R"
                    onClick={() => {
                      setReplaying(true);
                      void play();
                    }}
                  >
                    再听一次
                  </button>
                )}
                {onLeech && result.state.leechActive && (
                  <button onClick={onLeech}>进入易忘词专项</button>
                )}
              </div>
              {replaying && question.dimension === "listening" && audio && (
                <AudioPlayer path={audio.path} playbackKey={playKey} />
              )}
              <details>
                <summary>修正判分或查看解释</summary>
                <label>
                  判分确认或修正理由
                  <input
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                  />
                </label>
                <div className="actions">
                  <button
                    disabled={busy || !reason.trim()}
                    onClick={() => correct(result, "correct")}
                  >
                    符合语境，回答正确
                  </button>
                  <button
                    disabled={busy || !reason.trim()}
                    onClick={() => correct(result, "correct_with_hint")}
                  >
                    借助提示才想起
                  </button>
                  <button
                    disabled={busy || !reason.trim()}
                    onClick={() => correct(result, "incorrect")}
                  >
                    回答不正确
                  </button>
                  <button disabled={busy} onClick={() => explain(result)}>
                    {mobile ? "查看离线释义" : "请本地模型解释用法"}
                  </button>
                </div>
              </details>
              {result.corrections.map((c, i) => (
                <p className="muted" key={i}>
                  判分修正：{outcomeNames[c.outcome]} · {c.reason}
                </p>
              ))}
              {explanation && (
                <div className="suggestion">
                  <p>{explanation.meaning}</p>
                  <p>{explanation.translation}</p>
                  <p>{explanation.notes}</p>
                </div>
              )}
            </div>
          )}
        </article>
      ) : (
        <>
          <div className="toolbar">
            {!special && !entryId && (
              <select
                ref={modePicker}
                aria-label="复习列表"
                value={mode}
                disabled={busy}
                onChange={(e) => {
                  setMode(e.target.value);
                  setOffset(0);
                }}
              >
                <option value="due">到期复习</option>
                <option value="all">所有单元（可提前练习）</option>
                <option value="history">作答历史与判分修正</option>
              </select>
            )}
            {mode !== "history" && (
              <select
                aria-label="能力维度"
                value={dimension}
                disabled={busy}
                onChange={(e) => {
                  setDimension(e.target.value);
                  setOffset(0);
                }}
              >
                <option value="">词义与听力</option>
                <option value="meaning">词义回忆</option>
                <option value="listening">听力识别</option>
              </select>
            )}
            <button
              disabled={busy || listLoading}
              onClick={() => void refresh()}
            >
              刷新
            </button>
            <RecordManager scope={scope} range={range} disabled={busy || listLoading}
              label={scope.area === "history" ? "管理作答记录" : special ? "管理专项" : "管理练习"}
              onChanged={updateRecords} />
            {mode !== "history" && (
              <details className="review-rules muted">
                <summary>{special ? "专项规则" : "复习规则"}</summary>
                <p>
                  {special
                    ? "按薄弱维度练习。提前答对会保存历史；退出专项需要三次到期、无提示的正确回答。"
                    : "词义与听力分别安排。自由浏览不计测验；提前答对不会延长间隔。"}
                </p>
              </details>
            )}
          </div>
          {mode !== "history" && (!!round.pending.length || !!ready.length) && (
            <div className="actions round-actions">
              {round.pending.length > 0 && (
                <>
                  <button
                    className="primary"
                    disabled={busy}
                    onClick={() => void start(round)}
                  >
                    继续上次 · 剩余 {round.pending.length} 题
                  </button>
                  <button onClick={() => remember(emptyRound)}>结束上轮</button>
                </>
              )}
              {!round.pending.length && !!ready.length && (
                <button
                  disabled={busy || listLoading}
                  className="primary"
                  onClick={() => begin()}
                >
                  连续练习本页 {Math.min(limit, ready.length)} 题
                </button>
              )}
            </div>
          )}
          {listLoading ? (
            <p role="status">正在读取复习资料…</p>
          ) : listError ? (
            <p className="error" role="alert">
              {listError}
            </p>
          ) : mode === "history" && !special ? (
            <div className="task-list">
              {history.map((a) => (
                <article className="task-card" key={a.id}>
                  <header>
                    <strong>
                      {a.question.target} ·{" "}
                      {dimensionName(a.question.dimension)}
                    </strong>
                    <span className="badge">{outcomeNames[a.outcome]}</span>
                  </header>
                  <p>
                    {date(a.createdAt)} · 回答：{a.answer || "暂时想不起来"}
                    {a.hinted && "（使用提示）"}
                  </p>
                  <p>当时参考答案：{a.question.expected.join("；")}</p>
                  <p className="muted">
                    初次判分：{outcomeNames[a.originalOutcome]}
                  </p>
                  {a.corrections.map((c, i) => (
                    <p className="muted" key={i}>
                      {date(c.createdAt)} · {outcomeNames[c.outcome]} ·{" "}
                      {c.reason}
                    </p>
                  ))}
                  <label>
                    修正理由
                    <input
                      value={reason}
                      onChange={(e) => setReason(e.target.value)}
                    />
                  </label>
                  <div className="actions">
                    <button
                      disabled={busy || !reason.trim()}
                      onClick={() => correct(a, "correct")}
                    >
                      改为正确
                    </button>
                    <button
                      disabled={busy || !reason.trim()}
                      onClick={() => correct(a, "correct_with_hint")}
                    >
                      改为有提示正确
                    </button>
                    <button
                      disabled={busy || !reason.trim()}
                      onClick={() => correct(a, "incorrect")}
                    >
                      改为错误
                    </button>
                    <RecordManager scope={scope} label="移除记录" disabled={busy}
                      single={{ id: a.id, title: a.question.target, detail: date(a.createdAt) }}
                      onChanged={updateRecords} />
                  </div>
                </article>
              ))}
              {!history.length && <p className="empty">暂无作答历史。</p>}
            </div>
          ) : (
            <div className="review-grid">
              {units.map((unit, index) => (
                <article className="task-card" key={unit.id}>
                  <span className="badge">{dimensionName(unit.dimension)}</span>
                  <h3>
                    {unit.dimension === "listening" || !dimension
                      ? "练习 " + (offset + index + 1)
                      : unit.text}
                  </h3>
                  <p className="muted">
                    下次：{date(unit.state.dueAt)} · 独立成功{" "}
                    {unit.state.streak} 次 · 失败 {unit.state.lapses} 次
                  </p>
                  {unit.reasons.map((r) => (
                    <p key={r}>{r}</p>
                  ))}
                  <div className="actions">
                    <button
                      disabled={busy || !unit.available || !!round.pending.length}
                      onClick={() => begin(unit)}
                    >
                      从这里开始
                    </button>
                    <RecordManager scope={scope} label={special ? "移出专项" : "移出复习"} disabled={busy}
                      single={{ id: unit.id, title: unit.text, detail: dimensionName(unit.dimension) }}
                      onChanged={updateRecords} />
                  </div>
                  {!unit.available && (
                    <p className="muted">请在单词本补充释义。</p>
                  )}
                </article>
              ))}
              {!units.length && (
                <div className="empty review-empty">
                  <p>
                    {offset
                      ? "此页没有学习单元。"
                      : special
                        ? "当前没有易忘词专项。"
                        : mode === "due"
                          ? "当前没有到期的学习单元。"
                          : dimension
                            ? "这个能力维度暂无学习单元。"
                            : "当前没有复习题。可在“管理练习”中恢复已移除的题目。"}
                  </p>
                  {!special &&
                    !offset &&
                    (mode === "due" ? (
                      <button
                        onClick={() => {
                          setMode("all");
                          setDimension("");
                          modePicker.current?.focus();
                        }}
                      >
                        查看全部单元
                      </button>
                    ) : dimension ? (
                      <button onClick={() => setDimension("")}>
                        查看词义与听力
                      </button>
                    ) : (
                      <button className="primary" onClick={onCollect}>
                        去收录
                      </button>
                    ))}
                </div>
              )}
            </div>
          )}
          {!listLoading && !listError && hasPage && (
            <div className="pagination">
              <button
                disabled={busy || offset === 0}
                onClick={() => setOffset(Math.max(0, offset - 30))}
              >
                上一页
              </button>
              <span>{Math.floor(offset / 30) + 1}</span>
              <button
                disabled={
                  busy ||
                  (mode === "history" ? history.length : units.length) < 30
                }
                onClick={() => setOffset(offset + 30)}
              >
                下一页
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );
}
