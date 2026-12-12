const paths = {
  search: "M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 0 1 15 0Zm-2.2 5.3L21 21",
  home: "m3 10 9-7 9 7v10h-6v-7H9v7H3Z",
  sidebar: "M3 4h18v16H3ZM9 4v16",
  help: "M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0Zm-13-3a3 3 0 1 1 4 3c-1 .4-1 1-1 2m0 3h.01",
  library:
    "M5 4h13a1 1 0 0 1 1 1v15H6a2 2 0 0 1-2-2V5a1 1 0 0 1 1-1ZM4 17h15M8 8h7m-7 4h7",
  watch:
    "M5 5h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Zm5 4 5 3-5 3Z",
  practice:
    "M4 13v-1a8 8 0 0 1 16 0v1M4 12h2a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2H4Zm16 0h-2a2 2 0 0 0-2 2v3a2 2 0 0 0 2 2h2Z",
  reviews: "M4 11a8 8 0 1 1 2 6m-2-1v4h4m1-8 2 2 4-4",
  assessment: "M4 20h16M7 16v-4m5 4V5m5 11V8",
  episodes: "M4 5h16v14H4zm4 5h8m-8 4h5",
  leech:
    "M12 3l2.7 5.5 6.1.9-4.4 4.3 1 6.1-5.4-2.9-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z",
  sync: "M4 8h15m-4-4 4 4-4 4m5 4H5m4-4-4 4 4 4",
  tasks: "M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01",
  settings: "M4 7h6m4 0h6M4 17h10m4 0h2M10 4v6m4 4v6",
  account:
    "M16 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM5 20v-2a4 4 0 0 1 4-4h6a4 4 0 0 1 4 4v2",
  expand: "m7 10 5 5 5-5",
  add: "M5 12h14m-7-7v14",
  capture: "M9 4H4v5m11-5h5v5M4 15v5h5m11-5v5h-5M8 12h8",
  back: "m10 6-6 6 6 6m-6-6h16",
  up: "m6 10 6-6 6 6m-6-6v16",
  down: "m6 14 6 6 6-6m-6 6V4",
  play: "M8 5v14l11-7Z",
  pause: "M8 5v14M16 5v14",
  fullscreen: "M9 4H4v5m11-5h5v5M4 15v5h5m11-5v5h-5",
  sound: "M3 9h4l5-4v14l-5-4H3Zm13-1a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14",
  silent: "M3 9h4l5-4v14l-5-4H3Zm13 0 6 6m0-6-6 6",
  replay: "M4 10a8 8 0 1 1 1 7M4 5v5h5",
  folder: "M3 6h7l2 2h9v11H3Z",
  stop: "M7 7h10v10H7Z",
  close: "m6 6 12 12M18 6 6 18",
} as const;

export function UiIcon({ name }: { name: keyof typeof paths }) {
  return (
    <svg
      className="ui-icon"
      viewBox="0 0 24 24"
      width="16"
      height="16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d={paths[name]} />
    </svg>
  );
}
