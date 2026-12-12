import { useState, type ReactNode, type Ref } from "react";
import { call, message, time } from "../api";
import type { PlayerSnapshot, WatchClipRange } from "../generated/ipc";
import type { CollectionSeed } from "../types";
import { UiIcon } from "./UiIcon";
import { WatchQuery, type WatchRequest } from "./WatchQuery";
import { WatchOcr } from "./WatchOcr";
import { WatchClip } from "./WatchClip";

type Panel = "words" | "settings" | "ocr" | "clip";

function pauseStatus(state: PlayerSnapshot) {
  switch (state.status) {
    case "verifying":
      return "正在校验视频…";
    case "failed":
      return "当前句资料暂不可用";
    case "counting":
      return Math.ceil(state.remainingSeconds ?? 0) + " 秒后自动收录";
    case "saving":
      return "正在收录…";
    case "saved":
      return "已自动收录";
    case "already_saved":
      return "本句已收录";
    case "missing_translation":
      return "暂无已保存译文";
    case "translation_failed":
      return "翻译失败";
    case "translating":
      return "正在翻译…";
    case "no_subtitle":
      return "此处没有已导入的对白";
    case "subtitle_changed":
      return "字幕已切换";
    case "recognizing":
      return "正在识别字幕…";
    default:
      return "";
  }
}

