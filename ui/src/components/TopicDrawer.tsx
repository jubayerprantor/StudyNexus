import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from "react";
import { api } from "../api";
import type { TopicRecord, TopicResource } from "../types";
import { formatError, isTauriRuntime } from "../utils/format";
import { MarkdownMath } from "./MarkdownMath";

interface TopicDrawerProps {
  topic: TopicRecord | null;
  milestoneTitle: string;
  initialFocus?: "notes" | "resources";
  onClose: () => void;
  onUpdated: () => Promise<void>;
  onError: (message: string) => void;
}

export function TopicDrawer({
  topic,
  milestoneTitle,
  initialFocus = "notes",
  onClose,
  onUpdated,
  onError,
}: TopicDrawerProps) {
  const [notesTab, setNotesTab] = useState<"write" | "preview">("write");
  const [notesDraft, setNotesDraft] = useState("");
  const [saveState, setSaveState] = useState<"Saved" | "Saving…" | "Unsaved">("Saved");
  const [resTitle, setResTitle] = useState("");
  const [resUrl, setResUrl] = useState("");
  const [busyRes, setBusyRes] = useState(false);

  const dirtyRef = useRef(false);
  const timerRef = useRef<number | null>(null);
  const topicIdRef = useRef<string | null>(null);
  const resTitleInputRef = useRef<HTMLInputElement>(null);
  const drawerRef = useRef<HTMLDivElement | null>(null);
  const prevFocusRef = useRef<HTMLElement | null>(null);

  const notesInputId = useId();
  const resTitleId = useId();
  const resUrlId = useId();
  const notesDraftRef = useRef(notesDraft);
  notesDraftRef.current = notesDraft;

  const flushNotes = useCallback(
    async (targetTopicId: string, value: string) => {
      if (!dirtyRef.current) return;
      dirtyRef.current = false;
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      setSaveState("Saving…");
      try {
        await api.updateTopicNotes(targetTopicId, value.trim() ? value : null);
        setSaveState("Saved");
        await onUpdated();
      } catch (err) {
        dirtyRef.current = true;
        setSaveState("Unsaved");
        onError(formatError(err));
      }
    },
    [onError, onUpdated],
  );

  useEffect(() => {
    let focusTimeoutId: number | null = null;
    if (!topic) {
      if (topicIdRef.current && dirtyRef.current) {
        void flushNotes(topicIdRef.current, notesDraftRef.current);
      }
      topicIdRef.current = null;
      return;
    }
    if (topicIdRef.current !== topic.id) {
      if (topicIdRef.current && dirtyRef.current) {
        void flushNotes(topicIdRef.current, notesDraftRef.current);
      }
      topicIdRef.current = topic.id;
      dirtyRef.current = false;
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      setNotesDraft(topic.notesMarkdown ?? "");
      setSaveState("Saved");
      setNotesTab(topic.notesMarkdown?.trim() && initialFocus === "notes" ? "preview" : "write");
      setResTitle("");
      setResUrl("");
      if (initialFocus === "resources") {
        focusTimeoutId = window.setTimeout(() => resTitleInputRef.current?.focus(), 40);
      }
    }
    return () => {
      if (focusTimeoutId !== null) {
        window.clearTimeout(focusTimeoutId);
      }
    };
  }, [topic, initialFocus, flushNotes]);

  useEffect(() => {
    return () => {
      if (topicIdRef.current && dirtyRef.current) {
        void api
          .updateTopicNotes(
            topicIdRef.current,
            notesDraftRef.current.trim() ? notesDraftRef.current : null,
          )
          .catch(() => {});
      }
    };
  }, []);

  const handleClose = useCallback(async () => {
    if (topic && dirtyRef.current) {
      await flushNotes(topic.id, notesDraft);
    }
    onClose();
  }, [flushNotes, notesDraft, onClose, topic]);

  const handleCloseRef = useRef(handleClose);
  useEffect(() => {
    handleCloseRef.current = handleClose;
  }, [handleClose]);

  const activeTopicId = topic?.id ?? null;

  useEffect(() => {
    if (!activeTopicId) {
      prevFocusRef.current?.focus();
      prevFocusRef.current = null;
      return;
    }
    prevFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const focusTimer = window.setTimeout(() => {
      if (initialFocus !== "resources") {
        const first = drawerRef.current?.querySelector<HTMLElement>(
          'button:not([disabled]), textarea:not([disabled]), input:not([disabled])',
        );
        first?.focus();
      }
    }, 0);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        void handleCloseRef.current();
        return;
      }
      if (e.key === "Tab" && drawerRef.current) {
        const focusables = Array.from(
          drawerRef.current.querySelectorAll<HTMLElement>(
            'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
          ),
        );
        if (focusables.length === 0) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.clearTimeout(focusTimer);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [activeTopicId, initialFocus]);

  if (!topic) return null;

  const handleNotesChange = (val: string) => {
    setNotesDraft(val);
    dirtyRef.current = true;
    setSaveState("Unsaved");
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
    }
    const id = topic.id;
    timerRef.current = window.setTimeout(() => {
      void flushNotes(id, val);
    }, 600);
  };

  const handleAddResource = async (e: FormEvent) => {
    e.preventDefault();
    const title = resTitle.trim();
    const url = resUrl.trim();
    if (!title || !url) return;
    const next: TopicResource[] = [...topic.resources, { title, url }];
    try {
      setBusyRes(true);
      await api.updateTopicResources(topic.id, next);
      setResTitle("");
      setResUrl("");
      await onUpdated();
    } catch (err) {
      onError(formatError(err));
    } finally {
      setBusyRes(false);
    }
  };

  const handleRemoveResource = async (idx: number) => {
    const next = topic.resources.filter((_, i) => i !== idx);
    try {
      setBusyRes(true);
      await api.updateTopicResources(topic.id, next);
      await onUpdated();
    } catch (err) {
      onError(formatError(err));
    } finally {
      setBusyRes(false);
    }
  };

  const handleOpenResource = (url: string) => {
    if (!/^https?:\/\//i.test(url.trim())) {
      onError("Only http:// and https:// links are allowed.");
      return;
    }
    if (isTauriRuntime()) {
      void api.openExternalUrl(url).catch((err) => onError(formatError(err)));
    } else {
      window.open(url, "_blank", "noopener,noreferrer");
    }
  };

  return (
    <div
      ref={drawerRef}
      className="sn-drawer-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={`Topic notes and resources for ${topic.title}`}
      onClick={(e) => {
        if (e.target === e.currentTarget) void handleClose();
      }}
    >
      <aside className="sn-drawer-panel">
        <header className="sn-drawer-header">
          <div className="min-w-0">
            <p className="font-mono text-[0.6875rem] uppercase tracking-[0.06em] text-[var(--muted)] truncate">
              {milestoneTitle}
            </p>
            <h2 className="text-[1.0625rem] font-semibold tracking-tight text-[var(--text-primary)] truncate">
              {topic.title}
            </h2>
          </div>
          <button
            type="button"
            className="sn-btn-quiet shrink-0"
            aria-label="Close topic drawer"
            title="Close (Esc)"
            onClick={() => void handleClose()}
          >
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              aria-hidden="true"
            >
              <line x1="6" y1="6" x2="18" y2="18" />
              <line x1="18" y1="6" x2="6" y2="18" />
            </svg>
          </button>
        </header>

        <div className="sn-drawer-body">
          {/* NOTES SECTION */}
          <section aria-label="Topic notes">
            <div className="flex items-center justify-between gap-2 mb-2">
              <div role="tablist" aria-label="Notes mode" className="sn-mode-bar border-b-0">
                <button
                  type="button"
                  role="tab"
                  aria-selected={notesTab === "write"}
                  className="sn-mode-tab"
                  onClick={() => setNotesTab("write")}
                >
                  Write
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={notesTab === "preview"}
                  className="sn-mode-tab"
                  onClick={() => {
                    if (dirtyRef.current) {
                      void flushNotes(topic.id, notesDraft);
                    }
                    setNotesTab("preview");
                  }}
                >
                  Preview
                </button>
              </div>
              <span className="font-mono text-[0.6875rem] text-[var(--muted)]">{saveState}</span>
            </div>

            {notesTab === "write" ? (
              <div>
                <label htmlFor={notesInputId} className="visually-hidden">
                  Topic Markdown notes
                </label>
                <textarea
                  autoComplete="off"
                  id={notesInputId}
                  className="sn-textarea font-mono text-[0.8125rem] min-h-[14rem]"
                  placeholder="Write Markdown notes... Supports headings, lists, `code`, [links](https://...), $inline$, and $$block$$ math."
                  value={notesDraft}
                  onChange={(e) => handleNotesChange(e.target.value)}
                  onBlur={() => void flushNotes(topic.id, notesDraft)}
                />
              </div>
            ) : (
              <div className="border border-[var(--border)] rounded-[var(--radius-md)] bg-[var(--surface)] p-3.5 min-h-[14rem]">
                {notesDraft.trim() ? (
                  <MarkdownMath content={notesDraft} />
                ) : (
                  <p className="text-[0.8125rem] text-[var(--muted)]">
                    No notes yet. Switch to Write to add Markdown or KaTeX math.
                  </p>
                )}
              </div>
            )}
          </section>

          {/* RESOURCES SECTION */}
          <section className="sn-settings-divider" aria-label="Topic resources">
            <h3 className="sn-settings-heading">
              Resources ({topic.resources.length})
            </h3>

            {topic.resources.length === 0 ? (
              <p className="text-[0.8125rem] text-[var(--muted)] mb-3">
                No links attached to this topic yet.
              </p>
            ) : (
              <ul className="divide-y divide-[var(--border-subtle)] mb-3">
                {topic.resources.map((res, idx) => (
                  <li
                    key={`${res.url}-${idx}`}
                    className="flex items-center justify-between gap-2 py-2 group"
                  >
                    <button
                      type="button"
                      className="min-w-0 flex-1 text-left cursor-pointer group/link"
                      title={res.url}
                      onClick={() => handleOpenResource(res.url)}
                    >
                      <span className="block text-[0.875rem] font-medium text-[var(--accent)] group-hover/link:underline truncate">
                        {res.title}
                      </span>
                      <span className="block font-mono text-[0.6875rem] text-[var(--muted)] truncate">
                        {res.url}
                      </span>
                    </button>
                    <button
                      type="button"
                      className="inline-flex items-center justify-center min-w-[28px] min-h-[28px] rounded-[var(--radius-sm)] text-[var(--muted)] hover:text-[var(--danger)] hover:bg-[var(--danger-soft)] cursor-pointer shrink-0"
                      disabled={busyRes}
                      aria-label={`Remove ${res.title}`}
                      title="Remove resource"
                      onClick={() => void handleRemoveResource(idx)}
                    >
                      <svg
                        width="12"
                        height="12"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.8"
                        strokeLinecap="round"
                        aria-hidden="true"
                      >
                        <line x1="6" y1="6" x2="18" y2="18" />
                        <line x1="18" y1="6" x2="6" y2="18" />
                      </svg>
                    </button>
                  </li>
                ))}
              </ul>
            )}

            <form onSubmit={(e) => void handleAddResource(e)} className="space-y-2.5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div>
                  <label htmlFor={resTitleId} className="visually-hidden">
                    Resource title
                  </label>
                  <input
                    autoComplete="off"
                    ref={resTitleInputRef}
                    id={resTitleId}
                    type="text"
                    className="sn-input"
                    placeholder="Title (e.g., Lecture notes)"
                    value={resTitle}
                    onChange={(e) => setResTitle(e.target.value)}
                    required
                  />
                </div>
                <div>
                  <label htmlFor={resUrlId} className="visually-hidden">
                    Resource URL
                  </label>
                  <input
                    autoComplete="off"
                    id={resUrlId}
                    type="url"
                    className="sn-input"
                    placeholder="https://..."
                    value={resUrl}
                    onChange={(e) => setResUrl(e.target.value)}
                    required
                  />
                </div>
              </div>
              <button
                type="submit"
                className="sn-btn"
                disabled={busyRes || !resTitle.trim() || !resUrl.trim()}
              >
                {busyRes ? "Saving…" : "Add link"}
              </button>
            </form>
          </section>
        </div>
      </aside>
    </div>
  );
}
