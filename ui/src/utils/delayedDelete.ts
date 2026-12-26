import { useCallback, useEffect, useRef, useState } from "react";
import type { ToastItem } from "./toasts";

const UNDO_MS = 8000;

const NOUNS = {
  session: "session",
  schedule: "timetable item",
  routine: "task",
  oneOff: "task",
  resource: "resource",
};

/** Identifies an item across screens, e.g. a one-off task on both Today and Timetable. */
export type DeleteKey = `${keyof typeof NOUNS}:${string}`;

export interface PendingDeletes {
  /** Items to leave out of lists: waiting to be deleted, or just deleted. */
  hiddenKeys: ReadonlySet<string>;
  /**
   * Hides one item, or several that are deleted together, and runs `commit` once the Undo toast
   * is gone. `commit` must throw on failure. `label` names a single item; several are counted.
   */
  scheduleDelete: (
    keys: DeleteKey | DeleteKey[],
    label: string,
    commit: () => Promise<unknown>,
    verb?: string,
  ) => void;
}

interface PendingDelete {
  keys: DeleteKey[];
  commit: () => Promise<unknown>;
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
  const pendingRef = useRef<Map<string, PendingDelete>>(new Map());
  const deletedRef = useRef<Set<string>>(new Set());

  const unhide = useCallback((keys: Iterable<string>) => {
    setHiddenKeys((prev) => {
      const next = new Set(prev);
      for (const key of keys) next.delete(key);
      return next;
    });
  }, []);

  const commitDelete = useCallback(
    async (id: string) => {
      const pending = pendingRef.current.get(id);
      if (!pending) return;
      const { keys, commit } = pending;
      pendingRef.current.delete(id);
      try {
        await commit();
      } catch (err) {
        // Already gone, for example because its roadmap was deleted in the meantime.
        if (!isNotFound(err)) {
          unhide(keys);
          onError(err);
          return;
        }
      }
      for (const key of keys) deletedRef.current.add(key);
      try {
        await onDeleted();
      } catch (err) {
        onError(err);
      }
    },
    [onDeleted, onError, unhide],
  );

  const scheduleDelete = useCallback<PendingDeletes["scheduleDelete"]>(
    (keyOrKeys, label, commit, verb = "Deleted") => {
      const keys = Array.isArray(keyOrKeys) ? keyOrKeys : [keyOrKeys];
      const id = keys.join(" ");
      if (keys.length === 0 || pendingRef.current.has(id)) return;
      pendingRef.current.set(id, { keys, commit });
      setHiddenKeys((prev) => new Set([...prev, ...keys]));
      const noun = NOUNS[keys[0].split(":")[0] as keyof typeof NOUNS];
      const text = (count: number) => `${verb} ${count} ${noun}s`;
      showToast(
        {
          message: keys.length === 1 ? `${verb} "${label}"` : text(keys.length),
          group: { key: `${verb} ${noun}`, count: keys.length, text },
          undo: () => {
            pendingRef.current.delete(id);
            unhide(keys);
          },
          onExpire: () => void commitDelete(id),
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
      for (const id of [...pendingRef.current.keys()]) void commitDelete(id);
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
