import { bank, type Item, type Level, type Skill } from "./bank.ts";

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

// Keep similar grammar rules and option sets apart where the pool permits it.
function makeOrder(items: Item[]): number[] {
  const remaining = shuffle(items.map((_, index) => index));
  const choices = items.map((item) => item.slice(1, 4).sort().join("\n"));
  const order: number[] = [];
  while (remaining.length) {
    const nearby = order.slice(-4);
    if (remaining.length <= 4)
      nearby.push(...order.slice(0, 5 - remaining.length));
    const next = remaining.findIndex((i) =>
      nearby.every(
        (j) => items[i][4] !== items[j][4] && choices[i] !== choices[j],
      ),
    );
    order.push(remaining.splice(Math.max(0, next), 1)[0]);
  }
  return order;
}

// The first index in each rotation is the next question. No attempt data is stored.
const rotationKey = "svl:assessment:rotation";
type Rotations = Record<string, number[]>;
let rotations: Rotations | undefined;

function loadRotations(): Rotations {
  try {
    const saved = JSON.parse(localStorage.getItem(rotationKey) ?? "{}");
    if (saved && typeof saved === "object" && !Array.isArray(saved))
      return saved;
  } catch {
    // A webview without persistent storage can still rotate in memory.
  }
  return {};
}

function draw(level: Level, skill: Skill, count: number): Item[] {
  rotations ??= loadRotations();
  const pool = bank[level][skill];
  const key = level + ":" + skill;
  let order = rotations[key];
  if (
    !Array.isArray(order) ||
    order.length !== pool.length ||
    new Set(order).size !== pool.length ||
    !order.every((i) => Number.isInteger(i) && pool[i])
  ) {
    order = rotations[key] = makeOrder(pool);
  }
  const selected = order.splice(0, count);
  order.push(...selected);
  return selected.map((i) => pool[i]);
}

// Both modes draw from the same level/skill rotations, including after restart.
export function createTest(band: Band | null): Question[] {
  const levels = band ? band.levels : bands.flatMap((b) => b.levels);
  const questions = levels.flatMap((level) =>
    shuffle(
      skillKeys.flatMap((skill) =>
        draw(level, skill, band ? 2 : 1).map(
          ([prompt, answer, other, another, explanation]) => ({
            level,
            skill,
            prompt,
            answer,
            explanation,
            options: shuffle([answer, other, another]),
          }),
        ),
      ),
    ),
  );
  try {
    localStorage.setItem(rotationKey, JSON.stringify(rotations));
  } catch {
    // Keep the in-memory order when writes are unavailable.
  }
  return questions;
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
