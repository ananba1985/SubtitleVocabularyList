import { useState } from "react";
import { call, message, uid, waitTask } from "../api";
import type { EpisodeSyncResult, TaskSnapshot } from "../generated/ipc";
import { useRuntimeFeatures } from "../runtimeFeatures";

export function EpisodeSyncReport({ report }: { report: EpisodeSyncResult }) {
  const { mobile } = useRuntimeFeatures();
  const { transferred, unchanged, unavailable, issues } = report;
  return (
    <div role="status" className="task-result">
      {transferred + unchanged + unavailable + issues.length === 0
        ? mobile ? "请先在手机上打开视频或导入目录，以便匹配剧集。" : "本机暂无可同步的剧集。"
        : `剧集资料已${mobile ? "下载" : "上传"} ${transferred} 集，${unchanged} 集已是最新。`}
      {unavailable > 0 && `另有 ${unavailable} 集在云端还没有匹配的资料。`}
      {issues.length > 0 && (
        <details open={issues.length === 1}>
          <summary>查看 {issues.length} 项未同步原因</summary>
          {issues.map((issue, index) => <p key={index}>{issue}</p>)}
        </details>
      )}
    </div>
  );
}

export function EpisodeSyncButton({ disabled, sourceId }: { disabled?: boolean; sourceId?: string }) {
  const [task, setTask] = useState<TaskSnapshot | null>(null);
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState<EpisodeSyncResult>();
  const [error, setError] = useState("");
  async function sync() {
    setBusy(true);
    setError("");
    setReport(undefined);
    try {
      const started = await call("prepared_episodes_sync", {
        sourceIds: sourceId ? [sourceId] : null, operationId: uid(),
      });
      setTask(started);
      setReport(await waitTask(started, setTask));
    } catch (e) {
      setError(message(e));
    } finally {
      setTask(null);
      setBusy(false);
    }
  }
  return (
    <div>
      <div className="actions">
        <button disabled={disabled || busy} onClick={sync}>
          {busy ? "正在同步…" : sourceId ? "同步本集字幕和译文" : "同步全部剧集到手机"}
        </button>
        {task && <button onClick={() => void call("task_cancel", { taskId: task.id })
          .catch((e) => setError(message(e)))}>取消同步</button>}
      </div>
      {!sourceId && <p className="muted">上传本机已导入剧集的字幕、译文和词义到同账号服务器，不上传视频。手机打开同版视频即可匹配。</p>}
      {task && <p role="status">{task.message} {task.total > 0 && `${task.current} / ${task.total}`}</p>}
      {report && <EpisodeSyncReport report={report} />}
      {error && <p className="error" role="alert">{error}</p>}
    </div>
  );
}
