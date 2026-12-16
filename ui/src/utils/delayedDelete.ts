import { useCallback, useEffect, useRef, useState } from "react";

interface PendingEntry {
  timerId: number;
  commit: () => Promise<void>;
}

/**
 * 5-second Delayed-Delete Undo helper.
 * Hides deleted items immediately in the UI, waits 5 seconds before running the
 * destructive SQLite delete, and flushes all pending deletes on unmount or pagehide.
 */
export function useDelayedDelete(
  onNotify: (message: string, undo?: () => void | Promise<void>) => void,
  onError: (message: string) => void,
) {
  const [hiddenIds, setHiddenIds] = useState<Set<string>>(() => new Set());
  const pendingRef = useRef<Map<string, PendingEntry>>(new Map());

  const flushAll = useCallback(() => {
    const entries = Array.from(pendingRef.current.entries());
    pendingRef.current.clear();
    for (const [, entry] of entries) {
      window.clearTimeout(entry.timerId);
      void entry.commit().catch(() => {});
    }
  }, []);

  useEffect(() => {
    const onUnload = () => flushAll();
    window.addEventListener("beforeunload", onUnload);
    window.addEventListener("pagehide", onUnload);
    return () => {
      window.removeEventListener("beforeunload", onUnload);
      window.removeEventListener("pagehide", onUnload);
      flushAll();
    };
  }, [flushAll]);

  const scheduleDelete = useCallback(
    (id: string, label: string, commitFn: () => Promise<void>) => {
      const existing = pendingRef.current.get(id);
      if (existing) {
        window.clearTimeout(existing.timerId);
      }

      setHiddenIds((prev) => {
        const next = new Set(prev);
        next.add(id);
        return next;
      });

      const timerId = window.setTimeout(() => {
        pendingRef.current.delete(id);
        void commitFn()
          .catch((err) => {
            setHiddenIds((prev) => {
              const next = new Set(prev);
              next.delete(id);
              return next;
            });
            onError(err instanceof Error ? err.message : String(err));
          });
      }, 5000);

      pendingRef.current.set(id, { timerId, commit: commitFn });

      onNotify(`Deleted "${label}"`, () => {
        const entry = pendingRef.current.get(id);
        if (entry) {
          window.clearTimeout(entry.timerId);
          pendingRef.current.delete(id);
        }
        setHiddenIds((prev) => {
          const next = new Set(prev);
          next.delete(id);
          return next;
        });
      });
    },
    [onError, onNotify],
  );

  return { hiddenIds, scheduleDelete, flushAll };
}
