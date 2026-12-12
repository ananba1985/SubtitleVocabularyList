import { useState } from "react";
import { message } from "../api";
import type { CommandArgs } from "../commands";

type Preferences = CommandArgs<"watch_settings_update">;

export function WatchAutoCollect({
  enabled,
  seconds,
  saving,
  onEdit,
  save,
}: {
  enabled: boolean;
  seconds: number;
  saving: boolean;
  onEdit: () => void;
  save: (fields: Preferences) => Promise<boolean>;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState("");

  async function commit(toggle: boolean) {
    if (saving) return;
    const changes: Preferences = {};
    if (toggle) {
      onEdit();
      changes.autoCollect = !enabled;
    }
    setError("");
    if (draft !== null) {
      const value = Number(draft);
      if (!/^\d+$/.test(draft) || value < 1 || value > 0xffffffff) {
        if (!toggle) setError("请输入大于 0 的整数秒。");
      } else if (value !== seconds) {
        changes.delaySeconds = value;
      }
      setDraft(null);
    }
    if (!toggle && changes.delaySeconds === undefined) return;
    try {
      await save(changes);
    } catch (e) {
      setError(message(e));
    }
  }

  return (
    <div
      className="watch-auto-collect"
      role="group"
      aria-label="暂停时自动收录整句"
      onBlur={(event) => {
        // Moving directly from the time field to the switch saves both together.
        if (
          !event.currentTarget.contains(event.relatedTarget) &&
          draft !== null
        )
          void commit(false);
      }}
    >
      <button
        type="button"
        role="switch"
        aria-checked={enabled}
        disabled={saving}
        title={
          enabled
            ? "关闭后仍可手动收录"
            : "开启后，译文显示并持续暂停才会收录整句"
        }
        onClick={() => void commit(true)}
      >
        <span aria-hidden="true" />
        自动收录
      </button>
      <label title="从完整译文显示时开始计时，按回车或移开焦点保存">
        等待
        <input
          type="text"
          inputMode="numeric"
          maxLength={10}
          aria-label="自动收录等待秒数"
          disabled={!enabled || saving}
          value={draft ?? seconds}
          style={{
            width: Math.max(3, String(draft ?? seconds).length + 1) + "ch",
          }}
          onFocus={(e) => e.currentTarget.select()}
          onChange={(e) => {
            if (draft === null) onEdit();
            setError("");
            setDraft(e.target.value);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              e.currentTarget.blur();
            } else if (e.key === "Escape") {
              e.preventDefault();
              setDraft(null);
              setError("");
            }
          }}
        />
        秒
      </label>
      {error && <small role="alert">{error}</small>}
    </div>
  );
}
