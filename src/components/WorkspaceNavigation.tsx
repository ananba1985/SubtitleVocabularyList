import { UiIcon } from "./UiIcon";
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
      <UiIcon name={tab} />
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
            <UiIcon name="expand" />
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
