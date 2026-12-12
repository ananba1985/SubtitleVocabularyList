import { Modal } from "./Modal";
import { UiIcon } from "./UiIcon";
import { useEffect, useRef, useState } from "react";
import { call, message, uid, waitTask } from "../api";
import type {
  CollectionInput,
  CollectionSeed,
  Explanation,
  PreparedCollection,
  TaskSnapshot,
} from "../types";
import { SystemSpeech } from "./SystemSpeech";
import { OnlineLookup } from "./OnlineLookup";
import { useRuntimeFeatures } from "../runtimeFeatures";
import { MobileQuery } from "../mobile/MobileQuery";
export function CollectionModal({
  seed,
  onClose,
  onSaved,
  onMarked,
  onDraftChanged,
}: {
  seed: CollectionSeed;
  onClose: () => void;
  onSaved: (notice: string, entryId: string) => void;
  onMarked: () => void;
  onDraftChanged?: (seed: CollectionSeed) => void;
}) {
  const features = useRuntimeFeatures();
  const [copyNotice, setCopyNotice] = useState("");
  const [text, setText] = useState(seed.text),
    [kind, setKind] = useState(seed.kind),
    [meaning, setMeaning] = useState(seed.meaning ?? ""),
    [context, setContext] = useState(seed.context);
  const [explanation, setExplanation] = useState<Explanation | null>(null),
    [prepared, setPrepared] = useState<PreparedCollection | null>(null);
  const [target, setTarget] = useState("create"),
    [saveAudio, setSaveAudio] = useState(
      seed.saveAudio ?? Boolean(seed.example),
    ),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const [task, setTask] = useState<TaskSnapshot | null>(null),
    [operationId, setOperationId] = useState(seed.operationId ?? uid());
  useEffect(() => {
    onDraftChanged?.({
      ...seed,
      text,
      kind,
      meaning,
      context,
      saveAudio,
      operationId,
    });
  }, [text, kind, meaning, context, saveAudio, operationId, onDraftChanged]);
  const [alreadyKnown, setAlreadyKnown] = useState(Boolean(seed.alreadyKnown));
  useEffect(() => {
    let disposed = false;
    setAlreadyKnown(false);
    if (features.knownTargetPreferences && text.trim())
      call("known_target_get", { kind, text })
        .then((known) => {
          if (!disposed) setAlreadyKnown(known);
        })
        .catch(() => {});
    return () => {
      disposed = true;
    };
  }, [kind, text, features.knownTargetPreferences]);
  async function markKnown() {
    setBusy(true);
    setError("");
    try {
      await call("known_target_set", { kind, text, known: true });
      onMarked();
    } catch (error) {
      setError(message(error));
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    setExplanation(null);
  }, [text, context]);
  const submitted = useRef<{
    signature: string;
    prepared: PreparedCollection;
  } | null>(null);
  const change = () => {
    setPrepared(null);
    setTarget("create");
    setError("");
    setOperationId(uid());
  };
  async function explain() {
    setBusy(true);
    setError("");
    try {
      const started = await call("explain_start", {
        text,
        context,
        operationId: uid(),
      });
      setExplanation(await waitTask(started, setTask));
    } catch (error) {
      setError(message(error));
    } finally {
      setBusy(false);
    }
  }
  async function prepare() {
    if (features.mobile && /[\u3400-\u9fff]/.test(text)) {
      setError("请先取得并核对英文译文，或把原文改为英语目标，再确认收录。");
      return;
    }
    setBusy(true);
    setError("");
    try {
      let result: PreparedCollection;
      if (seed.sourceId && seed.example)
        result = await call("collection_from_example", {
          sourceId: seed.sourceId,
          exampleId: seed.example.id,
          text,
          kind,
          meaning,
          operationId,
        });
      else {
        const input: CollectionInput = {
          operationId,
          kind,
          text,
          meaning,
          examples: context.trim()
            ? [
                {
                  text: context,
                  contextMeaning: meaning,
                  sourceId: seed.sourceId ?? null,
                  locationKey: seed.locationKey ?? "",
                  startMs: null,
                  endMs: null,
                  mediaAssetIds: [],
                },
              ]
            : [],
          targetEntryId: null,
          expectedRevision: null,
        };
        result = await call("collection_prepare", {
          input,
        });
      }
      setPrepared(result);
      if (result.matches.length === 1 && result.matches[0].text === text.trim())
        setTarget(result.matches[0].id);
    } catch (error) {
      setError(message(error));
    } finally {
      setBusy(false);
    }
  }
  async function commit() {
    if (!prepared) return;
    setBusy(true);
    setError("");
    try {
      const match = prepared.matches.find((entry) => entry.id === target);
      const signature = JSON.stringify({
        kind: prepared.input.kind,
        text: prepared.input.text,
        meaning: prepared.input.meaning,
        examples: prepared.input.examples,
        target,
        revision: match?.revision,
        saveAudio,
      });
      let current = prepared;
      if (submitted.current?.signature === signature)
        current = submitted.current.prepared;
      else if (submitted.current)
        current = await call("collection_prepare", {
          input: { ...prepared.input, operationId: uid() },
        });
      submitted.current = { signature, prepared: current };
      const started = await call("collection_commit", {
        draftId: current.draftId,
        targetEntryId: match?.id ?? null,
        expectedRevision: match?.revision ?? null,
        saveAudio,
      });
      const receipt = await waitTask(started, setTask);
      const saved = await call("entry_get", { entryId: receipt.entryId }).catch(
        () => null,
      );
      const oldExamples = new Set(match?.examples.map((x) => x.id));
      const oldAudio = new Set(
        match?.examples.flatMap((x) => x.audio.map((a) => a.id)),
      );
      const related =
        saved?.examples.filter((x) => receipt.exampleIds.includes(x.id)) ?? [];
      const newExamples = related.filter((x) => !oldExamples.has(x.id)).length;
      const newAudio = new Set(
        related.flatMap((x) =>
          x.audio
            .filter((a) => a.state === "ready" && !oldAudio.has(a.id))
            .map((a) => a.id),
        ),
      ).size;
      const detail = saved
        ? " · 新增例句 " +
          newExamples +
          " 条，原声 " +
          newAudio +
          " 段 · 主动收录 " +
          saved.collectionCount +
          " 次"
        : "";
      window.dispatchEvent(
        new CustomEvent("svl_collected", {
          detail: { text: saved?.text ?? text, sourceId: seed.sourceId },
        }),
      );
      onSaved(
        (receipt.created ? "已新增 " : "已合并到 ") +
          (saved?.text ?? text) +
          detail,
        receipt.entryId,
      );
    } catch (error) {
      setError(message(error));
    } finally {
      setBusy(false);
    }
  }
  async function cancelTask() {
    if (task && !["succeeded", "failed", "cancelled"].includes(task.state))
      await call("task_cancel", { taskId: task.id });
  }
  return (
    <Modal label="收录确认" busy={busy} onClose={onClose}>
      <header>
        <div>
          <p className="eyebrow">保存这次相遇</p>
          <h2>收录确认</h2>
        </div>
        <button
          className="icon-button"
          disabled={busy}
          onClick={onClose}
          aria-label="关闭收录窗口"
        >
          <UiIcon name="close" />
        </button>
      </header>

      {features.mobile && (
        <button
          disabled={busy || !text.trim()}
          onClick={() =>
            call("mobile_copy", { text })
              .then(() => setCopyNotice("已复制原文，未收录。"))
              .catch((e) => setError(message(e)))
          }
        >
          复制当前原文
        </button>
      )}
      {copyNotice && <p role="status">{copyNotice}</p>}
      <div className="field-row">
        <label>
          类型
          <select
            value={kind}
            disabled={busy}
            onChange={(event) => {
              setKind(event.target.value);
              change();
            }}
          >
            <option value="word">单词</option>
            <option value="phrase">短语</option>
            <option value="sentence">整句</option>
          </select>
        </label>
        <label className="grow">
          原文
          <input
            value={text}
            disabled={busy}
            onChange={(event) => {
              setText(event.target.value);
              change();
            }}
            data-modal-autofocus
          />
        </label>
      </div>
      <label>
        语境释义
        <textarea
          value={meaning}
          disabled={busy}
          rows={2}
          onChange={(event) => {
            setMeaning(event.target.value);
            change();
          }}
          placeholder="可以先保存原文，之后再补充"
        />
      </label>
      <label>
        原句
        <textarea
          value={context}
          readOnly={Boolean(seed.example)}
          disabled={busy}
          rows={3}
          onChange={(event) => {
            setContext(event.target.value);
            change();
          }}
          placeholder="没有自动上下文时可手动补充"
        />
      </label>
      {(seed.example || seed.sourceTitle) && (
        <details className="source-options">
          <summary>
            来源与原声
            {seed.example ? (saveAudio ? " · 保存原声" : " · 不保存原声") : ""}
          </summary>
          {seed.example && (
            <p className="muted">
              {seed.locationKey?.startsWith("practice:")
                ? "原句和时间位置来自已导入课程；需要纠正时，请修订课程包后重新导入。"
                : seed.locationKey?.startsWith("watch-ocr:")
                  ? "原句来自已核对的暂停帧；原声区间由你手动选择，不是字幕自动识别的起止时间。"
                  : features.mobile
                    ? "原句来自所选对白，本次保存会保留来源和时间。"
                    : "原句来自已选对白；需要纠正文字或时间时，可先在预习面板中修改。"}
            </p>
          )}
          {seed.sourceTitle && (
            <p className="muted">
              来源：{seed.sourceTitle}。自动语境可在上方补充或修订。
            </p>
          )}
          {seed.example && (
            <label className="check-label">
              <input
                type="checkbox"
                checked={saveAudio}
                disabled={busy}
                onChange={(event) => setSaveAudio(event.target.checked)}
              />
              保存对应原声，之后复习时使用
            </label>
          )}
        </details>
      )}

      {features.mobile && (
        <details className="supplementary-lookup">
          <summary>按需查询／中文转英文</summary>
          <MobileQuery
            text={text}
            context={context}
            seed={seed}
            apply={(value) => {
              setText(value.text);
              setKind(value.kind);
              setMeaning(value.meaning);
              setContext(value.context);
              change();
            }}
          />
        </details>
      )}
      {!seed.example && text.trim() && <SystemSpeech text={text} />}
      <button
        className="secondary"
        onClick={explain}
        disabled={busy || !text.trim()}
      >
        {features.mobile ? "离线查词" : "本地解释"}
      </button>
      {explanation && (
        <div className="suggestion">
          <strong>{explanation.meaning}</strong>
          <p>{explanation.translation}</p>
          <p className="muted">{explanation.notes}</p>
          <button
            className="text-button"
            onClick={() => {
              setMeaning(
                kind === "sentence"
                  ? explanation.translation
                  : explanation.meaning,
              );
              change();
            }}
            disabled={busy}
          >
            采用这条释义
          </button>
        </div>
      )}
      {!features.mobile && (
        <details className="supplementary-lookup">
          <summary>联网查询</summary>
          <OnlineLookup
            key={text}
            text={text}
            onMeaning={(value) => {
              setMeaning(value);
              change();
            }}
          />
        </details>
      )}
      {prepared && prepared.matches.length > 0 && (
        <div className="merge-choice">
          <h3>保存到哪里</h3>
          <label className="check-label">
            <input
              type="radio"
              checked={target === "create"}
              onChange={() => setTarget("create")}
              disabled={busy}
            />
            新建词条
          </label>
          {prepared.matches.map((entry) => (
            <label className="check-label" key={entry.id}>
              <input
                type="radio"
                checked={target === entry.id}
                onChange={() => setTarget(entry.id)}
                disabled={busy}
              />
              <span>
                合并到 <strong>{entry.text}</strong> ·{" "}
                {entry.meanings.map((value) => value.text).join("；") ||
                  "暂无释义"}
                <small>
                  保留已有 {entry.examples.length}{" "}
                  条例句和学习历史，追加本次资料
                </small>
              </span>
            </label>
          ))}
        </div>
      )}
      {busy && (
        <div className="inline-status">
          {task?.message ?? "正在处理…"}
          {task && (
            <button className="text-button" onClick={cancelTask}>
              取消本次任务
            </button>
          )}
        </div>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {alreadyKnown && (
        <p className="muted">
          已标记我已掌握；再次确认收录会恢复展示，保存本次语境并提高复习优先级。
        </p>
      )}
      <footer>
        {features.knownTargetPreferences && (
          <button
            className="secondary"
            onClick={markKnown}
            disabled={busy || !text.trim()}
          >
            我已掌握，以后跳过
          </button>
        )}
        <button className="secondary" onClick={onClose} disabled={busy}>
          暂不收录
        </button>
        {prepared ? (
          <>
            <button className="secondary" disabled={busy} onClick={prepare}>
              重新检查匹配
            </button>
            <button className="primary" disabled={busy} onClick={commit}>
              确认{target === "create" ? "收录" : "合并"}
            </button>
          </>
        ) : (
          <button
            className="primary"
            disabled={busy || !text.trim()}
            onClick={prepare}
          >
            检查已有词条
          </button>
        )}
      </footer>
    </Modal>
  );
}
