import { open } from "@tauri-apps/plugin-dialog";
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { call, uid, waitTask } from "../api";
import { useLocalExplanation } from "../localExplanations";
import { useRuntimeFeatures } from "../runtimeFeatures";
import { chooseTranslationDirectory, importTranslations, type TranslationNotice } from "./offlineTranslation";
import type {
  AudioAsset,
  Candidate,
  CandidateExample,
  ImportOptions,
  MediaInspection,
  SourceListItem,
} from "../types";

const batchSize = 40;

export type EpisodePanel = "import" | "sources" | "filters" | "translation" | null;
export type EpisodePosition = {
  sourceId: string;
  search: string;
  kind: string;
  pendingOnly: boolean;
  showKnown: boolean;
  onlyUncollected: boolean;
  loadedCount: number;
  candidate: Pick<Candidate, "key" | "kind"> | null;
};

export const initialEpisodePosition: EpisodePosition = {
  sourceId: "",
  search: "",
  kind: "",
  pendingOnly: true,
  showKnown: false,
  onlyUncollected: false,
  loadedCount: batchSize,
  candidate: null,
};

export function useEpisodePreview({
  report,
  sourceCount,
  preparing,
  refreshKey,
  notify,
  position,
}: {
  sourceCount: number;
  preparing: boolean;
  refreshKey: number;
  report: (error: unknown) => void;
  notify: (text: string) => void;
  position?: RefObject<EpisodePosition>;
}) {
  const initial = position?.current ?? initialEpisodePosition;
  const [sources, setSources] = useState<SourceListItem[]>([]),
    [catalogState, setCatalogState] = useState<"loading" | "ready" | "failed">("loading"),
    [sourceId, setSourceId] = useState(initial.sourceId),
    [search, setSearch] = useState(initial.search),
    [kind, setKind] = useState(initial.kind),
    [pendingOnly, setPendingOnly] = useState(initial.pendingOnly),
    [showKnown, setShowKnown] = useState(initial.showKnown),
    [onlyUncollected, setOnlyUncollected] = useState(initial.onlyUncollected),
    [listState, setListState] = useState<"loading" | "more" | "end" | "failed">("loading");
  const scope = JSON.stringify([sourceId, search, kind, pendingOnly, showKnown, onlyUncollected]);
  const previousScope = useRef(scope);
  const loadedCount = useRef(initial.loadedCount);
  const loadMore = useRef<() => void>(() => {});
  const listEnd = useRef<HTMLDivElement>(null);
  const requestedCandidate = useRef(initial.candidate);
  const currentSourceId = useRef(initial.sourceId);
  const [candidateRefresh, setCandidateRefresh] = useState(0);
  const [knownBusy, setKnownBusy] = useState(false);
  const [model, setModel] = useState("");
  useEffect(() => {
    let disposed = false;
    call("settings_get")
      .then((value) => {
        if (!disposed)
          setModel(JSON.stringify([value.modelUrl, value.modelName]));
      })
      .catch(report);
    return () => {
      disposed = true;
    };
  }, []);
  const [candidates, setCandidates] = useState<Candidate[]>([]),
    [candidate, setCandidate] = useState<Candidate | null>(null),
    [readingExamples, setReadingExamples] = useState(false),
    [examples, setExamples] = useState<CandidateExample[]>([]),
    [index, setIndex] = useState(0),
    [audioPath, setAudioPath] = useState(""),
    [inputPath, setInputPath] = useState(""),
    [busy, setBusy] = useState(false);
  const [playbackKey, setPlaybackKey] = useState(0);
  const [fileTranslation, setFileTranslation] = useState(false);
  const [includeExisting, setIncludeExisting] = useState(false);
  const [translationNotices, setTranslationNotices] = useState<TranslationNotice[]>([]);
  const defaultOptions: ImportOptions = {
    audioStream: null,
    subtitleStream: null,
    subtitleMode: "auto",
    externalSubtitle: null,
  };
  const [inspection, setInspection] = useState<MediaInspection | null>(null),
    [options, setOptions] = useState<ImportOptions>(defaultOptions);
  const [editing, setEditing] = useState(false),
    [editText, setEditText] = useState(""),
    [editStart, setEditStart] = useState(0),
    [editEnd, setEditEnd] = useState(0);
  const example = examples[index];
  const currentSource = sources.find((source) => source.id === sourceId);
  const availableSourceId = currentSource?.id;
  useLayoutEffect(() => {
    if (!position) return;
    position.current = {
      sourceId,
      search,
      kind,
      pendingOnly,
      showKnown,
      onlyUncollected,
      loadedCount: Math.max(batchSize, candidates.length),
      candidate: candidate
        ? { key: candidate.key, kind: candidate.kind }
        : requestedCandidate.current,
    };
  }, [position, sourceId, search, kind, pendingOnly, showKnown, onlyUncollected, candidates.length, candidate]);
  const filterCount =
    Number(Boolean(search.trim())) +
    Number(Boolean(kind)) +
    Number(!pendingOnly) +
    Number(showKnown) + Number(onlyUncollected);
  const explanation = useLocalExplanation(
    candidate?.text ?? "",
    example?.text ?? "",
    model,
    Boolean(candidate && example),
    true,
  );
  const { mobile } = useRuntimeFeatures();
  const [preparation, setPreparation] = useState("");
  const needsStatus = !mobile && !currentSource?.offlineTranslation && !!example && !explanation.complete &&
    explanation.state === "loaded" && !preparing;
  useEffect(() => {
    if (!needsStatus) {
      setPreparation("");
      return;
    }
    let disposed = false;
    // Only a live batch can indicate progress. A pending scan may find no work.
    call("explanations_status")
      .then(({ state }) => {
        if (!disposed) setPreparation(state === "running" ? "idle" : state);
      })
      .catch(() => {
        if (!disposed) setPreparation("unavailable");
      });
    return () => { disposed = true; };
  }, [needsStatus, sourceId]);
  const selectionVersion = useRef(0);
  const activeSelection = `${sourceId}:${candidate?.kind}:${candidate?.key}:${example?.id}`;
  const activeSelectionRef = useRef(activeSelection);
  activeSelectionRef.current = activeSelection;
  function selectCandidate(value: Candidate | null) {
    requestedCandidate.current = null;
    selectionVersion.current++;
    setCandidate(value);
    setReadingExamples(!!value);
    setExamples([]);
    setIndex(0);
    setEditing(false);
    setAudioPath("");
  }
  const refreshCandidates = () => setCandidateRefresh((n) => n + 1);
  function selectSource(id: string) {
    if (id === currentSourceId.current) return;
    currentSourceId.current = id;
    requestedCandidate.current = null;
    selectionVersion.current++;
    setSourceId(id);
    setCandidate(null);
    setCandidates([]);
    setExamples([]);
    setIndex(0);
    setEditing(false);
    setAudioPath("");
  }
  function setOfflineMode(id: string, enabled: boolean) {
    setSources((values) => values.map((item) =>
      item.id === id ? { ...item, offlineTranslation: enabled } : item));
  }
  function removedSources(ids: Set<string>) {
    const remaining = sources.filter((item) => !ids.has(item.id));
    setSources(remaining);
    if (ids.has(currentSourceId.current)) selectSource(remaining[0]?.id ?? "");
    setTranslationNotices([]);
    notify(`已从本机删除 ${ids.size} 份剧集资料，原视频和单词本已保留。`);
  }
  async function exchangeTranslations(action: "export" | "import", update = false) {
    setBusy(true);
    setTranslationNotices([]);
    try {
      if (action === "import") {
        setTranslationNotices(await importTranslations(update));
        return;
      }
      const directory = await chooseTranslationDirectory();
      if (!directory) return;
      const result = await call("translation_export", { sourceId, directory, includeExisting: update });
      if (result.path) setOfflineMode(sourceId, true);
      setTranslationNotices([{ text: result.path
        ? `已导出 ${result.sentences} 句对白、${result.words} 个词或短语。文件保存在 ${result.path}`
        : "本集的对白和词义已齐全，无需导出。" }]);
    } catch (error) {
      report(error);
    } finally {
      setBusy(false);
    }
  }
  async function prepareCurrent() {
    const version = selectionVersion.current;
    setBusy(true);
    try {
      const value = await call("explanations_prepare", { sourceId });
      setOfflineMode(sourceId, false);
      if (version === selectionVersion.current) {
        if (example) explanation.reload();
        notify(
          value.task
            ? "中文资料已安排到后台，当前集会优先准备。"
            : "当前集没有需要后台补充的中文资料。",
        );
      }
    } catch (error) {
      report(error);
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    let disposed = false;
    setCatalogState("loading");
    call("sources_list")
      .then((value) => {
        if (disposed) return;
        setSources(value);
        setCatalogState("ready");
        const current = currentSourceId.current;
        if (!value.some((source) => source.id === current)) {
          if (current) notify("原剧集当前不可用，请选择其他剧集。");
          selectSource(value[0]?.id ?? "");
        }
      })
      .catch((error) => {
        if (disposed) return;
        setCatalogState("failed");
        report(error);
      });
    return () => { disposed = true; };
  }, [sourceCount, refreshKey]);
  useEffect(() => {
    if (!availableSourceId) return;
    if (previousScope.current !== scope) {
      previousScope.current = scope;
      loadedCount.current = batchSize;
      setCandidates([]);
      selectCandidate(null);
    }
    let cancelled = false;
    let loading = false;
    let count = 0;
    async function load() {
      if (cancelled || loading) return;
      loading = true;
      setListState("loading");
      try {
        // Refresh the loaded prefix after a decision, since filtered rows may have moved.
        const target = count ? batchSize : loadedCount.current;
        const rows: Candidate[] = [];
        let more = false;
        do {
          const size = Math.min(99, target - rows.length);
          const page = await call("candidates_list", {
            sourceId, search, kind, onlyPending: pendingOnly, showKnown, onlyUncollected,
            offset: count + rows.length, limit: size + 1,
          });
          if (cancelled) return;
          rows.push(...page.slice(0, size));
          more = page.length > size;
        } while (more && rows.length < target);
        if (count) {
          setCandidates((old) => old.concat(rows));
        } else {
          setCandidates(rows);
          const requested = requestedCandidate.current;
          const find = (key: Pick<Candidate, "key" | "kind">) =>
            rows.find((item) => item.key === key.key && item.kind === key.kind) ?? null;
          if (requested) selectCandidate(find(requested));
          else setCandidate((current) => current && find(current));
        }
        count += rows.length;
        loadedCount.current = Math.max(batchSize, count);
        setListState(more ? "more" : "end");
      } catch {
        if (!cancelled) setListState("failed");
      } finally {
        loading = false;
      }
    }
    loadMore.current = load;
    void load();
    return () => { cancelled = true; };
  }, [availableSourceId, scope, refreshKey, candidateRefresh]);

  useEffect(() => {
    const end = listEnd.current;
    if (!end || listState !== "more") return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) loadMore.current();
    }, { root: end.closest(".workspace"), rootMargin: "0px 0px 400px" });
    observer.observe(end);
    return () => observer.disconnect();
  }, [listState, candidates.length]);
  useEffect(() => {
    setExamples([]);
    setIndex(0);
    setEditing(false);
    setAudioPath("");
  }, [candidate?.key, candidate?.kind, sourceId]);
  useEffect(() => {
    let cancelled = false;
    const version = selectionVersion.current;
    if (candidate && sourceId)
      call("candidate_examples", {
        sourceId,
        key: candidate.key,
      })
        .then((value) => {
          if (!cancelled && version === selectionVersion.current) {
            setExamples(value);
            setIndex((current) =>
              Math.min(current, Math.max(0, value.length - 1)),
            );
          }
        })
        .catch(report)
        .finally(() => {
          if (!cancelled && version === selectionVersion.current) setReadingExamples(false);
        });
    return () => {
      cancelled = true;
    };
  }, [candidate?.key, candidate?.kind, sourceId, refreshKey, candidateRefresh]);
  useEffect(() => {
    if (!candidate) return;
    let disposed = false;
    const version = selectionVersion.current;
    call("known_target_get", {
      kind: candidate.kind,
      text: candidate.text,
    })
      .then((known) => {
        if (disposed || version !== selectionVersion.current) return;
        if (known && !showKnown) {
          selectionVersion.current++;
          setCandidate(null);
          setExamples([]);
          setAudioPath("");
        } else
          setCandidate((value) =>
            value ? { ...value, isKnown: known } : null,
          );
      })
      .catch(report);
    return () => {
      disposed = true;
    };
  }, [candidate?.key, candidate?.kind, refreshKey, candidateRefresh, showKnown]);
  async function importPaths(paths: string[], choice = options) {
    setBusy(true);
    try {
      const offlineDirectory = fileTranslation ? await chooseTranslationDirectory() : null;
      if (fileTranslation && !offlineDirectory) {
        notify("未选择翻译文件保存目录，本次导入未开始。");
        return;
      }
      await call("import_start", {
        paths,
        options: choice,
        offlineDirectory,
        includeExisting: fileTranslation && includeExisting,
        operationId: uid(),
      });
      notify(offlineDirectory
        ? "导入已开始。完成后将整批待翻译内容保存为一个 JSON 文件，可在后台任务查看保存位置。"
        : "导入已加入后台任务，可继续使用其他页面。");
    } catch (error) {
      report(error);
    } finally {
      setBusy(false);
    }
  }
  async function inspectPath(path: string) {
    setBusy(true);
    setInspection(null);
    setOptions(defaultOptions);
    try {
      const result = await call("media_inspect", { path });
      setInspection(result);
      setInputPath(path);
      setOptions({
        ...defaultOptions,
        externalSubtitle: result.externalSubtitle,
      });
    } catch (error) {
      report(error);
    } finally {
      setBusy(false);
    }
  }
  async function chooseSubtitle() {
    const path = await open({
      title: "选择外置字幕",
      filters: [{ name: "字幕", extensions: ["srt", "vtt", "ass", "ssa"] }],
    });
    if (typeof path === "string")
      setOptions({
        ...options,
        subtitleMode: "external",
        externalSubtitle: path,
      });
  }
  const trackLabel = (track: MediaInspection["audioTracks"][number]) =>
    `轨道 ${track.index} · ${track.tags.language ?? "语言未标注"} · ${track.tags.title ?? track.codec_name}`;
  async function choose(directory: boolean) {
    try {
      const selected = await open({
        directory,
        multiple: !directory,
        title: directory ? "选择剧集目录" : "选择剧集文件",
        filters: directory
          ? undefined
          : [
              {
                name: "视频",
                extensions: ["mkv", "mp4", "mov", "webm", "avi", "m4v"],
              },
            ],
      });
      if (selected) {
        const paths = Array.isArray(selected) ? selected : [selected];
        if (!directory && paths.length === 1) await inspectPath(paths[0]);
        else
          await importPaths(paths, {
            ...defaultOptions,
            subtitleMode: options.subtitleMode === "speech" ? "speech" : "auto",
          });
      }
    } catch (error) {
      report(error);
    }
  }
  const [playingRow, setPlayingRow] = useState("");
  async function play(row?: Candidate) {
    if (!row && !example) return;
    setPlayingRow(row?.key ?? "");
    setAudioPath("");
    const selection = activeSelectionRef.current;
    const version = selectionVersion.current;
    setBusy(true);
    try {
      const clip = row ? (await call("candidate_examples", { sourceId, key: row.key }))[0] : example;
      if (!clip) throw new Error("未找到原句");
      const task = await call("preview_start", {
        sourceId,
        exampleId: clip.id,
        operationId: uid(),
      });
      const result = await waitTask(task);
      if (
        version !== selectionVersion.current ||
        selection !== activeSelectionRef.current
      )
        return;
      setAudioPath(result.path);
      setPlaybackKey((value) => value + 1);
    } catch (error) {
      report(error);
    } finally {
      setBusy(false);
    }
  }
  async function decide(decision: string) {
    if (!candidate || !example) return;
    const version = selectionVersion.current;
    try {
      await call("candidate_decide", {
        sourceId,
        key: candidate.key,
        exampleId: example.id,
        decision,
      });
      const updated = await call("candidate_examples", { sourceId, key: candidate.key });
      if (version !== selectionVersion.current) return;
      setExamples(updated);
      refreshCandidates();
      notify(
        decision === "familiar"
          ? "已记录当前语境熟悉；其他语境仍可继续判断。"
          : "已保留为暂不确定。",
      );
    } catch (error) {
      report(error);
    }
  }
  async function markKnown() {
    if (!candidate) return;
    const target = candidate;
    const version = selectionVersion.current;
    setKnownBusy(true);
    try {
      await call("known_target_set", {
        kind: target.kind,
        text: target.text,
        known: !target.isKnown,
      });
      setCandidateRefresh((value) => value + 1);
      if (version === selectionVersion.current) {
        if (!target.isKnown && !showKnown) {
          selectionVersion.current++;
          setCandidate(null);
          setExamples([]);
          setAudioPath("");
        } else setCandidate({ ...target, isKnown: !target.isKnown });
      }
      notify(
        target.isKnown
          ? "已恢复展示，其他剧集和采集场景也会重新提示。"
          : "已标记我已掌握：其他剧集的候选和采集确认默认跳过，可在本地设置撤销。",
      );
    } catch (error) {
      report(error);
    } finally {
      setKnownBusy(false);
    }
  }
  async function saveEdit() {
    if (!example) return;
    try {
      const updated = await call("source_example_update", {
        sourceId,
        exampleId: example.id,
        revision: example.revision,
        text: editText,
        startMs: editStart,
        endMs: editEnd,
      });
      setExamples((values) =>
        values.map((value) => (value.id === example.id ? updated : value)),
      );
      setEditing(false);
      setAudioPath("");
      refreshCandidates();
      notify("原句已修正，已收录的旧资料仍然保留。");
    } catch (error) {
      report(error);
    }
  }
  return {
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
    preparation: preparing ? "running" : preparation,
    sourceId,
    selectSource,
    prepareCurrent,
    search,
    setSearch,
    scope,
    listState,
    listEnd,
    retryList: () => loadMore.current(),
    kind,
    setKind,
    pendingOnly,
    setPendingOnly,
    showKnown,
    setShowKnown,
    onlyUncollected,
    setOnlyUncollected,
    refreshCandidates,
    candidate,
    setAudioPath,
    candidates,
    selectCandidate,
    model,
    explanation,
    example,
    readingExamples,
    index,
    setIndex,
    setEditing,
    examples,
    playingRow,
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
  };
}
