import { useEffect, useRef, useState, type RefObject } from "react";
import type { NextUpTopicItem } from "../types";
import { topicMatches } from "../utils/format";
import { CheckButton } from "./CheckButton";

interface WidgetGoalsProps {
  goals: NextUpTopicItem[];
  /** Every unfinished topic, which the search covers. */
  topics: NextUpTopicItem[];
  activeTopicId: string | null;
  /** False during a session, whose time must stay with its topic. */
  canChoose: boolean;
  searchRef: RefObject<HTMLInputElement | null>;
  onToggle: (topicId: string, done: boolean) => void;
  onChoose: (topic: NextUpTopicItem) => void;
  /** Names a session that is not about a roadmap topic. */
  onNamePersonal: (name: string) => void;
}

/** Today's roadmap goals, which a search replaces with every matching topic. */
export function WidgetGoals({
  goals,
  topics,
  activeTopicId,
  canChoose,
  searchRef,
  onToggle,
  onChoose,
  onNamePersonal,
}: WidgetGoalsProps) {
  const [query, setQuery] = useState("");
  const headRef = useRef<HTMLDivElement | null>(null);
  const typed = query.trim();
  const inTitle = (t: NextUpTopicItem) => t.title.toLowerCase().includes(typed.toLowerCase());
  // Enter picks the first result, so names that match come before their milestone or roadmap.
  const shown = typed
    ? topics
        .filter((t) => topicMatches(t, typed))
        .sort((a, b) => Number(inTitle(b)) - Number(inTitle(a)))
    : goals;

  // Results start right below the search, however many tasks are above it.
  useEffect(() => {
    const list = headRef.current?.nextElementSibling as HTMLElement | null;
    const scroller = headRef.current?.parentElement;
    if (typed && list && scroller) {
      scroller.scrollTop = list.offsetTop - (headRef.current?.offsetHeight ?? 0);
    }
  }, [typed]);

  const choose = (topic: NextUpTopicItem) => {
    setQuery("");
    onChoose(topic);
  };
  const chooseTyped = () => {
    setQuery("");
    onNamePersonal(typed);
  };

  return (
    <>
      <div ref={headRef} className="sn-widget-goals-head">
        <span className="sn-widget-plan-title">Roadmap goals</span>
        <input
          ref={searchRef}
          type="text"
          className="sn-input sn-widget-search"
          autoComplete="off"
          maxLength={200}
          placeholder="Search all topics"
          aria-label={canChoose ? "Search all topics or name this session" : "Search all topics"}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              setQuery("");
            } else if (e.key === "Enter" && typed && canChoose) {
              e.preventDefault();
              if (shown.length > 0) choose(shown[0]);
              else chooseTyped();
            }
          }}
        />
      </div>
      <ul
        className="sn-widget-goals divide-y divide-[var(--border-subtle)]"
        data-searching={typed !== ""}
        aria-label="Roadmap goals"
      >
        {shown.map((topic, i) => {
          const active = topic.topicId === activeTopicId;
          return (
            <li key={topic.topicId} className="sn-widget-plan-row" data-active={active}>
              <CheckButton
                className="sn-widget-chk-btn"
                title={topic.title}
                checked={topic.done}
                onToggle={(done) => onToggle(topic.topicId, done)}
              />
              <span
                className="sn-widget-swatch"
                style={{ backgroundColor: topic.color || "var(--accent)" }}
                aria-hidden="true"
              />
              <div className="min-w-0 flex-1">
                <span
                  className={`block truncate text-[0.8125rem] ${
                    topic.done
                      ? "line-through text-[var(--text-muted)]"
                      : "text-[var(--text-primary)]"
                  }`}
                >
                  {topic.title}
                </span>
                <span className="block truncate text-[0.75rem] text-[var(--text-muted)]">
                  {topic.roadmapName}
                </span>
              </div>
              {canChoose && !active && !topic.done && (
                <button
                  type="button"
                  // Enter in the search picks the first result, so that one always shows its button.
                  className={`sn-btn-quiet shrink-0 ${typed && i === 0 ? "" : "sn-reveal"}`}
                  aria-label={`Focus on ${topic.title}`}
                  onClick={() => choose(topic)}
                >
                  Focus
                </button>
              )}
            </li>
          );
        })}
        {typed && canChoose && (
          <li>
            <button type="button" className="sn-widget-name-btn" onClick={chooseTyped}>
              Study “{typed}” without a roadmap
            </button>
          </li>
        )}
        {shown.length === 0 && !(typed && canChoose) && (
          <li className="py-2 text-[0.75rem] text-[var(--text-muted)]">
            {typed ? "No topics found." : "No goals for today."}
          </li>
        )}
      </ul>
    </>
  );
}
