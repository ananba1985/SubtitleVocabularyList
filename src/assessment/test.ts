import { bank, type Level, type Skill } from "./bank";

export const bands = [
  { name: "基础", levels: ["A1", "A2"], focus: "日常对话、常用词句和简短通知" },
  { name: "进阶", levels: ["B1", "B2"], focus: "复杂句式、常见搭配和短文主旨" },
  { name: "高级", levels: ["C1", "C2"], focus: "细微语义、地道表达和言外之意" },
] as const;

export type Band = (typeof bands)[number];
export const skills: Record<Skill, string> = {
  grammar: "语法",
  usage: "词汇与表达",
  reading: "阅读理解",
};
export const skillKeys = Object.keys(skills) as Skill[];

export type Question = {
  level: Level;
  skill: Skill;
  prompt: string;
  options: string[];
  answer: string;
  explanation: string;
};

function shuffle<T>(items: T[]): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

// Each level gets the same number of questions from each skill.
export function createTest(band: Band | null): Question[] {
  const levels = band ? band.levels : bands.flatMap((b) => b.levels);
  return levels.flatMap((level) =>
    shuffle(
      skillKeys.flatMap((skill) =>
        shuffle(bank[level][skill])
          .slice(0, band ? 2 : 1)
          .map(([prompt, answer, other, another, explanation]) => ({
            level,
            skill,
            prompt,
            answer,
            explanation,
            options: shuffle([answer, other, another]),
          })),
      ),
    ),
  );
}

export type Response = Question & { choice: string | null };

export function summarize(items: Response[], band: Band | null) {
  function count(group: Response[]) {
    return {
      correct: group.filter((q) => q.choice === q.answer).length,
      total: group.length,
    };
  }
  const byBand = (band ? [band] : bands).map((b) => ({
    name: b.name,
    ...count(items.filter((q) => b.levels.some((l) => l === q.level))),
  }));
  const bySkill = skillKeys.map((skill) => ({
    name: skills[skill],
    ...count(items.filter((q) => q.skill === skill)),
  }));
  // Recommend practice material only. A short quiz is not a calibrated CEFR exam.
  const { correct, total } = count(items);
  const index = band ? bands.indexOf(band) : 0;
  const next = band
    ? index + (correct >= 10 ? 1 : correct < 6 ? -1 : 0)
    : byBand.findIndex((b) => b.correct < 5);
  const suggested =
    !band && next === -1
      ? bands[2]
      : bands[Math.max(0, Math.min(next, bands.length - 1))];
  return { correct, total, byBand, bySkill, suggested };
}
