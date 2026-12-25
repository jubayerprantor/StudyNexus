import { useCallback, useEffect, useState, type KeyboardEvent } from "react";

/** A second click sooner than this is a double-click, not a confirmation. */
const DOUBLE_CLICK_MS = 500;

/**
 * Makes one button ask before it acts: the first click arms it, a separate second click confirms.
 * With `disarmAfterMs` it also goes back to normal by itself.
 */
export function useConfirmClick(onConfirm: () => void, disarmAfterMs?: number) {
  const [armedAt, setArmedAt] = useState<number | null>(null);

  useEffect(() => {
    if (armedAt === null || disarmAfterMs === undefined) return;
    const id = window.setTimeout(() => setArmedAt(null), disarmAfterMs);
    return () => window.clearTimeout(id);
  }, [armedAt, disarmAfterMs]);

  const disarm = useCallback(() => setArmedAt(null), []);

  const onClick = () => {
    if (armedAt === null) {
      setArmedAt(Date.now());
    } else if (Date.now() - armedAt >= DOUBLE_CLICK_MS) {
      setArmedAt(null);
      onConfirm();
    }
  };

  /** Holding Enter repeats the click, which must not confirm. */
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.repeat && (e.key === "Enter" || e.key === " ")) e.preventDefault();
  };

  return { armed: armedAt !== null, disarm, onClick, onKeyDown };
}
