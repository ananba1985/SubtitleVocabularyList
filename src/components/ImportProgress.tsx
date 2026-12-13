import type { TaskSnapshot } from "../types";

type Progress = {
  sources: unknown[];
  reused: number;
  processingMs: number;
  finishedAt: number;
};

function estimate(task: TaskSnapshot) {
  const data = task.result as Progress | null;
  if (!data?.processingMs || task.current >= task.total) return null;
  // Reopening cached episodes is much quicker than recognizing new ones.
  const fresh = data.sources.length - data.reused;
  if (!fresh) return null;
  const average = data.processingMs / fresh;
  const remaining = average * (task.total - task.current) - (task.updatedAt - data.finishedAt);
  const minutes = Math.ceil(remaining / 60000);
  const time = minutes >= 60
    ? Math.floor(minutes / 60) + " 小时 " + (minutes % 60) + " 分钟"
    : minutes > 1 ? minutes + " 分钟" : "不到 1 分钟";
  return (
    <span className="muted">
      新导入平均 {Math.max(1, Math.round(average / 1000))} 秒/集
      {remaining > 0 && " · 预计还需" + time}
    </span>
  );
}

export function ImportProgress({ task, onTasks }: {
  task: TaskSnapshot;
  onTasks?: () => void;
}) {
  return (
    <div className="import-progress">
      <div className="import-progress-summary">
        <strong>
          {task.total ? `已处理 ${task.current} / ${task.total} 集` : "剧集导入"}
        </strong>
        {task.state === "running" && estimate(task)}
        {onTasks && <button className="text-button" onClick={onTasks}>查看后台任务</button>}
      </div>
      {task.total > 0 && (
        <progress aria-label="剧集导入总进度" value={task.current} max={task.total} />
      )}
      <span>{task.message || "等待导入…"}</span>
    </div>
  );
}
