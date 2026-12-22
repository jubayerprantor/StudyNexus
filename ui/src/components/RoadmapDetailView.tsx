import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from "react";
import { api } from "../api";
import {
  CURATED_SWATCHES,
  type NextUpTopicItem,
  type RoadmapDetail,
  type TimerMode,
  type TopicRecord,
} from "../types";
import { useDelayedDelete } from "../utils/delayedDelete";
import { formatDuration, formatError } from "../utils/format";
import { MarkdownMath } from "./MarkdownMath";
import { TopicDrawer } from "./TopicDrawer";

interface RoadmapDetailViewProps {
  roadmapId: string;
  refreshSignal?: number;
  onBack: () => void;
  onDataChanged: () => Promise<void>;
  onFocusTopic: (topic: NextUpTopicItem) => void;
  onTopicChecked?: (topic: { topicId: string; roadmapId?: string | null; title: string }) => void;
  onNotify: (message: string, undo?: () => void | Promise<void>) => void;
  onError: (message: string) => void;
}

const PRESET_RESOURCE_TYPES = new Set(["link", "video", "youtube", "book", "doc"]);

function ResourceTypeIcon({ type }: { type: string }) {
  const kind = type.trim().toLowerCase();
  const common = {
    width: 12,
    height: 12,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.9,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true as const,
  };

  if (kind === "youtube") {
    return (
      <svg {...common}>
        <rect x="2.5" y="5" width="19" height="14" rx="4" />
        <polygon points="10 9 16 12 10 15 10 9" fill="currentColor" stroke="none" />
      </svg>
    );
  }
  if (kind === "video") {
    return (
      <svg {...common}>
        <polygon points="6 4 20 12 6 20 6 4" />
      </svg>
    );
  }
  if (kind === "book") {
    return (
      <svg {...common}>
        <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" />
        <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z" />
      </svg>
    );
  }
  if (kind === "doc") {
    return (
      <svg {...common}>
        <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
        <polyline points="14 2 14 8 20 8" />
        <line x1="8" y1="13" x2="16" y2="13" />
        <line x1="8" y1="17" x2="13" y2="17" />
      </svg>
    );
  }
  if (kind === "link") {
    return (
      <svg {...common}>
        <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
        <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
      </svg>
    );
  }
  return (
    <svg {...common}>
      <path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z" />
      <line x1="7" y1="7" x2="7.01" y2="7" />
    </svg>
  );
}

function ResourceTypeBadge({ type }: { type: string }) {
  return (
    <span className="section-lbl inline-flex min-w-[6.25rem] flex-none items-center justify-center gap-1.5 rounded-[var(--radius-sm)] border border-[var(--border)] px-2 py-0.5 text-[10px]">
      <ResourceTypeIcon type={type} />
      <span className="truncate max-w-[6rem]">{type}</span>
    </span>
  );
}

