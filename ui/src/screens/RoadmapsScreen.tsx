import { useCallback, useEffect, useId, useState, type FormEvent } from "react";
import { api } from "../api";
import { RoadmapDetailView } from "../components/RoadmapDetailView";
import {
  CURATED_SWATCHES,
  type NextUpTopicItem,
  type ParsedMilestone,
  type RoadmapSummary,
  type TimerMode,
} from "../types";
import { formatDuration, formatError } from "../utils/format";

interface RoadmapsScreenProps {
  selectedRoadmapId: string | null;
  refreshSignal?: number;
  onSelectRoadmap: (roadmapId: string | null) => void;
  onDataChanged: () => Promise<void>;
  onFocusTopic: (topic: NextUpTopicItem) => void;
  onTopicChecked?: (topic: { topicId: string; roadmapId?: string | null; title: string }) => void;
  onNotify: (message: string, undo?: () => void | Promise<void>) => void;
  onError: (message: string) => void;
}

const ROADMAP_PROMPT_TEMPLATE = `Create a structured study roadmap as a single Markdown table with these exact 5 columns:
| Day | Milestone | Objective | Topics | Duration |

Rules:
- Day: cumulative starting day number of each milestone (integer, e.g. 1, 6, 11 — NOT milestone index)
- Milestone: short phase or module title
- Objective: concise 1-sentence goal for the milestone
- Topics: comma-separated checklist items using [ ] (e.g. [ ] Variables, [ ] Loops)
- Duration: number of days for that milestone (integer)
- Output ONLY the Markdown table with no extra commentary.

--- Fill in your details below ---
Topic / Roadmap Name: 
Target Days: 
Additional Info (e.g. daily hours, focus areas, depth): `;

