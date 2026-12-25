import { useEffect, type ReactNode } from "react";
import { useConfirmClick } from "../utils/useConfirmClick";

interface ConfirmButtonProps {
  label: string;
  /** Says what the second click does, e.g. "Discard 12m?". */
  confirmLabel: string;
  /** More about the second click, shown next to the button so that nothing else moves. */
  confirmDetail?: string;
  disabled?: boolean;
  /** A borderless button for use inside a row. */
  quiet?: boolean;
  /** Shows this icon in place of the text, which then appears on hover. */
  icon?: ReactNode;
  /** With an icon, the full name for screen readers when `label` does not say which item it is for. */
  iconName?: string;
  className?: string;
  /** Leave out to keep asking until the user clicks elsewhere. */
  disarmAfterMs?: number;
  onConfirm: () => void;
}

/** A button for a destructive action, which it runs on the second click. */
export function ConfirmButton({
  label,
  confirmLabel,
  confirmDetail,
  disabled = false,
  quiet = false,
  icon,
  iconName = label,
  className = "",
  disarmAfterMs,
  onConfirm,
}: ConfirmButtonProps) {
  const { armed, disarm, onClick, onKeyDown } = useConfirmClick(onConfirm, disarmAfterMs);
  const asking = armed && !disabled;

  useEffect(() => {
    if (disabled) disarm();
  }, [disabled, disarm]);

  const askingTip = [icon && confirmLabel, confirmDetail].filter(Boolean).join(" ");
  const tip = asking ? askingTip : icon ? label : "";

  return (
    <>
      <button
        type="button"
        className={`${quiet || icon ? "sn-btn-quiet sn-btn-quiet-danger" : "sn-btn sn-btn-danger"} ${
          icon ? "sn-icon-btn" : ""
        } ${asking ? "sn-btn-armed" : ""} ${className}`}
        disabled={disabled}
        aria-label={icon ? (asking ? confirmLabel : iconName) : undefined}
        data-tip={tip || undefined}
        data-tip-open={asking && Boolean(tip)}
        onClick={onClick}
        onBlur={disarm}
        onKeyDown={(e) => {
          if (e.key === "Escape") disarm();
          onKeyDown(e);
        }}
      >
        {icon ?? (asking ? confirmLabel : label)}
      </button>
      <span className="visually-hidden" role="status">
        {asking ? `Press again to confirm. ${confirmDetail ?? ""}` : ""}
      </span>
    </>
  );
}