export function RoadmapDetailView({
  roadmapId,
  refreshSignal,
  onBack,
  onDataChanged,
  onFocusTopic,
  onTopicChecked,
  onNotify,
  onError,
}: RoadmapDetailViewProps) {
  const [detail, setDetail] = useState<RoadmapDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [confirmDeleteMsId, setConfirmDeleteMsId] = useState<string | null>(null);
  const [confirmEmptyDelete, setConfirmEmptyDelete] = useState(false);
  const [confirmDeleteTopicId, setConfirmDeleteTopicId] = useState<string | null>(null);
  const [showHeaderActions, setShowHeaderActions] = useState(false);
  const [expandedTopicMenuId, setExpandedTopicMenuId] = useState<string | null>(null);
  const [detailTab, setDetailTab] = useState<"list" | "notes" | "study-sheet">("list");
  const [scratchpadMode, setScratchpadMode] = useState<"write" | "preview">("write");
  const [drawerState, setDrawerState] = useState<{
    topicId: string;
    milestoneTitle: string;
    focus: "notes" | "resources";
  } | null>(null);

  // Metadata edit form
  const [editingDetails, setEditingDetails] = useState(false);
  const [nameDraft, setNameDraft] = useState("");
  const [descDraft, setDescDraft] = useState("");
  const [statusDraft, setStatusDraft] = useState("active");
  const [targetDaysDraft, setTargetDaysDraft] = useState(90);
  const [timerStyleDraft, setTimerStyleDraft] = useState<TimerMode>("focus");

  // Add milestone
  const [showAddMilestone, setShowAddMilestone] = useState(false);
  const [msTitle, setMsTitle] = useState("");
  const [msObjective, setMsObjective] = useState("");
  const [msDuration, setMsDuration] = useState(7);
  const [msTopics, setMsTopics] = useState("");

  // Add / rename topic
  const [addingTopicForMs, setAddingTopicForMs] = useState<string | null>(null);
  const [newTopicTitle, setNewTopicTitle] = useState("");
  const [renamingTopicId, setRenamingTopicId] = useState<string | null>(null);
  const [renameTopicDraft, setRenameTopicDraft] = useState("");

  // Scratchpad autosave
  const [scratchpad, setScratchpad] = useState("");
  const [scratchpadStatus, setScratchpadStatus] = useState<"Saved" | "Saving..." | "Unsaved">("Saved");
  const scratchpadTimerRef = useRef<number | null>(null);
  const scratchpadDirtyRef = useRef(false);

  // Add / edit resource
  const [resTitle, setResTitle] = useState("");
  const [resUrl, setResUrl] = useState("");
  const [resType, setResType] = useState("link");
  const [resCustomType, setResCustomType] = useState("");
  const [editingResId, setEditingResId] = useState<string | null>(null);
  const [editResTitle, setEditResTitle] = useState("");
  const [editResUrl, setEditResUrl] = useState("");
  const [editResType, setEditResType] = useState("link");
  const [editResCustomType, setEditResCustomType] = useState("");

  const { hiddenIds: hiddenResIds, scheduleDelete: scheduleResDelete } = useDelayedDelete(
    onNotify,
    onError,
  );

  const headingId = useId();
  const [moveMenuTopicId, setMoveMenuTopicId] = useState<string | null>(null);
  const scratchpadId = useId();
  const resFormId = useId();
  const resTitleId = useId();
  const resUrlId = useId();
  const resTypeId = useId();
  const msFormId = useId();
  const msTitleId = useId();
  const msObjId = useId();
  const msDaysId = useId();
  const msTopicsId = useId();
  const editNameId = useId();
  const editDescId = useId();
  const editStatusId = useId();
  const editDaysId = useId();
  const editTimerId = useId();

  const loadSeqRef = useRef(0);
  const scratchpadRef = useRef(scratchpad);
  scratchpadRef.current = scratchpad;
  const roadmapIdRef = useRef(roadmapId);
  roadmapIdRef.current = roadmapId;

  const loadDetail = useCallback(async () => {
    const seq = ++loadSeqRef.current;
    try {
      const next = await api.getRoadmap(roadmapId);
      if (seq !== loadSeqRef.current) return;
      setDetail(next);
      setNameDraft(next.roadmap.name);
      setDescDraft(next.roadmap.description ?? "");
      setStatusDraft(next.roadmap.status);
      setTargetDaysDraft(next.roadmap.targetDays);
      setTimerStyleDraft(next.roadmap.defaultTimerStyle);
      if (!scratchpadDirtyRef.current) {
        setScratchpad(next.roadmap.scratchpad ?? "");
        setScratchpadStatus("Saved");
      }
      setLoading(false);
    } catch (err) {
      if (seq !== loadSeqRef.current) return;
      onError(formatError(err));
      setLoading(false);
    }
  }, [onError, roadmapId]);

  useEffect(() => {
    setLoading(true);
    setConfirmDelete(false);
    scratchpadDirtyRef.current = false;
    void loadDetail();

    return () => {
      if (scratchpadTimerRef.current !== null) {
        window.clearTimeout(scratchpadTimerRef.current);
      }
      if (scratchpadDirtyRef.current) {
        const val = scratchpadRef.current;
        const targetId = roadmapIdRef.current;
        scratchpadDirtyRef.current = false;
        void api
          .updateRoadmap(targetId, { scratchpad: val.trim() ? val : null })
          .catch(() => {});
      }
    };
  }, [loadDetail]);

  useEffect(() => {
    if (refreshSignal === undefined || refreshSignal === 0) return;
    void loadDetail();
  }, [refreshSignal, loadDetail]);

  const flushScratchpad = useCallback(
    async (value: string) => {
      if (!scratchpadDirtyRef.current) return;
      scratchpadDirtyRef.current = false;
      if (scratchpadTimerRef.current !== null) {
        window.clearTimeout(scratchpadTimerRef.current);
        scratchpadTimerRef.current = null;
      }
      setScratchpadStatus("Saving...");
      try {
        await api.updateRoadmap(roadmapId, {
          scratchpad: value.trim() ? value : null,
        });
        setScratchpadStatus("Saved");
      } catch (err) {
        scratchpadDirtyRef.current = true;
        setScratchpadStatus("Unsaved");
        onError(formatError(err));
      }
    },
    [onError, roadmapId],
  );

  const handleScratchpadChange = (value: string) => {
    setScratchpad(value);
    scratchpadDirtyRef.current = true;
    setScratchpadStatus("Unsaved");
    if (scratchpadTimerRef.current !== null) {
      window.clearTimeout(scratchpadTimerRef.current);
    }
    scratchpadTimerRef.current = window.setTimeout(() => {
      void flushScratchpad(value);
    }, 600);
  };

  if (loading && !detail) {
    return <p className="text-sm text-[var(--muted)]">Loading roadmap...</p>;
  }

  if (!detail) {
    return (
      <div>
        <button type="button" className="sn-btn-quiet mb-4 px-0" onClick={onBack}>
          ← All roadmaps
        </button>
        <p className="text-sm text-[var(--muted)]">Roadmap not found.</p>
      </div>
    );
  }

  const { roadmap, milestones, resources } = detail;

  let activeDrawerTopic: TopicRecord | null = null;
  if (drawerState) {
    for (const ms of milestones) {
      const found = ms.topics.find((t) => t.id === drawerState.topicId);
      if (found) {
        activeDrawerTopic = found;
        break;
      }
    }
  }

  const topicsWithNotesCount = milestones.reduce(
    (sum, ms) => sum + ms.topics.filter((t) => Boolean(t.notesMarkdown?.trim())).length,
    0,
  );
  const topicResourcesCount = milestones.reduce(
    (sum, ms) => sum + ms.topics.reduce((acc, t) => acc + t.resources.length, 0),
    0,
  );

  const handleOpenExternal = (url: string) => {
    if (!/^https?:\/\//i.test(url.trim())) {
      onError("Only http:// and https:// links are allowed.");
      return;
    }
    if (typeof window !== "undefined" && "__TAURI_INTERNALS__" in window) {
      void api.openExternalUrl(url).catch((err) => onError(formatError(err)));
    } else {
      window.open(url, "_blank", "noopener,noreferrer");
    }
  };

  const saveMarkdownContent = async (fileName: string, md: string, label: string) => {
    if (typeof window !== "undefined" && "__TAURI_INTERNALS__" in window) {
      const savedPath = await api.saveMarkdownFile(fileName, md);
      if (savedPath) {
        onNotify(`Saved ${label} to ${savedPath}`);
      }
      return;
    }
    const blob = new Blob([md], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = fileName;
    a.click();
    URL.revokeObjectURL(url);
    onNotify(`Exported ${label}.`);
  };

  const handleExportStudySheet = async () => {
    try {
      const lines: string[] = [];
      lines.push(`# ${roadmap.name} — Study Sheet`);
      if (roadmap.description?.trim()) {
        lines.push("", roadmap.description.trim());
      }
      const padText = scratchpad.trim() || roadmap.scratchpad?.trim() || "";
      if (padText) {
        lines.push("", "## Scratchpad", "", padText);
      }
      for (const [msIdx, ms] of milestones.entries()) {
        lines.push("", `## Milestone ${msIdx + 1}: ${ms.title}`);
        if (ms.objective?.trim()) {
          lines.push("", `> ${ms.objective.trim()}`);
        }
        for (const topic of ms.topics) {
          const mark = topic.done ? "[x]" : "[ ]";
          lines.push("", `### ${mark} ${topic.title}`);
          if (topic.notesMarkdown?.trim()) {
            lines.push("", topic.notesMarkdown.trim());
          }
          if (topic.resources.length > 0) {
            lines.push("", "**Resources:**");
            for (const res of topic.resources) {
              lines.push(`- [${res.title}](${res.url})`);
            }
          }
        }
      }
      if (resources.length > 0) {
        lines.push("", "## Roadmap Resources", "");
        for (const r of resources) {
          lines.push(`- [${r.title}](${r.url}) (${r.type})`);
        }
      }
      const md = `${lines.join("\n")}\n`;
      const fileName = `${roadmap.name.toLowerCase().replace(/[^a-z0-9]+/g, "-") || "roadmap"}-study-sheet.md`;
      await saveMarkdownContent(fileName, md, `"${roadmap.name}" Study Sheet`);
    } catch (err) {
      onError(formatError(err));
    }
  };

  const handleExportMarkdown = async () => {
    try {
      const md = await api.exportRoadmapMarkdown(roadmap.id);
      const fileName = `${roadmap.name.toLowerCase().replace(/[^a-z0-9]+/g, "-") || "roadmap"}.md`;
      await saveMarkdownContent(fileName, md, `"${roadmap.name}" Markdown`);
    } catch (err) {
      onError(formatError(err));
    }
  };

  const handleTogglePin = async () => {
    try {
      await api.updateRoadmap(roadmap.id, { isPinned: !roadmap.isPinned });
      await Promise.all([loadDetail(), onDataChanged()]);
      onNotify(roadmap.isPinned ? `Unpinned "${roadmap.name}"` : `Pinned "${roadmap.name}"`);
    } catch (err) {
      onError(formatError(err));
    }
  };

  const handleArchive = async () => {
    try {
      await api.archiveRoadmap(roadmap.id);
      await onDataChanged();
      onNotify(`Archived "${roadmap.name}"`, async () => {
        await api.restoreRoadmap(roadmap.id);
        await onDataChanged();
      });
      onBack();
    } catch (err) {
      onError(formatError(err));
    }
  };

  const handleRestore = async () => {
    try {
      await api.restoreRoadmap(roadmap.id);
      await Promise.all([loadDetail(), onDataChanged()]);
      onNotify(`Restored "${roadmap.name}"`);
    } catch (err) {
      onError(formatError(err));
    }
  };

  const handlePermanentDelete = async () => {
    try {
      await api.deleteRoadmapPermanently(roadmap.id);
      await onDataChanged();
      onNotify(`Deleted "${roadmap.name}" permanently`);
      onBack();
    } catch (err) {
      onError(formatError(err));
    }
  };

  const handlePickSwatch = async (hex: string) => {
    try {
      await api.updateRoadmap(roadmap.id, { color: hex });
      await Promise.all([loadDetail(), onDataChanged()]);
    } catch (err) {
      onError(formatError(err));
    }
  };

  const handleSaveDetails = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = nameDraft.trim();
    if (!trimmed) return;
    try {
      await api.updateRoadmap(roadmap.id, {
        name: trimmed,
        description: descDraft.trim() || null,
        status: statusDraft,
        targetDays: Math.max(1, targetDaysDraft || 90),
        defaultTimerStyle: timerStyleDraft,
      });
      setEditingDetails(false);
      await Promise.all([loadDetail(), onDataChanged()]);
      onNotify("Saved roadmap details");
    } catch (err) {
      onError(formatError(err));
    }
  };

  const handleAddMilestone = async (e: FormEvent) => {
    e.preventDefault();
    const title = msTitle.trim();
    if (!title) return;
    try {
      const topics = msTopics
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean)
        .map((t) => ({ title: t }));
      await api.addMilestone(roadmap.id, {
        title,
        objective: msObjective.trim() || null,
        durationDays: Math.max(1, msDuration || 7),
        topics,
      });
      setMsTitle("");
      setMsObjective("");
      setMsDuration(7);
      setMsTopics("");
      setShowAddMilestone(false);
      await Promise.all([loadDetail(), onDataChanged()]);
      onNotify(`Added milestone "${title}"`);
    } catch (err) {
      onError(formatError(err));
    }
  };

  const handleMoveMilestone = async (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= milestones.length) return;
    const ids = milestones.map((m) => m.id);
    const [moved] = ids.splice(index, 1);
    ids.splice(target, 0, moved);
    try {
      await api.reorderMilestones(roadmap.id, ids);
      await Promise.all([loadDetail(), onDataChanged()]);
    } catch (err) {
      onError(formatError(err));
    }
  };

  const handleDeleteMilestone = async (milestoneId: string, title: string) => {
    try {
      await api.deleteMilestone(milestoneId);
      await Promise.all([loadDetail(), onDataChanged()]);
      onNotify(`Removed milestone "${title}"`);
    } catch (err) {
      onError(formatError(err));
    }
  };

  const handleToggleTopic = async (topicId: string, done: boolean, title: string) => {
    try {
      await api.toggleTopic(topicId, done);
      await Promise.all([loadDetail(), onDataChanged()]);
      if (done) {
        onNotify(`Completed "${title}"`, async () => {
          await api.toggleTopic(topicId, false);
          await Promise.all([loadDetail(), onDataChanged()]);
        });
        onTopicChecked?.({
          topicId,
          roadmapId: detail?.roadmap.id ?? null,
          title,
        });
      }
    } catch (err) {
      onError(formatError(err));
    }
  };

  const handleAddTopic = async (e: FormEvent, milestoneId: string) => {
    e.preventDefault();
    const trimmed = newTopicTitle.trim();
    if (!trimmed) return;
    try {
      await api.addTopic(milestoneId, trimmed);
      setNewTopicTitle("");
      setAddingTopicForMs(null);
      await Promise.all([loadDetail(), onDataChanged()]);
    } catch (err) {
      onError(formatError(err));
    }
  };

  const handleSaveTopicRename = async (e: FormEvent, topicId: string) => {
    e.preventDefault();
    const trimmed = renameTopicDraft.trim();
    if (!trimmed) return;
    try {
      await api.updateTopicTitle(topicId, trimmed);
      setRenamingTopicId(null);
      await Promise.all([loadDetail(), onDataChanged()]);
    } catch (err) {
      onError(formatError(err));
    }
  };

  const handleMoveTopic = async (
    milestoneId: string,
    topicIds: string[],
    index: number,
    delta: -1 | 1,
  ) => {
    const target = index + delta;
    if (target < 0 || target >= topicIds.length) return;
    const next = [...topicIds];
    const [moved] = next.splice(index, 1);
    next.splice(target, 0, moved);
    try {
      await api.reorderTopics(milestoneId, next);
      await Promise.all([loadDetail(), onDataChanged()]);
    } catch (err) {
      onError(formatError(err));
    }
  };

  const handleDeleteTopic = async (topicId: string) => {
    try {
      await api.deleteTopic(topicId);
      await Promise.all([loadDetail(), onDataChanged()]);
    } catch (err) {
      onError(formatError(err));
    }
  };

  const handleAddResource = async (e: FormEvent) => {
    e.preventDefault();
    const title = resTitle.trim();
    const url = resUrl.trim();
    const resolvedType = resType === "__custom__" ? resCustomType.trim() : resType;
    if (!title || !url || !resolvedType) return;
    try {
      await api.addResource({
        roadmapId: roadmap.id,
        title,
        url,
        type: resolvedType,
      });
      setResTitle("");
      setResUrl("");
      setResType("link");
      setResCustomType("");
      await loadDetail();
      onNotify(`Added resource "${title}"`);
    } catch (err) {
      onError(formatError(err));
    }
  };

  const handleSaveResourceEdit = async (e: FormEvent, resourceId: string) => {
    e.preventDefault();
    const title = editResTitle.trim();
    const url = editResUrl.trim();
    const resolvedType = editResType === "__custom__" ? editResCustomType.trim() : editResType;
    if (!title || !url || !resolvedType) return;
    try {
      await api.updateResource(resourceId, {
        title,
        url,
        type: resolvedType,
      });
      setEditingResId(null);
      await loadDetail();
      onNotify(`Updated resource "${title}"`);
    } catch (err) {
      onError(formatError(err));
    }
  };

  const handleMoveTopicToMilestone = async (topicId: string, targetMilestoneId: string) => {
    if (!targetMilestoneId) return;
    try {
      await api.moveTopicToMilestone(topicId, targetMilestoneId);
      setExpandedTopicMenuId(null);
      await Promise.all([loadDetail(), onDataChanged()]);
      onNotify("Moved topic to selected milestone");
    } catch (err) {
      onError(formatError(err));
    }
  };

  const handleDeleteResource = async (resourceId: string) => {
    try {
      await api.deleteResource(resourceId);
      await loadDetail();
    } catch (err) {
      onError(formatError(err));
    }
  };

  return (
    <section aria-labelledby={headingId}>
      <button type="button" className="sn-btn-quiet mb-3 px-0" onClick={onBack}>
        ← All roadmaps
      </button>

      <header className="mb-7 flex flex-wrap items-baseline justify-between gap-4 border-b border-[var(--border)] pb-5">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2.5">
            <span
              className="sn-swatch-dot"
              style={{ backgroundColor: roadmap.color }}
              aria-hidden="true"
            />
            <h1 id={headingId} className="sn-page-title">
              {roadmap.name}
            </h1>
            <span className="section-lbl">{roadmap.status}</span>
            {roadmap.archivedAt && <span className="section-lbl">· Archived</span>}
          </div>
          <p className="mt-1.5 text-[0.8125rem] text-[var(--muted)] tabular">
            {roadmap.completedTopics}/{roadmap.totalTopics} topics ·{" "}
            {roadmap.completedMilestones}/{roadmap.totalMilestones} milestones ·{" "}
            {formatDuration(roadmap.totalMinutes)} studied · {roadmap.targetDays}d target
          </p>
          {roadmap.description && (
            <p className="mt-1.5 max-w-2xl text-sm text-[var(--muted)]">
              {roadmap.description}
            </p>
          )}
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className="sn-btn"
            onClick={() => setEditingDetails((v) => !v)}
          >
            {editingDetails ? "Close edit" : "Edit details"}
          </button>

          <button
            type="button"
            className="sn-btn"
            aria-expanded={showHeaderActions}
            onClick={() => setShowHeaderActions((v) => !v)}
          >
            {showHeaderActions ? "Less" : "More"}
          </button>

          {showHeaderActions && (
            <>
              <button
                type="button"
                className="sn-btn"
                onClick={() => void handleExportMarkdown()}
              >
                Export Markdown
              </button>

              {!roadmap.archivedAt && (
                <button
                  type="button"
                  className="sn-btn"
                  onClick={() => void handleTogglePin()}
                >
                  {roadmap.isPinned ? "Unpin" : "Pin to Top"}
                </button>
              )}

              {!roadmap.archivedAt ? (
                <button
                  type="button"
                  className="sn-btn"
                  onClick={() => void handleArchive()}
                >
                  Archive
                </button>
              ) : (
                <button
                  type="button"
                  className="sn-btn sn-btn-primary"
                  onClick={() => void handleRestore()}
                >
                  Restore
                </button>
              )}

              <button
                type="button"
                className="sn-btn sn-btn-danger"
                onClick={() => setConfirmDelete((v) => !v)}
              >
                Delete permanently
              </button>
            </>
          )}
        </div>
      </header>

      {confirmDelete && (
        <div
          role="alert"
          className="mb-6 border border-[var(--danger)] p-4"
        >
          <p className="mb-3 text-sm text-[var(--danger)]">
            Deleting permanently removes this roadmap, its milestones, and its topics.
            All-time topic and milestone counts will drop, while logged sessions remain
            intact (unlinked from this roadmap).
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className="sn-btn sn-btn-danger"
              onClick={() => void handlePermanentDelete()}
            >
              Confirm permanent delete
            </button>
            <button
              type="button"
              className="sn-btn"
              onClick={() => setConfirmDelete(false)}
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      <div role="tablist" aria-label="Roadmap view mode" className="sn-mode-bar mb-6">
        <button
          type="button"
          role="tab"
          aria-selected={detailTab === "list"}
          className="sn-mode-tab"
          onClick={() => setDetailTab("list")}
        >
          List
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={detailTab === "notes"}
          className="sn-mode-tab"
          onClick={() => setDetailTab("notes")}
        >
          Notes &amp; Resources
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={detailTab === "study-sheet"}
          className="sn-mode-tab"
          onClick={() => setDetailTab("study-sheet")}
        >
          Study Sheet
        </button>
      </div>

      {detailTab === "study-sheet" && (
        <div className="space-y-8 pb-8">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border)] pb-4">
            <p className="font-mono text-xs text-[var(--muted)] tabular-nums">
              {milestones.length} milestones · {topicsWithNotesCount} topic note
              {topicsWithNotesCount === 1 ? "" : "s"} · {topicResourcesCount} topic link
              {topicResourcesCount === 1 ? "" : "s"}
            </p>
            <button
              type="button"
              className="sn-btn sn-btn-primary"
              onClick={() => void handleExportStudySheet()}
            >
              Export Study Sheet (.md)
            </button>
          </div>

          {(scratchpad.trim() || roadmap.scratchpad?.trim()) && (
            <section aria-label="Scratchpad notes" className="border-b border-[var(--border)] pb-6">
              <h2 className="sn-settings-heading">Scratchpad</h2>
              <MarkdownMath content={scratchpad.trim() || roadmap.scratchpad?.trim() || ""} />
            </section>
          )}

          {resources.filter((r) => !hiddenResIds.has(r.id)).length > 0 && (
            <section aria-label="Roadmap resources" className="border-b border-[var(--border)] pb-6">
              <h2 className="sn-settings-heading">Roadmap Resources</h2>
              <ul className="mt-2 space-y-1.5">
                {resources
                  .filter((r) => !hiddenResIds.has(r.id))
                  .map((r) => (
                    <li key={`sheet-res-${r.id}`} className="flex flex-wrap items-center gap-2 text-sm">
                      <ResourceTypeBadge type={r.type} />
                      <button
                        type="button"
                        className="text-[var(--accent)] hover:underline cursor-pointer text-left"
                        title={r.url}
                        onClick={() => handleOpenExternal(r.url)}
                      >
                        ↗ {r.title}
                      </button>
                    </li>
                  ))}
              </ul>
            </section>
          )}

          {milestones.length === 0 ? (
            <p className="text-sm text-[var(--muted)]">
              No milestones or topic notes yet. Switch to List to add milestones and open topic drawers.
            </p>
          ) : (
            milestones.map((ms, msIdx) => (
              <section
                key={`sheet-${ms.id}`}
                className="border-b border-[var(--border)] pb-6 last:border-b-0"
              >
                <div className="mb-3">
                  <span className="font-mono text-[0.6875rem] uppercase tracking-[0.06em] text-[var(--muted)]">
                    Milestone {msIdx + 1}
                  </span>
                  <h2 className="text-base font-semibold tracking-tight text-[var(--text-primary)]">
                    {ms.title}
                  </h2>
                  {ms.objective && (
                    <p className="mt-0.5 text-sm text-[var(--text-secondary)]">{ms.objective}</p>
                  )}
                </div>

                <div className="space-y-4">
                  {ms.topics.map((topic) => (
                    <article
                      key={`sheet-topic-${topic.id}`}
                      className="border-l-2 border-[var(--border-strong)] pl-4"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="text-[0.9375rem] font-medium text-[var(--text-primary)]">
                          <span className="mr-2 font-mono text-xs text-[var(--muted)]">
                            {topic.done ? "✓" : "○"}
                          </span>
                          {topic.title}
                        </h3>
                        <button
                          type="button"
                          className="sn-btn-quiet"
                          onClick={() =>
                            setDrawerState({
                              topicId: topic.id,
                              milestoneTitle: `Day ${ms.dayNumber} · ${ms.title}`,
                              focus: "notes",
                            })
                          }
                        >
                          Edit
                        </button>
                      </div>

                      {topic.notesMarkdown?.trim() ? (
                        <div className="mt-2">
                          <MarkdownMath content={topic.notesMarkdown} />
                        </div>
                      ) : (
                        <p className="mt-1 text-xs text-[var(--muted)]">No notes recorded.</p>
                      )}

                      {topic.resources.length > 0 && (
                        <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
                          {topic.resources.map((res, idx) => (
                            <li key={`${res.url}-${idx}`}>
                              <button
                                type="button"
                                className="text-xs text-[var(--accent)] hover:underline cursor-pointer"
                                title={res.url}
                                onClick={() => handleOpenExternal(res.url)}
                              >
                                ↗ {res.title}
                              </button>
                            </li>
                          ))}
                        </ul>
                      )}
                    </article>
                  ))}
                </div>
              </section>
            ))
          )}
        </div>
      )}

      {detailTab === "list" && (<>

      {editingDetails && (
        <form
          onSubmit={(e) => void handleSaveDetails(e)}
          className="mb-6 space-y-4 border border-[var(--border)] p-5"
        >
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div>
              <label htmlFor={editNameId} className="section-lbl mb-1.5 block">
                Name
              </label>
              <input
                id={editNameId}
                type="text"
                className="sn-input"
                value={nameDraft}
                onChange={(e) => setNameDraft(e.target.value)}
                required
              />
            </div>

            <div>
              <label htmlFor={editStatusId} className="section-lbl mb-1.5 block">
                Status
              </label>
              <select
                id={editStatusId}
                className="sn-input"
                value={statusDraft}
                onChange={(e) => setStatusDraft(e.target.value)}
              >
                <option value="active">Active</option>
                <option value="planned">Planned</option>
                <option value="paused">Paused</option>
                <option value="completed">Completed</option>
              </select>
            </div>
          </div>

          <div>
            <label htmlFor={editDescId} className="section-lbl mb-1.5 block">
              Description
            </label>
            <input
              id={editDescId}
              type="text"
              className="sn-input"
              value={descDraft}
              onChange={(e) => setDescDraft(e.target.value)}
            />
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div>
              <label htmlFor={editDaysId} className="section-lbl mb-1.5 block">
                Target days
              </label>
              <input
                id={editDaysId}
                type="number"
                min={1}
                max={730}
                className="sn-input tabular"
                value={targetDaysDraft}
                onChange={(e) => setTargetDaysDraft(Number(e.target.value))}
              />
              <p className="mt-1 text-[0.6875rem] text-[var(--muted)]">
                Auto-recalculates from milestone durations when milestones change.
              </p>
            </div>

            <div>
              <label htmlFor={editTimerId} className="section-lbl mb-1.5 block">
                Default timer style
              </label>
              <select
                id={editTimerId}
                className="sn-input"
                value={timerStyleDraft}
                onChange={(e) => setTimerStyleDraft(e.target.value as TimerMode)}
              >
                <option value="focus">Focus</option>
                <option value="pomodoro">Pomodoro</option>
                <option value="continuous">Continuous</option>
              </select>
            </div>
          </div>

          <div className="border-t border-[var(--border)] pt-4">
            <fieldset className="border-0 p-0">
              <legend className="section-lbl mb-2.5">Roadmap color</legend>
              <div className="flex flex-wrap gap-2">
                {CURATED_SWATCHES.map((sw) => {
                  const selected = roadmap.color.toUpperCase() === sw.hex;
                  return (
                    <button
                      key={sw.hex}
                      type="button"
                      className="sn-btn"
                      aria-pressed={selected}
                      onClick={() => void handlePickSwatch(sw.hex)}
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
          </div>

          <div className="flex flex-wrap gap-2">
            <button type="submit" className="sn-btn sn-btn-primary">
              Save details
            </button>
            <button
              type="button"
              className="sn-btn"
              onClick={() => setEditingDetails(false)}
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      {/* MILESTONES & TOPICS */}
      <div className="mb-6 border-b border-[var(--border)] pb-6">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h2 className="section-lbl">Milestones &amp; Topics</h2>
          <button
            type="button"
            className="sn-btn"
            onClick={() => setShowAddMilestone((v) => !v)}
          >
            {showAddMilestone ? "Cancel" : "+ Add milestone"}
          </button>
        </div>

        {showAddMilestone && (
          <form
            aria-labelledby={msFormId}
            onSubmit={(e) => void handleAddMilestone(e)}
            className="mb-6 space-y-3 border border-[var(--border)] p-4"
          >
            <h3 id={msFormId} className="section-lbl">
              New milestone
            </h3>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-[1fr_140px]">
              <div>
                <label htmlFor={msTitleId} className="section-lbl mb-1 block">
                  Title
                </label>
                <input
                  id={msTitleId}
                  type="text"
                  className="sn-input"
                  value={msTitle}
                  onChange={(e) => setMsTitle(e.target.value)}
                  required
                />
              </div>
              <div>
                <label htmlFor={msDaysId} className="section-lbl mb-1 block">
                  Duration (days)
                </label>
                <input
                  id={msDaysId}
                  type="number"
                  min={1}
                  max={365}
                  className="sn-input tabular"
                  value={msDuration}
                  onChange={(e) => setMsDuration(Number(e.target.value))}
                />
              </div>
            </div>

            <div>
              <label htmlFor={msObjId} className="section-lbl mb-1 block">
                Objective (optional)
              </label>
              <input
                id={msObjId}
                type="text"
                className="sn-input"
                value={msObjective}
                onChange={(e) => setMsObjective(e.target.value)}
              />
            </div>

            <div>
              <label htmlFor={msTopicsId} className="section-lbl mb-1 block">
                Initial topics (optional, comma-separated)
              </label>
              <input
                id={msTopicsId}
                type="text"
                className="sn-input"
                placeholder="Topic 1, Topic 2"
                value={msTopics}
                onChange={(e) => setMsTopics(e.target.value)}
              />
            </div>

            <button type="submit" className="sn-btn sn-btn-primary">
              Add milestone
            </button>
          </form>
        )}

        {milestones.length === 0 ? (
          <div className="py-3 flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-[var(--muted)]">
              No milestones yet. Add a milestone to track topics.
            </p>
            <div className="flex flex-wrap items-center gap-2">
              {!roadmap.archivedAt && (
                <button
                  type="button"
                  className="sn-btn-quiet"
                  onClick={() => void handleArchive()}
                >
                  Archive roadmap
                </button>
              )}
              {confirmEmptyDelete ? (
                <>
                  <button
                    type="button"
                    className="sn-btn-quiet text-[var(--danger)]"
                    onClick={() => {
                      setConfirmEmptyDelete(false);
                      void handlePermanentDelete();
                    }}
                  >
                    Confirm delete
                  </button>
                  <button
                    type="button"
                    className="sn-btn-quiet"
                    onClick={() => setConfirmEmptyDelete(false)}
                  >
                    Cancel
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  className="sn-btn-quiet text-[var(--danger)]"
                  onClick={() => setConfirmEmptyDelete(true)}
                >
                  Delete roadmap
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="space-y-6">
            {milestones.map((ms, msIdx) => {
              const topicIds = ms.topics.map((t) => t.id);
              const doneCount = ms.topics.filter((t) => t.done).length;
              return (
                <div
                  key={ms.id}
                  className="border-t border-[var(--border)] pt-4"
                >
                  <div className="mb-2 flex flex-wrap items-baseline justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-baseline gap-2.5">
                        <span className="section-lbl tabular">Milestone {msIdx + 1}</span>
                        <h3 className="text-base font-semibold">{ms.title}</h3>
                        <span className="text-xs text-[var(--muted)] tabular">
                          {ms.status} · {doneCount}/{ms.topics.length} topics · {ms.durationDays}d
                          {ms.loggedMinutes > 0 ? ` · ${formatDuration(ms.loggedMinutes)} logged` : ""}
                        </span>
                      </div>
                      {ms.objective && (
                        <p className="mt-0.5 text-xs text-[var(--muted)]">{ms.objective}</p>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-1">
                      <button
                        type="button"
                        className="sn-btn-quiet"
                        disabled={msIdx === 0}
                        onClick={() => void handleMoveMilestone(msIdx, -1)}
                      >
                        Move up
                      </button>
                      <button
                        type="button"
                        className="sn-btn-quiet"
                        disabled={msIdx === milestones.length - 1}
                        onClick={() => void handleMoveMilestone(msIdx, 1)}
                      >
                        Move down
                      </button>
                      {confirmDeleteMsId === ms.id ? (
                        <>
                          <button
                            type="button"
                            className="sn-btn-quiet text-[var(--danger)]"
                            onClick={() => {
                              setConfirmDeleteMsId(null);
                              void handleDeleteMilestone(ms.id, ms.title);
                            }}
                          >
                            Confirm delete
                          </button>
                          <button
                            type="button"
                            className="sn-btn-quiet"
                            onClick={() => setConfirmDeleteMsId(null)}
                          >
                            Cancel
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          className="sn-btn-quiet text-[var(--danger)]"
                          onClick={() => setConfirmDeleteMsId(ms.id)}
                        >
                          Delete Milestone
                        </button>
                      )}
                    </div>
                  </div>

                  {ms.topics.length === 0 ? (
                    <p className="py-2 text-xs text-[var(--muted)]">No topics in this milestone.</p>
                  ) : (
                    <ul>
                      {ms.topics.map((topic, tIdx) => (
                        <li key={topic.id} className="sn-nextup-row">
                          <button
                            type="button"
                            className="sn-chk-btn"
                            aria-label={`Mark ${topic.title} done`}
                            aria-pressed={topic.done}
                            onClick={() =>
                              void handleToggleTopic(topic.id, !topic.done, topic.title)
                            }
                          >
                            <span className="sn-chk-box" />
                          </button>

                          <div className="min-w-0 flex-1">
                            {renamingTopicId === topic.id ? (
                              <form
                                onSubmit={(e) => void handleSaveTopicRename(e, topic.id)}
                                className="flex flex-wrap gap-2"
                              >
                                <label htmlFor={`rename-${topic.id}`} className="visually-hidden">
                                  Topic title
                                </label>
                                <input
                                  id={`rename-${topic.id}`}
                                  type="text"
                                  className="sn-input max-w-sm"
                                  value={renameTopicDraft}
                                  onChange={(e) => setRenameTopicDraft(e.target.value)}
                                  required
                                />
                                <button type="submit" className="sn-btn sn-btn-primary">
                                  Save
                                </button>
                                <button
                                  type="button"
                                  className="sn-btn"
                                  onClick={() => setRenamingTopicId(null)}
                                >
                                  Cancel
                                </button>
                              </form>
                            ) : (
                              <div className="flex flex-wrap items-center gap-2">
                                <span
                                  className={
                                    topic.done ? "line-through text-[var(--muted)]" : undefined
                                  }
                                >
                                  {topic.title}
                                </span>
                                {topic.loggedMinutes > 0 && (
                                  <span className="font-mono text-[11px] text-[var(--muted)] tabular">
                                    {formatDuration(topic.loggedMinutes)}
                                  </span>
                                )}
                              </div>
                            )}
                          </div>

                          <div className="flex flex-wrap items-center gap-1">
                            <div className="sn-topic-tray" role="group" aria-label="Topic notes and resources">
                              <button
                                type="button"
                                className="sn-topic-tray-btn"
                                data-populated={topic.notesMarkdown?.trim() ? "true" : "false"}
                                title={topic.notesMarkdown?.trim() ? "Open topic notes" : "Add topic notes"}
                                aria-label={`Notes for ${topic.title}`}
                                onClick={() =>
                                  setDrawerState({
                                    topicId: topic.id,
                                    milestoneTitle: `Milestone ${msIdx + 1} · ${ms.title}`,
                                    focus: "notes",
                                  })
                                }
                              >
                                <svg
                                  width="14"
                                  height="14"
                                  viewBox="0 0 24 24"
                                  fill={topic.notesMarkdown?.trim() ? "currentColor" : "none"}
                                  fillOpacity={topic.notesMarkdown?.trim() ? 0.16 : 0}
                                  stroke="currentColor"
                                  strokeWidth="1.7"
                                  strokeLinecap="round"
                                  strokeLinejoin="round"
                                  aria-hidden="true"
                                >
                                  <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                                  <polyline points="14 2 14 8 20 8" />
                                  <line x1="8" y1="13" x2="16" y2="13" />
                                  <line x1="8" y1="17" x2="13" y2="17" />
                                </svg>
                              </button>
                              <button
                                type="button"
                                className="sn-topic-tray-btn"
                                data-populated={topic.resources.length > 0 ? "true" : "false"}
                                title={
                                  topic.resources.length > 0
                                    ? `${topic.resources.length} topic resource${topic.resources.length === 1 ? "" : "s"}`
                                    : "Add topic resources"
                                }
                                aria-label={`Resources for ${topic.title}`}
                                onClick={() =>
                                  setDrawerState({
                                    topicId: topic.id,
                                    milestoneTitle: `Milestone ${msIdx + 1} · ${ms.title}`,
                                    focus: "resources",
                                  })
                                }
                              >
                                <svg
                                  width="14"
                                  height="14"
                                  viewBox="0 0 24 24"
                                  fill="none"
                                  stroke="currentColor"
                                  strokeWidth="1.8"
                                  strokeLinecap="round"
                                  strokeLinejoin="round"
                                  aria-hidden="true"
                                >
                                  <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
                                  <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
                                </svg>
                                {topic.resources.length > 0 && (
                                  <span className="font-mono text-[0.625rem] tabular-nums leading-none">
                                    {topic.resources.length}
                                  </span>
                                )}
                              </button>
                            </div>

                            {!topic.done && (
                              <button
                                type="button"
                                className="sn-btn-quiet text-[var(--ink)]"
                                onClick={() =>
                                  onFocusTopic({
                                    topicId: topic.id,
                                    milestoneId: ms.id,
                                    milestoneTitle: ms.title,
                                    roadmapId: roadmap.id,
                                    roadmapName: roadmap.name,
                                    color: roadmap.color,
                                    title: topic.title,
                                    done: false,
                                  })
                                }
                              >
                                Focus
                              </button>
                            )}
                            {expandedTopicMenuId === topic.id && (
                              <>
                                <button
                                  type="button"
                                  className="sn-btn-quiet"
                                  onClick={() => {
                                    setRenamingTopicId(topic.id);
                                    setRenameTopicDraft(topic.title);
                                  }}
                                >
                                  Rename
                                </button>
                                <button
                                  type="button"
                                  className="sn-btn-quiet"
                                  disabled={tIdx === 0}
                                  onClick={() => void handleMoveTopic(ms.id, topicIds, tIdx, -1)}
                                >
                                  Up
                                </button>
                                <button
                                  type="button"
                                  className="sn-btn-quiet"
                                  disabled={tIdx === ms.topics.length - 1}
                                  onClick={() => void handleMoveTopic(ms.id, topicIds, tIdx, 1)}
                                >
                                  Down
                                </button>
                                {milestones.length > 1 && (
                                  <div className="relative">
                                    <button
                                      type="button"
                                      className="sn-btn-quiet"
                                      aria-expanded={moveMenuTopicId === topic.id}
                                      onClick={() =>
                                        setMoveMenuTopicId((prev) =>
                                          prev === topic.id ? null : topic.id,
                                        )
                                      }
                                    >
                                      Move to Milestone…
                                    </button>
                                    {moveMenuTopicId === topic.id && (
                                      <div className="absolute right-0 top-full z-30 mt-1 w-56 max-h-56 overflow-y-auto rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--surface)] shadow-lg p-1 space-y-0.5">
                                        {milestones
                                          .map((m, mIdx) => ({ m, mIdx }))
                                          .filter(({ m }) => m.id !== ms.id)
                                          .map(({ m, mIdx }) => (
                                            <button
                                              key={m.id}
                                              type="button"
                                              className="w-full text-left px-2.5 py-1.5 rounded-[var(--radius-sm)] text-xs truncate hover:bg-[var(--surface-hover)] text-[var(--text-primary)] cursor-pointer"
                                              onClick={() => {
                                                setMoveMenuTopicId(null);
                                                void handleMoveTopicToMilestone(topic.id, m.id);
                                              }}
                                            >
                                              Milestone {mIdx + 1} · {m.title}
                                            </button>
                                          ))}
                                      </div>
                                    )}
                                  </div>
                                )}
                                {confirmDeleteTopicId === topic.id ? (
                                  <>
                                    <button
                                      type="button"
                                      className="sn-btn-quiet text-[var(--danger)]"
                                      onClick={() => {
                                        setConfirmDeleteTopicId(null);
                                        void handleDeleteTopic(topic.id);
                                      }}
                                    >
                                      Confirm
                                    </button>
                                    <button
                                      type="button"
                                      className="sn-btn-quiet"
                                      onClick={() => setConfirmDeleteTopicId(null)}
                                    >
                                      Cancel
                                    </button>
                                  </>
                                ) : (
                                  <button
                                    type="button"
                                    className="sn-btn-quiet text-[var(--danger)]"
                                    onClick={() => setConfirmDeleteTopicId(topic.id)}
                                  >
                                    Remove
                                  </button>
                                )}
                              </>
                            )}
                            <button
                              type="button"
                              className="sn-btn-quiet"
                              aria-expanded={expandedTopicMenuId === topic.id}
                              onClick={() => {
                                setConfirmDeleteTopicId(null);
                                setExpandedTopicMenuId((prev) =>
                                  prev === topic.id ? null : topic.id,
                                );
                              }}
                            >
                              {expandedTopicMenuId === topic.id ? "Less" : "More"}
                            </button>
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}

                  {addingTopicForMs === ms.id ? (
                    <form
                      onSubmit={(e) => void handleAddTopic(e, ms.id)}
                      className="mt-2 flex flex-wrap gap-2 border-t border-[var(--border)] pt-3"
                    >
                      <label htmlFor={`add-topic-${ms.id}`} className="visually-hidden">
                        New topic title
                      </label>
                      <input
                        id={`add-topic-${ms.id}`}
                        type="text"
                        className="sn-input max-w-md"
                        placeholder="New topic title"
                        value={newTopicTitle}
                        onChange={(e) => setNewTopicTitle(e.target.value)}
                        required
                      />
                      <button type="submit" className="sn-btn sn-btn-primary">
                        Add topic
                      </button>
                      <button
                        type="button"
                        className="sn-btn"
                        onClick={() => {
                          setAddingTopicForMs(null);
                          setNewTopicTitle("");
                        }}
                      >
                        Cancel
                      </button>
                    </form>
                  ) : (
                    <button
                      type="button"
                      className="sn-btn-quiet px-0"
                      onClick={() => {
                        setAddingTopicForMs(ms.id);
                        setNewTopicTitle("");
                      }}
                    >
                      + Add topic
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
      </>)}

      {detailTab === "notes" && (
      <div className="space-y-6 pb-8">
      {/* ROADMAP SCRATCHPAD */}
      <div className="border-b border-[var(--border)] pb-6">
        <div className="mb-2 flex items-center justify-between gap-2">
          <div className="flex items-center gap-3">
            <label htmlFor={scratchpadId} className="section-lbl">
              Roadmap Scratchpad
            </label>
            <div role="tablist" aria-label="Scratchpad mode" className="sn-mode-bar border-b-0">
              <button
                type="button"
                role="tab"
                aria-selected={scratchpadMode === "write"}
                className="sn-mode-tab"
                onClick={() => setScratchpadMode("write")}
              >
                Write
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={scratchpadMode === "preview"}
                className="sn-mode-tab"
                onClick={() => {
                  if (scratchpadDirtyRef.current) {
                    void flushScratchpad(scratchpad);
                  }
                  setScratchpadMode("preview");
                }}
              >
                Preview
              </button>
            </div>
          </div>
          <span className="text-xs text-[var(--muted)]">{scratchpadStatus}</span>
        </div>
        {scratchpadMode === "write" ? (
          <textarea
            id={scratchpadId}
            className="sn-textarea min-h-[12rem]"
            placeholder="Notes, key concepts, or formulas for this roadmap (Markdown & KaTeX supported)..."
            value={scratchpad}
            onChange={(e) => handleScratchpadChange(e.target.value)}
            onBlur={() => void flushScratchpad(scratchpad)}
          />
        ) : (
          <div className="min-h-[12rem] rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface)] p-4">
            {scratchpad.trim() ? (
              <MarkdownMath content={scratchpad} />
            ) : (
              <p className="text-sm text-[var(--muted)]">
                Nothing in the roadmap scratchpad yet.
              </p>
            )}
          </div>
        )}
      </div>

      {/* ROADMAP RESOURCES */}
      <div>
        <h2 className="section-lbl mb-3">Roadmap Resources</h2>
        {resources.filter((r) => !hiddenResIds.has(r.id)).length === 0 ? (
          <p className="py-2 text-sm text-[var(--muted)]">No roadmap resources added yet.</p>
        ) : (
          <ul>
            {resources
              .filter((r) => !hiddenResIds.has(r.id))
              .map((r) => (
                <li key={r.id} className="sn-nextup-row items-center gap-3">
                  {editingResId === r.id ? (
                    <form
                      onSubmit={(e) => void handleSaveResourceEdit(e, r.id)}
                      className="grid flex-1 grid-cols-1 gap-2 py-1 md:grid-cols-[1.2fr_2fr_150px_auto_auto]"
                    >
                      <input
                        type="text"
                        className="sn-input"
                        value={editResTitle}
                        onChange={(e) => setEditResTitle(e.target.value)}
                        aria-label="Edit resource title"
                        required
                      />
                      <input
                        type="url"
                        className="sn-input"
                        value={editResUrl}
                        onChange={(e) => setEditResUrl(e.target.value)}
                        aria-label="Edit resource URL"
                        required
                      />
                      {editResType === "__custom__" ? (
                        <div className="flex items-center gap-1">
                          <input
                            type="text"
                            autoFocus
                            className="sn-input flex-1 min-w-0"
                            placeholder="Custom type…"
                            value={editResCustomType}
                            onChange={(e) => setEditResCustomType(e.target.value)}
                            aria-label="Custom resource type"
                            required
                          />
                          <button
                            type="button"
                            className="sn-btn-quiet shrink-0 px-2"
                            title="Back to preset types"
                            aria-label="Back to preset types"
                            onClick={() => {
                              setEditResType("link");
                              setEditResCustomType("");
                            }}
                          >
                            ×
                          </button>
                        </div>
                      ) : (
                        <select
                          className="sn-input"
                          value={editResType}
                          onChange={(e) => setEditResType(e.target.value)}
                          aria-label="Edit resource type"
                        >
                          <option value="link">Link</option>
                          <option value="video">Video</option>
                          <option value="youtube">YouTube</option>
                          <option value="book">Book</option>
                          <option value="doc">Doc</option>
                          <option value="__custom__">Custom…</option>
                        </select>
                      )}
                      <button type="submit" className="sn-btn sn-btn-primary">
                        Save
                      </button>
                      <button
                        type="button"
                        className="sn-btn"
                        onClick={() => setEditingResId(null)}
                      >
                        Cancel
                      </button>
                    </form>
                  ) : (
                    <>
                      <ResourceTypeBadge type={r.type} />
                      <div className="min-w-0 flex-1">
                        <button
                          type="button"
                          onClick={() => handleOpenExternal(r.url)}
                          className="block max-w-full truncate text-left text-sm font-medium text-[var(--accent)] hover:underline cursor-pointer"
                          title={r.url}
                        >
                          {r.title}
                        </button>
                        <p className="truncate font-mono text-xs text-[var(--muted)]">{r.url}</p>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          className="sn-btn"
                          onClick={() => {
                            const lower = r.type.trim().toLowerCase();
                            setEditingResId(r.id);
                            setEditResTitle(r.title);
                            setEditResUrl(r.url);
                            if (PRESET_RESOURCE_TYPES.has(lower)) {
                              setEditResType(lower);
                              setEditResCustomType("");
                            } else {
                              setEditResType("__custom__");
                              setEditResCustomType(r.type);
                            }
                          }}
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          className="sn-btn sn-btn-danger"
                          onClick={() =>
                            scheduleResDelete(r.id, r.title, () => handleDeleteResource(r.id))
                          }
                        >
                          Remove
                        </button>
                      </div>
                    </>
                  )}
                </li>
              ))}
          </ul>
        )}

        <form
          aria-labelledby={resFormId}
          onSubmit={(e) => void handleAddResource(e)}
          className="mt-4 space-y-3 border-t border-[var(--border)] pt-4"
        >
          <h3 id={resFormId} className="section-lbl">
            Add resource link
          </h3>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-[1.2fr_2fr_150px_auto]">
            <div>
              <label htmlFor={resTitleId} className="section-lbl mb-1 block">
                Title
              </label>
              <input
                id={resTitleId}
                type="text"
                className="sn-input"
                placeholder="Course notes"
                value={resTitle}
                onChange={(e) => setResTitle(e.target.value)}
                required
              />
            </div>
            <div>
              <label htmlFor={resUrlId} className="section-lbl mb-1 block">
                URL
              </label>
              <input
                id={resUrlId}
                type="url"
                className="sn-input"
                placeholder="https://..."
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                value={resUrl}
                onChange={(e) => setResUrl(e.target.value)}
                required
              />
            </div>
            <div>
              <label htmlFor={resTypeId} className="section-lbl mb-1 block">
                Type
              </label>
              {resType === "__custom__" ? (
                <div className="flex items-center gap-1">
                  <input
                    id={resTypeId}
                    type="text"
                    autoFocus
                    className="sn-input flex-1 min-w-0"
                    placeholder="Custom type…"
                    value={resCustomType}
                    onChange={(e) => setResCustomType(e.target.value)}
                    required
                  />
                  <button
                    type="button"
                    className="sn-btn-quiet shrink-0 px-2"
                    title="Back to preset types"
                    aria-label="Back to preset types"
                    onClick={() => {
                      setResType("link");
                      setResCustomType("");
                    }}
                  >
                    ×
                  </button>
                </div>
              ) : (
                <select
                  id={resTypeId}
                  className="sn-input"
                  value={resType}
                  onChange={(e) => setResType(e.target.value)}
                >
                  <option value="link">Link</option>
                  <option value="video">Video</option>
                  <option value="youtube">YouTube</option>
                  <option value="book">Book</option>
                  <option value="doc">Doc</option>
                  <option value="__custom__">Custom…</option>
                </select>
              )}
            </div>
            <div className="flex items-end">
              <button type="submit" className="sn-btn w-full md:w-auto">
                + Add link
              </button>
            </div>
          </div>
        </form>
      </div>
      </div>
      )}

      <TopicDrawer
        topic={activeDrawerTopic}
        milestoneTitle={drawerState?.milestoneTitle ?? ""}
        initialFocus={drawerState?.focus ?? "notes"}
        onClose={() => setDrawerState(null)}
        onUpdated={async () => {
          await Promise.all([loadDetail(), onDataChanged()]);
        }}
        onError={onError}
      />
    </section>
  );
}
