import { useRef, useState, type PointerEvent } from "react";
import type { PlayerSnapshot } from "../generated/ipc";
import { UiIcon } from "./UiIcon";

function clock(seconds: number, hours: boolean) {
  const total = Math.floor(Math.max(0, seconds));
  const two = (n: number) => String(n).padStart(2, "0");
  const minutes = two(Math.floor(total / 60) % 60);
  return (
    (hours ? Math.floor(total / 3600) + ":" : "") +
    minutes +
    ":" +
    two(total % 60)
  );
}

export function WatchTransport({
  state,
  control,
}: {
  state: PlayerSnapshot;
  control: (action: string, value?: number, text?: string) => Promise<void>;
}) {
  const { duration, position, playing, sessionId } = state;
  const { speed, muted } = state.playback.preferences;
  const [preview, setPreview] = useState<number | null>(null);
  const [hover, setHover] = useState<number | null>(null);
  const drag = useRef<number | null>(null);
  const display = (seconds: number) => clock(seconds, duration >= 3600);
  const current = preview ?? Math.max(0, Math.min(position, duration));
  const fraction = duration > 0 ? current / duration : 0;
  const volume = muted ? "静音" : Math.round(state.volume) + "%";
  const seek = async (value: number) => {
    setPreview(value);
    await control("seek", value, sessionId);
    setPreview(null);
  };
  const targetTime = (event: PointerEvent<HTMLInputElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    // The 12px thumb travels between the two ends of the track.
    const fraction =
      (event.clientX - rect.left - 6) / Math.max(1, rect.width - 12);
    return Math.min(1, Math.max(0, fraction)) * duration;
  };
  const cancelDrag = () => {
    if (drag.current !== null) {
      drag.current = null;
      setPreview(null);
    }
    setHover(null);
  };
  return (
    <div className="watch-transport" role="group" aria-label="播放控制">
      <button
        className="watch-toggle"
        aria-label={playing ? "暂停" : "播放"}
        title={playing ? "暂停（空格）" : "播放（空格）"}
        onClick={() => void control("toggle")}
      >
        <UiIcon name={playing ? "pause" : "play"} />
      </button>
      <span className="watch-time">
        <span>{display(current)}</span> / {display(duration)}
      </span>
      <div className="watch-timeline">
        <input
          type="range"
          aria-label="播放进度"
          aria-valuetext={display(current) + "，总时长 " + display(duration)}
          min={0}
          max={duration || 1}
          step="any"
          value={current}
          disabled={duration <= 0}
          style={{ backgroundSize: fraction * 100 + "% 4px, 100% 4px" }}
          onPointerDown={(event) => {
            if (!event.isPrimary || event.button !== 0) return;
            event.preventDefault();
            event.currentTarget.focus({ preventScroll: true });
            event.currentTarget.setPointerCapture(event.pointerId);
            drag.current = event.pointerId;
            setPreview(targetTime(event));
            setHover(null);
            if (!playing) void control("cancel_auto");
          }}
          onPointerMove={(event) => {
            if (drag.current === event.pointerId) setPreview(targetTime(event));
            else if (drag.current === null) setHover(targetTime(event));
          }}
          onPointerLeave={() => setHover(null)}
          onPointerUp={(event) => {
            if (drag.current !== event.pointerId) return;
            drag.current = null;
            void seek(targetTime(event));
          }}
          onPointerCancel={cancelDrag}
          onLostPointerCapture={cancelDrag}
          onBlur={cancelDrag}
          onKeyDown={(event) => {
            if (event.code === "Space") {
              event.preventDefault();
              if (!event.repeat) void control("toggle");
            } else if (["ArrowLeft", "ArrowRight"].includes(event.key)) {
              event.preventDefault();
              const delta =
                (event.key === "ArrowLeft" ? -1 : 1) * (event.shiftKey ? 1 : 5);
              void seek(Math.max(0, Math.min(duration, current + delta)));
            }
          }}
          onChange={(event) => {
            if (drag.current === null) void seek(event.target.valueAsNumber);
          }}
        />
        {hover !== null && duration > 0 && (
          <span
            className="watch-time-tip"
            aria-hidden="true"
            style={{
              left: "clamp(3em, " + (100 * hover) / duration + "%, 100% - 3em)",
            }}
          >
            {display(hover)}
          </span>
        )}
      </div>
      <button
        title={"调节音量（滚轮调节，M 静音）"}
        aria-label={"调节音量，当前" + volume}
        onClick={(event) =>
          void control("volume_popup", event.currentTarget.getBoundingClientRect().right)
        }
      >
        <UiIcon name={muted || state.volume === 0 ? "silent" : "sound"} />
        <span className="watch-volume-value">{volume}</span>
      </button>
      <select
        aria-label="播放倍速"
        title="播放倍速"
        value={speed}
        onChange={(event) => void control("speed", Number(event.target.value))}
      >
        {[...new Set([0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 3, 4, speed])]
          .sort((a, b) => a - b)
          .map((rate) => (
            <option key={rate} value={rate}>
              {Number(rate.toFixed(2))}×
            </option>
          ))}
      </select>
      <button
        aria-label="播放设置"
        title="播放设置（右键打开音轨、字幕、循环等）"
        onClick={() => void control("menu")}
      >
        <UiIcon name="settings" />
      </button>
      <button
        aria-label="全屏"
        title="全屏（双击画面、回车或 F11）"
        onClick={() => void control("fullscreen")}
      >
        <UiIcon name="fullscreen" />
      </button>
    </div>
  );
}
