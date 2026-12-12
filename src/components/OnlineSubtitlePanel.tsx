import { useEffect, useRef, useState } from "react";
import { call, message, time, uid, waitTask } from "../api";
import { UiIcon } from "./UiIcon";
import type {
  SubtitleDownload,
  SubtitleDownloadPreview,
  SubtitleInfo,
  SubtitleQuery,
  SubtitleSearch,
  SubtitleService,
} from "../generated/ipc";

export function SubtitleServiceSettings() {
  const [config, setConfig] = useState<SubtitleService | null>(null),
    [key, setKey] = useState("");
  const [busy, setBusy] = useState(false),
    [notice, setNotice] = useState("");
  useEffect(() => {
    let active = true;
    void call("subtitle_service_get")
      .then((v) => active && setConfig(v))
      .catch((e) => {
        if (active) {
          setNotice(message(e));
          setConfig({
            enabled: false,
            searchOnImport: false,
            hasApiKey: false,
            englishCode: "EN",
            chineseCode: "ZH",
          });
        }
      });
    return () => {
      active = false;
    };
  }, []);
  async function save(clear = false) {
    if (!config) return;
    setBusy(true);
    setNotice("");
    try {
      setConfig(
        await call("subtitle_service_set", {
          config: clear
            ? { ...config, enabled: false, searchOnImport: false }
            : config,
          apiKey: clear ? "" : key.trim() || null,
        }),
      );
      setKey("");
      setNotice(
        clear ? "字幕服务已停用，密钥已清除。" : "字幕服务配置已保存。",
      );
    } catch (e) {
      setNotice(message(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <details className="subtitle-service">
      <summary>在线字幕服务 · SubDL</summary>
      <p className="muted">
        用于查找已有中英字幕，不使用云端翻译。先在 SubDL 账户取得 API
        key，再在此保存；凭据加密保存在本机。只使用免费基础检索与普通下载，不提供付费
        AI 翻译或订阅操作。免费额度及限制以服务方说明为准。
      </p>
      {config && (
        <fieldset disabled={busy}>
          <label className="check-label">
            <input
              type="checkbox"
              checked={config.enabled}
              onChange={(e) =>
                setConfig({ ...config, enabled: e.target.checked })
              }
            />
            启用在线字幕检索与下载
          </label>
          <label>
            API key
            <input
              type="password"
              autoComplete="off"
              value={key}
              placeholder={
                config.hasApiKey ? "已保存；留空保持原密钥" : "尚未配置"
              }
              onChange={(e) => setKey(e.target.value)}
            />
          </label>
          <label className="check-label">
            <input
              type="checkbox"
              checked={config.searchOnImport}
              onChange={(e) =>
                setConfig({ ...config, searchOnImport: e.target.checked })
              }
            />
            导入时自动检索缺失语言的候选字幕
          </label>
          <p className="muted">
            自动检索使用识别出的片名、季集和可用年份，不上传视频或个人词库。下载和使用字幕前仍由你确认。
          </p>
          <details>
            <summary>服务语言代码</summary>
            <label>
              英语
              <input
                value={config.englishCode}
                onChange={(e) =>
                  setConfig({ ...config, englishCode: e.target.value })
                }
              />
            </label>
            <label>
              中文
              <input
                value={config.chineseCode}
                onChange={(e) =>
                  setConfig({ ...config, chineseCode: e.target.value })
                }
              />
            </label>
            <small className="muted">
              按服务支持的代码填写；服务更改语言代码时可在这里调整。
            </small>
          </details>
          <button onClick={() => void save()}>保存字幕服务</button>
          {config.hasApiKey && (
            <button className="text-button" onClick={() => void save(true)}>
              停用并清除密钥
            </button>
          )}
        </fieldset>
      )}
      {notice && <p role="status">{notice}</p>}
    </details>
  );
}

function searchLabel(query: SubtitleQuery) {
  return [
    query.title,
    query.year,
    query.season !== null ? "第 " + query.season + " 季" : null,
    query.episode !== null ? "第 " + query.episode + " 集" : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

function languageText(languages: string[]) {
  if (languages.length !== 1) return "中英";
  return languages[0] === "zh" ? "中文" : "英文";
}

export function OnlineSubtitlePanel({
  sourceId,
  info,
  prepareLocal,
  onImported,
}: {
  sourceId: string;
  info: SubtitleInfo | null;
  prepareLocal?: () => Promise<void>;
  onImported: (info: SubtitleInfo) => Promise<void>;
}) {
  const [config, setConfig] = useState<SubtitleService | null>(null),
    [offline, setOffline] = useState(false),
    [apiKey, setApiKey] = useState(""),
    [setup, setSetup] = useState(false);
  const [hint, setHint] = useState<SubtitleQuery | null>(null),
    [custom, setCustom] = useState<SubtitleQuery | null>(null),
    [editing, setEditing] = useState(false),
    [search, setSearch] = useState<SubtitleSearch | null>(null),
    [expanded, setExpanded] = useState(false),
    [filter, setFilter] = useState("");
  const [download, setDownload] = useState<SubtitleDownload | null>(null),
    [fileId, setFileId] = useState(""),
    [preview, setPreview] = useState<SubtitleDownloadPreview | null>(null),
    [offset, setOffset] = useState(0),
    [confirmed, setConfirmed] = useState(false),
    [selectChinese, setSelectChinese] = useState(true);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [progress, setProgress] = useState(""),
    [notice, setNotice] = useState("");
  // Each host keys the panel by sourceId. Never continue a multi-step action
  // (for example local preparation -> online search) after switching episodes.
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    let active = true;
    void Promise.all([
      call("subtitle_service_get"),
      call("settings_get"),
      call("subtitle_search_get", { sourceId }),
    ])
      .then(([service, settings, cached]) => {
        if (!active) return;
        setConfig(service);
        setOffline(settings.offlineMode);
        setSearch(cached);
      })
      .catch((e) => active && setError(message(e)));
    return () => {
      active = false;
      alive.current = false;
    };
  }, [sourceId]);

  useEffect(() => {
    let active = true;
    void call("subtitle_search_context", { sourceId })
      .then((value) => {
        if (!active) return;
        setHint(value);
        if (!value.title.trim()) setEditing(true);
      })
      .catch((e) => active && setError(message(e)));
    return () => {
      active = false;
    };
  }, [sourceId, info]);

  async function run(work: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await work();
    } catch (e) {
      if (alive.current) setError(message(e));
    } finally {
      if (alive.current) {
        setBusy(false);
        setProgress("");
      }
    }
  }
  function clearPreview() {
    setPreview(null);
    setConfirmed(false);
  }
  function changeQuery(value: SubtitleQuery | null) {
    setCustom(value);
    setSearch(null);
    setDownload(null);
    clearPreview();
    setNotice("");
    setError("");
  }
  const query = custom ?? hint;
  const ready = config?.enabled && config.hasApiKey;
  const showSetup = !offline && config && !ready && !config.hasApiKey;
  const complete = query?.languages.length === 0;

  async function findSubtitles(selected: SubtitleQuery) {
    if (!config || offline) return;
    if (!ready) {
      const saved = await call("subtitle_service_set", {
        config: { ...config, enabled: true },
        apiKey: apiKey.trim() || null,
      });
      if (!alive.current) return;
      setConfig(saved);
      setApiKey("");
      setSetup(false);
    }
    let request = selected;
    setSearch(null);
    setFilter("");
    setDownload(null);
    clearPreview();
    if (!info && prepareLocal) {
      await prepareLocal();
      if (!alive.current) return;
      const local = await call("subtitle_search_context", { sourceId });
      if (!alive.current) return;
      setHint(local);
      if (!custom) {
        if (!local.languages.length) {
          setNotice("已找到本地中英字幕，可直接使用。");
          return;
        }
        request = local;
      }
    }
    // An explicit search for other versions can include both languages.
    if (!request.languages.length)
      request = { ...request, languages: ["en", "zh"] };
    setProgress("正在搜索" + languageText(request.languages) + "字幕…");
    const result = await waitTask(
      await call("subtitle_search_start", {
        sourceId,
        query: request,
        operationId: uid(),
      }),
    );
    if (!alive.current) return;
    setEditing(false);
    setSearch(result);
    setExpanded(true);
  }

  async function showPreview(
    item: SubtitleDownload,
    file: string,
    seconds: number,
  ) {
    clearPreview();
    setProgress("正在读取字幕预览…");
    const value = await call("subtitle_download_preview", {
      downloadId: item.id,
      fileId: file,
      offsetMs: Math.round(seconds * 1000),
    });
    if (!alive.current) return;
    setPreview(value);
    if (item.id !== download?.id || file !== fileId)
      setSelectChinese(value.language !== "en");
  }

  async function getSubtitle(candidateId: string) {
    setProgress("正在下载字幕…");
    const item = await waitTask(
      await call("subtitle_download_start", {
        sourceId,
        candidateId,
        operationId: uid(),
      }),
    );
    if (!alive.current) return;
    setDownload(item);
    setOffset(0);
    clearPreview();
    const file = item.files.length === 1 ? item.files[0].id : "";
    setFileId(file);
    if (file) await showPreview(item, file, 0);
  }

  async function applySubtitle(item: SubtitleDownload) {
    setProgress("正在导入字幕…");
    const value = await waitTask(
      await call("subtitle_download_commit_start", {
        downloadId: item.id,
        fileId,
        offsetMs: Math.round(offset * 1000),
        confirmed,
        selectChinese,
        operationId: uid(),
      }),
    );
    if (!alive.current) return;
    await onImported(value);
    if (!alive.current) return;
    setNotice("字幕已导入。");
    setDownload(null);
    clearPreview();
    setCustom(null);
    setExpanded(false);
  }

  const matches =
    search?.candidates.filter((c) =>
      (c.releaseName + " " + c.name)
        .toLowerCase()
        .includes(filter.trim().toLowerCase()),
    ) ?? [];
  const canSearch = query?.title.trim() && (!showSetup || apiKey.trim());
  const action = !ready
    ? "启用并搜索"
    : !query || complete
      ? "搜索其他版本"
      : "搜索" + languageText(query.languages) + "字幕";
  return (
    <section className="online-subtitles" aria-label="在线字幕">
      {query && config && (
        <fieldset disabled={busy}>
          <div className="subtitle-search-bar">
            <div className="subtitle-identity">
              <strong>在线字幕</strong>
              <span title={query.fileName}>
                {searchLabel(query) || "未识别片名"}
              </span>
            </div>
            {download ? null : offline ? (
              <small className="muted">离线模式下可使用本地字幕</small>
            ) : showSetup && !setup ? (
              <button className="with-icon" onClick={() => setSetup(true)}>
                <UiIcon name="settings" />
                设置字幕服务
              </button>
            ) : (
              <>
                <button
                  className="text-button"
                  aria-expanded={editing}
                  onClick={() => setEditing(!editing)}
                >
                  {editing ? "收起条件" : "调整搜索"}
                </button>
                {!showSetup && !ready && (
                  <small className="muted">SubDL 已停用</small>
                )}
                {!showSetup && (
                  <button
                    className="primary with-icon"
                    disabled={!canSearch}
                    onClick={() => void run(() => findSubtitles(query))}
                  >
                    <UiIcon name="search" />
                    {action}
                  </button>
                )}
              </>
            )}
          </div>
          {showSetup && setup && (
            <div className="subtitle-setup">
              <p className="muted">
                首次搜索需要 SubDL 密钥。请从 SubDL
                账户获取，密钥仅加密保存在本机。
              </p>
              <div className="subtitle-row">
                <label>
                  SubDL API Key
                  <input
                    type="password"
                    autoComplete="off"
                    value={apiKey}
                    onChange={(e) => setApiKey(e.target.value)}
                  />
                </label>
                <button
                  className="primary"
                  disabled={!canSearch}
                  onClick={() => void run(() => findSubtitles(query))}
                >
                  {action}
                </button>
                <button
                  className="text-button"
                  onClick={() => {
                    setSetup(false);
                    setApiKey("");
                  }}
                >
                  取消
                </button>
              </div>
            </div>
          )}
          {!download && !offline && (!showSetup || setup) && editing && (
            <div className="subtitle-query-fields">
              <label>
                片名
                <input
                  value={query.title}
                  maxLength={200}
                  onChange={(e) =>
                    changeQuery({
                      ...query,
                      title: e.target.value,
                      year: null,
                      sdId: null,
                    })
                  }
                />
              </label>
              {(["season", "episode"] as const).map((field) => (
                <label key={field}>
                  {field === "season" ? "季" : "集"}
                  <input
                    type="number"
                    min={0}
                    step={1}
                    placeholder="可选"
                    value={query[field] ?? ""}
                    onChange={(e) =>
                      changeQuery({
                        ...query,
                        [field]: e.target.value ? Number(e.target.value) : null,
                        sdId: null,
                        notice: "",
                      })
                    }
                  />
                </label>
              ))}
              <label>
                字幕语言
                <select
                  value={
                    query.languages.length === 1 ? query.languages[0] : "both"
                  }
                  onChange={(e) =>
                    changeQuery({
                      ...query,
                      languages:
                        e.target.value === "both"
                          ? ["en", "zh"]
                          : [e.target.value],
                    })
                  }
                >
                  <option value="both">中文和英文</option>
                  <option value="zh">中文</option>
                  <option value="en">英文</option>
                </select>
              </label>
              {custom && (
                <button
                  className="text-button"
                  onClick={() => changeQuery(null)}
                >
                  恢复自动识别
                </button>
              )}
            </div>
          )}
          {!download && query.notice && (
            <small className="muted">{query.notice}</small>
          )}
          {ready && search && !download && (
            <>
              <div className="subtitle-row">
                <button
                  className="text-button"
                  aria-expanded={expanded}
                  onClick={() => setExpanded(!expanded)}
                >
                  {expanded ? "收起结果" : "查看上次结果"}
                  {search.candidates.length
                    ? "（" + search.candidates.length + "）"
                    : ""}
                </button>
                {expanded &&
                  (searchLabel(search.query) !== searchLabel(query) ||
                    languageText(search.query.languages) !==
                      languageText(query.languages)) && (
                    <small className="muted">
                      {searchLabel(search.query)} ·{" "}
                      {languageText(search.query.languages)}字幕
                    </small>
                  )}
              </div>
              {expanded && (
                <>
                  {search.error && <p className="error">{search.error}</p>}
                  {search.titles.length > 1 && !search.query.sdId && (
                    <div className="subtitle-row">
                      <span>找到多个同名作品，请选择</span>
                      {search.titles.map((title) => (
                        <button
                          key={title.id}
                          disabled={offline}
                          onClick={() =>
                            void run(() =>
                              findSubtitles({
                                ...search.query,
                                sdId: title.id,
                                year: null,
                              }),
                            )
                          }
                        >
                          {title.name}
                          {title.year ? " · " + title.year : ""}
                        </button>
                      ))}
                    </div>
                  )}
                  {!search.error &&
                    !search.candidates.length &&
                    search.titles.length <= 1 && (
                      <p className="muted" role="status">
                        没有找到匹配的字幕。可调整片名、季集或语言后再搜。
                      </p>
                    )}
                  {!!search.candidates.length && (
                    <>
                      {search.candidates.length > 4 && (
                        <input
                          type="search"
                          value={filter}
                          aria-label="筛选字幕版本"
                          placeholder="筛选版本或文件名"
                          onChange={(e) => setFilter(e.target.value)}
                        />
                      )}
                      <div className="subtitle-candidates">
                        {!matches.length && (
                          <p className="muted">没有符合筛选条件的版本。</p>
                        )}
                        {matches.map((c) => (
                          <div key={c.id} className="subtitle-candidate">
                            <span>
                              <strong>
                                {c.language === "zh" ? "中文" : "英文"} ·{" "}
                                {c.releaseName || c.name}
                              </strong>
                              <small>
                                {c.title}
                                {c.season !== null
                                  ? " · 第 " + c.season + " 季"
                                  : ""}
                                {c.episode !== null
                                  ? " 第 " + c.episode + " 集"
                                  : ""}
                                {c.fps ? " · " + c.fps + " fps" : ""} · SubDL
                              </small>
                            </span>
                            <button
                              disabled={offline}
                              onClick={() => void run(() => getSubtitle(c.id))}
                            >
                              下载并预览
                            </button>
                          </div>
                        ))}
                      </div>
                    </>
                  )}
                </>
              )}
            </>
          )}
          {download && (
            <div className="subtitle-download">
              <div className="subtitle-row">
                <button
                  className="text-button with-icon"
                  onClick={() => {
                    setDownload(null);
                    clearPreview();
                    setError("");
                  }}
                >
                  <UiIcon name="back" />
                  返回结果
                </button>
                {download.files.length > 1 ? (
                  <label>
                    字幕文件
                    <select
                      value={fileId}
                      onChange={(e) => {
                        const file = e.target.value;
                        setFileId(file);
                        clearPreview();
                        if (file)
                          void run(() => showPreview(download, file, offset));
                      }}
                    >
                      <option value="">选择本集对应的文件</option>
                      {download.files.map((f, index) => (
                        <option key={index} value={f.id}>
                          {f.name}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : (
                  <strong>{download.files[0]?.name}</strong>
                )}
              </div>
              {fileId && (
                <div className="subtitle-row">
                  <label>
                    字幕偏移（秒）
                    <input
                      type="number"
                      step={0.1}
                      value={offset}
                      onChange={(e) => {
                        setOffset(Number(e.target.value));
                        clearPreview();
                      }}
                    />
                  </label>
                  <small className="muted">正数延后，负数提前</small>
                  {!preview && (
                    <button
                      onClick={() =>
                        void run(() => showPreview(download, fileId, offset))
                      }
                    >
                      更新预览
                    </button>
                  )}
                </div>
              )}
              {preview && (
                <>
                  <p>
                    {preview.cueCount} 条 · {time(preview.firstMs)}—
                    {time(preview.lastMs)}
                    {preview.videoDurationMs
                      ? ` · 视频 ${time(preview.videoDurationMs)}`
                      : ""}
                  </p>
                  {preview.sentenceCount > 0 && preview.language !== "en" && (
                    <p className="muted">
                      按当前时间重叠可对应 {preview.matchedSentences}/
                      {preview.sentenceCount} 句，请核对以下样例。
                    </p>
                  )}
                  {preview.warnings.map((warning, index) => (
                    <p className="error" key={index}>
                      {warning}
                    </p>
                  ))}
                  <div className="subtitle-preview">
                    {preview.pairs.map((pair, index) => (
                      <div key={index}>
                        <small>
                          {time(pair.startMs)}—{time(pair.endMs)}
                        </small>
                        {pair.english && <p>{pair.english}</p>}
                        {pair.chinese && <p>{pair.chinese}</p>}
                      </div>
                    ))}
                  </div>
                  <label className="check-label">
                    <input
                      type="checkbox"
                      checked={confirmed}
                      onChange={(e) => setConfirmed(e.target.checked)}
                    />
                    已核对本集、发行版本和时间预览
                  </label>
                  {preview.language !== "en" && (
                    <label className="check-label">
                      <input
                        type="checkbox"
                        checked={selectChinese}
                        onChange={(e) => setSelectChinese(e.target.checked)}
                      />
                      作为暂停时优先使用的中文
                    </label>
                  )}
                  <button
                    className="primary"
                    disabled={!confirmed || !!preview.warnings.length}
                    onClick={() => void run(() => applySubtitle(download))}
                  >
                    确认导入字幕
                  </button>
                </>
              )}
            </div>
          )}
        </fieldset>
      )}
      {progress && <p role="status">{progress}</p>}
      {notice && <p role="status">{notice}</p>}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
