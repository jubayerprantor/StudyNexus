import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import type { RoadmapSummary } from "../types";
import { describeDeletion, type RoadmapActions } from "../utils/roadmapActions";
import { useConfirmClick } from "../utils/useConfirmClick";

interface RoadmapMenuProps {
  roadmap: RoadmapSummary;
  actions: RoadmapActions;
  /** The list has its own pin button, so only the roadmap page shows it here. */
  showPin?: boolean;
  /** Runs after the roadmap was archived or deleted. */
  onGone?: () => void;
}

/** Room for the menu with the delete message open. Less than this below opens it upwards. */
const MENU_ROOM_PX = 230;

/** The "⋯" button and menu, the same for the roadmap list and the roadmap page. */
export function RoadmapMenu({ roadmap, actions, showPin = false, onGone }: RoadmapMenuProps) {
  const [position, setPosition] = useState<CSSProperties | null>(null);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const isOpen = position !== null;

  const close = (returnFocus = true) => {
    setPosition(null);
    confirmDelete.disarm();
    if (returnFocus) buttonRef.current?.focus();
  };
  const run = (action: () => Promise<void>) => {
    close();
    void action();
  };
  const confirmDelete = useConfirmClick(() =>
    run(() => actions.remove([roadmap], onGone)),
  );
  const closeRef = useRef(close);
  closeRef.current = close;

  useEffect(() => {
    if (!isOpen) return;
    menuRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    const isInside = (target: EventTarget | null) =>
      target instanceof Node &&
      Boolean(menuRef.current?.contains(target) || buttonRef.current?.contains(target));
    const onPointerDown = (e: PointerEvent) => {
      if (!isInside(e.target)) closeRef.current(false);
    };
    // The menu does not move with the list, so close it when the list moves.
    const onMove = () => closeRef.current(false);
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("scroll", onMove, true);
    window.addEventListener("resize", onMove);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("scroll", onMove, true);
      window.removeEventListener("resize", onMove);
    };
  }, [isOpen]);

  const open = () => {
    const box = buttonRef.current?.getBoundingClientRect();
    if (!box) return;
    const right = window.innerWidth - box.right;
    setPosition(
      window.innerHeight - box.bottom < MENU_ROOM_PX && box.top > window.innerHeight - box.bottom
        ? { right, bottom: window.innerHeight - box.top + 4 }
        : { right, top: box.bottom + 4 },
    );
  };

  const handleKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape" || e.key === "Tab") {
      e.preventDefault();
      close();
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const items = [...(menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];
      const index = items.indexOf(document.activeElement as HTMLElement);
      const next = index + (e.key === "ArrowDown" ? 1 : -1);
      items[(next + items.length) % items.length]?.focus();
    }
  };

  const isArchived = Boolean(roadmap.archivedAt);

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        className="sn-btn-quiet"
        aria-haspopup="menu"
        aria-expanded={isOpen}
        aria-label={`More actions for ${roadmap.name}`}
        title="More actions"
        onClick={() => (isOpen ? close() : open())}
      >
        <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <circle cx="5" cy="12" r="1.75" />
          <circle cx="12" cy="12" r="1.75" />
          <circle cx="19" cy="12" r="1.75" />
        </svg>
      </button>
      {position &&
        createPortal(
          <div
            ref={menuRef}
            role="menu"
            aria-label={`Actions for ${roadmap.name}`}
            className="sn-menu"
            style={position}
            onKeyDown={handleKeyDown}
          >
            {showPin && !isArchived && (
              <button
                type="button"
                role="menuitem"
                className="sn-menu-item"
                onClick={() => run(() => actions.togglePin(roadmap))}
              >
                {roadmap.isPinned ? "Unpin from sidebar" : "Pin to sidebar"}
              </button>
            )}
            <button
              type="button"
              role="menuitem"
              className="sn-menu-item"
              onClick={() => run(() => actions.exportMarkdown(roadmap))}
            >
              Export as Markdown
            </button>
            {!isArchived ? (
              <button
                type="button"
                role="menuitem"
                className="sn-menu-item"
                onClick={() => run(() => actions.archive([roadmap], onGone))}
              >
                Archive
              </button>
            ) : (
              <>
                <button
                  type="button"
                  role="menuitem"
                  className="sn-menu-item sn-menu-item-danger"
                  data-armed={confirmDelete.armed}
                  onClick={confirmDelete.onClick}
                  onKeyDown={confirmDelete.onKeyDown}
                >
                  {confirmDelete.armed ? "Confirm delete" : "Delete permanently"}
                </button>
                <p role="status" className="sn-menu-note">
                  {confirmDelete.armed ? describeDeletion([roadmap]) : ""}
                </p>
              </>
            )}
          </div>,
          document.body,
        )}
    </>
  );
}
