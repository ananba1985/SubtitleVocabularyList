import { useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { call, message, terminal, uid, waitTask } from "../api";
import type { TaskUpdate } from "../taskUpdates";

/** Personal builds connect in the foreground. Data exchange remains opt-in. */
export function useAutomaticSync(ready: boolean, changed: () => void) {
  const trigger = useRef(() => {});
  const onChanged = useRef(changed);
  onChanged.current = changed;
  const [notice, setNotice] = useState("");
  useEffect(() => {
    if (!ready) return;
    let disposed = false, running = false, requested = false;
    const episodes = new Set<string>();
    const exchanges = ["sync", "sync_resolve", "prepared_episodes_sync", "prepared_episode_download"];
    let timer: ReturnType<typeof setTimeout> | undefined;
    const unlisten: Array<() => void> = [];
    function schedule() {
      clearTimeout(timer);
      if (!running && !disposed) timer = setTimeout(() => void drain(), 300);
    }
    function request() {
      requested = true;
      schedule();
    }
    async function drain() {
      if (disposed || running || (!requested && !episodes.size) || document.hidden) return;
      running = true;
      let waiting = true;
      try {
        const [initial, settings, tasks] = await Promise.all([
          call("device_sync_get"), call("settings_get"), call("tasks_list"),
        ]);
        let device = initial;
        if (!disposed && device.autoConnect && !settings.offlineMode && !document.hidden &&
            device.network.foreground && device.network.connected &&
            !tasks.some((task) => task.kind === "site_connection" && !terminal(task))) {
          setNotice("正在自动连接电脑使用的账号…");
          try {
            const task = await call("connection_start", { operationId: uid(), replace: false });
            await waitTask(task);
            device = await call("device_sync_get");
            if (!disposed) setNotice("");
          } catch (error) {
            if (!disposed) setNotice(message(error));
            return;
          } finally {
            if (!disposed) onChanged.current();
          }
        }
        if (disposed || !device.preferences.autoSync || !device.currentAccount || device.bindingRequired) {
          requested = false;
          episodes.clear();
          return;
        }
        // Retain just the indexed sources until the device returns online or the active sync finishes.
        waiting = settings.offlineMode || !device.network.connected || !device.network.foreground ||
          tasks.some((task) => exchanges.includes(task.kind) && !terminal(task));
        if (waiting) return;
        let issue = "";
        if (episodes.size) {
          const sourceIds = [...episodes];
          episodes.clear();
          try {
            const task = await call("prepared_episodes_sync", { sourceIds, operationId: uid() });
            const report = await waitTask(task);
            issue = report.issues[0] ?? "";
          } catch (error) {
            issue = `剧集资料暂未同步：${message(error)}`;
          }
        }
        if (requested && !disposed && !document.hidden) {
          requested = false;
          const task = await call("sync_start", { operationId: uid() });
          await waitTask(task);
        }
        if (!disposed) { setNotice(issue); onChanged.current(); }
      } catch (error) {
        if (!disposed) setNotice(`自动同步暂未完成：${message(error)}`);
      } finally {
        running = false;
        if (!waiting && (requested || episodes.size) && !disposed) schedule();
      }
    }
    trigger.current = request;
    const subscribe = <T,>(name: string, receive: (payload: T) => void) => {
      listen<T>(name, ({ payload }) => { if (!disposed) receive(payload); })
        .then((stop) => { if (disposed) stop(); else unlisten.push(stop); })
        .catch((error) => { if (!disposed) setNotice(message(error)); });
    };
    subscribe("mobile_resumed", request);
    subscribe<TaskUpdate>("task_updated", (task) => {
      if (task.kind === "site_connection" && task.state === "succeeded") setNotice("");
      else if (task.kind === "collection" && task.state === "succeeded") request();
      else if (["video_index", "video_batch"].includes(task.kind) && task.state === "succeeded") {
        const studies = Array.isArray(task.result) ? task.result : [task.result];
        for (const study of studies) {
          if (study && typeof study === "object" && "sourceId" in study && typeof study.sourceId === "string")
            episodes.add(study.sourceId);
        }
        if (episodes.size) schedule();
      } else if (exchanges.includes(task.kind) && terminal(task) && (requested || episodes.size)) schedule();
    });
    const visible = () => { if (!document.hidden) request(); };
    document.addEventListener("visibilitychange", visible);
    window.addEventListener("online", request);
    request();
    return () => {
      disposed = true; clearTimeout(timer); unlisten.forEach((stop) => stop());
      document.removeEventListener("visibilitychange", visible);
      window.removeEventListener("online", request);
      trigger.current = () => {};
    };
  }, [ready]);
  return { request: () => trigger.current(), notice };
}
