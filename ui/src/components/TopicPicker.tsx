import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import type { NextUpTopicItem } from "../types";
import { groupTopicsByRoadmap } from "../utils/format";
import { PERSONAL_LABEL } from "../utils/sessions";
import { ChevronDownIcon } from "./Icons";

interface TopicPickerProps {
  topics: NextUpTopicItem[];
  /** The linked topic, or "" for personal study. */
  selectedId: string;
  /** What the session is about now: the topic's title, or the name of a personal session. */
  title: string;
  roadmap?: { name: string; color: string };
  onSelect: (topicId: string) => void;
  /** Names a session that is not about a roadmap topic. */
  onNamePersonal: (name: string) => void;
}

/** The option that uses the typed text as a name. Topic ids are never this. */
const NAME_ID = "#name";

/** Says what the session is about. A click opens a searchable list to change it. */
export function TopicPicker(props: TopicPickerProps) {
  const [isOpen, setIsOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const { title, roadmap } = props;

  const close = useCallback((returnFocus: boolean) => {
    setIsOpen(false);
    if (returnFocus) buttonRef.current?.focus();
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) close(false);
    };
    window.addEventListener("pointerdown", onPointerDown);
    return () => window.removeEventListener("pointerdown", onPointerDown);
  }, [close, isOpen]);

  return (
    <div
      ref={rootRef}
      className="sn-topic-picker"
      onBlur={(e) => {
        if (e.relatedTarget && !rootRef.current?.contains(e.relatedTarget)) close(false);
      }}
    >
      <button
        ref={buttonRef}
        type="button"
        className="sn-topic-button"
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        data-tip={isOpen ? undefined : "Choose what this session is about"}
        onClick={() => setIsOpen((open) => !open)}
      >
        <span className="shrink-0 text-[var(--muted)]">Studying:</span>
        {roadmap && (
          <span
            className="sn-swatch-dot"
            style={{ backgroundColor: roadmap.color }}
            aria-hidden="true"
          />
        )}
        <span className="truncate font-medium" dir="auto">
          {title}
        </span>
        {roadmap && (
          <span className="truncate text-[var(--muted)]" dir="auto">
            · {roadmap.name}
          </span>
        )}
        <span className="shrink-0 text-[var(--muted)]">
          <ChevronDownIcon size={14} />
        </span>
      </button>
      {isOpen && <TopicList {...props} onClose={() => close(true)} />}
    </div>
  );
}

function TopicList({
  topics,
  selectedId,
  onSelect,
  onNamePersonal,
  onClose,
}: TopicPickerProps & { onClose: () => void }) {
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
  const typedName = query.trim();
  const showPersonal = PERSONAL_LABEL.toLowerCase().includes(search);
  const ids = useMemo(
    () => [
      ...(showPersonal ? [""] : []),
      ...groups.flatMap((group) => group.topics.map((t) => t.topicId)),
      ...(typedName ? [NAME_ID] : []),
    ],
    [groups, showPersonal, typedName],
  );
  const currentId = ids.includes(activeId) ? activeId : ids[0];
  const optionId = (topicId: string) => `${baseId}-${topicId || "personal"}`;

  const choose = (id: string) => {
    if (id === NAME_ID) onNamePersonal(typedName);
    else onSelect(id);
    onClose();
  };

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
      choose(currentId);
    } else if (e.key === "Escape") {
      e.preventDefault();
      onClose();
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
      onClick={() => choose(topicId)}
    >
      <span className="truncate">{label}</span>
      {milestone && <span className="sn-topic-milestone">{milestone}</span>}
    </div>
  );

  const activeDescendant = currentId === undefined ? undefined : optionId(currentId);

  return (
    <div className="sn-topic-popup">
      <div className="sn-topic-search">
        <label htmlFor={`${baseId}-search`} className="visually-hidden">
          Search topics or name this session
        </label>
        <input
          id={`${baseId}-search`}
          type="text"
          autoFocus
          maxLength={200}
          role="combobox"
          autoComplete="off"
          aria-expanded="true"
          aria-controls={`${baseId}-list`}
          aria-activedescendant={activeDescendant}
          className="sn-input"
          placeholder="Search topics, or type your own"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={handleKeyDown}
        />
      </div>
      <div
        ref={listRef}
        id={`${baseId}-list`}
        role="listbox"
        tabIndex={-1}
        aria-label="Link session to a topic"
        className="sn-topic-list"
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
        {typedName && renderOption(NAME_ID, `Study “${typedName}” without a roadmap`)}
      </div>
    </div>
  );
}
