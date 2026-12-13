import { useCallback, useEffect, useState } from "react";
import { call, message, uid, waitTask } from "../api";
import { useRuntimeFeatures } from "../runtimeFeatures";
import { EpisodeSyncReport } from "./EpisodeSync";
import type { EpisodeSyncResult } from "../generated/ipc";
import type {
  ConnectionStatus,
  SyncStatus,
  SyncConflict,
  SyncBundle,
} from "../types";

const conflictFields: Record<string, string> = {
  "entry.text": "词条文字",
  "entry.kind": "词条类型",
  "meanings.text": "释义",
  "examples.text": "原句",
  "examples.start_ms": "原声开始位置",
  "examples.end_ms": "原声结束位置",
  "sources.title": "来源名称",
};

export function SyncView({
  onChanged,
  refreshKey = 0,
  autoConnect = false,
  meteredAudio,
}: {
  onChanged: () => void;
  refreshKey?: number;
  autoConnect?: boolean;
  meteredAudio?: { localBytes: number; limitBytes: number };
}) {
  const { mobile } = useRuntimeFeatures();
  const [includeEpisodes, setIncludeEpisodes] = useState(true);
  const [episodeReport, setEpisodeReport] = useState<EpisodeSyncResult | null>(null);
  const [connection, setConnection] = useState<ConnectionStatus | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const [status, setStatus] = useState<SyncStatus | null>(null),
    [conflicts, setConflicts] = useState<SyncConflict[]>([]),
    [targets, setTargets] = useState<Record<string, string>>({}),
    [taskId, setTaskId] = useState<string | null>(null),
    [notice, setNotice] = useState("");
  const refresh = useCallback(async () => {
    const [next, progress, pending] =
      await Promise.all([
        call("connection_status"),
        call("sync_status"),
        call("sync_conflicts"),
      ]);
    setConnection(next);
    setStatus(progress);
    setConflicts(pending);
  }, []);
  useEffect(() => {
    refresh().catch((e) => setError(message(e)));
  }, [refresh, refreshKey]);
  useEffect(() => {
    if (connection?.state === "connected") setError("");
  }, [connection?.state]);
  async function run(
    command: "connection_start" | "connection_check",
    replace = false,
  ) {
    setBusy(true);
    setError("");
    try {
      const operationId = uid();
      const task =
        command === "connection_start"
          ? await call(command, { operationId, replace })
          : await call(command, { operationId });
      setTaskId(task.id);
      await waitTask(task);
      await refresh();
      onChanged();
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
      setTaskId(null);
    }
  }
  async function synchronize(allowMetered = false) {
    setBusy(true);
    setError("");
    setNotice("");
    setEpisodeReport(null);
    try {
      const task = await call(
        allowMetered ? "sync_metered_start" : "sync_start",
        {
          operationId: uid(),
          includeEpisodes,
        },
      );
      setTaskId(task.id);
      const result = await waitTask(task);
      setEpisodeReport(result.episodes);
      setNotice(
        `已拉取 ${result.pulled} 次词条变更，发送 ${result.pushed} 份词条资料。${result.conflicts ? `还有 ${result.conflicts} 项词条需要确认。` : ""}`,
      );
      onChanged();
    } catch (e) {
      setError(message(e));
    } finally {
      setTaskId(null);
      setBusy(false);
      await refresh().catch((e) => setError(message(e)));
      onChanged();
    }
  }
  async function resolve(conflict: SyncConflict, choice: string) {
    setBusy(true);
    setError("");
    try {
      const task = await call("sync_resolve", {
        input: {
          conflictId: conflict.id,
          choice,
          targetEntryId:
            choice === "merge" ? (targets[conflict.id] ?? null) : null,
          expectedRemoteRevision: conflict.remoteRevision,
          expectedLocalRevision: conflict.local?.entry.revision ?? null,
          expectedTargetRevision:
            conflict.candidates.find((c) => c.id === targets[conflict.id])
              ?.revision ?? null,
        },
        operationId: uid(),
      });
      setTaskId(task.id);
      await waitTask(task);
      await refresh();
      setNotice("选择已保存。再次同步即可发送合并后的资料。");
      onChanged();
    } catch (e) {
      setError(message(e));
    } finally {
      setTaskId(null);
      setBusy(false);
    }
  }
  function summary(bundle: SyncBundle | null) {
    if (!bundle) return <p className="muted">尚未建立本地关联</p>;
    return (
      <>
        <strong>{bundle.entry.text}</strong>{" "}
        <small>版本 {bundle.entry.revision}</small>
        <ul>
          {bundle.tables.meanings.map((m) => (
            <li key={String(m.id)}>{String(m.text)}</li>
          ))}
        </ul>
        <p className="muted">
          {bundle.tables.examples.length} 条例句 ·{" "}
          {bundle.tables.media_assets.length} 份原声 ·{" "}
          {bundle.tables.collection_actions.length} 次收录 ·{" "}
          {bundle.tables.review_attempts.length} 条作答
        </p>
        {bundle.tables.examples.slice(0, 3).map((e) => (
          <p key={String(e.id)}>{String(e.text)}</p>
        ))}
      </>
    );
  }
  const connected = connection?.state === "connected";
  const awaitingApproval = connection?.state === "pending";
  const stateNames: Record<string, string> = {
    disconnected: "尚未连接",
    pending: "等待浏览器批准",
    request_unconfirmed: autoConnect ? "联网后或返回应用时会自动重试" : "站点尚未确认连接请求，请重试",
    connected: "已保存账号连接",
    expired: "连接已过期",
    rejected: "请求已拒绝",
    revoked: "访问已撤销",
  };
  return (
    <section className="settings-panel">
      <h2>English Practice</h2>
      <p>
        连接后可同步词条、释义、例句、原声和学习记录。视频文件、截图和系统语音缓存不会上传。
      </p>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="notice banner">
          {notice}
        </p>
      )}
      {episodeReport && <EpisodeSyncReport report={episodeReport} />}
      {connection && (
        <>
          {status && connection.accountScope && (
            <section className="sync-status">
              <strong>
                {status.pending} 个词条待同步 · {status.conflicts} 项待确认
              </strong>
              <p className="muted">
                {status.lastSuccessAt
                  ? "上次同步成功 " +
                    new Date(status.lastSuccessAt).toLocaleString()
                  : "本机暂无该账号的成功同步时间"}
              </p>
              {!!status.recent.length && (
                <details>
                  <summary>
                    查看最近 {status.recent.length} 个待同步词条
                  </summary>
                  {status.recent.map((r, i) => (
                    <p key={i}>
                      {r.title} · 关联 {r.recordings} 段原声 · {r.attempts}{" "}
                      次作答
                    </p>
                  ))}
                  <small>
                    同步包含词义与学习记录，原声仅传输站点缺少的文件。
                  </small>
                </details>
              )}
            </section>
          )}
          <p className="directory">{connection.siteUrl}</p>
          <p role="status">
            {stateNames[connection.state] ?? connection.state}
          </p>
          {connection.offline && (
            <p className="notice banner">
              已启用手动离线。
              {mobile
                ? "请在上方取消手动离线，再发起连接。"
                : "请在“本地设置”取消手动离线并保存，再发起连接。"}
              已有词库和测验仍可使用。
            </p>
          )}
          {connection.deviceName && (
            <p className="muted">连接设备：{connection.deviceName}</p>
          )}
          {connection.displayCode && (
            <div className="suggestion">
              <h3>核对连接码</h3>
              <p className="connection-code">{connection.displayCode}</p>
              <p>在浏览器登录并核对设备名和连接码，批准后返回此页检查连接。</p>
            </div>
          )}
          {connected && (
            <label className="check-label">
              <input type="checkbox" checked={includeEpisodes} disabled={busy}
                onChange={(event) => setIncludeEpisodes(event.target.checked)} />
              {mobile ? "同时下载手机已打开或已导入剧集的字幕、译文和词义"
                : "同时上传所有已导入剧集的完整字幕、译文和词义，供同账号手机使用"}
            </label>
          )}
          <div className="actions">
            {connected ? (
              <button
                className="primary"
                disabled={busy || connection.offline}
                onClick={() => synchronize()}
              >
                {includeEpisodes ? "立即同步全部资料" : "仅同步词库和学习记录"}
              </button>
            ) : (
              <button
                className={awaitingApproval ? undefined : "primary"}
                disabled={busy || connection.offline}
                onClick={() => run("connection_start")}
              >
                {connection.state === "disconnected" ? "连接账号" : "重试连接"}
              </button>
            )}
            {mobile && connected && meteredAudio && (
              <div className="suggestion">
                <p>
                  本机原声总量约{" "}
                  {(meteredAudio.localBytes / 1024 / 1024).toFixed(2)}{" "}
                  MiB；实际只发送缺少的原声。下载量由账号资料决定。
                </p>
                <p>
                  本次可授权上传与下载原声内容合计最多{" "}
                  {(meteredAudio.limitBytes / 1024 / 1024).toFixed(0)}{" "}
                  MiB。结束、失败或取消即失效；自动同步仍等待不计费网络。
                </p>
                <button
                  disabled={busy || connection.offline}
                  onClick={() => synchronize(true)}
                >
                  本次允许计费网络同步原声
                </button>
              </div>
            )}
            {taskId && (
              <button
                onClick={() =>
                  call("task_cancel", { taskId }).catch((e) =>
                    setError(message(e)),
                  )
                }
              >
                取消当前任务
              </button>
            )}
            {connection.authorizationUrl && (
              <button
                disabled={busy || connection.offline}
                onClick={() =>
                  call("connection_open").catch((e) => setError(message(e)))
                }
              >
                打开浏览器连接页
              </button>
            )}
            {!connected &&
              (connection.displayCode || connection.accountScope) && (
                <button
                  className={awaitingApproval ? "primary" : undefined}
                  disabled={busy || connection.offline}
                  onClick={() => run("connection_check")}
                >
                  {awaitingApproval ? "已批准，检查连接" : "检查连接"}
                </button>
              )}
            <button
              disabled={busy}
              onClick={() => refresh().catch((e) => setError(message(e)))}
            >
              刷新本机状态
            </button>
          </div>

          {connected && (
            <details>
              <summary>管理连接</summary>
              <div className="actions">
                <button
                  disabled={busy || connection.offline}
                  onClick={() => run("connection_check")}
                >
                  检查连接
                </button>
                <button
                  disabled={busy || connection.offline}
                  onClick={() => run("connection_start", true)}
                >
                  重新连接账号
                </button>
              </div>
            </details>
          )}
          {conflicts.map((conflict) => (
            <article className="suggestion" key={conflict.id}>
              <h3>{conflict.text}</h3>
              <p>
                {conflict.reason.replace(
                  /(entry|meanings|examples|sources)\.[a-z_]+/g,
                  (field) => conflictFields[field] ?? "同一项资料",
                )}
              </p>
              <div className="sync-comparison">
                <section>
                  <h4>本地资料</h4>
                  {summary(conflict.local)}
                </section>
                <section>
                  <h4>网站资料{conflict.remote.deleted ? "（已移除）" : ""}</h4>
                  {summary(conflict.remote)}
                </section>
              </div>
              <div className="actions">
                {conflict.remote.deleted ? (
                  <>
                    <button
                      disabled={busy || connection.offline}
                      onClick={() => resolve(conflict, "archive")}
                    >
                      本地归档，保留全部资料
                    </button>
                    <button
                      disabled={busy || connection.offline}
                      onClick={() => resolve(conflict, "restore")}
                    >
                      恢复并保留本地资料
                    </button>
                  </>
                ) : conflict.localId ? (
                  <>
                    <button
                      disabled={busy || connection.offline}
                      onClick={() => resolve(conflict, "local")}
                    >
                      保留本地文字，合并新增资料
                    </button>
                    <button
                      disabled={busy || connection.offline}
                      onClick={() => resolve(conflict, "remote")}
                    >
                      采用网站文字，合并新增资料
                    </button>
                  </>
                ) : (
                  <>
                    <select
                      aria-label={`为 ${conflict.text} 选择本地词条`}
                      value={targets[conflict.id] ?? ""}
                      onChange={(e) =>
                        setTargets({
                          ...targets,
                          [conflict.id]: e.target.value,
                        })
                      }
                    >
                      <option value="">选择本地词条</option>
                      {conflict.candidates.map((e) => (
                        <option key={e.id} value={e.id}>
                          {e.text} · {e.meanings.map((m) => m.text).join("；")}
                        </option>
                      ))}
                    </select>
                    <button
                      disabled={
                        busy || connection.offline || !targets[conflict.id]
                      }
                      onClick={() => resolve(conflict, "merge")}
                    >
                      合并到选中词条
                    </button>
                    <button
                      disabled={busy || connection.offline}
                      onClick={() => resolve(conflict, "new")}
                    >
                      独立保存
                    </button>
                  </>
                )}
              </div>
            </article>
          ))}
          <p className="muted">
            {mobile
              ? "连接凭据由 Android Keystore 保护。"
              : "连接凭据由 Windows 当前用户保护。"}
            可以在站点连接页撤销设备访问。
          </p>
          <p className="muted">
            {mobile
              ? "可在「连接与同步设置」中开启自动同步。"
              : "所有同步都由你主动发起。"}
          </p>
        </>
      )}
    </section>
  );
}
