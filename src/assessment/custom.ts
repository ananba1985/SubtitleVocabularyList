import type { Question } from "./test";

export type Card = {
  prompt: string;
  answer: string;
  example?: string;
  source?: string;
  tags?: string[];
  rank?: number;
  count?: number;
  episodes?: number;
};
export type Choice = Omit<Question, "level" | "skill">;
export type TestFile = { title: string; format: "svl-test-1" } & (
  { type: "cards"; items: Card[] } | { type: "choice"; items: Choice[] }
);

function text(v: unknown): v is string {
  return typeof v === "string" && !!v.trim();
}

export function parseTest(raw: string): TestFile {
  let data;
  try {
    data = JSON.parse(raw.replace(/^\uFEFF/, ""));
  } catch {
    throw new Error("无法读取 JSON，请按示例格式保存测试文件。");
  }
  if (
    data?.format !== "svl-test-1" ||
    !text(data.title) ||
    !["cards", "choice"].includes(data.type) ||
    !Array.isArray(data.items) ||
    !data.items.length
  )
    throw new Error("请检查测试格式、标题、题型和题目列表，可下载示例对照。");
  const title = data.title.trim();
  const items = data.items.map((row: Record<string, unknown>, i: number) => {
    const error = (reason: string) =>
      new Error("第 " + (i + 1) + " 题" + reason);
    if (!text(row?.prompt) || !text(row.answer))
      throw error("缺少题目或答案。");
    const prompt = row.prompt.trim(),
      answer = row.answer.trim();
    if (data.type === "choice") {
      if (
        !Array.isArray(row.options) ||
        row.options.length < 2 ||
        !row.options.every(text)
      )
        throw error("至少需要两个文字选项。");
      const options = row.options.map((o) => o.trim());
      if (
        new Set(options).size !== options.length ||
        !options.includes(answer) ||
        options.includes("不确定")
      )
        throw error("选项须唯一且包含正确答案。“不确定”由系统添加。");
      if (row.explanation != null && typeof row.explanation !== "string")
        throw error("解析须为文字。");
      return { prompt, answer, options, explanation: row.explanation ?? "" };
    }
    const card: Card = { prompt, answer };
    for (const field of ["rank", "count", "episodes"] as const) {
      const value = row[field];
      if (value == null) continue;
      if (
        typeof value !== "number" ||
        !Number.isSafeInteger(value) ||
        value < 0
      )
        throw error(field + " 须为非负整数。");
      card[field] = value;
    }
    for (const field of ["example", "source"] as const) {
      const value = row[field];
      if (value == null) continue;
      if (typeof value !== "string") throw error(field + " 须为文字。");
      card[field] = value;
    }
    if (row.tags != null) {
      if (!Array.isArray(row.tags) || !row.tags.every(text))
        throw error("标签须为文字数组。");
      card.tags = row.tags;
    }
    return card;
  });
  return { format: "svl-test-1", title, type: data.type, items };
}

export const storageKey = "svl:custom-tests:1";

export function download(name: string, data: string, type: string) {
  const link = document.createElement("a");
  link.download = name.replace(/[\\/:*?"<>|]/g, "_");
  link.href = URL.createObjectURL(new Blob([data], { type }));
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 30000);
}

export function results(
  title: string,
  rows: (string | number | undefined)[][],
) {
  const csv = rows
    .map((row) =>
      row
        .map((cell) => {
          const value = String(cell ?? "");
          const safe = /^\s*[=+@-]/.test(value) ? "'" + value : value;
          return '"' + safe.replaceAll('"', '""') + '"';
        })
        .join(","),
    )
    .join("\r\n");
  download(title + "-结果.csv", "\uFEFF" + csv, "text/csv;charset=utf-8");
}