export function RoadmapsScreen({
  selectedRoadmapId,
  refreshSignal = 0,
  onSelectRoadmap,
  onDataChanged,
  onFocusTopic,
  onTopicChecked,
  onNotify,
  onError,
}: RoadmapsScreenProps) {
  const [tab, setTab] = useState<"active" | "archived" | "create">("active");
  const [roadmaps, setRoadmaps] = useState<RoadmapSummary[]>([]);
  const [loading, setLoading] = useState(true);

  const [createMode, setCreateMode] = useState<"quick" | "markdown">("quick");
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [targetDays, setTargetDays] = useState(45);
  const [timerStyle, setTimerStyle] = useState<TimerMode>("focus");
  const [color, setColor] = useState<string>(CURATED_SWATCHES[0].hex);
  const [isPinned, setIsPinned] = useState(true);
  const [initialTopics, setInitialTopics] = useState("");
  const [markdown, setMarkdown] = useState("");
  const [parsedPreview, setParsedPreview] = useState<ParsedMilestone[] | null>(null);
  const [parseError, setParseError] = useState<string | null>(null);

  const headingId = useId();
  const createFormId = useId();
  const nameId = useId();
  const descId = useId();
  const daysId = useId();
  const timerId = useId();
  const pinId = useId();
  const topicsId = useId();
  const mdId = useId();

  const loadList = useCallback(async () => {
    if (tab === "create") {
      setLoading(false);
      return;
    }
    try {
      const list = await api.listRoadmaps(tab);
      setRoadmaps(list);
      setLoading(false);
    } catch (err) {
      onError(formatError(err));
      setLoading(false);
    }
  }, [onError, tab]);

  useEffect(() => {
    if (!selectedRoadmapId) {
      setLoading(true);
      void loadList();
    }
  }, [loadList, refreshSignal, selectedRoadmapId]);

  if (selectedRoadmapId) {
    return (
      <RoadmapDetailView
        roadmapId={selectedRoadmapId}
        refreshSignal={refreshSignal}
        onBack={() => onSelectRoadmap(null)}
        onDataChanged={onDataChanged}
        onFocusTopic={onFocusTopic}
        onTopicChecked={onTopicChecked}
        onNotify={onNotify}
        onError={onError}
      />
    );
  }

  const handlePreviewMarkdown = async () => {
    setParseError(null);
    try {
      const parsed = await api.parseRoadmapMarkdown(markdown);
      setParsedPreview(parsed);
    } catch (err) {
      setParsedPreview(null);
      setParseError(formatError(err));
    }
  };

  const handleCreateSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmedName = name.trim();
    if (!trimmedName) return;

    try {
      const created =
        createMode === "markdown"
          ? await api.createRoadmap({
              name: trimmedName,
              description: description.trim() || null,
              color,
              targetDays: Math.max(1, targetDays || 45),
              defaultTimerStyle: timerStyle,
              isPinned,
              markdown,
            })
          : await api.createRoadmap({
              name: trimmedName,
              description: description.trim() || null,
              color,
              targetDays: Math.max(1, targetDays || 45),
              defaultTimerStyle: timerStyle,
              isPinned,
              milestones: initialTopics
                .split(",")
                .map((t) => t.trim())
                .filter(Boolean)
                .length > 0
                ? [
                    {
                      title: "Milestone 1",
                      topics: initialTopics
                        .split(",")
                        .map((t) => t.trim())
                        .filter(Boolean)
                        .map((title) => ({ title })),
                    },
                  ]
                : [],
            });

      setName("");
      setDescription("");
      setInitialTopics("");
      setMarkdown("");
      setParsedPreview(null);
      setParseError(null);
      setTab("active");
      await Promise.all([loadList(), onDataChanged()]);
      onNotify(`Created "${created.roadmap.name}"`);
      onSelectRoadmap(created.roadmap.id);
    } catch (err) {
      onError(formatError(err));
    }
  };

  const handleQuickPin = async (rm: RoadmapSummary) => {
    try {
      await api.updateRoadmap(rm.id, { isPinned: !rm.isPinned });
      await Promise.all([loadList(), onDataChanged()]);
    } catch (err) {
      onError(formatError(err));
    }
  };

  return (
    <section className="sn-screen-fit" aria-labelledby={headingId}>
      <header className="mb-3 flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="sn-kicker">Roadmaps</p>
          <h1 id={headingId} className="sn-page-title mt-1">
            Learning roadmaps
          </h1>
        </div>
      </header>

      <div role="tablist" aria-label="Roadmap views" className="sn-mode-bar mb-5">
        <button
          type="button"
          role="tab"
          aria-selected={tab === "active"}
          className="sn-mode-tab"
          onClick={() => setTab("active")}
        >
          Active
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "archived"}
          className="sn-mode-tab"
          onClick={() => setTab("archived")}
        >
          Archived
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "create"}
          className="sn-mode-tab"
          onClick={() => setTab("create")}
        >
          Create
        </button>
      </div>

      {tab === "create" ? (
        <div className="sn-screen-scroll-pane">
          <form
            aria-labelledby={createFormId}
            onSubmit={(e) => void handleCreateSubmit(e)}
            className="space-y-5 pb-6"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 id={createFormId} className="section-lbl">
                New roadmap
              </h2>
              <div className="inline-flex items-center gap-1.5">
                <button
                  type="button"
                  aria-pressed={createMode === "quick"}
                  className={`px-3.5 min-h-[38px] text-xs font-medium cursor-pointer rounded-[var(--radius-sm)] border ${
                    createMode === "quick"
                      ? "bg-[var(--surface-active)] border-[var(--accent)] text-[var(--text-main)]"
                      : "border-[var(--border)] text-[var(--muted)] hover:text-[var(--text-main)]"
                  }`}
                  onClick={() => setCreateMode("quick")}
                >
                  Manual
                </button>
                <button
                  type="button"
                  aria-pressed={createMode === "markdown"}
                  className={`px-3.5 min-h-[38px] text-xs font-medium cursor-pointer rounded-[var(--radius-sm)] border ${
                    createMode === "markdown"
                      ? "bg-[var(--surface-active)] border-[var(--accent)] text-[var(--text-main)]"
                      : "border-[var(--border)] text-[var(--muted)] hover:text-[var(--text-main)]"
                  }`}
                  onClick={() => setCreateMode("markdown")}
                >
                  Markdown Table
                </button>
              </div>
            </div>

            <div className={createMode === "markdown" ? "sn-split-2col-wide" : "sn-split-2col"}>
              {/* LEFT PANE */}
              <div className="space-y-4 min-w-0">
                <div
                  className={
                    createMode === "markdown"
                      ? "grid grid-cols-1 gap-4"
                      : "grid grid-cols-1 gap-4 sm:grid-cols-[1fr_130px]"
                  }
                >
                  <div>
                    <label htmlFor={nameId} className="section-lbl mb-1.5 block">
                      Roadmap name
                    </label>
                    <input
                      id={nameId}
                      type="text"
                      dir="auto"
                      className="sn-input"
                      placeholder="e.g., Rust Systems"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      required
                    />
                  </div>

                  {createMode === "markdown" ? (
                    <p className="text-[0.75rem] text-[var(--muted)] -mt-2">
                      Target days auto-calculate from the table&apos;s <code className="font-mono">Duration</code> column.
                    </p>
                  ) : (
                    <div>
                      <label htmlFor={daysId} className="section-lbl mb-1.5 block">
                        Target days
                      </label>
                      <input
                        id={daysId}
                        type="number"
                        min={1}
                        max={730}
                        className="sn-input tabular"
                        value={targetDays}
                        onChange={(e) => setTargetDays(Number(e.target.value))}
                      />
                    </div>
                  )}
                </div>

                <div>
                  <span id={timerId} className="section-lbl mb-1.5 block">
                    Default timer
                  </span>
                  <div className="grid grid-cols-3 gap-2" role="group" aria-labelledby={timerId}>
                    {(
                      [
                        { id: "focus", label: "Focus" },
                        { id: "pomodoro", label: "Pomodoro" },
                        { id: "continuous", label: "Continuous" },
                      ] as const
                    ).map((opt) => {
                      const active = timerStyle === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          aria-pressed={active}
                          className={`sn-btn justify-center ${
                            active
                              ? "bg-[var(--surface-active)] border-[var(--accent)] text-[var(--ink)]"
                              : ""
                          }`}
                          onClick={() => setTimerStyle(opt.id)}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {createMode === "quick" ? (
                  <div>
                    <label htmlFor={descId} className="section-lbl mb-1.5 block">
                      Description (optional)
                    </label>
                    <input
                      id={descId}
                      type="text"
                      className="sn-input"
                      placeholder="Short goal or syllabus summary"
                      value={description}
                      onChange={(e) => setDescription(e.target.value)}
                    />
                  </div>
                ) : (
                  <div className="space-y-3.5">
                    <div>
                      <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                        <label htmlFor={mdId} className="section-lbl">
                          Markdown table
                        </label>
                        <button
                          type="button"
                          className="sn-btn-quiet"
                          onClick={() => {
                            void navigator.clipboard
                              ?.writeText(ROADMAP_PROMPT_TEMPLATE)
                              .then(() => onNotify("Copied AI roadmap prompt."))
                              .catch(() => onError("Failed to copy prompt."));
                          }}
                        >
                          Copy Prompt
                        </button>
                      </div>
                      <p className="mb-2.5 text-xs leading-relaxed text-[var(--muted)]">
                        Columns: Day · Milestone · Objective · Topics ([ ] / [x]) · Duration
                      </p>
                      <textarea
                        id={mdId}
                        className="sn-textarea font-mono text-[13px] leading-6 p-3.5"
                        placeholder={
                          "| Day | Milestone   | Objective   | Topics                       | Duration |\n" +
                          "| --- | ----------- | ----------- | ---------------------------- | -------- |\n" +
                          "| 1   | Foundations | Core syntax | [ ] Ownership, [ ] Borrowing | 5        |"
                        }
                        value={markdown}
                        onChange={(e) => {
                          setMarkdown(e.target.value);
                          setParseError(null);
                          setParsedPreview(null);
                        }}
                        required
                      />
                    </div>
                    <div className="flex flex-wrap items-center gap-3">
                      <button
                        type="button"
                        className="sn-btn"
                        onClick={() => void handlePreviewMarkdown()}
                      >
                        Preview parsed milestones
                      </button>
                      {parseError && (
                        <span className="text-xs text-[var(--danger)]">{parseError}</span>
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* RIGHT PANE */}
              <div className="sn-split-pane-right space-y-5">
                {createMode === "quick" ? (
                  <div>
                    <label htmlFor={topicsId} className="section-lbl mb-1.5 block">
                      First milestone topics (optional, comma-separated)
                    </label>
                    <input
                      id={topicsId}
                      type="text"
                      className="sn-input"
                      placeholder="Ownership, Lifetimes, Async traits"
                      value={initialTopics}
                      onChange={(e) => setInitialTopics(e.target.value)}
                    />
                  </div>
                ) : (
                  <div>
                    <div className="section-lbl mb-2">
                      Parsed preview {parsedPreview ? `(${parsedPreview.length} milestones)` : ""}
                    </div>
                    {parsedPreview ? (
                      <div className="max-h-48 overflow-y-auto border border-[var(--border)] rounded-[var(--radius-md)]">
                        <table className="w-full border-collapse text-left text-xs">
                          <thead>
                            <tr className="border-b border-[var(--border)] bg-[var(--surface-subtle)]">
                              <th scope="col" className="p-2">Day</th>
                              <th scope="col" className="p-2">Milestone</th>
                              <th scope="col" className="p-2">Topics</th>
                              <th scope="col" className="p-2">Days</th>
                            </tr>
                          </thead>
                          <tbody>
                            {parsedPreview.map((row, idx) => (
                              <tr key={idx} className="border-b border-[var(--border-subtle)]">
                                <td className="p-2 tabular">{row.day_number}</td>
                                <td className="p-2 font-medium">{row.title}</td>
                                <td className="p-2 tabular">{row.topics.length}</td>
                                <td className="p-2 tabular">{row.duration_days}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    ) : (
                      <p className="text-xs text-[var(--muted)] border border-dashed border-[var(--border)] rounded-[var(--radius-md)] p-4">
                        Paste a Markdown roadmap table or click &ldquo;Copy Prompt&rdquo; to generate one, then click Preview to inspect milestones here.
                      </p>
                    )}
                  </div>
                )}

                <fieldset className="border-0 p-0">
                  <legend className="section-lbl mb-2">Color swatch</legend>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    {CURATED_SWATCHES.map((sw) => {
                      const selected = color === sw.hex;
                      return (
                        <button
                          key={sw.hex}
                          type="button"
                          className="sn-btn"
                          aria-pressed={selected}
                          style={{
                            borderColor: selected ? "var(--ink)" : "var(--border)",
                            backgroundColor: selected ? "var(--bg-active)" : "var(--bg)",
                          }}
                          onClick={() => setColor(sw.hex)}
                        >
                          <span
                            className="sn-swatch-dot"
                            style={{ backgroundColor: sw.hex }}
                            aria-hidden="true"
                          />
                          <span>{sw.name}</span>
                        </button>
                      );
                    })}
                  </div>
                </fieldset>

                <label htmlFor={pinId} className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 text-sm">
                  <span className="sn-chk">
                    <input
                      id={pinId}
                      type="checkbox"
                      checked={isPinned}
                      onChange={(e) => setIsPinned(e.target.checked)}
                    />
                    <span className="sn-chk-box" aria-hidden="true" />
                  </span>
                  <span>Pin to Top</span>
                </label>

                <div className="flex flex-wrap gap-2 pt-1">
                  <button type="submit" className="sn-btn sn-btn-primary">
                    Create roadmap
                  </button>
                  <button
                    type="button"
                    className="sn-btn"
                    onClick={() => setTab("active")}
                  >
                    Cancel
                  </button>
                </div>
              </div>
            </div>
          </form>
        </div>
      ) : (
        <div className="sn-screen-scroll-pane">
          {loading ? (
            <p className="text-sm text-[var(--muted)]">Loading roadmaps...</p>
          ) : roadmaps.length === 0 ? (
            <div className="sn-empty-block">
              <h2 className="mb-1.5 text-base font-semibold">
                {tab === "archived" ? "No archived roadmaps." : "No active roadmaps yet."}
              </h2>
              <p className="text-sm text-[var(--muted)]">
                {tab === "archived"
                  ? "Archived roadmaps preserve their completed topics and milestones in all-time stats."
                  : "Switch to Create to organize milestones, topics, scratchpad notes, and resources."}
              </p>
            </div>
          ) : (
            <ul>
              {roadmaps.map((rm) => {
                const pct =
                  rm.totalTopics > 0
                    ? Math.round((rm.completedTopics / rm.totalTopics) * 100)
                    : 0;
                return (
                  <li key={rm.id} className="sn-nextup-row">
                    <span
                      className="sn-swatch-dot"
                      style={{ backgroundColor: rm.color }}
                      aria-hidden="true"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-baseline gap-2">
                        <span className="font-medium">{rm.name}</span>
                        <span className="section-lbl">{rm.status}</span>
                      </div>
                      <div className="mt-0.5 text-xs text-[var(--muted)] tabular">
                        {rm.completedTopics}/{rm.totalTopics} topics ·{" "}
                        {rm.completedMilestones}/{rm.totalMilestones} milestones ·{" "}
                        {formatDuration(rm.totalMinutes)}
                      </div>
                    </div>

                    <div className="hidden sm:flex items-center gap-3 w-44 shrink-0">
                      <div className="sn-meter flex-1" aria-hidden="true">
                        <div
                          className="sn-meter-fill"
                          style={{ width: `${pct}%`, backgroundColor: rm.color }}
                        />
                      </div>
                      <span className="font-mono text-[11px] text-[var(--muted)] tabular-nums w-8 text-right">
                        {pct}%
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {tab === "active" && (
                        <button
                          type="button"
                          className="sn-btn-quiet"
                          onClick={() => void handleQuickPin(rm)}
                        >
                          {rm.isPinned ? "Unpin" : "Pin to Top"}
                        </button>
                      )}
                      <button
                        type="button"
                        className="sn-btn"
                        onClick={() => onSelectRoadmap(rm.id)}
                      >
                        Open
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
