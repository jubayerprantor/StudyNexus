import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { clampFocusMinutes } from "./format";

/** Saving waits for a pause, so a run of steps makes one save and one message. */
const SAVE_DELAY_MS = 500;
/** A longer gap between wheel events means the user started a new scroll. */
const SCROLL_GAP_MS = 200;
/** A mouse wheel notch is one large event. A touchpad sends many small ones. */
const WHEEL_NOTCH_PX = 40;
const TOUCHPAD_STEP_PX = 100;

const OPEN_POPUP =
  'dialog[open], [role="dialog"], [aria-modal="true"], [aria-haspopup][aria-expanded="true"]';

interface DurationStepperOptions {
  /** True while the length can change: no session has started and the mode has a length. */
  enabled: boolean;
  /** The length shown now, in minutes. */
  minutes: number;
  stepMins: number;
  /** The wheel only counts over this element. */
  targetRef: RefObject<HTMLElement | null>;
  onSave: (minutes: number) => Promise<void>;
  onError: (err: unknown) => void;
  /** Set while the length is being typed inside `targetRef`: steps change the typed number instead. */
  onStepDraft?: (delta: number) => void;
}

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target instanceof HTMLInputElement) {
    return !["checkbox", "button", "submit"].includes(target.type);
  }
  return (
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement ||
    target.isContentEditable
  );
}

/** Changes the focus length with the mouse wheel and the Up and Down arrow keys. */
export function useDurationStepper(options: DurationStepperOptions) {
  const [pendingMins, setPendingMins] = useState<number | null>(null);
  const pendingRef = useRef<number | null>(null);
  const saveTimerRef = useRef<number | null>(null);
  const savingRef = useRef<Promise<boolean>>(Promise.resolve(true));
  const optionsRef = useRef(options);
  useEffect(() => {
    optionsRef.current = options;
  });

  /** Saves a waiting change now. Resolves to false if the save failed. */
  const flush = useCallback((): Promise<boolean> => {
    const mins = pendingRef.current;
    if (saveTimerRef.current === null || mins === null) return savingRef.current;
    window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = null;
    savingRef.current = savingRef.current.then(async () => {
      let saved = true;
      try {
        await optionsRef.current.onSave(mins);
      } catch (err) {
        saved = false;
        optionsRef.current.onError(err);
      }
      // Keep showing the new length if the user changed it again during the save.
      if (saveTimerRef.current === null && pendingRef.current === mins) {
        pendingRef.current = null;
        setPendingMins(null);
      }
      return saved;
    });
    return savingRef.current;
  }, []);

  const { enabled, targetRef } = options;
  useEffect(() => {
    if (!enabled) return;

    const step = (delta: number) => {
      if (optionsRef.current.onStepDraft) {
        optionsRef.current.onStepDraft(delta);
        return;
      }
      const current = pendingRef.current ?? optionsRef.current.minutes;
      const next = clampFocusMinutes(current + delta);
      if (next === current) return;
      pendingRef.current = next;
      setPendingMins(next);
      if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = window.setTimeout(() => void flush(), SAVE_DELAY_MS);
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
      const inDraft =
        optionsRef.current.onStepDraft && targetRef.current?.contains(e.target as Node);
      if (!inDraft && isTypingTarget(e.target)) return;
      if (document.querySelector(OPEN_POPUP)) return;
      e.preventDefault();
      const size = e.shiftKey ? 1 : optionsRef.current.stepMins;
      step(e.key === "ArrowUp" ? size : -size);
    };

    let lastWheelMs = -Infinity;
    let startedOnTimer = false;
    let travelled = 0;
    const onWheel = (e: WheelEvent) => {
      const overTimer = targetRef.current?.contains(e.target as Node) ?? false;
      const isNewScroll = e.timeStamp - lastWheelMs > SCROLL_GAP_MS;
      lastWheelMs = e.timeStamp;
      // A page scroll that carries the timer under the pointer must not change it.
      startedOnTimer = overTimer && (isNewScroll || startedOnTimer);
      if (isNewScroll) travelled = 0;
      if (!startedOnTimer || e.ctrlKey || e.metaKey || e.deltaY === 0) return;
      e.preventDefault();

      const isNotch = e.deltaMode !== WheelEvent.DOM_DELTA_PIXEL || Math.abs(e.deltaY) >= WHEEL_NOTCH_PX;
      if (!isNotch) {
        travelled = Math.sign(travelled) === -Math.sign(e.deltaY) ? e.deltaY : travelled + e.deltaY;
        if (Math.abs(travelled) < TOUCHPAD_STEP_PX) return;
      }
      travelled = 0;
      step(e.deltaY < 0 ? optionsRef.current.stepMins : -optionsRef.current.stepMins);
    };

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("wheel", onWheel);
    };
  }, [enabled, targetRef, flush]);

  // Leaving the screen must not lose a change that is still waiting.
  useEffect(() => () => void flush(), [flush]);

  return { pendingMins, flush };
}
