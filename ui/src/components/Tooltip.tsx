import { useEffect, useLayoutEffect, useRef, useState } from "react";

const SHOW_DELAY_MS = 250;
/** Moving to the next icon this soon shows its label at once. */
const WARM_MS = 400;
const GAP_PX = 6;
const EDGE_PX = 8;

const findTarget = (node: EventTarget | null) =>
  node instanceof Element ? node.closest<HTMLElement>("[data-tip]") : null;

/**
 * Shows the `data-tip` text of any element on hover and on keyboard focus. Mounted once per window.
 * An element with `data-tip-open="true"` also shows it after a click, to say what a second click does.
 */
export function TooltipHost() {
  const [tip, setTip] = useState<{ target: HTMLElement; text: string } | null>(null);
  const boxRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let timer = 0;
    let current: HTMLElement | null = null;
    let hiddenAt = -Infinity;

    const show = (target: HTMLElement) => {
      window.clearTimeout(timer);
      current = target;
      const text = target.dataset.tip;
      if (text && target.isConnected) setTip({ target, text });
    };
    const hide = () => {
      window.clearTimeout(timer);
      if (current) hiddenAt = Date.now();
      current = null;
      setTip(null);
    };

    const onPointerOver = (e: PointerEvent) => {
      const target = findTarget(e.target);
      if (target && target === current) return;
      hide();
      if (!target || e.pointerType === "touch") return;
      const wait = Date.now() - hiddenAt < WARM_MS ? 0 : SHOW_DELAY_MS;
      timer = window.setTimeout(() => show(target), wait);
    };
    const onFocusIn = (e: FocusEvent) => {
      const target = findTarget(e.target);
      if (target?.matches(":focus-visible")) show(target);
    };
    const onClick = (e: MouseEvent) => {
      const target = findTarget(e.target);
      // Wait for the click to change the label.
      window.setTimeout(() => {
        if (target?.dataset.tipOpen === "true") show(target);
      });
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") hide();
    };

    // The label can change or its element can go away while it shows.
    const observer = new MutationObserver(() => {
      if (!current) return;
      if (current.isConnected && current.dataset.tip) show(current);
      else hide();
    });
    observer.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["data-tip"],
    });

    document.addEventListener("pointerover", onPointerOver);
    document.addEventListener("pointerdown", hide);
    document.documentElement.addEventListener("pointerleave", hide);
    document.addEventListener("focusin", onFocusIn);
    document.addEventListener("focusout", hide);
    document.addEventListener("input", hide);
    document.addEventListener("click", onClick);
    document.addEventListener("keydown", onKeyDown);
    window.addEventListener("scroll", hide, true);
    window.addEventListener("resize", hide);
    window.addEventListener("blur", hide);
    return () => {
      window.clearTimeout(timer);
      observer.disconnect();
      document.removeEventListener("pointerover", onPointerOver);
      document.removeEventListener("pointerdown", hide);
      document.documentElement.removeEventListener("pointerleave", hide);
      document.removeEventListener("focusin", onFocusIn);
      document.removeEventListener("focusout", hide);
      document.removeEventListener("input", hide);
      document.removeEventListener("click", onClick);
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("scroll", hide, true);
      window.removeEventListener("resize", hide);
      window.removeEventListener("blur", hide);
    };
  }, []);

  useLayoutEffect(() => {
    const box = boxRef.current;
    if (!box || !tip) return;
    const at = tip.target.getBoundingClientRect();
    const below = at.bottom + GAP_PX;
    const fitsBelow = below + box.offsetHeight <= window.innerHeight - EDGE_PX;
    const left = at.left + at.width / 2 - box.offsetWidth / 2;
    const maxLeft = document.documentElement.clientWidth - box.offsetWidth - EDGE_PX;
    box.style.top = `${fitsBelow ? below : Math.max(EDGE_PX, at.top - box.offsetHeight - GAP_PX)}px`;
    box.style.left = `${Math.max(EDGE_PX, Math.min(left, maxLeft))}px`;
  }, [tip]);

  // The element's own label already says this to screen readers.
  return tip ? (
    <div ref={boxRef} className="sn-tooltip" aria-hidden="true">
      {tip.text}
    </div>
  ) : null;
}
