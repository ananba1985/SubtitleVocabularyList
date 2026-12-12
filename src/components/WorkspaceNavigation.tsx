import { UiIcon } from "./UiIcon";
import { useEffect, useState } from "react";
import brandIcon from "../assets/icon.svg";

export const workspaceLabels = {
  home: "学习首页",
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
  "home",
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
  due,
  failed,
  collapsed,
  onCollapse,
  onHelp,
  network,
  offline,
  version,
}: {
  current: WorkspaceTab;
  onSelect: (tab: WorkspaceTab) => void;
  activeTasks: number;
  due: number;
  failed: number;
  collapsed: boolean;
  onCollapse: () => void;
  onHelp: () => void;
  network: string;
  offline: boolean;
  version?: string;
}) {
  const [expanded, setExpanded] = useState(false);
  const auxiliaryCurrent = auxiliary.some((item) => item === current);
  useEffect(() => {
    if (auxiliaryCurrent) setExpanded(true);
  }, [current, auxiliaryCurrent]);

  const taskStatus =
    (failed ? "，有任务失败" : "") +
    (activeTasks ? `，${activeTasks} 个任务进行中` : "");
  const item = (tab: WorkspaceTab) => (
    <button
      type="button"
      key={tab}
      title={workspaceLabels[tab]}
      aria-label={
        workspaceLabels[tab] +
        (tab === "reviews" && due ? "，" + due + " 项到期" : "") +
        (tab === "tasks" ? taskStatus : "")
      }
      aria-current={current === tab ? "page" : undefined}
      onClick={() => {
        if (daily.some((item) => item === tab)) setExpanded(false);
        onSelect(tab);
      }}
    >
      <UiIcon name={tab} />
      <span>{workspaceLabels[tab]}</span>
      {tab === "reviews" && due > 0 && <span className="nav-count">{due}</span>}
      {tab === "tasks" && failed > 0 && (
        <span className="nav-count issue" aria-label="任务失败">
          !
        </span>
      )}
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
        <button
          className="nav-collapse"
          aria-pressed={collapsed}
          onClick={onCollapse}
          aria-label={collapsed ? "展开导航" : "收起导航"}
          title={collapsed ? "展开导航" : "收起导航"}
        >
          {collapsed ? (
            <UiIcon name="sidebar" />
          ) : (
            <img className="brand-mark" src={brandIcon} alt="" />
          )}
        </button>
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
            title="更多功能"
            aria-label={"更多功能" + (expanded ? "" : taskStatus)}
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
            {!expanded && failed > 0 && (
              <span className="nav-count issue" title="有任务未完成">
                !
              </span>
            )}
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
            <button
              type="button"
              title="快捷键说明（F1）"
              aria-label="快捷键说明"
              aria-haspopup="dialog"
              aria-keyshortcuts="F1"
              onClick={onHelp}
            >
              <UiIcon name="help" />
              <span>快捷键说明</span>
              <span className="nav-key" aria-hidden="true">
                F1
              </span>
            </button>
          </div>
        </div>
      </nav>
      <div
        className="sidebar-footer"
        role="status"
        aria-label={network}
        title={version ? `${network} · v${version}` : network}
      >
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
