import { useCallback, useEffect, useRef, useState } from "react";
import { call, message } from "../api";
import { useAssessmentMutation } from "../assessmentApi";
import type {
  AssessmentCollectionDraft,
  AssessmentConfig,
  AssessmentFeedback,
  AssessmentReport,
  AssessmentReportGroup,
  AssessmentReportItem,
} from "../assessmentTypes";
import {
  assessmentStateNames,
  assessmentTypeNames,
  assessmentScopeLabel,
} from "../assessmentTypes";
import { AssessmentFeedbackCard } from "./AssessmentQuestionPanel";
import { AssessmentCollectionPanel } from "./AssessmentCollectionPanel";
import { AssessmentHistoryAudio } from "./AssessmentHistoryAudio";
const rate = (value: number | null) =>
  value === null ? "暂无有效结果" : `${(value * 100).toFixed(1)}%`;
const resultNames: Record<string, string> = {
  correct: "正确",
  incorrect: "需巩固",
  unknown: "不知道",
  needs_confirmation: "待确认",
};
function needsReview({ answer }: AssessmentReportItem) {
  return (
    !!answer &&
    !answer.unscoredReason &&
    (answer.result !== "correct" || answer.hinted || answer.uncertain)
  );
}

function GroupTable({ groups }: { groups: AssessmentReportGroup[] }) {
  return (
    <div className="assessment-table">
      <table>
        <thead>
          <tr>
            <th>范围</th>
            <th>有效／计划</th>
            <th>正确率</th>
            <th>无提示且确定</th>
            <th>未计分／未答</th>
          </tr>
        </thead>
        <tbody>
          {groups.map((g) => (
            <tr key={g.key}>
              <td>
                {g.label}
                {g.insufficientSample && <small>样本不足</small>}
              </td>
              <td>
                {g.counts.valid}/{g.counts.planned}
              </td>
              <td>{rate(g.counts.correctRate)}</td>
              <td>{rate(g.counts.independentRate)}</td>
              <td>
                {g.counts.unscored}/{g.counts.unanswered}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
export function AssessmentReportPanel({
  sessionId,
  onExit,
  onRetest,
}: {
  sessionId: string;
  onExit: () => void;
  onRetest: (config: AssessmentConfig) => void;
}) {
  const [report, setReport] = useState<AssessmentReport | null>(null),
    [revisions, setRevisions] = useState<number[]>([]),
    [revision, setRevision] = useState<number | null>(null),
    [error, setError] = useState("");
  const [dimension, setDimension] = useState<
      "byBand" | "byContent" | "byDimension" | "byType"
    >("byBand"),
    [filter, setFilter] = useState<"review" | "all" | null>(null),
    [page, setPage] = useState(0),
    [rows, setRows] = useState<AssessmentReportItem[] | null>(null),
    [selected, setSelected] = useState<string[]>([]),
    [draft, setDraft] = useState<AssessmentCollectionDraft | null>(null),
    [busy, setBusy] = useState(false),
    [itemRefresh, setItemRefresh] = useState(0);
  const mutate = useAssessmentMutation();
  const reviewPanel = useRef<HTMLElement>(null);
  const collectionPanel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (draft) collectionPanel.current?.scrollIntoView({ block: "start" });
    else if (filter && rows)
      reviewPanel.current?.scrollIntoView({ block: "start" });
  }, [draft, filter, rows, page]);
  const refresh = useCallback(
    async (requested: number | null = null) => {
      const value = await call("assessment_report_get", {
        sessionId,
        reportRevision: requested,
      });
      if (!("report" in value))
        throw new Error("测试尚未结束，完成或提前结束后可查看报告。");
      setReport(value.report);
      setRevisions(value.revisions);
      setItemRefresh((v) => v + 1);
    },
    [sessionId],
  );
  useEffect(() => {
    let disposed = false;
    setError("");
    void call("assessment_report_get", { sessionId, reportRevision: revision })
      .then((v) => {
        if (!("report" in v))
          throw new Error("测试尚未结束，完成或提前结束后可查看报告。");
        if (!disposed) {
          setReport(v.report);
          setRevisions(v.revisions);
          setItemRefresh((n) => n + 1);
        }
      })
      .catch((e) => {
        if (!disposed) setError(message(e));
      });
    return () => {
      disposed = true;
    };
  }, [sessionId, revision]);
  const allPage = filter === "all" ? page : 0;
  useEffect(() => {
    if (!filter || !report) return;
    const reportRevision = report.revision;
    let disposed = false;
    setRows(null);
    async function readItems() {
      // Ordinary reports remain paged. The review list spans all pages, including
      // longer custom tests (up to 300 questions, 100 per IPC request).
      const result: AssessmentReportItem[] = [];
      let offset = allPage * 20;
      while (!disposed) {
        const batch = await call("assessment_report_items", {
          sessionId,
          reportRevision,
          offset,
          limit: filter === "review" ? 100 : 20,
        });
        if (disposed) return;
        if (filter === "all") {
          setRows(batch.items);
          return;
        }
        result.push(...batch.items.filter(needsReview));
        offset += batch.items.length;
        if (!batch.items.length || offset >= batch.total) break;
      }
      if (!disposed) setRows(result);
    }
    void readItems().catch((e) => {
      if (!disposed) {
        setError(message(e));
        setRows([]);
      }
    });
    return () => {
      disposed = true;
    };
  }, [filter, report?.revision, allPage, sessionId, itemRefresh]);
  function showItems(next: "review" | "all") {
    setPage(0);
    setSelected([]);
    setFilter(filter === next ? null : next);
  }
  async function prepare() {
    setBusy(true);
    setError("");
    try {
      setDraft(
        await mutate("assessment_collection_prepare", {
          sessionId,
          itemIds: selected,
        }),
      );
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  if (!report) return <p role="status">{error || "正在读取测试报告…"}</p>;
  const items =
    (filter === "review" ? rows?.slice(page * 20, page * 20 + 20) : rows) ?? [];
  const total = filter === "review" ? (rows?.length ?? 0) : report.itemTotal;
  const c = report.counts,
    reviewCount = c.valid - c.independentCorrect + c.needsConfirmation,
    latest = revision === null || revision === revisions[0];
  return (
    <div className="assessment-view assessment-report">
      <div className="assessment-line">
        <div>
          <h2>本次测试结果</h2>
          <p>{assessmentScopeLabel(report.config)} · 仅反映本次抽样</p>
          <p className="muted">
            {new Date(report.createdAt).toLocaleString()} ·{" "}
            {assessmentStateNames[report.state]} ·{" "}
            {report.status === "provisional" ? "暂定判分" : "判分已确定"}
            {report.warnings.some((w) => w.startsWith("保留副本："))
              ? " · 保留副本（非独立复测）"
              : ""}
          </p>
        </div>
        <div className="actions">
          <button onClick={onExit}>返回水平测试</button>
          <button onClick={() => onRetest(report.config)}>按原设置复测</button>
        </div>
      </div>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <div className="assessment-report-stats">
        <div>
          <strong>{rate(c.correctRate)}</strong>
          <span>
            答对 {c.correct} / 有效 {c.valid}
          </span>
        </div>
        <div>
          <strong>{rate(c.independentRate)}</strong>
          <span>
            独立答对 {c.independentCorrect} / 有效 {c.valid}
          </span>
        </div>
        <div>
          <strong>
            {c.processed} / {c.planned}
          </strong>
          <span>已答／计划 · 未答 {c.unanswered}</span>
        </div>
      </div>
      <p>
        不知道 {c.unknown} · 不正确 {c.incorrect} · 不确定 {c.uncertain} ·
        使用提示 {c.hinted} · 未计分 {c.unscored}
        {c.needsConfirmation > 0 ? `（待确认 ${c.needsConfirmation}）` : ""}
      </p>
      {revisions.length > 1 && (
        <label>
          报告修订
          <select
            value={revision ?? ""}
            onChange={(e) => {
              setPage(0);
              setRevision(e.target.value ? Number(e.target.value) : null);
              setSelected([]);
              setDraft(null);
            }}
          >
            <option value="">最新修订</option>
            {revisions.map((r, index) => (
              <option key={r} value={r}>
                历史报告 {index + 1}
              </option>
            ))}
          </select>
        </label>
      )}
      <section className="assessment-next" ref={reviewPanel}>
        <div className="assessment-line">
          <div>
            <h3>
              {reviewCount ? "建议回顾 " + reviewCount + " 题" : "作答回顾"}
            </h3>
            <p className="muted">
              {c.needsConfirmation
                ? "其中 " + c.needsConfirmation + " 题待核对判分。"
                : ""}
              {reviewCount
                ? "回顾答错、不会、不确定或用过提示的词。收录前由你确认。"
                : "查看每题的例句、释义和解析。"}
            </p>
          </div>
          <div className="actions">
            {(reviewCount > 0 || filter === "review") && (
              <button
                className={filter === "review" ? "secondary" : "primary"}
                aria-expanded={filter === "review"}
                onClick={() => showItems("review")}
              >
                {filter === "review"
                  ? "收起回顾"
                  : "回顾这 " + reviewCount + " 题"}
              </button>
            )}
            <button
              aria-expanded={filter === "all"}
              onClick={() => showItems("all")}
            >
              {filter === "all" ? "收起讲评" : "全部讲评"}
            </button>
          </div>
        </div>
        {filter && (
          <div className="assessment-report-items">
            {!latest && (
              <p className="muted">
                正在查看旧修订，原作答及当时结论保持；需要修正请切换最新报告。
              </p>
            )}
            {rows === null && <p role="status">正在读取讲评…</p>}
            {rows && !total && <p>本次没有待回顾的题目。</p>}
            {!!total && (
              <div className="actions">
                <button
                  onClick={() =>
                    setSelected((old) =>
                      Array.from(
                        new Set([
                          ...old,
                          ...items
                            .filter(
                              (i) =>
                                !i.collectedEntryIds.length && needsReview(i),
                            )
                            .map((i) => i.id),
                        ]),
                      ),
                    )
                  }
                >
                  选择本页待巩固项
                </button>
                <button
                  disabled={!selected.length || busy || !!draft}
                  onClick={() => void prepare()}
                >
                  预览收录（{selected.length}）
                </button>
                <button
                  disabled={!selected.length}
                  onClick={() => setSelected([])}
                >
                  清空选择
                </button>
              </div>
            )}
            {items.map((row) => {
              const a = row.answer,
                d = row.item.content;
              const feedback: AssessmentFeedback | null = a
                ? {
                    answerId: a.id,
                    answerRevision: row.answerRevision!,
                    sessionItemId: row.id,
                    questionType: row.item.questionType,
                    target: d.target,
                    sentence: d.sentence,
                    meaning: d.meaning,
                    translation: d.translation,
                    explanation: d.explanation,
                    acceptedAnswers: d.acceptedAnswers,
                    result: a.result,
                    unscoredReason: a.unscoredReason,
                    uncertain: a.uncertain,
                    hinted: a.hinted,
                  }
                : null;
              return (
                <article
                  className="assessment-report-item"
                  key={`${row.id}:${row.answerRevision}`}
                >
                  <label className="checkbox">
                    <input
                      type="checkbox"
                      checked={selected.includes(row.id)}
                      onChange={(e) =>
                        setSelected((old) =>
                          e.target.checked
                            ? [...old, row.id]
                            : old.filter((id) => id !== row.id),
                        )
                      }
                    />
                    <strong>
                      {row.position + 1}. {d.target}
                    </strong>
                    <span>
                      {assessmentTypeNames[row.item.questionType]} ·{" "}
                      {a
                        ? a.unscoredReason
                          ? "未计分"
                          : (resultNames[a.result] ?? a.result)
                        : "未作答"}
                      {a?.hinted && " · 用过提示"}
                      {a?.uncertain && " · 不确定"}
                    </span>
                  </label>
                  {filter === "review" && (
                    <p>
                      {d.meaning}
                      {d.sentence !== d.target && " · " + d.sentence}
                    </p>
                  )}
                  {!!row.collectedEntryIds.length && (
                    <p className="muted">
                      已关联 {row.collectedEntryIds.length} 个单词本词条
                    </p>
                  )}
                  <details>
                    <summary>查看题目、原回答和修正</summary>
                    <p>{d.prompt}</p>
                    <p>
                      原回答：
                      {a
                        ? a.originalAction !== "answer"
                          ? "不知道／跳过"
                          : a.text ||
                            d.choices.find((c) => c.id === a.optionId)?.text ||
                            "—"
                        : "未作答"}
                    </p>
                    {feedback && latest ? (
                      <AssessmentFeedbackCard
                        value={feedback}
                        onChanged={async () => {
                          setPage(0);
                          await refresh(null);
                          setRevision(null);
                        }}
                      />
                    ) : (
                      <>
                        {d.sentence !== d.target && (
                          <>
                            <p>{d.sentence}</p>
                            <p>
                              {d.meaning} · {d.translation}
                            </p>
                          </>
                        )}
                        <p>{d.explanation}</p>
                      </>
                    )}
                    {d.audio && (
                      <AssessmentHistoryAudio
                        sessionId={sessionId}
                        itemId={row.id}
                        kind={d.audio.kind}
                      />
                    )}
                    {row.originalAnswer && (
                      <p className="muted">
                        原判分：
                        {row.originalAnswer.unscoredReason
                          ? "未计分"
                          : (resultNames[row.originalAnswer.result] ??
                            row.originalAnswer.result)}
                      </p>
                    )}
                    {row.corrections.map((v) => (
                      <p key={v.id} className="muted">
                        修正 {v.revision} ·{" "}
                        {new Date(v.createdAt).toLocaleString()} · {v.result}：
                        {v.reason}
                        {v.addHint ? "（补充提示事实）" : ""}
                      </p>
                    ))}
                  </details>
                </article>
              );
            })}
            {total > 20 && (
              <div className="pagination">
                <button
                  disabled={page === 0}
                  onClick={() => setPage((p) => p - 1)}
                >
                  上一页
                </button>
                <span>
                  {page + 1} / {Math.max(1, Math.ceil(total / 20))}
                </span>
                <button
                  disabled={(page + 1) * 20 >= total}
                  onClick={() => setPage((p) => p + 1)}
                >
                  下一页
                </button>
              </div>
            )}
          </div>
        )}
      </section>
      {draft && (
        <div ref={collectionPanel}>
          <AssessmentCollectionPanel
            key={draft.draftId}
            draft={draft}
            onClose={() => setDraft(null)}
            onSaved={async () => {
              setRevision(null);
              setSelected([]);
              await refresh(null);
            }}
          />
        </div>
      )}
      <details
        className="assessment-report-notes"
        open={
          c.valid < report.config.minimumSample ||
          report.state === "ended_early" ||
          report.status === "provisional"
        }
      >
        <summary>
          样本与计分说明
          {report.coverage.some((v) => v.missingTargets > 0)
            ? " · 题库覆盖未齐"
            : ""}
        </summary>
        {report.warnings.map((w, n) => (
          <p key={n} className="muted">
            {w}
          </p>
        ))}
        <p className="muted">
          已处理 = 有效 +
          未计分。不知道和错误计入有效题数。独立答对指未用提示且确定的正确回答。不确定和提示可能重叠。
        </p>
        <p className="muted">题库版本：{report.bankVersions.join("、")}</p>
        <p className="muted">
          评分依据：{report.scorePolicy} · 近期重复 {report.repeatedTargets}
        </p>
        {report.coverage.map((v) => (
          <p key={v.catalogId} className="muted">
            Top {v.topN}：原始目标 {v.rawTargets}，词元 {v.lexemeTargets}
            ，已准备 {v.preparedTargets}，缺题 {v.missingTargets}
          </p>
        ))}
      </details>
      <details>
        <summary>按题型、频段和内容查看统计</summary>
        <div className="assessment-line">
          <label>
            查看汇总
            <select
              value={dimension}
              onChange={(e) => setDimension(e.target.value as typeof dimension)}
            >
              <option value="byBand">按频段</option>
              <option value="byContent">按单词／组合</option>
              <option value="byDimension">按能力维度</option>
              <option value="byType">按题型</option>
            </select>
          </label>
        </div>
        <GroupTable groups={report[dimension]} />
      </details>
      <details>
        <summary>频段与题型交叉明细</summary>
        <GroupTable groups={report.details} />
      </details>
    </div>
  );
}
