import { api } from "../api";

/** False in a plain browser, for example when the UI runs without the desktop shell. */
export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

/** True in the companion widget, which runs the same UI in its own window. */
export function isCompanionWindow(): boolean {
  return (
    typeof window !== "undefined" &&
    new URLSearchParams(window.location.search).get("window") === "float"
  );
}

/** Opens a web link outside the app. Other kinds of links are an error. */
export function openExternalLink(url: string, onError?: (err: unknown) => void) {
  const target = url.trim();
  if (!/^https?:\/\//i.test(target)) {
    onError?.({ message: "Only http:// and https:// links are allowed." });
    return;
  }
  if (isTauriRuntime()) {
    void api.openExternalUrl(target).catch((err) => onError?.(err));
  } else {
    window.open(target, "_blank", "noopener,noreferrer");
  }
}
