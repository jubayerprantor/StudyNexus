import { useCallback, useEffect, useRef, useState } from "react";

export interface ToastItem {
  id: number;
  message: string;
  undo?: () => void | Promise<void>;
  /** Runs once when the toast goes away without Undo: timeout, dismissal, or newer toasts. */
  onExpire?: () => void;
  quickLogTopic?: {
    topicId: string;
    roadmapId?: string | null;
    title: string;
  };
  markDoneTopic?: {
    topicId: string;
    title: string;
  };
}

const MAX_TOASTS = 3;

/** Owns the visible toasts and their countdowns. */
export function useToasts() {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  // The ref is the source of truth, so side effects never run inside a state updater.
  const toastsRef = useRef<ToastItem[]>([]);
  const timersRef = useRef<Map<number, number>>(new Map());
  const seqRef = useRef(0);

  const pauseToast = useCallback((id: number) => {
    window.clearTimeout(timersRef.current.get(id));
    timersRef.current.delete(id);
  }, []);

  /** Removes a toast and returns it, or undefined if it is already gone. */
  const takeToast = useCallback(
    (id: number) => {
      pauseToast(id);
      const toast = toastsRef.current.find((t) => t.id === id);
      if (toast) {
        toastsRef.current = toastsRef.current.filter((t) => t.id !== id);
        setToasts(toastsRef.current);
      }
      return toast;
    },
    [pauseToast],
  );

  const dismissToast = useCallback(
    (id: number) => {
      takeToast(id)?.onExpire?.();
    },
    [takeToast],
  );

  /** (Re)starts the countdown for a toast that is still visible. */
  const resumeToast = useCallback(
    (id: number, delayMs: number) => {
      pauseToast(id);
      if (!toastsRef.current.some((t) => t.id === id)) return;
      timersRef.current.set(
        id,
        window.setTimeout(() => dismissToast(id), delayMs),
      );
    },
    [dismissToast, pauseToast],
  );

  const showToast = useCallback(
    (toast: Omit<ToastItem, "id">, delayMs: number) => {
      const id = ++seqRef.current;
      toastsRef.current = [...toastsRef.current, { ...toast, id }];
      setToasts(toastsRef.current);
      resumeToast(id, delayMs);
      for (const old of toastsRef.current.slice(0, -MAX_TOASTS)) {
        dismissToast(old.id);
      }
    },
    [dismissToast, resumeToast],
  );

  /** Removes the toast and runs its Undo action instead of `onExpire`. */
  const undoToast = useCallback(
    async (id: number) => {
      await takeToast(id)?.undo?.();
    },
    [takeToast],
  );

  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      for (const timer of timers.values()) window.clearTimeout(timer);
      timers.clear();
    };
  }, []);

  return { toasts, showToast, dismissToast, pauseToast, resumeToast, undoToast };
}
