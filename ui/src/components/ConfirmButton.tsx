import { useEffect } from "react";
import { useConfirmClick } from "../utils/useConfirmClick";

interface ConfirmButtonProps {
  label: string;
  /** Says what the second click does, e.g. "Discard 12m?". */
  confirmLabel: string;
  disabled?: boolean;
  /** A borderless button for use inside a row. */
  quiet?: boolean;
  className?: string;
  /** Leave out to keep asking until the user clicks elsewhere. */
  disarmAfterMs?: number;
  onArmedChange?: (armed: boolean) => void;
  onConfirm: () => void;
}

/** A button for a destructive action, which it runs on the second click. */
export function ConfirmButton({
  label,
  confirmLabel,
  disabled = false,
  quiet = false,
  className = "",
  disarmAfterMs,
  onArmedChange,
  onConfirm,
}: ConfirmButtonProps) {
  const { armed, disarm, onClick, onKeyDown } = useConfirmClick(onConfirm, disarmAfterMs);

  useEffect(() => {
    if (disabled) disarm();
  }, [disabled, disarm]);

  useEffect(() => {
    onArmedChange?.(armed);
    return () => onArmedChange?.(false);
  }, [armed, onArmedChange]);

  return (
    <>
      <button
        type="button"
        className={`${quiet ? "sn-btn-quiet sn-btn-quiet-danger" : "sn-btn sn-btn-danger"} ${
          armed && !disabled ? "sn-btn-armed" : ""
        } ${className}`}
        disabled={disabled}
        onClick={onClick}
        onBlur={disarm}
        onKeyDown={(e) => {
          if (e.key === "Escape") disarm();
          onKeyDown(e);
        }}
      >
        {armed && !disabled ? confirmLabel : label}
      </button>
      <span className="visually-hidden" role="status">
        {armed ? "Press again to confirm." : ""}
      </span>
    </>
  );
}
