import { useEffect } from "react";
import { checkForAppUpdate } from "./updater";

const OFF_KEY = "studynexus_update_notices_off";
const TOLD_KEY = "studynexus_update_told";

const HOUR_MS = 60 * 60_000;
const DAY_MS = 24 * HOUR_MS;
const STARTUP_DELAY_MS = 3500;

export function updateNoticesEnabled(): boolean {
  try {
    return localStorage.getItem(OFF_KEY) !== "1";
  } catch {
    return true;
  }
}

export function setUpdateNoticesEnabled(enabled: boolean): void {
  try {
    if (enabled) localStorage.removeItem(OFF_KEY);
    else localStorage.setItem(OFF_KEY, "1");
  } catch {
    // Storage is unavailable, so the default stays.
  }
}

/** Remembers the version and returns whether it is a new one. */
function isNews(version: string): boolean {
  try {
    if (localStorage.getItem(TOLD_KEY) === version) return false;
    localStorage.setItem(TOLD_KEY, version);
  } catch {
    // Telling twice is better than never.
  }
  return true;
}

/**
 * Looks for a new version after startup and then once a day, and tells about each one once.
 * Waits until the window is in use, so that the message is not missed while the app is in the tray.
 */
export function useUpdateNotice(active: boolean, tell: (version: string) => void): void {
  useEffect(() => {
    if (!active) return;
    let stopped = false;
    let dueAt = Date.now() + STARTUP_DELAY_MS;

    const checkIfDue = async () => {
      if (stopped || Date.now() < dueAt || !document.hasFocus() || !updateNoticesEnabled()) return;
      dueAt = Date.now() + DAY_MS;
      try {
        const update = await checkForAppUpdate(6000);
        if (!update) return;
        const { version } = update;
        void update.close().catch(() => {});
        if (!stopped && isNews(version)) tell(version);
      } catch {
        // Offline. Studying goes on without a message, and the next try is soon.
        dueAt = Date.now() + HOUR_MS;
      }
    };

    const check = () => void checkIfDue();
    const startupId = window.setTimeout(check, STARTUP_DELAY_MS);
    const intervalId = window.setInterval(check, HOUR_MS);
    window.addEventListener("focus", check);
    return () => {
      stopped = true;
      window.clearTimeout(startupId);
      window.clearInterval(intervalId);
      window.removeEventListener("focus", check);
    };
  }, [active, tell]);
}
