import { ImportProgress } from "./ImportProgress";
import { useLayoutEffect, useRef, useState } from "react";
import { useRuntimeFeatures } from "../runtimeFeatures";
import { time } from "../api";
import {
  useEpisodePreview,
  type EpisodePanel,
  type EpisodePosition,
} from "../episodes/useEpisodePreview";
import type { CollectionSeed, ImportOptions, TaskSnapshot } from "../types";
import { AudioPlayer } from "./AudioPlayer";
import { UiIcon } from "./UiIcon";
import { usePreviewActions } from "../episodes/usePreviewActions";
import { CandidateMeaning } from "./CandidateMeaning";
import { OnlineLookup } from "./OnlineLookup";
import { SourcePicker } from "./SourcePicker";
import { SubtitleSettings } from "./SubtitleSettings";
import { PreparedEpisodeSharing } from "./PreparedEpisodeSharing";
import { EpisodeSyncButton } from "./EpisodeSync";
export type { EpisodePanel } from "../episodes/useEpisodePreview";

const sourceLabels: Record<string, string> = {
  pgs_ocr: "图片字幕 OCR，可纠错",
  pgs_ocr_partial: "图片字幕 OCR，部分片段未识别，可纠错",
  pgs_ocr_speech: "图片字幕 OCR，部分片段由语音补充，可纠错",
  local_speech: "本地语音转写，可纠错",
  external_text: "外置文本字幕",
  embedded_text: "原始文本字幕",
  android_text: "原始文本字幕",
};

