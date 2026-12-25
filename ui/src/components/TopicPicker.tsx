import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import type { NextUpTopicItem } from "../types";
import { groupTopicsByRoadmap } from "../utils/format";
import { PERSONAL_LABEL } from "../utils/sessions";

interface TopicPickerProps {
  topics: NextUpTopicItem[];
  /** The linked topic, or "" for personal study. */
  selectedId: string;
  onSelect: (topicId: string) => void;
}

/** A searchable list of every open topic, to choose what the next session is about. */
export function TopicPicker({ topics, selectedId, onSelect }: TopicPickerProps) {
  const baseId = useId();
  const [query, setQuery] = useState("");
  const [activeId, setActiveId] = useState(selectedId);
  const listRef = useRef<HTMLDivElement | null>(null);

  const search = query.trim().toLowerCase();
  const groups = useMemo(
    () =>
      groupTopicsByRoadmap(
        topics.filter((t) =>
          `${t.roadmapName} ${t.milestoneTitle} ${t.title}`.toLowerCase().includes(search),
        ),
      ),
    [topics, search],
  );
  const showPersonal = PERSONAL_LABEL.toLowerCase().includes(search);
  const ids = useMemo(
    () => [
      ...(showPersonal ? [""] : []),
      ...groups.flatMap((group) => group.topics.map((t) => t.topicId)),
    ],
    [groups, showPersonal],
  );
  const currentId = ids.includes(activeId) ? activeId : ids[0];
  const optionId = (topicId: string) => `${baseId}-${topicId || "personal"}`;

  useEffect(() => setActiveId(selectedId), [selectedId]);

  // Scroll only the list. scrollIntoView could also move the page.
  useEffect(() => {
    const list = listRef.current;
    const option = list?.querySelector<HTMLElement>('[data-active="true"]');
    if (!list || !option) return;
    const top = option.offsetTop;
    const bottom = top + option.offsetHeight;
    const headingHeight = 32; // The sticky roadmap name covers this much.
    if (top - headingHeight < list.scrollTop) list.scrollTop = top - headingHeight;
    else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight;
  }, [currentId, search]);

  const handleKeyDown = (e: KeyboardEvent) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (currentId === undefined) return;
      const next = ids.indexOf(currentId) + (e.key === "ArrowDown" ? 1 : -1);
      setActiveId(ids[Math.min(ids.length - 1, Math.max(0, next))]);
    } else if (e.key === "Enter" && currentId !== undefined) {
      e.preventDefault();
      onSelect(currentId);
    } else if (e.key === "Escape" && query) {
      e.preventDefault();
      setQuery("");
    }
  };

  const renderOption = (topicId: string, label: string, milestone?: string) => (
    <div
      key={topicId || "personal"}
      id={optionId(topicId)}
      role="option"
      aria-selected={topicId === selectedId}
      data-active={topicId === currentId}
      className="sn-topic-option"
      onClick={() => {
        setActiveId(topicId);
        onSelect(topicId);
      }}
    >
      <span className="truncate">{label}</span>
      {milestone && <span className="sn-topic-milestone">{milestone}</span>}
    </div>
  );

  const activeDescendant = currentId === undefined ? undefined : optionId(currentId);

  return (
    <section className="sn-topic-picker" aria-label="Study topic">
      <div className="sn-topic-search">
        <label htmlFor={`${baseId}-search`} className="visually-hidden">
          Search roadmap topics
        </label>
        <input
          id={`${baseId}-search`}
          type="text"
          role="combobox"
          autoComplete="off"
          aria-expanded="true"
          aria-controls={`${baseId}-list`}
          aria-activedescendant={activeDescendant}
          className="sn-input"
          placeholder="Search roadmaps and topics"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={handleKeyDown}
        />
      </div>
      <div
        ref={listRef}
        id={`${baseId}-list`}
        role="listbox"
        tabIndex={0}
        aria-label="Link session to a topic"
        aria-activedescendant={activeDescendant}
        className="sn-topic-list"
        onKeyDown={handleKeyDown}
      >
        {showPersonal && renderOption("", PERSONAL_LABEL)}
        {groups.map(({ roadmapId, roadmapName, color, topics: items }) => (
          <div key={roadmapId} role="group" aria-label={roadmapName}>
            <div className="sn-topic-group" aria-hidden="true">
              <span className="sn-swatch-dot" style={{ backgroundColor: color }} />
              <span className="truncate">{roadmapName}</span>
            </div>
            {items.map((t) => renderOption(t.topicId, t.title, t.milestoneTitle))}
          </div>
        ))}
        {ids.length === 0 && (
          <p className="px-3 py-2 text-xs text-[var(--muted)]">No matching topics.</p>
        )}
      </div>
    </section>
  );
}
