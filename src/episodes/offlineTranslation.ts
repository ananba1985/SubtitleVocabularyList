import { open } from "@tauri-apps/plugin-dialog";
import { call, message } from "../api";
import { refreshImportedTranslations } from "../localExplanations";

export function chooseTranslationDirectory() {
  return open({
    title: "选择待翻译 JSON 的保存文件夹",
    directory: true,
    multiple: false,
  });
}

export type TranslationNotice = { text: string; error?: boolean };

export async function importTranslations(replaceExisting = false) {
  const paths = await open({
    title: replaceExisting ? "选择修订版 JSON，更新文件中所有匹配的译文" : "选择 AI 翻译后的 JSON，可多选",
    multiple: true,
    filters: [{ name: "离线译文", extensions: ["json"] }],
  });
  if (!paths) return [];
  const notices: TranslationNotice[] = [];
  let changed = false;
  for (const path of paths) {
    try {
      const result = await call("translation_import", { path, replaceExisting });
      changed ||= result.sentences + result.words > 0;
      const skipped = result.skipped
        ? `，跳过 ${result.skipped} 条重复、未改动、无效或不匹配的内容` : "";
      notices.push({
        text: `${result.title} · ${replaceExisting ? "写入" : "新增"} ${result.sentences} 句译文、${result.words} 条词义${skipped}。还缺 ${result.remaining} 条。`,
      });
    } catch (error) {
      notices.push({ text: `${path.split(/[\\/]/).pop()} · ${message(error)}`, error: true });
    }
  }
  if (changed) refreshImportedTranslations();
  return notices;
}
