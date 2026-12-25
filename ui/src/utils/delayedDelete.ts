import { useCallback, useEffect, useRef, useState } from "react";
import type { ToastItem } from "./toasts";

const UNDO_MS = 8000;

/** Identifies an item across screens, e.g. a one-off task on both Today and Timetable. */
export type DeleteKey = `${"session" | "schedule" | "oneOff" | "resource"}:${string}`;

export interface PendingDeletes {
  /** Items to leave out of lists: waiting to be deleted, or just deleted. */
  hiddenKeys: ReadonlySet<string>;
  /** Hides an item and runs `commit` once its Undo toast is gone. `commit` must throw on failure. */
  scheduleDelete: (key: DeleteKey, label: string, commit: () => Promise<void>) => void;
}

interface Options {
  /** Current screen. Changing it does not commit anything. */
  screen: string;
  showToast: (toast: Omit<ToastItem, "id">, delayMs: number) => void;
  /** Reloads data after a delete went through. */
  onDeleted: () => Promise<void>;
  onError: (err: unknown) => void;
}

function isNotFound(err: unknown): boolean {
  return typeof err === "object" && err !== null && "code" in err && err.code === "not_found";
}

/**
 * Deletes with Undo. The delete happens when its toast goes away, so Undo works for exactly as
 * long as it is visible. Lives in `App`, so pending deletes survive a change of screen.
 */
export function usePendingDeletes({
  screen,
  showToast,
  onDeleted,
  onError,
}: Options): PendingDeletes {
  const [hiddenKeys, setHiddenKeys] = useState<ReadonlySet<string>>(() => new Set());
  const pendingRef = useRef<Map<string, () => Promise<void>>>(new Map());
  const deletedRef = useRef<Set<string>>(new Set());

  const unhide = useCallback((keys: Iterable<string>) => {
    setHiddenKeys((prev) => {
      const next = new Set(prev);
      for (const key of keys) next.delete(key);
      return next;
    });
  }, []);

  const commitDelete = useCallback(
    async (key: string) => {
      const commit = pendingRef.current.get(key);
      if (!commit) return;
      pendingRef.current.delete(key);
      try {
        await commit();
      } catch (err) {
        // Already gone, for example because its roadmap was deleted in the meantime.
        if (!isNotFound(err)) {
          unhide([key]);
          onError(err);
          return;
        }
      }
      deletedRef.current.add(key);
      try {
        await onDeleted();
      } catch (err) {
        onError(err);
      }
    },
    [onDeleted, onError, unhide],
  );

  const scheduleDelete = useCallback<PendingDeletes["scheduleDelete"]>(
    (key, label, commit) => {
      if (pendingRef.current.has(key)) return;
      pendingRef.current.set(key, commit);
      setHiddenKeys((prev) => new Set(prev).add(key));
      showToast(
        {
          message: `Deleted "${label}"`,
          undo: () => {
            pendingRef.current.delete(key);
            unhide([key]);
          },
          onExpire: () => void commitDelete(key),
        },
        UNDO_MS,
      );
    },
    [commitDelete, showToast, unhide],
  );

  // Deleted rows stay hidden while their screen reloads. Forget them on the next screen change,
  // so an item brought back by restoring a backup is visible again.
  useEffect(() => {
    if (deletedRef.current.size === 0) return;
    unhide(deletedRef.current);
    deletedRef.current = new Set();
  }, [screen, unhide]);

  // Best effort when the app closes. If a delete does not get through, the item simply stays.
  useEffect(() => {
    const flush = () => {
      for (const key of [...pendingRef.current.keys()]) void commitDelete(key);
    };
    window.addEventListener("beforeunload", flush);
    window.addEventListener("pagehide", flush);
    return () => {
      window.removeEventListener("beforeunload", flush);
      window.removeEventListener("pagehide", flush);
    };
  }, [commitDelete]);

  return { hiddenKeys, scheduleDelete };
}
