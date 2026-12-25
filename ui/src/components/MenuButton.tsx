import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { placePopover, useClosePopover } from "../utils/popover";
import { useConfirmClick } from "../utils/useConfirmClick";
import { IconButton } from "./IconButton";

export interface MenuItem {
  label: string;
  /** A second line that says what the item does. */
  detail?: string;
  disabled?: boolean;
  onSelect?: () => void;
  /** Asks on the item itself: the first click shows this, the second one runs it. */
  confirmLabel?: string;
  /** Keeps the menu open, for something that is often done several times in a row. */
  staysOpen?: boolean;
  /** Opens these in place of the menu. */
  items?: MenuItem[];
}

interface MenuButtonProps {
  items: MenuItem[];
  /** The text on the button, or the hint of the icon. */
  label: string;
  icon?: ReactNode;
  /** The full name for screen readers, when `label` does not say which item it is for. */
  name?: string;
  disabled?: boolean;
}

/** A button that opens a short list of actions over the page, so that nothing on it moves. */
export function MenuButton({ items, label, icon, name, disabled }: MenuButtonProps) {
  const [isOpen, setIsOpen] = useState(false);
  const rootRef = useRef<HTMLSpanElement | null>(null);
  const boxRef = useRef<HTMLDivElement | null>(null);
  const close = () => setIsOpen(false);
  useClosePopover(isOpen, [rootRef, boxRef], close);

  const button = {
    "aria-haspopup": "menu" as const,
    "aria-expanded": isOpen,
    disabled,
    onClick: () => setIsOpen((open) => !open),
  };

  return (
    <span ref={rootRef} className="inline-flex">
      {icon ? (
        <IconButton icon={icon} tip={label} label={name} {...button} />
      ) : (
        <button type="button" className="sn-btn" aria-label={name} {...button}>
          {label}
        </button>
      )}
      {isOpen &&
        // In the body, so that moving the row it belongs to does not hide it.
        createPortal(
          <Menu
            items={items}
            label={name ?? label}
            rootRef={rootRef}
            boxRef={boxRef}
            onClose={(returnFocus) => {
              close();
              if (returnFocus) rootRef.current?.querySelector("button")?.focus();
            }}
          />,
          document.body,
        )}
    </span>
  );
}

interface MenuProps {
  items: MenuItem[];
  label: string;
  rootRef: React.RefObject<HTMLSpanElement | null>;
  boxRef: React.RefObject<HTMLDivElement | null>;
  onClose: (returnFocus: boolean) => void;
}

function Menu({ items, label, rootRef, boxRef, onClose }: MenuProps) {
  const [openItem, setOpenItem] = useState<string | null>(null);
  const shown = items.find((item) => item.label === openItem)?.items ?? items;

  // After every change, because moving a row also moves its button.
  useLayoutEffect(() => {
    if (boxRef.current && rootRef.current) placePopover(boxRef.current, rootRef.current, "end");
  });

  useEffect(() => {
    boxRef.current
      ?.querySelector<HTMLElement>('[role="menuitem"]:not(:disabled)')
      ?.focus({ preventScroll: true });
  }, [boxRef, openItem]);

  const handleKey = (e: KeyboardEvent) => {
    if (e.key === "Tab") {
      onClose(true);
      return;
    }
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      if (openItem) setOpenItem(null);
      else onClose(true);
      return;
    }
    const all = [
      ...(boxRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]:not(:disabled)') ?? []),
    ];
    const at = all.indexOf(document.activeElement as HTMLElement);
    const target: Record<string, number> = {
      ArrowDown: at + 1,
      ArrowUp: at < 0 ? -1 : at - 1,
      Home: 0,
      End: -1,
    };
    if (!(e.key in target) || all.length === 0) return;
    e.preventDefault();
    all[(target[e.key] + all.length) % all.length].focus();
  };

  return (
    <div
      ref={boxRef}
      popover="manual"
      role="menu"
      aria-label={label}
      className="sn-menu"
      onKeyDown={handleKey}
    >
      {openItem && (
        <button
          type="button"
          role="menuitem"
          className="sn-menu-item sn-menu-back"
          onClick={() => setOpenItem(null)}
        >
          ← Back
        </button>
      )}
      {shown.map((item, i) => (
        <MenuEntry
          // Milestones can share a name.
          key={`${openItem ?? ""}:${i}`}
          item={item}
          onRun={() => {
            if (item.items) {
              setOpenItem(item.label);
              return;
            }
            if (!item.staysOpen) onClose(true);
            item.onSelect?.();
          }}
        />
      ))}
    </div>
  );
}

function MenuEntry({ item, onRun }: { item: MenuItem; onRun: () => void }) {
  const { armed, disarm, onClick, onKeyDown } = useConfirmClick(onRun);
  const asks = item.confirmLabel !== undefined;
  return (
    <button
      type="button"
      role="menuitem"
      className={`sn-menu-item ${asks ? "sn-menu-danger" : ""} ${armed ? "sn-btn-armed" : ""}`}
      disabled={item.disabled}
      onClick={asks ? onClick : onRun}
      onBlur={disarm}
      onKeyDown={asks ? onKeyDown : undefined}
    >
      <span>{armed ? item.confirmLabel : item.label}</span>
      {item.detail && <span className="sn-menu-detail">{item.detail}</span>}
    </button>
  );
}
