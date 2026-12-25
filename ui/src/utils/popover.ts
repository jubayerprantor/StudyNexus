import { useEffect, type RefObject } from "react";

const GAP_PX = 4;
const EDGE_PX = 8;

/** Shows a `popover` element under its button, or above it where there is no room. */
export function placePopover(box: HTMLElement, button: HTMLElement, align: "start" | "end") {
  // The top layer keeps scroll areas and other panels from cutting it off.
  if (!box.dataset.shown) {
    box.showPopover?.();
    box.dataset.shown = "true";
  }
  const at = button.getBoundingClientRect();
  const below = at.bottom + GAP_PX;
  const fitsBelow = below + box.offsetHeight <= window.innerHeight - EDGE_PX;
  const top = fitsBelow ? below : at.top - box.offsetHeight - GAP_PX;
  const left = align === "start" ? at.left : at.right - box.offsetWidth;
  const maxLeft = window.innerWidth - box.offsetWidth - EDGE_PX;
  box.style.top = `${Math.max(EDGE_PX, top)}px`;
  box.style.left = `${Math.max(EDGE_PX, Math.min(left, maxLeft))}px`;
}

/** Closes a popover on a click elsewhere, and when what it belongs to moves away. */
export function useClosePopover(
  isOpen: boolean,
  insideRefs: RefObject<HTMLElement | null>[],
  close: () => void,
) {
  useEffect(() => {
    if (!isOpen) return;
    const isInside = (e: Event) =>
      insideRefs.some((ref) => ref.current?.contains(e.target as Node));
    const closeOutside = (e: Event) => {
      if (!isInside(e)) close();
    };
    window.addEventListener("pointerdown", closeOutside);
    // Scrolling a long popover itself must not close it.
    window.addEventListener("scroll", closeOutside, true);
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("pointerdown", closeOutside);
      window.removeEventListener("scroll", closeOutside, true);
      window.removeEventListener("resize", close);
    };
  });
}
