import { useRef, useState } from "react";
import {
  download,
  parseTest,
  results,
  storageKey,
  type Card,
  type TestFile,
} from "../assessment/custom";
import cards from "../assessment/cards.example.json";
import choice from "../assessment/choice.example.json";

export function CustomTests({ start }: { start: (test: TestFile) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [tests, setTests] = useState<TestFile[]>(() => {
    try {
      return (
        JSON.parse(localStorage.getItem(storageKey) ?? "[]") as unknown[]
      ).map((test) => parseTest(JSON.stringify(test)));
    } catch {
      return [];
    }
  });
  const [error, setError] = useState("");
  const [remove, setRemove] = useState("");
  const [replace, setReplace] = useState<TestFile>();
  const [busy, setBusy] = useState(false);

  function save(next: TestFile[]) {
    try {
      localStorage.setItem(storageKey, JSON.stringify(next));
      setTests(next);
      setRemove("");
      setReplace(undefined);
      setError("");
    } catch {
      setError("本机无法保存题目，请检查存储空间。");
    }
  }
  async function read(file: File) {
    setError("");
    setBusy(true);
    setRemove("");
    setReplace(undefined);
    try {
      const test = parseTest(await file.text());
      if (tests.some((t) => t.title === test.title)) setReplace(test);
      else save([test, ...tests]);
    } catch (e) {
      setError(e instanceof Error ? e.message : "读取测试文件失败。");
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <div className="level-line">
        <h2>自定义测试</h2>
        <input
          ref={input}
          hidden
          type="file"
          accept=".json,application/json"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file) void read(file);
          }}
        />
        <button
          className="primary"
          disabled={busy}
          onClick={() => input.current?.click()}
        >
          导入测试文件
        </button>
      </div>
      <p className="level-note">
        导入 JSON 后可反复练习。题目仅存本机，退出测试前可导出本次结果。
      </p>
      <div className="level-actions">
        下载模板
        {[cards, choice].map((sample) => (
          <button
            key={sample.type}
            onClick={() =>
              download(
                sample.title + ".json",
                JSON.stringify(sample, null, 2),
                "application/json",
              )
            }
          >
            {sample.type === "cards" ? "词卡自评" : "单选题"}
          </button>
        ))}
      </div>
      {error && (
        <p className="level-miss" role="alert">
          {error}
        </p>
      )}
      {replace && (
        <div className="level-actions">
          替换本机同名测试《{replace.title}》？
          <button
            onClick={() =>
              save([replace, ...tests.filter((t) => t.title !== replace.title)])
            }
          >
            确认替换
          </button>
          <button onClick={() => setReplace(undefined)}>取消</button>
        </div>
      )}
      {tests.map((test) => (
        <article className="level-review level-line" key={test.title}>
          <div>
            <h3>{test.title}</h3>
            <small>
              {test.type === "cards" ? "词卡自评" : "单选题"} ·{" "}
              {test.items.length} 题
            </small>
          </div>
          <div className="custom-buttons">
            {remove === test.title ? (
              <>
                <button onClick={() => save(tests.filter((t) => t !== test))}>
                  确认移除
                </button>
                <button onClick={() => setRemove("")}>取消</button>
              </>
            ) : (
              <>
                <button
                  className="text-button"
                  disabled={busy}
                  onClick={() => {
                    setReplace(undefined);
                    setRemove(test.title);
                  }}
                >
                  移除
                </button>
                <button onClick={() => start(test)}>开始自测</button>
              </>
            )}
          </div>
        </article>
      ))}
    </>
  );
}

