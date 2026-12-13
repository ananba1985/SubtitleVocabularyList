import { open } from "@tauri-apps/plugin-dialog";
import { call, message } from "../api";

export function chooseTranslationDirectory() {
  return open({
    title: "选择待翻译 JSON 的保存文件夹",
    directory: true,
    multiple: false,
  });
}

export type TranslationNotice = { text: string; error?: boolean };

export async function importTranslations() {
  const paths = await open({
    title: "选择 AI 翻译后的 JSON，可多选",
    multiple: true,
    filters: [{ name: "离线译文", extensions: ["json"] }],
  });
  if (!paths) return [];
  const notices: TranslationNotice[] = [];
  let changed = false;
  for (const path of paths) {
    try {
      const result = await call("translation_import", { path });
      changed ||= result.sentences + result.words > 0;
      const skipped = result.skipped
        ? `，跳过 ${result.skipped} 条已有、无效或不匹配的内容` : "";
      notices.push({
        text: `${result.title} · 新增 ${result.sentences} 句译文、${result.words} 条词义${skipped}。还缺 ${result.remaining} 条。`,
      });
    } catch (error) {
      notices.push({ text: `${path.split(/[\\/]/).pop()} · ${message(error)}`, error: true });
    }
  }
  if (changed) window.dispatchEvent(new Event("svl_translations_imported"));
  return notices;
}