export function EpisodesView({
  imports = [],
  onTasks,
  sourceCount,
  preparing = false,
  refreshKey,
  collect,
  report,
  notify,
  panel,
  onPanelChange,
  position,
}: {
  imports?: TaskSnapshot[];
  onTasks?: () => void;
  sourceCount: number;
  preparing?: boolean;
  refreshKey: number;
  collect: (seed: CollectionSeed) => void;
  report: (error: unknown) => void;
  notify: (text: string) => void;
  panel: EpisodePanel;
  onPanelChange: (panel: EpisodePanel) => void;
  position?: RefObject<EpisodePosition>;
}) {
  const { mobile } = useRuntimeFeatures();
  const [updateTranslations, setUpdateTranslations] = useState(false);
  const {
    sources,
    catalogState,
    removedSources,
    currentSource,
    filterCount,
    busy,
    choose,
    inputPath,
    setInputPath,
    setInspection,
    setOptions,
    defaultOptions,
    importPaths,
    inspectPath,
    inspection,
    options,
    trackLabel,
    chooseSubtitle,
    fileTranslation,
    setFileTranslation,
    includeExisting,
    setIncludeExisting,
    translationNotices,
    exchangeTranslations,
    preparation,
    sourceId,
    selectSource,
    prepareCurrent,
    search,
    setSearch,
    setOffset,
    kind,
    setKind,
    pendingOnly,
    setPendingOnly,
    showKnown,
    setShowKnown,
    onlyUncollected, setOnlyUncollected, refreshCandidates, playingRow,
    candidate,
    setAudioPath,
    candidates,
    selectCandidate,
    model,
    explanation,
    offset,
    example,
    readingExamples,
    index,
    setIndex,
    setEditing,
    examples,
    play,
    setEditText,
    setEditStart,
    setEditEnd,
    editing,
    editText,
    editStart,
    editEnd,
    saveEdit,
    audioPath,
    playbackKey,
    knownBusy,
    markKnown,
    decide,
  } = useEpisodePreview({
    sourceCount,
    preparing,
    refreshKey,
    report,
    notify,
    position,
  });
  const list = useRef<HTMLElement>(null);
  const actions = usePreviewActions({
    sourceId, candidates, notify, report, refreshCandidates,
    scope: JSON.stringify([sourceId, search, kind, pendingOnly, showKnown, onlyUncollected, offset]),
  });
  const selectedRow = useRef<HTMLButtonElement>(null);
  const pageTurn = useRef(false);
  const selectedIndex = candidates.findIndex(
    (item) => item.key === candidate?.key && item.kind === candidate.kind,
  );
  const next = selectedIndex >= 0 ? candidates[selectedIndex + 1] : undefined;
  useLayoutEffect(() => {
    const row = selectedRow.current;
    if (!row) return;
    row.focus({ preventScroll: true });
    const top = row.getBoundingClientRect().top;
    if (top < 0 || top > window.innerHeight * 0.2)
      row.scrollIntoView({ block: "start" });
  }, [candidate?.key, candidate?.kind, sourceId]);
  useLayoutEffect(() => {
    if (!pageTurn.current) return;
    pageTurn.current = false;
    list.current?.focus({ preventScroll: true });
    list.current?.scrollIntoView({ block: "start" });
  }, [offset]);
  function turnPage(start: number) {
    pageTurn.current = true;
    selectCandidate(null);
    setOffset(start);
  }
  function collapse() {
    selectedRow.current?.focus({ preventScroll: true });
    selectedRow.current?.scrollIntoView({ block: "nearest" });
    selectCandidate(null);
  }
  const offline = currentSource?.offlineTranslation;
  function importResults(update = false) {
    onPanelChange("translation");
    setUpdateTranslations(false);
    void exchangeTranslations("import", update);
  }
  function missingMaterial(label: string) {
    if (explanation.state === "idle" || explanation.state === "loading")
      return "正在读取本地资料…";
    if (explanation.state === "error")
      return (
        <>
          {explanation.error}{" "}
          <button className="text-button" onClick={explanation.reload}>重新读取</button>
        </>
      );
    if (mobile) return `暂无${label}。可在「我的 → 账号与同步」中下载电脑已准备的剧集资料。`;
    if (offline) return (
      <>
        暂无{label}。本集使用离线翻译。{" "}
        <button className="text-button" disabled={busy} onClick={() => importResults()}>
          导入译文
        </button>
      </>
    );
    if (preparation === "running") return `暂无${label}，后台正在准备中文资料。`;
    if (!preparation) return `暂无${label}。`;
    if (preparation === "unavailable")
      return `暂无${label}，暂时无法读取后台状态。`;
    return (
      <>
        暂无{label}。
        {preparation === "paused" && "中文资料准备已暂停。"}
        {preparation === "failed" && "中文资料准备失败。"}
        {" "}
        <button
          type="button"
          className="text-button"
          disabled={busy}
          onClick={prepareCurrent}
        >
          {preparation === "paused" ? "恢复准备，优先本集"
            : preparation === "failed" ? "重试准备本集" : "优先准备当前集"}
        </button>
      </>
    );
  }
  function renderDetail() {
    if (!candidate || !example)
      return <p className="muted" role="status">{readingExamples ? "正在读取语境…" : "暂无可用语境。"}</p>;
    return (
      <>
        <section
          className="local-explanation"
          aria-label="中文解释"
          aria-live="polite"
        >
          {explanation.value?.meaning ? (
            <>
              <small className="muted">
                {explanation.value.meaningScope === "dictionary"
                  ? "基础词库释义"
                  : explanation.value.meaningScope === "general"
                    ? "通用释义"
                    : "当前语境释义"}
              </small>
              <p className="context-meaning">
                {explanation.value.meaning}
              </p>
              {explanation.value.notes && (
                <p className="muted">{explanation.value.notes}</p>
              )}
            </>
          ) : (
            <p className="muted">
              {explanation.value?.translation
                ? missingMaterial("中文释义")
                : explanation.state === "loaded" ? "暂无中文释义" : null}
            </p>
          )}
        </section>
        <div className="context-nav">
          <button
            disabled={index === 0}
            onClick={() => {
              setIndex(index - 1);
              setAudioPath("");
              setEditing(false);
            }}
          >
            上一处
          </button>
          <span>
            语境 {index + 1}/{examples.length} ·{" "}
            {time(example.startMs)}—{time(example.endMs)}
          </span>
          <button
            disabled={index + 1 >= examples.length}
            onClick={() => {
              setIndex(index + 1);
              setAudioPath("");
              setEditing(false);
            }}
          >
            下一处
          </button>
        </div>
        <article className="example-card">
          <p className="quote">{example.text}</p>
          <p className="sentence-translation" aria-live="polite">
            {explanation.value?.translation || missingMaterial("原句翻译")}
          </p>
          <span className="muted">
            {example.decision === "familiar"
              ? "当前语境已标记熟悉"
              : example.decision === "collected"
                ? "当前语境已收录"
                : example.decision === "uncertain"
                  ? "暂不确定"
                  : "尚未标记熟悉程度"}
          </span>
          <div className="actions">
            <button
              className="secondary"
              disabled={busy}
              onClick={() => play()}
            >
              播放这段原声
            </button>
            <button
              className="text-button"
              onClick={() => {
                setEditText(example.text);
                setEditStart(example.startMs);
                setEditEnd(example.endMs);
                setEditing(true);
              }}
            >
              纠正原句或时间
            </button>
          </div>
        </article>
        {editing && (
          <div className="edit-box">
            <label>
              原句
              <textarea
                value={editText}
                onChange={(event) => setEditText(event.target.value)}
                rows={3}
              />
            </label>
            <div className="field-row">
              <label>
                开始毫秒
                <input
                  type="number"
                  value={editStart}
                  onChange={(event) =>
                    setEditStart(Number(event.target.value))
                  }
                />
              </label>
              <label>
                结束毫秒
                <input
                  type="number"
                  value={editEnd}
                  onChange={(event) =>
                    setEditEnd(Number(event.target.value))
                  }
                />
              </label>
            </div>
            <div className="actions">
              <button className="primary" onClick={saveEdit}>
                保存修正
              </button>
              <button onClick={() => setEditing(false)}>取消</button>
            </div>
          </div>
        )}
        {audioPath && !playingRow && (
          <AudioPlayer path={audioPath} playbackKey={playbackKey} />
        )}
        <div className="decision-actions">
          <button
            className="secondary"
            disabled={knownBusy}
            onClick={markKnown}
          >
            {candidate.isKnown
              ? "取消已掌握，恢复展示"
              : "我已掌握，以后跳过"}
          </button>
          <button
            className="secondary"
            onClick={() => decide("familiar")}
          >
            当前语境熟悉
          </button>
          <button onClick={() => decide("uncertain")}>
            暂不确定
          </button>
          <button
            className="primary"
            onClick={() =>
              collect({
                text: candidate.text,
                kind: candidate.kind,
                context: example.text,
                sourceId,
                example,
                meaning: explanation.value?.meaning,
              })
            }
          >
            收录生词
          </button>
        </div>
        <button
          className="text-button"
          onClick={() =>
            collect({
              text: example.text,
              kind: "sentence",
              context: example.text,
              sourceId,
              example,
              meaning: explanation.value?.translation,
            })
          }
        >
          将整句收录
        </button>
        <details className="supplementary-lookup">
          <summary>联网查询</summary>
          <OnlineLookup key={candidate.key} text={candidate.text} />
        </details>
      </>
    );
  }
  return (
    <>
      {imports.map((task) => (
        <ImportProgress key={task.id} task={task} onTasks={onTasks} />
      ))}
      {sources.length > 0 && (
        <div className="preview-context">
          <div className="preview-source">
            <span className="muted">当前剧集{!mobile && offline ? " · 离线翻译" : ""}</span>
            <strong title={currentSource?.title}>
              {currentSource?.title ?? "请选择剧集"}
            </strong>
          </div>
          <div className="actions">
            <button
              className="secondary"
              aria-expanded={panel === "sources"}
              aria-controls="episode-sources"
              onClick={() =>
                onPanelChange(panel === "sources" ? null : "sources")
              }
            >
              {panel === "sources" ? "收起选择" : "切换剧集"}
            </button>
            <button
              className="secondary"
              aria-expanded={panel === "filters"}
              aria-controls="episode-filters"
              onClick={() =>
                onPanelChange(panel === "filters" ? null : "filters")
              }
            >
              搜索筛选{filterCount > 0 ? `（${filterCount}）` : ""}
            </button>
            {!mobile && (
              <button
                className="secondary"
                aria-expanded={panel === "translation"}
                aria-controls="episode-translation"
                onClick={() => {
                  setUpdateTranslations(false);
                  onPanelChange(panel === "translation" ? null : "translation");
                }}
              >
                离线翻译
              </button>
            )}
          </div>
        </div>
      )}
      {!mobile && sources.length > 0 && (
        <section
          id="episode-translation"
          className="preview-options file-translation"
          hidden={panel !== "translation"}
        >
          <h3>交给其他 AI 翻译</h3>
          <p className="muted">
            将导出的 JSON 文件交给 AI，让它按文件内的说明翻译并返回 JSON。
            一个文件可包含多集，导入时自动匹配各集。默认只补缺失内容。
          </p>
          <label className="check-label">
            <input type="checkbox" disabled={busy} checked={updateTranslations}
              onChange={(e) => setUpdateTranslations(e.target.checked)} />
            更新已有译文
          </label>
          {updateTranslations && (
            <p className="muted">导出包含已有翻译的原文。导入会更新文件中所有匹配剧集的对白和通用词义，相同原文在其他剧集也会更新。空白项和单词本不变。</p>
          )}
          <div className="actions">
            <button
              className={offline ? "secondary" : "primary"}
              disabled={busy || !sourceId}
              onClick={() => void exchangeTranslations("export", updateTranslations)}
            >
              {updateTranslations ? "导出本集重新翻译" : "导出本集待翻译内容"}
            </button>
            <button className={offline ? "primary" : "secondary"} disabled={busy} onClick={() => importResults(updateTranslations)}>
              {updateTranslations ? "导入并更新译文" : "导入译文"}
            </button>
            {offline && (
              <button className="text-button" disabled={busy} onClick={prepareCurrent}>
                改用本地 AI
              </button>
            )}
          </div>
          <p className="muted">
            {offline ? "本集已停止自动翻译。" :
              "导出后，本集将停止自动翻译。"}
            文件包含剧名和英文文本，由你决定是否分享。
          </p>
          <div role="status" className="translation-notices">
            {translationNotices.map((notice, index) => (
              <p key={index} className={notice.error ? "error" : undefined}>{notice.text}</p>
            ))}
          </div>
          <EpisodeSyncButton disabled={busy} />
        </section>
      )}
      <div
        id="episode-import"
        className="import-box preview-options"
        hidden={mobile || panel !== "import"}
      >
        <div>
          <h3>导入视频或目录</h3>
          <span className="muted">选择目录会一起导入子文件夹中的视频。</span>
          <label className="check-label">
            <input type="checkbox" checked={fileTranslation} disabled={busy}
              onChange={(event) => setFileTranslation(event.target.checked)} />
            离线翻译 · 导出给其他 AI
          </label>
          {fileTranslation && (
            <label className="check-label">
              <input type="checkbox" checked={includeExisting} disabled={busy}
                onChange={(e) => setIncludeExisting(e.target.checked)} />
              包含已翻译的原文，供重新翻译
            </label>
          )}
        </div>
        <div className="actions">
          <button
            className="primary"
            disabled={busy}
            onClick={() => choose(false)}
          >
            选择视频
          </button>
          <button
            className="secondary"
            disabled={busy}
            onClick={() => choose(true)}
          >
            选择目录
          </button>
        </div>
        {fileTranslation && (
          <p className="translation-hint">
            跳过本地 AI，整批完成后合并导出一个 JSON 文件。取消会撤销本次新增的剧集，不导出文件。
            {includeExisting ? "拿到结果后，在「离线翻译」中勾选「更新已有译文」再导入。" : "拿到结果后，在「离线翻译」中导入译文。"}
          </p>
        )}
        <div className="path-input">
          <input
            aria-label="视频或目录路径"
            placeholder="也可以粘贴本机视频或目录路径"
            value={inputPath}
            onChange={(event) => {
              setInputPath(event.target.value);
              setInspection(null);
              setOptions(defaultOptions);
            }}
          />
          <button
            disabled={busy || !inputPath.trim()}
            onClick={() => importPaths([inputPath.trim()])}
          >
            导入路径
          </button>
          <button
            disabled={busy || !inputPath.trim()}
            onClick={() => inspectPath(inputPath.trim())}
          >
            查看轨道与字幕
          </button>
        </div>
        {inspection && (
          <div className="import-options">
            <label>
              对白音轨
              <select
                aria-label="对白音轨"
                value={options.audioStream ?? "auto"}
                disabled={busy}
                onChange={(e) =>
                  setOptions({
                    ...options,
                    audioStream:
                      e.target.value === "auto" ? null : Number(e.target.value),
                  })
                }
              >
                <option value="auto">自动：优先英语音轨</option>
                {inspection.audioTracks.map((track) => (
                  <option key={track.index} value={track.index}>
                    {trackLabel(track)}
                  </option>
                ))}
              </select>
            </label>
            <label>
              对白文字来源
              <select
                aria-label="对白文字来源"
                value={options.subtitleMode}
                disabled={busy}
                onChange={(e) =>
                  setOptions({
                    ...options,
                    subtitleMode: e.target
                      .value as ImportOptions["subtitleMode"],
                  })
                }
              >
                <option value="auto">
                  自动：优先读取字幕，缺失片段用语音补充
                </option>
                <option value="embedded">选择内嵌字幕轨</option>
                <option value="external">选择外置字幕</option>
                <option value="speech">本地语音转写</option>
              </select>
            </label>
            {options.subtitleMode === "embedded" && (
              <label>
                字幕轨
                <select
                  aria-label="字幕轨"
                  value={options.subtitleStream ?? "auto"}
                  disabled={busy}
                  onChange={(e) =>
                    setOptions({
                      ...options,
                      subtitleStream:
                        e.target.value === "auto"
                          ? null
                          : Number(e.target.value),
                    })
                  }
                >
                  <option value="auto">优先英语字幕</option>
                  {inspection.subtitleTracks.map((track) => (
                    <option key={track.index} value={track.index}>
                      {trackLabel(track)}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {options.subtitleMode === "external" && (
              <div>
                <p className="directory">
                  {options.externalSubtitle ?? "尚未选择外置字幕"}
                </p>
                <button
                  disabled={busy}
                  onClick={() => chooseSubtitle().catch(report)}
                >
                  选择字幕文件
                </button>
              </div>
            )}
            <p className="muted">
              核对后点击“导入路径”。更换音轨或字幕会保存为独立预习资料，旧收录及原声保留。
            </p>
          </div>
        )}
      </div>
      {sources.length > 0 ? (
        <>
          <div
            id="episode-sources"
            className="preview-options"
            hidden={panel !== "sources"}
          >
            <SourcePicker
              showCandidateCount={panel === "sources"}
              sources={sources}
              sourceId={sourceId}
              onSelect={selectSource}
              onRemoved={(ids) => {
                removedSources(ids);
                if (ids.size === sources.length) onPanelChange(null);
              }}
              action={
                <button
                  className="secondary"
                  disabled={busy || !sourceId}
                  hidden={mobile}
                  onClick={prepareCurrent}
                  title="优先准备当前集的词义和译文，进度在后台任务中查看"
                >
                  {offline ? "改用本地 AI" : "优先准备当前集"}
                </button>
              }
            />
            {sourceId && !mobile && (
              <details>
                <summary>字幕资料</summary>
                <SubtitleSettings
                  key={sourceId}
                  sourceId={sourceId}
                  playback={false}
                  onChanged={async () => {
                    notify("字幕资料已更新，已有个人词库与学习记录保持。");
                  }}
                />
                <PreparedEpisodeSharing
                  key={`shared:${sourceId}`}
                  sourceId={sourceId}
                />
              </details>
            )}
          </div>
          <div
            id="episode-filters"
            className="preview-options"
            hidden={panel !== "filters"}
          >
            <div className="toolbar">
              <input
                aria-label="搜索候选词"
                placeholder="搜索候选词或短语"
                value={search}
                onChange={(event) => {
                  setSearch(event.target.value);
                  setOffset(0);
                }}
              />
              <select
                aria-label="候选类型"
                value={kind}
                onChange={(event) => {
                  setKind(event.target.value);
                  setOffset(0);
                }}
              >
                <option value="">单词与短语</option>
                <option value="word">单词</option>
                <option value="phrase">短语</option>
              </select>
              <label className="check-label">
                <input
                  type="checkbox"
                  checked={pendingOnly}
                  onChange={(event) => {
                    setPendingOnly(event.target.checked);
                    setOffset(0);
                  }}
                />
                仅待确认语境
              </label>
              <label className="check-label">
                <input
                  type="checkbox"
                  checked={showKnown}
                  onChange={(event) => {
                    setShowKnown(event.target.checked);
                    setOffset(0);
                    if (!event.target.checked && candidate?.isKnown) {
                      selectCandidate(null);
                    }
                  }}
                />
                显示已掌握
              </label>
            </div>
            <p className="muted">
              已掌握默认隐藏；已收录仍可再次判断。文本来源：
              {sourceLabels[currentSource?.textSource ?? ""] ?? "未标注"}
            </p>
          </div>
          <section className="preview-words" aria-label="候选词列表" ref={list} tabIndex={-1}>
            <div className="preview-tools">
              <label className="check-label">
                <input type="checkbox" disabled={!candidates.length || actions.busy}
                  ref={(el) => { if (el) el.indeterminate = actions.selected.length > 0 && !actions.all; }}
                  checked={actions.all} onChange={actions.togglePage} />
                全选本页
              </label>
              <label className="check-label">
                <input type="checkbox" checked={onlyUncollected}
                  onChange={(e) => { setOnlyUncollected(e.target.checked); setOffset(0); }} />
                仅未收录
              </label>
              {actions.selected.length ? (
                <>
                  <button className="primary" disabled={actions.busy || !actions.toSave.length}
                    onClick={() => actions.run("save", actions.toSave)}>收录 {actions.toSave.length} 个</button>
                  <button disabled={actions.busy || !actions.toKnow.length} title="其他剧集也会默认隐藏，可在本地设置撤销"
                    onClick={() => actions.run("know", actions.toKnow)}>标记已掌握 {actions.toKnow.length} 个</button>
                  <button className="text-button" disabled={actions.busy} onClick={actions.clear}>取消选择</button>
                </>
              ) : !mobile && <small className="muted">聚焦词条后 ↑↓ 切换 · 空格听原声 · S 收录 · 回车看详情</small>}
              {actions.busy && <span role="status">{actions.progress}</span>}
            </div>
            {candidates.map((value, i) => {
              const expanded = i === selectedIndex;
              return (
                <div key={`${sourceId}:${value.kind}:${value.key}`} className="preview-item">
                  <div className="preview-line">
                    <input type="checkbox" aria-label={"选择 " + value.text}
                      checked={actions.checked(value)} disabled={actions.busy} onChange={() => actions.toggle(value)} />
                    <button
                      onKeyDown={(e) => {
                        if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
                        if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                          e.preventDefault();
                          list.current?.querySelectorAll<HTMLButtonElement>(".preview-line .entry-row")[i + (e.key === "ArrowDown" ? 1 : -1)]?.focus();
                        } else if (e.key === " " || e.key.toLowerCase() === "s") {
                          e.preventDefault();
                          if (e.repeat) return;
                          if (e.key === " " && !busy) void play(value);
                          if (e.key !== " " && !actions.busy && !value.existingEntryCount)
                            void actions.run("save", [value], e.currentTarget);
                        }
                      }}
                      ref={expanded ? selectedRow : null}
                      className={`entry-row${expanded ? " selected" : ""}`}
                      aria-expanded={expanded}
                      aria-controls={expanded ? "preview-word-detail" : undefined}
                      title={`${value.kind === "phrase" ? "短语" : "单词"} · 出现 ${value.count} 次 · ${value.exampleCount} 个语境 · 已处理 ${value.handledCount}/${value.count}`}
                      onClick={() => expanded ? collapse() : selectCandidate(value)}
                    >
                      <span className="word">{value.text}</span>
                      {expanded ? (
                        <span className="muted">{value.kind === "phrase" ? "短语" : "单词"}</span>
                      ) : (
                        <CandidateMeaning candidate={value} sourceId={sourceId} model={model} />
                      )}
                      <span className="preview-row-action">
                        <span className="preview-chevron" aria-hidden="true" />
                      </span>
                    </button>
                    <div className="preview-fast">
                      <button className="text-button" title="播放首句原声" aria-label={"播放原声 " + value.text}
                        disabled={busy} onClick={() => play(value)}><UiIcon name="sound" /></button>
                      <button className="text-button" disabled={actions.busy || value.isKnown}
                        title="标为已掌握，其他剧集也会默认隐藏"
                        onClick={() => actions.run("know", [value])}>{value.isKnown ? "已掌握" : "掌握"}</button>
                      <button disabled={actions.busy || value.existingEntryCount > 0}
                        title="收录首句及原声，选择其他语境请展开详情"
                        onClick={() => actions.run("save", [value])}>{value.existingEntryCount ? "已收录" : "＋收录"}</button>
                    </div>
                  </div>
                  {audioPath && playingRow === value.key && <AudioPlayer path={audioPath} playbackKey={playbackKey} />}
                  {expanded && (
                    <section className="preview-word-detail" id="preview-word-detail" aria-label="候选词详情">
                      {renderDetail()}
                      <div className="preview-word-nav">
                        <button className="text-button" onClick={collapse}>收起详情</button>
                        {next && (
                          <button className="secondary" onClick={() => selectCandidate(next)}>
                            下一个词 · {next.text}
                          </button>
                        )}
                      </div>
                    </section>
                  )}
                </div>
              );
            })}
            {!candidates.length && (
              <div className="empty">
                <p>
                  {sourceId
                    ? "当前条件下没有待确认的候选。"
                    : "请选择剧集资料。"}
                </p>
              </div>
            )}
            <div className="pagination">
              <button
                disabled={offset === 0}
                onClick={() => turnPage(Math.max(0, offset - 40))}
              >
                上一页
              </button>
              <span>{Math.floor(offset / 40) + 1}</span>
              <button
                disabled={candidates.length < 40}
                onClick={() => turnPage(offset + 40)}
              >
                下一页
              </button>
            </div>
          </section>
        </>
      ) : imports.length ? null : catalogState !== "ready" ? (
        <p className="muted" role="status">
          {catalogState === "loading" ? "正在读取本地剧集…" : "未能读取本地剧集。"}
        </p>
      ) : (
        <div className="empty">
          <h3>先导入一集剧集</h3>
          <p>资料准备好后，就能按词确认。</p>
        </div>
      )}
    </>
  );
}
import type { RefObject } from "react";
