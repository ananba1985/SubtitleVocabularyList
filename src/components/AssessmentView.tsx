import { useRef, useState } from "react";
import {
  bands,
  createTest,
  skills,
  summarize,
  type Band,
  type Response,
} from "../assessment/test";
import "../assessment/assessment.css";
import { UiIcon } from "./UiIcon";

type Session = {
  band: Band | null;
  items: Response[];
  index: number;
};

function Start({ start }: { start: (band: Band | null) => void }) {
  return (
    <>
      <div className="level-intro">
        <div>
          <h2>综合测评</h2>
          <p>从易到难，测一测语法、词汇和阅读理解。</p>
          <div className="level-actions">
            <button className="primary" onClick={() => start(null)}>
              开始测试
            </button>
            <span>共 18 题 · 交卷后看解析</span>
          </div>
        </div>
        <div className="level-steps" aria-hidden="true">
          {bands
            .flatMap((b) => b.levels)
            .map((level, i) => (
              <span key={level}>
                <i style={{ height: 14 + 11 * i, opacity: 0.25 + 0.15 * i }} />
                {level}
              </span>
            ))}
        </div>
      </div>
      <div className="level-line">
        <h3>按难度测试</h3>
        <span>每档 12 题</span>
      </div>
      <div className="level-list">
        {bands.map((b) => (
          <button key={b.name} onClick={() => start(b)}>
            <span className="level-code">{b.levels.join("–")}</span>
            <span>
              <strong>{b.name}</strong>
              <small>{b.focus}</small>
            </span>
            <UiIcon name="back" />
          </button>
        ))}
      </div>
      <p className="level-note">
        分级仅供学习参考。离开测试后不保存进度和成绩。
      </p>
    </>
  );
}

function Results({ session, close }: { session: Session; close: () => void }) {
  const { items, band } = session;
  const { correct, total, byBand, bySkill, suggested } = summarize(items, band);
  const misses = total - correct;
  return (
    <>
      <div className="level-line">
        <h2>{band ? band.name + "测试" : "综合测评"}结果</h2>
        <button onClick={close}>返回选题</button>
      </div>
      <section className="level-score">
        <div className="level-line">
          <div>
            答对 <strong>{correct}</strong> / {total} 题
          </div>
          <b>建议练习{suggested.name}档</b>
        </div>
        <div className="level-breakdown">
          {bySkill.map((s) => (
            <div key={s.name}>
              {s.name}
              <b>
                {s.correct} / {s.total}
              </b>
            </div>
          ))}
        </div>
        {!band && (
          <p>
            {byBand
              .map((s) => s.name + " " + s.correct + "/" + s.total)
              .join("　·　")}
          </p>
        )}
      </section>
      <p className="level-note">
        仅反映本次答题表现，未测听力、口语和写作。离开后不保存成绩。
      </p>
      <h3>{misses ? "错题解析（" + misses + "）" : "全部答对了"}</h3>
      {items.map(
        (q, i) =>
          q.choice !== q.answer && (
            <article className="level-review" key={i}>
              <small>
                第 {i + 1} 题 · {skills[q.skill]} · {q.level}
              </small>
              <p className="level-prompt" lang="en">
                {q.prompt}
              </p>
              <p className="level-miss">你的选择　{q.choice || "不确定"}</p>
              <p>
                <b>正确答案　{q.answer}</b>
              </p>
              <p>{q.explanation}</p>
            </article>
          ),
      )}
    </>
  );
}

export function AssessmentView() {
  const [session, setSession] = useState<Session | null>(null);
  const view = useRef<HTMLElement>(null);
  function show(next: Session | null) {
    setSession(next);
    view.current?.focus({ preventScroll: true });
    view.current?.scrollTo(0, 0);
    if (view.current && view.current.getBoundingClientRect().top < 0)
      view.current.scrollIntoView();
  }
  function start(band: Band | null) {
    show({
      band,
      items: createTest(band).map((q) => ({ ...q, choice: null })),
      index: 0,
    });
  }

  function question({ items, band, index }: Session) {
    const item = items[index];
    const last = index === items.length - 1;
    const move = (offset: number) =>
      show({ items, band, index: index + offset });
    const choose = (choice: string) =>
      setSession({
        band,
        index,
        items: items.map((q, i) => (i === index ? { ...q, choice } : q)),
      });
    return (
      <form
        key={index}
        onSubmit={(e) => {
          e.preventDefault();
          if (item.choice !== null) move(1);
        }}
      >
        <div className="level-line">
          <h3>
            {band ? band.name + "测试" : "综合测评"} · 第 {index + 1} /{" "}
            {items.length} 题
          </h3>
          <button
            type="button"
            className="text-button"
            onClick={() => show(null)}
          >
            退出测试
          </button>
        </div>
        <progress aria-label="当前题号" value={index + 1} max={items.length} />
        <fieldset>
          <legend>
            <small>{skills[item.skill]}</small>
            <span className="level-prompt" lang="en">
              {item.prompt}
            </span>
          </legend>
          {[...item.options, ""].map((option) => (
            <label key={option}>
              <input
                type="radio"
                name="answer"
                checked={item.choice === option}
                onChange={() => choose(option)}
              />
              <span lang={option ? "en" : "zh-CN"}>{option || "不确定"}</span>
            </label>
          ))}
        </fieldset>
        <div className="level-line">
          <button type="button" disabled={!index} onClick={() => move(-1)}>
            上一题
          </button>
          <button
            className="primary"
            type="submit"
            disabled={item.choice === null}
          >
            {last ? "交卷" : "下一题"}
          </button>
        </div>
      </form>
    );
  }
  return (
    <section
      className="assessment-view"
      tabIndex={-1}
      ref={view}
      aria-label="英语水平测试"
    >
      <div className="level-content">
        {!session ? (
          <Start start={start} />
        ) : session.index === session.items.length ? (
          <Results session={session} close={() => show(null)} />
        ) : (
          question(session)
        )}
      </div>
    </section>
  );
}
