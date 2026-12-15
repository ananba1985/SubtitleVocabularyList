import { useCandidateCounts } from "../episodes/useCandidateCounts";
import { RecordManager } from "./RecordManager";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import type { SourceListItem } from "../types";
import { filterSourceGroups, groupSources, sourceCount, type SourceSeries } from "../sourceGroups";
import { call, message } from "../api";

export function SourcePicker({
  sources,
  sourceId,
  onSelect,
  onPlay,
  opening = false,
  onRemoved,
  action,
  autoSelectFirst = true,
  showCandidateCount = true,
}: {
  sources: SourceListItem[];
  sourceId: string;
  onSelect: (id: string) => void;
  onPlay?: (id: string) => void;
  opening?: boolean;
  onRemoved: (ids: Set<string>) => void;
  action?: ReactNode;
  autoSelectFirst?: boolean;
  showCandidateCount?: boolean;
}) {
  const [query, setQuery] = useState("");
  const [managing, setManaging] = useState<SourceSeries | null>(null);
  const groups = useMemo(() => groupSources(sources), [sources]);
  const filtered = useMemo(
    () => filterSourceGroups(groups, query),
    [groups, query],
  );
  const series = filtered.find((group) =>
    group.seasons.some((season) =>
      season.choices.some(({ source }) => source.id === sourceId),
    ),
  );
  const season = series?.seasons.find((value) =>
    value.choices.some(({ source }) => source.id === sourceId),
  );
  const { counts, error } = useCandidateCounts(
    showCandidateCount ? season?.choices.map(({ source }) => source.id) ?? [] : [],
    sources,
  );
  const selected = sources.find((source) => source.id === sourceId);
  // Imports and refreshes retain a valid selection; only an unavailable choice needs a fallback.
  useEffect(() => {
    if (autoSelectFirst && !series) {
      const next = filtered[0]?.seasons[0]?.choices[0]?.source.id ?? "";
      if (next !== sourceId) onSelect(next);
    }
  }, [filtered, series, sourceId, onSelect, autoSelectFirst]);
  function search(value: string) {
    setQuery(value);
    const matches = filterSourceGroups(groups, value);
    const current = matches.some((group) =>
      group.seasons.some((season) =>
        season.choices.some(({ source }) => source.id === sourceId),
      ),
    );
    if (!current) onSelect(matches[0]?.seasons[0]?.choices[0]?.source.id ?? "");
  }
  if (managing) return (
    <EpisodeManager
      multipleSeries={groups.length > 1}
      series={managing}
      filtered={!!query.trim()}
      sourceId={sourceId}
      onClose={() => setManaging(null)}
      onRemoved={(ids) => {
        setManaging(null);
        setQuery("");
        onRemoved(ids);
      }}
    />
  );
  return (
    <section className="source-picker" aria-label="剧集资料选择">
      {error && <p className="error">候选数量读取失败：{error}</p>}
      <div className="source-search">
        <input
          aria-label="搜索剧名或集名"
          placeholder="搜索剧名、集名或 S01E24"
          value={query}
          onChange={(event) => search(event.target.value)}
        />
        {query && (
          <button className="text-button" onClick={() => search("")}>
            清除搜索
          </button>
        )}
        <button
          type="button"
          className="text-button"
          disabled={!series && filtered.length !== 1}
          onClick={() => setManaging(series ?? filtered[0])}
        >
          管理剧集
        </button>
        {action}
      </div>
      <div className="source-filters">
        <label>
          剧名
          <select
            aria-label="选择剧名"
            value={series?.key ?? ""}
            disabled={!filtered.length}
            onChange={(event) => {
              const next = filtered.find(
                (value) => value.key === event.target.value,
              );
              if (next) onSelect(next.seasons[0].choices[0].source.id);
            }}
          >
            {!series && <option value="">请选择剧名</option>}
            {filtered.map((group) => (
              <option key={group.key} value={group.key}>
                {group.name} · {sourceCount(group)} 份资料
              </option>
            ))}
          </select>
        </label>
        <label>
          季
          <select
            aria-label="选择季"
            value={season?.key ?? ""}
            disabled={!series || series.seasons.length < 2}
            onChange={(event) => {
              const next = series?.seasons.find(
                (value) => value.key === event.target.value,
              );
              if (next) onSelect(next.choices[0].source.id);
            }}
          >
            {!season && <option value="">请选择季</option>}
            {series?.seasons.map((value) => (
              <option key={value.key} value={value.key}>
                {value.number === null
                  ? "未标注季集"
                  : value.number === 0
                    ? "特别篇（第 0 季）"
                    : `第 ${value.number} 季`}{" "}
                · {value.choices.length} 份资料
              </option>
            ))}
          </select>
        </label>
        <label>
          集 / 资料版本
          <select
            aria-label="选择剧集"
            // A filter fallback can be the only match. Keep it selectable for playback.
            value={!onPlay && selected && season ? sourceId : ""}
            disabled={!season || opening}
            title={onPlay ? undefined : selected?.title}
            onChange={(event) => {
              const id = event.target.value;
              if (id) (onPlay ?? onSelect)(id);
            }}
          >
            {onPlay ? (
              <option value="" disabled>{opening ? "正在打开…" : "选择剧集即播放"}</option>
            ) : (!selected || !season) && <option value="">请选择剧集</option>}
            {season?.choices.map(({ source, label }) => (
              <option key={source.id} value={source.id}>
                {label}
                {showCandidateCount && counts.has(source.id) && ` · ${counts.get(source.id)} 个候选`}
              </option>
            ))}
          </select>
        </label>
      </div>
      {!filtered.length && (
        <p className="muted" role="status">
          没有匹配的剧集资料，请调整或清除搜索。
        </p>
      )}
    </section>
  );
}

