import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { formatDuration } from "../utils/format";
import type { TickedTopics } from "../utils/useTickedTopics";

const VISIBLE_MS = 8000;
const IN_USE_RETRY_MS = 1000;
const PRESETS = [15, 30, 60];

const short = (mins: number) => (mins % 60 === 0 ? `${mins / 60}h` : formatDuration(mins));

interface AddTimeProps {
  ticked: TickedTopics;
  /** False while a session runs, or right after one was logged for the topic. */
  canAdd: boolean;
  onAdd: (minutes: number) => void;
  onUndo: () => void;
  /** Called after a few seconds without use. */
  onExpire: () => void;
  /** Shown when there is nothing to offer. */
  children?: ReactNode;
}

/** Offers to add study time, inside the row of a topic that was just ticked. */
export function AddTime({ ticked, canAdd, onAdd, onUndo, onExpire, children }: AddTimeProps) {
  const [step, setStep] = useState<"offer" | "presets" | "custom">("offer");
  const [minutes, setMinutes] = useState("25");
  const boxRef = useRef<HTMLDivElement | null>(null);
  const usedRef = useRef(false);
  const expireRef = useRef(onExpire);
  expireRef.current = onExpire;

  const { status, topics } = ticked;
  const view = status === "offer" ? (canAdd && topics.length > 0 ? step : "none") : status;

  useEffect(() => {
    if (status === "saving") return;
    let timer = 0;
    const wait = (ms: number) => {
      timer = window.setTimeout(() => {
        const box = boxRef.current;
        if (box?.matches(":hover") || box?.querySelector(":focus-visible")) wait(IN_USE_RETRY_MS);
        else expireRef.current();
      }, ms);
    };
    wait(VISIBLE_MS);
    return () => window.clearTimeout(timer);
  }, [status, step, topics.length]);

  // The clicked button is gone after each step, so keyboard focus moves to the next one.
  useEffect(() => {
    if (!usedRef.current || view === "saving") return;
    usedRef.current = false;
    boxRef.current?.querySelector<HTMLElement>("input, button")?.focus({ preventScroll: true });
  }, [view]);

  const use = (action: () => void) => () => {
    usedRef.current = true;
    action();
  };
  const add = (mins: number) =>
    use(() => {
      setStep("offer");
      onAdd(mins);
    });

  if (view === "none") return children;

  const submitCustom = (e: FormEvent) => {
    e.preventDefault();
    const mins = Math.round(Number(minutes));
    if (mins >= 1 && mins <= 1440) add(mins)();
  };

  return (
    <div
      ref={boxRef}
      className="sn-add-time"
      onKeyDown={(e) => {
        if (e.key !== "Escape" || step === "offer") return;
        e.stopPropagation();
        use(() => setStep("offer"))();
      }}
    >
      {view === "offer" && (
        <>
          {topics.length > 1 && <span>{topics.length} completed</span>}
          <button type="button" onClick={use(() => setStep("presets"))}>
            Add time
          </button>
        </>
      )}
      {view === "presets" && (
        <>
          {PRESETS.map((mins) => (
            <button
              key={mins}
              type="button"
              aria-label={mins === 60 ? "Add 1 hour" : `Add ${mins} minutes`}
              onClick={add(mins)}
            >
              {short(mins)}
            </button>
          ))}
          <button type="button" onClick={use(() => setStep("custom"))}>
            Custom
          </button>
        </>
      )}
      {view === "custom" && (
        <form className="inline-flex items-center gap-2" onSubmit={submitCustom}>
          <input
            autoComplete="off"
            type="number"
            min={1}
            max={1440}
            required
            aria-label="Minutes to add"
            value={minutes}
            onFocus={(e) => e.target.select()}
            onChange={(e) => setMinutes(e.target.value)}
          />
          <span>min</span>
          <button type="submit">Add</button>
        </form>
      )}
      {(view === "saving" || view === "added") && (
        <>
          <span role="status">Added {short(ticked.minutes)}</span>
          <button type="button" disabled={view === "saving"} onClick={use(onUndo)}>
            Undo time
          </button>
        </>
      )}
    </div>
  );
}
