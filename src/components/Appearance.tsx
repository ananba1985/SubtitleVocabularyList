import { workspaceLabels, type WorkspaceTab } from "./WorkspaceNavigation";
const palette = window.matchMedia("(prefers-color-scheme: dark)");
const pages: WorkspaceTab[] = [
  "home",
  "library",
  "watch",
  "practice",
  "reviews",
  "assessment",
  "episodes",
];
export function startPage() {
  const tab = localStorage.getItem("svl:start") as WorkspaceTab;
  return pages.includes(tab) ? tab : "home";
}
function apply() {
  const root = document.documentElement;
  const choice = localStorage.getItem("svl:theme") ?? "system";
  root.dataset.theme =
    choice === "system" ? (palette.matches ? "dark" : "light") : choice;
  root.dataset.density = localStorage.getItem("svl:density") ?? "normal";
}
export function initializeAppearance() {
  apply();
  palette.addEventListener("change", apply);
  window.addEventListener("storage", apply);
}
function change(key: string, value: string) {
  localStorage.setItem("svl:" + key, value);
  apply();
}
export function Appearance({ mobile = false }: { mobile?: boolean }) {
  return (
    <div className="appearance">
      <label>
        主题
        <select
          defaultValue={localStorage.getItem("svl:theme") ?? "system"}
          onChange={(e) => change("theme", e.target.value)}
        >
          <option value="system">跟随系统</option>
          <option value="light">浅色</option>
          <option value="dark">深色</option>
        </select>
      </label>
      {!mobile && (
        <>
          <label>
            列表密度
            <select
              defaultValue={localStorage.getItem("svl:density") ?? "normal"}
              onChange={(e) => change("density", e.target.value)}
            >
              <option value="normal">舒适</option>
              <option value="compact">紧凑</option>
            </select>
          </label>
          <label>
            默认启动页
            <select
              defaultValue={startPage()}
              onChange={(e) => change("start", e.target.value)}
            >
              {pages.map((tab) => (
                <option key={tab} value={tab}>
                  {workspaceLabels[tab]}
                </option>
              ))}
            </select>
          </label>
        </>
      )}
      <small>外观偏好自动保存在本机。</small>
    </div>
  );
}
