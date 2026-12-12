import { useEffect, useState } from "react";
import { call, message } from "../api";
import type {
  LibraryRow,
  StudyCounts,
  StudyResume,
  WatchProgress,
} from "../generated/ipc";
import { UiIcon } from "./UiIcon";
import type { WorkspaceTab } from "./WorkspaceNavigation";

export function HomeView({
  counts,
  refreshKey,
  active,
  failed,
  go,
  entry,
  watch,
  episode,
  practice,
  lookup,
  add,
}: {
  counts?: StudyCounts;
  refreshKey: number;
  active: number;
  failed: number;
  go: (tab: WorkspaceTab) => void;
  entry: (id: string) => void;
  watch: (source: { sourceId?: string; path?: string }) => void;
  episode: (id: string) => void;
  practice: (id: string) => void;
  lookup: () => void;
  add: () => void;
}) {
  const [resume, setResume] = useState<StudyResume>();
  const [rows, setRows] = useState<LibraryRow[]>([]);
  const [video, setVideo] = useState<WatchProgress | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    function report(e: unknown) {
      if (live) setError(message(e));
    }
    setError("");
    void call("study_resume")
      .then((x) => {
        if (live) setResume(x);
      })
      .catch(report);
    void call("watch_progress_get")
      .then((x) => {
        if (live) setVideo(x);
      })
      .catch(report);
    void call("library_rows", {
      search: "",
      kind: "",
      filter: "",
      order: "new",
      sourceId: "",
      offset: 0,
    })
      .then((x) => {
        if (live) setRows(x.slice(0, 5));
      })
      .catch(report);
    return () => {
      live = false;
    };
  }, [refreshKey]);
  const position = Math.floor(video?.position ?? 0);
  return (
    <section className="study-home">
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <div className="home-today">
        <div>
          <h2>今日学习</h2>
          <p className="muted">
            到期 {counts?.due ?? "…"} 项　·　易忘 {counts?.leech ?? "…"}{" "}
            词　·　今日新增 {counts?.added ?? "…"} 条
          </p>
        </div>
        <div className="actions">
          {!!counts?.leech && (
            <button onClick={() => go("leech")}>练习易忘词</button>
          )}
          {!!counts?.due ? (
            <button className="primary" onClick={() => go("reviews")}>
              开始复习
            </button>
          ) : (
            <button className="primary" onClick={add}>
              收录词条
            </button>
          )}
        </div>
      </div>
      <div className="home-links">
        <button
          onClick={() => (video ? watch({ path: video.path }) : go("watch"))}
        >
          <UiIcon name="watch" />
          <strong>{video ? "继续观看" : "边看边学"}</strong>
          <small>
            {video
              ? Math.floor(position / 60) +
                ":" +
                String(position % 60).padStart(2, "0") +
                " · " +
                video.path.split(/[\\/]/).pop()
              : "打开本地视频"}
          </small>
        </button>
        <button onClick={() => go("practice")}>
          <UiIcon name="practice" />
          <strong>{resume?.reading ? "继续听读" : "听读与听写"}</strong>
          <small>
            {resume?.reading
              ? "第 " +
                resume.chapter +
                " 章第 " +
                resume.sentence +
                " 句 · " +
                resume.reading
              : "从示例、文本或课程开始"}
          </small>
        </button>
        <button onClick={lookup}>
          <UiIcon name="library" />
          <strong>查词与翻译</strong>
          <small>输入英文，查询并收录</small>
        </button>
      </div>
      {!!(active + failed) && (
        <button className="home-tasks" onClick={() => go("tasks")}>
          后台任务　进行中 {active} · 失败 {failed}　查看详情 ›
        </button>
      )}
      {resume && (
        <div className="home-lists">
          <section>
            <div className="toolbar">
              <h2>最近新增</h2>
              <button className="text-button" onClick={() => go("library")}>
                全部词条
              </button>
            </div>
            {rows.map((r) => (
              <button
                key={r.id}
                className="home-row"
                onClick={() => entry(r.id)}
              >
                <strong>{r.text}</strong>
                <small>{r.definition || "待补释义"}</small>
              </button>
            ))}
            {!rows.length && (
              <p className="muted">
                从查词或视频暂停画面收录第一条词汇，再来这里复习。
              </p>
            )}
          </section>
          <section>
            <div className="toolbar">
              <h2>最近剧集</h2>
              <button className="text-button" onClick={() => go("episodes")}>
                剧集预习
              </button>
            </div>
            {resume.episodes.map((e) => (
              <div key={e.id} className="home-row">
                <strong title={e.title}>{e.title}</strong>
                <div className="actions">
                  {e.video && (
                    <button onClick={() => watch({ sourceId: e.id })}>
                      观看
                    </button>
                  )}
                  <button onClick={() => episode(e.id)}>预习</button>
                  {e.video && (
                    <button onClick={() => practice(e.id)}>听写</button>
                  )}
                </div>
              </div>
            ))}
            {!resume.episodes.length && (
              <p className="muted">
                在「剧集预习」导入视频后，可直接练习其中的对白。
              </p>
            )}
          </section>
        </div>
      )}
    </section>
  );
}
