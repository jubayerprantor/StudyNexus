import { relaunch } from "@tauri-apps/plugin-process";
import { check, type Update } from "@tauri-apps/plugin-updater";
import { APP_DISPLAY_VERSION } from "../version";

export type UpdateCheckState =
  | { status: "idle" }
  | { status: "checking" }
  | { status: "up-to-date"; checkedAt: string }
  | { status: "available"; version: string; body?: string; date?: string }
  | { status: "downloading"; version: string; downloaded: number; total?: number }
  | { status: "ready"; version: string }
  | { status: "error"; message: string };

export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export async function checkForAppUpdate(timeoutMs = 10000): Promise<Update | null> {
  if (!isTauriRuntime()) return null;
  return check({ timeout: timeoutMs });
}

export async function downloadAppUpdate(
  update: Update,
  onProgress: (downloaded: number, total?: number) => void,
): Promise<void> {
  let downloaded = 0;
  let total: number | undefined;
  await update.download((event) => {
    if (event.event === "Started") {
      total = event.data.contentLength;
      onProgress(0, total);
    } else if (event.event === "Progress") {
      downloaded += event.data.chunkLength;
      onProgress(downloaded, total);
    } else if (event.event === "Finished") {
      onProgress(total ?? downloaded, total);
    }
  });
}

export async function installAndRestartUpdate(update: Update): Promise<void> {
  await update.install();
  await relaunch();
}

export function formatUpdateBytes(bytes: number): string {
  if (bytes < 1024 * 1024) {
    return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export { APP_DISPLAY_VERSION };