const labels = ["未测", "已掌握", "不确定", "不认识"];
export function Cards({
  title,
  items,
  close,
}: {
  title: string;
  items: Card[];
  close: () => void;
}) {
  const [marks, setMarks] = useState<number[]>(() => items.map(() => 0));
  const [filter, setFilter] = useState("未掌握");
  const [leaving, setLeaving] = useState<Set<number>>(new Set());
  function rate(i: number, mark: number) {
    const next = marks[i] === mark ? 0 : mark;
    setMarks((old) => old.map((m, j) => (j === i ? next : m)));
    if (next === 1) setLeaving((old) => new Set(old).add(i));
  }
  const [skip, setSkip] = useState(false);
  const [open, setOpen] = useState<Set<number>>(new Set());
  const special = (item: Card) =>
    item.tags?.some((t) => t === "人名" || t === "语气词");
  const scope = items
    .map((item, i) => ({ item, i }))
    .filter(({ item }) => !skip || !special(item));
  const counts = labels.map(
    (_, n) => scope.filter(({ i }) => marks[i] === n).length,
  );
  const visible = scope.filter(
    ({ i }) =>
      leaving.has(i) ||
      (filter === "未掌握" && marks[i] !== 1) ||
      (filter === "待复习" ? marks[i] >= 2 : labels[marks[i]] === filter),
  );
  const expanded = visible.length > 0 && visible.every(({ i }) => open.has(i));
  function exportAll() {
    results(title, [
      ["排名", "题目", "次数", "覆盖集数", "掌握情况", "答案", "来源", "例句"],
      ...items.map((q, i) => [
        q.rank ?? i + 1,
        q.prompt,
        q.count,
        q.episodes,
        labels[marks[i]],
        q.answer,
        q.source,
        q.example,
      ]),
    ]);
  }
  return (
    <>
      <div className="level-line">
        <h2>{title}</h2>
        <button onClick={close}>退出测试</button>
      </div>
      <p className="level-note">
        点击题目查看答案与例句。掌握后自动收起，可筛选「已掌握」再次点击撤销。退出后不保留结果。
      </p>
      <div className="custom-tools">
        <div className="level-line">
          <span>
            {labels.map((label, i) => label + " " + counts[i]).join("　")}
          </span>
          <button onClick={exportAll}>导出全部结果</button>
        </div>
        <progress
          value={scope.length - counts[0]}
          max={scope.length || 1}
          aria-label="自测进度"
        />
        <div className="level-line">
          <select
            aria-label="筛选自评"
            value={filter}
            onChange={(e) => {
              setLeaving(new Set());
              setFilter(e.target.value);
            }}
          >
            {["未掌握", "待复习", ...labels].map((f) => (
              <option key={f} value={f}>
                {f === "待复习" ? "待复习（不确定和不认识）" : f}
              </option>
            ))}
          </select>
          {items.some(special) && (
            <label className="check-label">
              <input
                type="checkbox"
                checked={skip}
                onChange={(e) => setSkip(e.target.checked)}
              />
              隐藏人名和语气词
            </label>
          )}
          <button
            disabled={!visible.length}
            onClick={() =>
              setOpen(new Set(expanded ? [] : visible.map((v) => v.i)))
            }
          >
            {expanded ? "收起答案" : "展开答案"}
          </button>
        </div>
      </div>
      {!visible.length && (
        <p className="level-note" role="status">
          {filter === "未掌握" && scope.length
            ? `太棒了！当前范围的 ${scope.length} 项全部掌握了！`
            : "当前筛选下没有题目。"}
        </p>
      )}
      {visible.map(({ item, i }) => (
        <div
          key={i}
          className={leaving.has(i) ? "custom-row mastered" : "custom-row"}
          onAnimationEnd={(e) => {
            if (e.animationName !== "card-mastered") return;
            setLeaving((old) => {
              const next = new Set(old);
              next.delete(i);
              return next;
            });
          }}
        >
          <div className="custom-clip">
            <article className="level-review custom-card">
              <button
                className="text-button custom-prompt"
                aria-expanded={open.has(i)}
                onClick={() => {
                  const next = new Set(open);
                  if (next.has(i)) next.delete(i);
                  else next.add(i);
                  setOpen(next);
                }}
              >
                <small>#{item.rank ?? i + 1}</small>{" "}
                <strong>{item.prompt}</strong>
                <small>
                  {[
                    item.count != null && item.count.toLocaleString() + " 次",
                    item.episodes != null && item.episodes + " 集",
                  ]
                    .filter(Boolean)
                    .join(" · ")}{" "}
                  {open.has(i) ? "▴" : "▾"}
                </small>
              </button>
              <div className="custom-buttons">
                {labels.slice(1).map((label, n) => (
                  <button
                    key={label}
                    aria-pressed={marks[i] === n + 1}
                    disabled={leaving.has(i)}
                    onClick={() => rate(i, n + 1)}
                  >
                    {label}
                  </button>
                ))}
                {leaving.has(i) && (
                  <strong className="custom-praise" role="status">
                    ✓ 真棒，已掌握！
                  </strong>
                )}
              </div>
              {open.has(i) && (
                <div className="custom-answer">
                  <b>{item.answer}</b>
                  <p>
                    <small>{item.source}</small> {item.example}
                  </p>
                </div>
              )}
            </article>
          </div>
        </div>
      ))}
    </>
  );
}
