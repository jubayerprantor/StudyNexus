import { useCallback, useEffect, useRef, useState } from "react";

type Undo = () => void | Promise<void>;

/** Lets the same action done several times share one toast, and one Undo. */
export interface ToastGroup {
  key: string;
  count: number;
  /** The message once there are several. */
  text: (count: number) => string;
}

export interface ToastItem {
  id: number;
  message: string;
  undo?: Undo;
  /** Runs once when the toast goes away without Undo: timeout, dismissal, or a newer Undo. */
  onExpire?: () => void;
  group?: ToastGroup;
  markDoneTopic?: {
    topicId: string;
    title: string;
  };
}

export type Notify = (message: string, undo?: Undo, group?: ToastGroup) => void;

export const movedTomorrow = (count: number): ToastGroup => ({
  key: "tomorrow",
  count,
  text: (n) => `Moved ${n} tasks to tomorrow`,
});

type QueuedToast = ToastItem & { delayMs: number };

/**
 * Owns the one visible toast and its countdown. Only a toast with Undo takes the place of another
 * that waits for an answer. Everything else waits its turn, and only the newest plain message does.
 */
export function useToasts() {
  const [toast, setToast] = useState<ToastItem | null>(null);
  // The ref is the source of truth, so side effects never run inside a state updater.
  const toastRef = useRef<ToastItem | null>(null);
  const waitingRef = useRef<QueuedToast[]>([]);
  const timerRef = useRef<number | undefined>(undefined);
  const seqRef = useRef(0);

  const pauseToast = useCallback((id: number) => {
    if (toastRef.current?.id === id) window.clearTimeout(timerRef.current);
  }, []);

  const display = useCallback((next: QueuedToast | undefined) => {
    window.clearTimeout(timerRef.current);
    toastRef.current = next ?? null;
    setToast(toastRef.current);
    if (next) timerRef.current = window.setTimeout(() => dismissRef.current(next.id), next.delayMs);
  }, []);

  /** Removes the toast, shows the next one and returns it, or undefined if it is already gone. */
  const takeToast = useCallback(
    (id: number) => {
      const current = toastRef.current;
      if (current?.id !== id) return undefined;
      display(waitingRef.current.shift());
      return current;
    },
    [display],
  );

  const dismissToast = useCallback(
    (id: number) => {
      takeToast(id)?.onExpire?.();
    },
    [takeToast],
  );
  const dismissRef = useRef(dismissToast);
  dismissRef.current = dismissToast;

  /** (Re)starts the countdown if the toast is still visible. */
  const resumeToast = useCallback((id: number, delayMs: number) => {
    if (toastRef.current?.id !== id) return;
    window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => dismissRef.current(id), delayMs);
  }, []);

  const showToast = useCallback(
    (toast: Omit<ToastItem, "id">, delayMs: number) => {
      const next: QueuedToast = { ...toast, id: ++seqRef.current, delayMs };
      const current = toastRef.current;
      if (current?.group && next.group && current.group.key === next.group.key) {
        const count = current.group.count + next.group.count;
        display({
          ...next,
          message: next.group.text(count),
          group: { ...next.group, count },
          undo: async () => {
            await next.undo?.();
            await current.undo?.();
          },
          onExpire: () => {
            current.onExpire?.();
            next.onExpire?.();
          },
        });
        return;
      }
      if (!next.undo && (current?.undo || current?.markDoneTopic)) {
        const waiting = waitingRef.current.filter((t) => next.markDoneTopic || t.markDoneTopic);
        waitingRef.current = [...waiting, next];
        return;
      }
      display(next);
      current?.onExpire?.();
    },
    [display],
  );

  /** Removes the toast and runs its Undo action instead of `onExpire`. */
  const undoToast = useCallback(
    async (id: number) => {
      await takeToast(id)?.undo?.();
    },
    [takeToast],
  );

  useEffect(() => () => window.clearTimeout(timerRef.current), []);

  return { toast, showToast, dismissToast, pauseToast, resumeToast, undoToast };
}
