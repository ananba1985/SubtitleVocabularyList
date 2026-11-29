import { useEffect, useState } from "react";
import brandIcon from "../assets/icon.svg";

export const workspaceLabels = {
  library: "我的单词本",
  watch: "边看边学",
  practice: "听读练习",
  reviews: "主动回忆测验",
  assessment: "水平测试",
  episodes: "观看前预习",
  leech: "易忘词专项",
  sync: "站点同步",
  tasks: "后台任务",
  settings: "本地设置",
} as const;

export type WorkspaceTab = keyof typeof workspaceLabels;

const daily = [
  "library",
  "watch",
  "practice",
  "reviews",
  "assessment",
] as const;
const auxiliary = ["episodes", "leech", "sync", "tasks", "settings"] as const;
const paths: Record<WorkspaceTab, string> = {
  library: "M5 4h13v16H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Zm-2 13h15M7 8h7m-7 4h7",
  watch: "M3 5h18v14H3zM10 9l5 3-5 3z",
  practice: "M4 13v-1a8 8 0 0 1 16 0v1M4 12h4v7H4zm12 0h4v7h-4z",
  reviews: "M4 12a8 8 0 1 1 2 5m-2-1v4h4m1-8 2 2 4-4",
  assessment: "M4 20h16M7 16v-4m5 4V5m5 11V8",
  episodes: "M4 5h16v14H4zm4 5h8m-8 4h5",
  leech:
    "M12 3l2.7 5.5 6.1.9-4.4 4.3 1 6.1-5.4-2.9-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z",
  sync: "M4 8h15m-4-4 4 4-4 4m5 4H5m4-4-4 4 4 4",
  tasks: "M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01",
  settings: "M4 7h6m4 0h6M4 17h10m4 0h2M10 4v6m4 4v6",
};

export function WorkspaceNavigation({
  current,
  onSelect,
  activeTasks,
  network,
  offline,
  version,
}: {
  current: WorkspaceTab;
  onSelect: (tab: WorkspaceTab) => void;
  activeTasks: number;
  network: string;
  offline: boolean;
  version?: string;
}) {
  const [expanded, setExpanded] = useState(false);
  const auxiliaryCurrent = auxiliary.some((item) => item === current);
  useEffect(() => {
    if (auxiliaryCurrent) setExpanded(true);
  }, [current, auxiliaryCurrent]);

  const item = (tab: WorkspaceTab) => (
    <button
      type="button"
      key={tab}
      aria-current={current === tab ? "page" : undefined}
      onClick={() => {
        if (daily.some((item) => item === tab)) setExpanded(false);
        onSelect(tab);
      }}
    >
      <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
        <path d={paths[tab]} />
      </svg>
      <span>{workspaceLabels[tab]}</span>
      {tab === "tasks" && activeTasks > 0 && (
        <span className="nav-count" aria-label={`${activeTasks} 个进行中`}>
          {activeTasks}
        </span>
      )}
    </button>
  );

  return (
    <aside className="sidebar">
      <div className="brand">
        <img className="brand-mark" src={brandIcon} alt="" />
        <span aria-label="SubtitleVocabularyList">
          Subtitle
          <br />
          VocabularyList
        </span>
      </div>
      <nav className="workspace-nav" aria-label="主导航">
        <div className="workspace-nav-daily">{daily.map(item)}</div>
        <div className="workspace-nav-auxiliary">
          <button
            type="button"
            className="workspace-nav-toggle"
            aria-expanded={expanded}
            aria-controls="workspace-auxiliary"
            onClick={() => setExpanded((value) => !value)}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
              <path d="m8 10 4 4 4-4" />
            </svg>
            <span>
              {!expanded && auxiliaryCurrent
                ? workspaceLabels[current]
                : "更多功能"}
            </span>
            {!expanded && activeTasks > 0 && (
              <span
                className="nav-count"
                aria-label={`${activeTasks} 个任务进行中`}
              >
                {activeTasks}
              </span>
            )}
          </button>
          <div id="workspace-auxiliary" hidden={!expanded}>
            {auxiliary.map(item)}
          </div>
        </div>
      </nav>
      <div className="sidebar-footer">
        <span
          className={`offline-dot${offline ? " is-offline" : ""}`}
          aria-hidden="true"
        />
        <span>{network}</span>
        {version && <small>v{version}</small>}
      </div>
    </aside>
  );
}
