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
import { Cards, CustomTests } from "./CustomTests";
import { results, type Choice, type TestFile } from "../assessment/custom";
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

type ChoiceSession = {
  title: string;
  items: (Choice & { choice: string | null })[];
  index: number;
};

function ChoiceResults({
  session,
  close,
}: {
  session: ChoiceSession;
  close: () => void;
}) {
  const { title, items } = session;
  const correct = items.filter((q) => q.choice === q.answer).length;
  return (
    <>
      <div className="level-line">
        <h2>{title}</h2>
        <button onClick={close}>返回选题</button>
      </div>
      <div className="level-line level-score">
        <h3>
          答对 {correct} / {items.length} 题
        </h3>
        <button
          onClick={() =>
            results(title, [
              ["题目", "选择", "答案", "得分", "解析"],
              ...items.map((q) => [
                q.prompt,
                q.choice || "不确定",
                q.answer,
                Number(q.choice === q.answer),
                q.explanation,
              ]),
            ])
          }
        >
          导出结果
        </button>
      </div>
      <p className="level-note">仅统计本次自定义测试，离开后不保存成绩。</p>
      {items.map((q, i) => (
        <article className="level-review" key={i}>
          <p className="level-prompt">
            {i + 1}. {q.prompt}
          </p>
          <p className={q.choice === q.answer ? "" : "level-miss"}>
            你的选择　{q.choice || "不确定"}
          </p>
          <p>正确答案　{q.answer}</p>
          <p>{q.explanation}</p>
        </article>
      ))}
    </>
  );
}

export function AssessmentView() {
  const [custom, setCustom] = useState(false);
  const [cards, setCards] = useState<Extract<TestFile, { type: "cards" }>>();
  const [session, setSession] = useState<Session | ChoiceSession | null>(null);
  const view = useRef<HTMLElement>(null);
  function show(next: Session | ChoiceSession | null) {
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

  function question(current: Session | ChoiceSession) {
    const { items, index } = current;
    const title =
      "title" in current
        ? current.title
        : current.band
          ? current.band.name + "测试"
          : "综合测评";
    const item = items[index];
    const last = index === items.length - 1;
    const move = (offset: number) =>
      show({ ...current, index: index + offset });
    function choose(choice: string) {
      const next = {
        ...current,
        items: current.items.slice(),
      } as typeof current;
      next.items[index] = { ...item, choice };
      setSession(next);
    }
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
            {title} · 第 {index + 1} / {items.length} 题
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
            <small>{"skill" in item ? skills[item.skill] : "单选题"}</small>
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
        {cards ? (
          <Cards
            title={cards.title}
            items={cards.items}
            close={() => {
              setCards(undefined);
              show(null);
            }}
          />
        ) : !session ? (
          <>
            <div className="custom-tabs">
              <button aria-pressed={!custom} onClick={() => setCustom(false)}>
                内置测评
              </button>
              <button aria-pressed={custom} onClick={() => setCustom(true)}>
                自定义测试
              </button>
            </div>
            {custom ? (
              <CustomTests
                start={(test) => {
                  if (test.type === "cards") {
                    setCards(test);
                    show(null);
                  } else
                    show({
                      title: test.title,
                      items: test.items.map((q) => ({ ...q, choice: null })),
                      index: 0,
                    });
                }}
              />
            ) : (
              <Start start={start} />
            )}
          </>
        ) : session.index === session.items.length ? (
          "title" in session ? (
            <ChoiceResults session={session} close={() => show(null)} />
          ) : (
            <Results session={session} close={() => show(null)} />
          )
        ) : (
          question(session)
        )}
      </div>
    </section>
  );
}