// One instance per paused sentence. Queries and manual clip ranges never follow a seek.
export function WatchPauseMenu({
  ref,
  state,
  control,
  collect,
  autoCollect,
  skipCurrent,
  onError,
}: {
  ref: Ref<HTMLDivElement>;
  state: PlayerSnapshot;
  control: (
    action: string,
    value?: number,
    text?: string,
    revision?: number,
  ) => Promise<void>;
  collect: (seed: CollectionSeed) => void;
  autoCollect: ReactNode;
  skipCurrent: () => void;
  onError: (error: string) => void;
}) {
  const { context, frame } = state;
  const [panel, setPanel] = useState<Panel | null>(null);
  const [query, setQuery] = useState<WatchRequest | null>(null);
  const [manualClip, setManualClip] = useState<WatchClipRange | null>(null);
  const toggle = (next: Panel) =>
    setPanel((current) => (current === next ? null : next));
  const status = pauseStatus(state);
  const timing =
    context &&
    (context.preciseTiming
      ? time(context.startMs) + "—" + time(context.endMs)
      : "画面识别 · " + time(context.startMs));
  const lookup = async (target: string, mode: "explain" | "translate") => {
    if (!context || !target.trim()) return;
    await control("cancel_auto", undefined, undefined, context.revision);
    setPanel("words");
    setQuery({
      target: target.trim(),
      mode,
      nonce: Date.now(),
    });
  };
  const manual = async (target: string, kind: string, meaning?: string) => {
    if (!context || !target.trim()) return;
    await control("cancel_auto", undefined, undefined, context.revision);
    let bound = context;
    try {
      bound = await call("watch_collection_prepare", {
        sessionId: state.sessionId,
        expectedRevision: context.revision,
        clipRange: manualClip,
      });
    } catch (e) {
      onError(message(e));
      return;
    }
    collect({
      kind,
      text: target.trim(),
      context: context.text,
      meaning: meaning ?? (kind === "sentence" ? context.translation : ""),
      sourceId: bound.sourceId,
      locationKey: bound.locationKey,
      example: bound.preciseTiming
        ? {
            id: bound.exampleId,
            text: bound.text,
            startMs: bound.startMs,
            endMs: bound.endMs,
            decision: null,
            revision: 1,
          }
        : undefined,
    });
  };

  return (
    <div
      ref={ref}
      className="watch-pause-menu"
      data-below={state.pauseMenuBelow}
      role="group"
      aria-label="暂停学习"
      onKeyDown={(e) => {
        if (e.key === "Escape" && panel && !e.defaultPrevented) {
          e.preventDefault();
          e.stopPropagation();
          e.currentTarget
            .querySelector<HTMLButtonElement>('[aria-expanded="true"]')
            ?.focus();
          setPanel(null);
        }
      }}
    >
      <div className="watch-pause-actions">
        {context?.previous && <small title={timing ?? undefined}>上一句</small>}
        {status && <span role="status">{status}</span>}
        {state.status === "counting" && (
          <button onClick={skipCurrent}>本次不收录</button>
        )}
        {frame && (
          <button
            className="with-icon"
            aria-expanded={panel === "ocr"}
            onClick={() => toggle("ocr")}
          >
            <UiIcon name="capture" /> 核对字幕
          </button>
        )}
        {context && (
          <>
            {!context.translation && (
              <button
                disabled={state.status === "translating"}
                onClick={() => void lookup(context.text, "translate")}
              >
                翻译本句
              </button>
            )}
            {context.preciseTiming ? (
              <button
                className="with-icon"
                title={"重播本句 · " + timing}
                onClick={() =>
                  void control("subtitle_seek", 0, undefined, context.revision)
                }
              >
                <UiIcon name="replay" /> 重播
              </button>
            ) : (
              context.textSource === "frame_ocr" && (
                <button
                  className="with-icon"
                  aria-expanded={panel === "clip"}
                  onClick={() => toggle("clip")}
                >
                  <UiIcon name="sound" /> 原声
                </button>
              )
            )}
            <button
              className="with-icon"
              aria-expanded={panel === "words"}
              onClick={() => toggle("words")}
            >
              <UiIcon name="search" /> 查词
            </button>
            <button
              className="with-icon"
              title="手动收录整句"
              onClick={() => void manual(context.text, "sentence")}
            >
              <UiIcon name="add" /> 收录整句
            </button>
          </>
        )}
        {autoCollect && (
          <button
            className="watch-pause-settings"
            title="自动收录设置"
            aria-label="自动收录设置"
            aria-expanded={panel === "settings"}
            onClick={() => toggle("settings")}
          >
            <UiIcon name="settings" />
          </button>
        )}
      </div>
      {panel === "settings" && (
        <div className="watch-pause-detail">{autoCollect}</div>
      )}
      {context && (panel === "words" || query) && (
        <div className="watch-pause-detail" hidden={panel !== "words"}>
          <small>{timing} · 点选单词或划选短语</small>
          <div
            className="watch-sentence"
            onMouseUp={() => {
              const selection = window.getSelection();
              const target = selection?.toString().trim();
              if (
                target &&
                selection?.anchorNode &&
                selection.focusNode &&
                selection.anchorNode.parentElement?.closest(
                  ".watch-sentence",
                ) &&
                selection.focusNode.parentElement?.closest(".watch-sentence")
              )
                void lookup(target, "explain");
            }}
          >
            {context.text
              .split(/([A-Za-z]+(?:['’\-][A-Za-z]+)*)/)
              .map((part, index) =>
                /^[A-Za-z]/.test(part) ? (
                  <button
                    key={index}
                    className="watch-word"
                    onClick={() => {
                      if (!window.getSelection()?.toString().trim())
                        void lookup(part, "explain");
                    }}
                  >
                    {part}
                  </button>
                ) : (
                  <span key={index}>{part}</span>
                ),
              )}
          </div>

          {query && (
            <WatchQuery
              key={query.nonce}
              request={query}
              context={context}
              playerSession={state.sessionId}
              collect={(target, meaning) =>
                void manual(
                  target,
                  query.mode === "translate"
                    ? "sentence"
                    : target.includes(" ")
                      ? "phrase"
                      : "word",
                  meaning,
                )
              }
            />
          )}
        </div>
      )}
      {context?.textSource === "frame_ocr" && !context.preciseTiming && (
        <div className="watch-pause-detail" hidden={panel !== "clip"}>
          <WatchClip
            context={context}
            playerSession={state.sessionId}
            duration={state.duration}
            onChange={setManualClip}
          />
        </div>
      )}
      {frame && (
        <div className="watch-pause-detail" hidden={panel !== "ocr"}>
          <WatchOcr
            frame={frame}
            control={(action, text) =>
              control(action, undefined, text, state.revision)
            }
          />
        </div>
      )}
    </div>
  );
}
