import { useEffect, useRef, useState } from "react";
import { emit } from "@tauri-apps/api/event";
import { call, message, uid, waitTask } from "../api";
import type { RelatedVideos } from "../generated/ipc";
import { chooseTranslationDirectory } from "../episodes/offlineTranslation";

export function RelatedEpisodes({
  path,
  loaded,
}: {
  path: string;
  loaded: boolean;
}) {
  const [pending, setPending] = useState<{
    path: string;
    videos: RelatedVideos;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [fileTranslation, setFileTranslation] = useState(false);
  const [includeExisting, setIncludeExisting] = useState(false);
  const [error, setError] = useState<{ path: string; message: string } | null>(
    null,
  );
  const decided = useRef(new Set<string>());
  useEffect(() => {
    let disposed = false;
    setPending(null);
    setFileTranslation(false);
    setIncludeExisting(false);
    setError(null);
    if (loaded && path) {
      call("watch_related_videos", { path })
        .then((videos) => {
          if (!disposed && videos && !decided.current.has(videos.key)) {
            setPending({ path, videos });
          }
        })
        .catch((e) => {
          if (!disposed)
            setError({ path, message: `同目录剧集检查未完成：${message(e)}` });
        });
    }
    return () => {
      disposed = true;
    };
  }, [path, loaded]);

  async function confirm(value: NonNullable<typeof pending>, paths: string[]) {
    setBusy(true);
    setError(null);
    try {
      const offlineDirectory = fileTranslation ? await chooseTranslationDirectory() : null;
      if (fileTranslation && !offlineDirectory) return;
      const task = await call("import_start", {
        paths,
        offlineDirectory,
        includeExisting: fileTranslation && includeExisting,
        operationId: uid(),
      });
      decided.current.add(value.videos.key);
      setPending((current) => (current === value ? null : current));
      // The existing task page owns progress, cancellation and errors, even after navigation.
      void waitTask(task)
        .then(() => emit("watch_sources_updated"))
        .catch(() => {});
    } catch (e) {
      setError({ path: value.path, message: message(e) });
    } finally {
      setBusy(false);
    }
  }

  if (!loaded || !path) return null;
  const visibleError = error?.path === path ? error.message : "";
  const value = pending?.path === path ? pending : null;
  if (!value)
    return visibleError ? (
      <p className="watch-related muted" role="status">
        {visibleError}
      </p>
    ) : null;
  const paths = fileTranslation ? value.videos.allPaths : value.videos.paths;
  return (
    <section className="watch-related" aria-label="发现同目录剧集">
      <strong>是否导入同目录完整剧集？</strong>
      <p>
        此文件夹中有《{value.videos.series}》{value.videos.total} 集。
        {fileTranslation
          ? "包含当前播放和已导入的剧集，已有资料直接复用。"
          : `另有 ${paths.length} 集待导入。当前视频继续播放。`}
      </p>
      <details>
        <summary>
          {fileTranslation ? "查看离线翻译范围" : "查看待导入文件"}（{paths.length}）
        </summary>
        <small>{value.videos.directory}</small>
        <ul>
          {paths.map((file) => (
            <li key={file}>{file.split(/[\\/]/).pop()}</li>
          ))}
        </ul>
      </details>
      <label className="check-label">
        <input type="checkbox" checked={fileTranslation} disabled={busy}
          onChange={(event) => setFileTranslation(event.target.checked)} />
        离线翻译 · 全部剧集合并为一个 JSON 文件，跳过本地 AI
      </label>
      {fileTranslation && (
        <label className="check-label">
          <input type="checkbox" checked={includeExisting} disabled={busy}
            onChange={(e) => setIncludeExisting(e.target.checked)} />
          包含已翻译的原文，供重新翻译
        </label>
      )}
      {visibleError && (
        <p role="alert" className="error">
          {visibleError}
        </p>
      )}
      <div className="watch-playlist-actions">
        <button
          className="primary"
          disabled={busy}
          onClick={() => void confirm(value, paths)}
        >
          {busy ? "正在安排…" : fileTranslation
            ? `准备全部 ${paths.length} 集的离线翻译`
            : `导入其余 ${paths.length} 集`}
        </button>
        <button
          disabled={busy}
          onClick={() => {
            decided.current.add(value.videos.key);
            setPending(null);
          }}
        >
          {fileTranslation ? "取消" : "仅导入当前集"}
        </button>
      </div>
    </section>
  );
}
