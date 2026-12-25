import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { AppScreen, NextUpTopicItem, RoadmapSummary, TimerSyncPayload } from "../types";

export interface PaletteAction {
  id: string;
  group: "Quick add" | "Screens" | "Timer" | "Roadmaps" | "Topics";
  label: string;
  hint: string;
  run: () => unknown;
}

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  onSelectScreen: (screen: AppScreen) => void;
  onOpenRoadmap: (roadmapId: string) => void;
  roadmaps: RoadmapSummary[];
  /** The topics to list before anything is typed. */
  availableTopics: NextUpTopicItem[];
  /** The topics to search. */
  allTopics: NextUpTopicItem[];
  timer: TimerSyncPayload | null;
  onStartOrPauseTimer: () => void;
  onStopTimer: () => void;
  onOpenFloat?: () => void;
  theme?: "light" | "dark";
  onToggleTheme?: () => void;
  onFocusTopic: (topic: NextUpTopicItem) => void;
  onAddQuickTask: (title: string) => Promise<unknown>;
}

export function CommandPalette({
  open,
  onClose,
  onSelectScreen,
  onOpenRoadmap,
  roadmaps,
  availableTopics,
  allTopics,
  timer,
  onStartOrPauseTimer,
  onStopTimer,
  onOpenFloat,
  theme,
  onToggleTheme,
  onFocusTopic,
  onAddQuickTask,
}: CommandPaletteProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const inputId = useId();
  const titleId = useId();
  const [query, setQuery] = useState("");
  const [selectedIndex, setSelectedIndex] = useState(0);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open && !dialog.open) {
      setQuery("");
      setSelectedIndex(0);
      dialog.showModal();
      inputRef.current?.focus();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  // Light-dismiss fallback when `closedby="any"` is unavailable.
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || "closedBy" in HTMLDialogElement.prototype) return;

    const isOutside = (e: PointerEvent) => {
      const r = dialog.getBoundingClientRect();
      return (
        e.clientX < r.left ||
        e.clientX > r.right ||
        e.clientY < r.top ||
        e.clientY > r.bottom
      );
    };

    let pressedOutside = false;
    const onPointerDown = (e: PointerEvent) => {
      pressedOutside = isOutside(e);
    };
    const onPointerUp = (e: PointerEvent) => {
      if (pressedOutside && isOutside(e)) {
        dialog.close();
      }
      pressedOutside = false;
    };

    dialog.addEventListener("pointerdown", onPointerDown);
    dialog.addEventListener("pointerup", onPointerUp);
    return () => {
      dialog.removeEventListener("pointerdown", onPointerDown);
      dialog.removeEventListener("pointerup", onPointerUp);
    };
  }, []);

  const actions = useMemo(() => {
    const trimmed = query.trim();
    const lower = trimmed.toLowerCase();
    const list: PaletteAction[] = [];

    if (lower.startsWith("add ") && trimmed.length > 4) {
      const taskTitle = trimmed.slice(4).trim();
      list.push({
        id: "quick-add-task",
        group: "Quick add",
        label: `Add task "${taskTitle}"`,
        hint: "Today",
        run: () => onAddQuickTask(taskTitle),
      });
    }

    const staticActions: PaletteAction[] = [
      { id: "nav-today", group: "Screens", label: "Go to Today", hint: "Screen", run: () => onSelectScreen("today") },
      { id: "nav-roadmaps", group: "Screens", label: "Go to Roadmaps", hint: "Screen", run: () => onSelectScreen("roadmaps") },
      { id: "nav-timetable", group: "Screens", label: "Go to Timetable", hint: "Screen", run: () => onSelectScreen("timetable") },
      { id: "nav-analytics", group: "Screens", label: "Go to Analytics", hint: "Screen", run: () => onSelectScreen("analytics") },
      { id: "nav-logs", group: "Screens", label: "Go to Logs", hint: "Screen", run: () => onSelectScreen("logs") },
      { id: "nav-settings", group: "Screens", label: "Go to Settings", hint: "Screen", run: () => onSelectScreen("settings") },
      {
        id: "timer-toggle",
        group: "Timer",
        label: timer?.isRunning ? "Pause active timer" : "Start / Resume timer",
        hint: "Timer",
        run: onStartOrPauseTimer,
      },
    ];

    if (timer && timer.phase !== "idle") {
      staticActions.push({
        id: "timer-stop",
        group: "Timer",
        label: "Stop & Log current session",
        hint: "Timer",
        run: onStopTimer,
      });
    }

    if (onOpenFloat) {
      staticActions.push({
        id: "timer-float",
        group: "Timer",
        label: "Toggle Companion Widget",
        hint: "Widget",
        run: onOpenFloat,
      });
    }

    if (onToggleTheme) {
      staticActions.push({
        id: "toggle-theme",
        group: "Screens",
        label: `Switch to ${theme === "dark" ? "Warm Alabaster Light" : "Matte Charcoal Dark"} theme`,
        hint: "Theme",
        run: onToggleTheme,
      });
    }

    for (const rm of roadmaps) {
      staticActions.push({
        id: `rm-${rm.id}`,
        group: "Roadmaps",
        label: `Open ${rm.name}`,
        hint: rm.archivedAt ? "Roadmap (Archived)" : "Roadmap",
        run: () => onOpenRoadmap(rm.id),
      });
    }

    for (const topic of lower ? allTopics : availableTopics) {
      staticActions.push({
        id: `focus-${topic.topicId}`,
        group: "Topics",
        label: `Focus: ${topic.title}`,
        hint: topic.roadmapName,
        run: () => onFocusTopic(topic),
      });
    }

    for (const action of staticActions) {
      if (
        !lower ||
        action.label.toLowerCase().includes(lower) ||
        action.hint.toLowerCase().includes(lower)
      ) {
        list.push(action);
      }
    }

    return list;
  }, [
    allTopics,
    availableTopics,
    onAddQuickTask,
    onFocusTopic,
    onOpenFloat,
    onOpenRoadmap,
    onSelectScreen,
    onStartOrPauseTimer,
    onStopTimer,
    onToggleTheme,
    query,
    roadmaps,
    theme,
    timer,
  ]);

  const execute = (action: PaletteAction | undefined) => {
    if (!action) return;
    void action.run();
    dialogRef.current?.close();
  };

  const activeIdx = selectedIndex < actions.length ? selectedIndex : 0;
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const selectedEl = listRef.current?.querySelector<HTMLElement>('[data-selected="true"]');
    selectedEl?.scrollIntoView({ block: "nearest" });
  }, [activeIdx, open]);

  return (
    <dialog
      ref={dialogRef}
      className="sn-cmd-dialog"
      aria-labelledby={titleId}
      {...({ closedby: "any" } as Record<string, string>)}
      onClose={() => {
        if (dialogRef.current) dialogRef.current.returnValue = "";
        onClose();
      }}
    >
      <div className="flex items-center justify-between border-b border-[var(--border)] px-4 py-2">
        <h1 id={titleId} className="section-lbl">
          Command Palette
        </h1>
        <form method="dialog">
          <button type="submit" className="sn-btn-quiet">
            Close
          </button>
        </form>
      </div>

      <div className="border-b border-[var(--border)]">
        <label htmlFor={inputId} className="visually-hidden">
          Search commands, screens, roadmaps, or type add followed by a task
        </label>
        <input
          autoComplete="off"
          ref={inputRef}
          id={inputId}
          type="text"
          className="w-full bg-transparent px-4 py-3 text-sm outline-none"
          placeholder="Jump to screen, focus a topic, or type 'add Review chapter 3'..."
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setSelectedIndex(0);
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setSelectedIndex((i) => (actions.length === 0 ? 0 : (i + 1) % actions.length));
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setSelectedIndex((i) =>
                actions.length === 0 ? 0 : (i - 1 + actions.length) % actions.length,
              );
            } else if (e.key === "Enter") {
              e.preventDefault();
              execute(actions[activeIdx]);
            }
          }}
        />
      </div>

      <div ref={listRef} role="listbox" aria-label="Commands" className="max-h-80 overflow-y-auto">
        {actions.length === 0 ? (
          <p className="px-4 py-4 text-sm text-[var(--muted)]">No matching commands.</p>
        ) : (
          actions.map((action, idx) => {
            const showGroupHeader = idx === 0 || actions[idx - 1].group !== action.group;
            return (
              <div key={action.id}>
                {showGroupHeader && (
                  <div className="border-b border-[var(--border)] bg-[var(--bg-subtle)] px-4 py-1.5 text-[0.6875rem] font-medium uppercase tracking-[0.08em] text-[var(--muted)]">
                    {action.group}
                  </div>
                )}
                <button
                  type="button"
                  role="option"
                  aria-selected={idx === activeIdx}
                  className="sn-cmd-item"
                  data-selected={idx === activeIdx ? "true" : "false"}
                  onClick={() => execute(action)}
                >
                  <span>{action.label}</span>
                  <span className="text-xs text-[var(--muted)]">{action.hint}</span>
                </button>
              </div>
            );
          })
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border)] bg-[var(--bg-subtle)] px-4 py-2 text-[0.75rem] text-[var(--muted)]">
        <span>Type &ldquo;add &lt;task&gt;&rdquo; to create a Today task</span>
        <span>&uarr;&darr; navigate &middot; Enter run &middot; Esc close</span>
      </div>
    </dialog>
  );
}