function EpisodeManager({ series, filtered, sourceId, onClose, onRemoved, multipleSeries }: {
  multipleSeries: boolean;
  series: SourceSeries;
  filtered: boolean;
  sourceId: string;
  onClose: () => void;
  onRemoved: (ids: Set<string>) => void;
}) {
  const [checked, setChecked] = useState(new Set<string>());
  const [confirming, setConfirming] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const seasons = series.seasons.map((season) => ({
    ...season,
    choices: season.choices.filter(({ source }) =>
      source.importedAt > 0 && (!confirming || checked.has(source.id))),
  })).filter((season) => season.choices.length);
  const all = seasons.flatMap((season) => season.choices.map(({ source }) => source.id));
  function toggle(ids: string[], enabled: boolean) {
    const next = new Set(checked);
    for (const id of ids) {
      if (enabled) next.add(id);
      else next.delete(id);
    }
    setChecked(next);
  }
  async function remove() {
    setSaving(true);
    setError("");
    try {
      await call("sources_remove", { sourceIds: [...checked] });
      onRemoved(checked);
    } catch (e) {
      setError(message(e));
      setSaving(false);
    }
  }
  return (
    <section className="source-picker episode-manager" aria-label="管理剧集">
      <div className="episode-manager-bar">
        <strong>{confirming ? "确认删除" : "管理剧集"} · {series.name}</strong>
        {!confirming && multipleSeries && (
          <RecordManager label="管理全部剧集" scope={{ area: "episodes" }} range="所有剧集的本机资料"
            onChanged={(ids) => onRemoved(new Set(ids))} />
        )}
        {!confirming && all.length > 0 && (
          <button className="text-button" onClick={() => toggle(all, checked.size !== all.length)}>
            {checked.size === all.length ? "取消全选" : filtered ? "全选匹配项" : "全部选择"}
          </button>
        )}
      </div>
      <div className="episode-manager-list" key={String(confirming)}>
        {!all.length && <p className="muted">暂无已完成导入的剧集。</p>}
        {seasons.map(({ key, number, choices }) => {
          const ids = choices.map(({ source }) => source.id);
          const count = ids.filter((id) => checked.has(id)).length;
          const label = number === null ? "未标注季集" : number === 0 ? "特别篇" : `第 ${number} 季`;
          return (
            <div key={key}>
              <label className="episode-manager-season">
                {!confirming && (
                  <input type="checkbox" checked={count === ids.length}
                    ref={(box) => { if (box) box.indeterminate = count > 0 && count < ids.length; }}
                    onChange={(e) => toggle(ids, e.target.checked)} />
                )}
                {label} · {confirming ? count : `${count} / ${ids.length}`} 份{filtered && "（搜索结果）"}
              </label>
              {choices.map(({ source, label }) => (
                <label key={source.id}>
                  {!confirming && (
                    <input type="checkbox" checked={checked.has(source.id)}
                      onChange={(e) => toggle([source.id], e.target.checked)} />
                  )}
                  <span>{label}{source.id === sourceId && " · 当前选择"}</span>
                </label>
              ))}
            </div>
          );
        })}
      </div>
      {confirming && (
        <p role="alert">将删除所选剧集在本机的整集音轨、字幕副本、识别结果、预习资料和播放进度，并从播放列表移除。若正在播放选中剧集，播放将停止。原视频、外置字幕、已收录的词句、原声片段和学习记录会保留。</p>
      )}
      {error && <p role="alert" className="error">{error}</p>}
      <div className="episode-manager-bar">
        <span className="muted" role="status">已选 {checked.size} 份资料</span>
        <button disabled={saving} onClick={confirming ? () => { setConfirming(false); setError(""); } : onClose}>
          {confirming ? "返回选择" : "取消"}
        </button>
        <button className="episode-delete" disabled={saving || !checked.size}
          onClick={confirming ? remove : () => setConfirming(true)}>
          {saving ? "正在删除…" : confirming ? "确认删除" : "删除所选"}
        </button>
      </div>
    </section>
  );
}
