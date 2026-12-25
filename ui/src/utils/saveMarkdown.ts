import { api } from "../api";
import { isTauriRuntime } from "./runtime";

/** Saves Markdown to a file. Resolves to the message to show, or null if the user cancelled. */
export async function saveMarkdown(
  fileName: string,
  markdown: string,
  label: string,
): Promise<string | null> {
  if (isTauriRuntime()) {
    const savedPath = await api.saveMarkdownFile(fileName, markdown);
    return savedPath ? `Saved ${label} to ${savedPath}` : null;
  }
  const url = URL.createObjectURL(new Blob([markdown], { type: "text/markdown;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.click();
  URL.revokeObjectURL(url);
  return `Exported ${label}.`;
}
