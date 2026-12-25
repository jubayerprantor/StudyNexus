import type { ButtonHTMLAttributes, ReactNode } from "react";

interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  icon: ReactNode;
  /** What the button does, shown on hover and on keyboard focus. */
  tip: string;
  /** The full name for screen readers, when `tip` does not say which item it is for. */
  label?: string;
}

/** A button with only an icon, which always says what it is. */
export function IconButton({ icon, tip, label = tip, className = "", ...rest }: IconButtonProps) {
  return (
    <button
      type="button"
      {...rest}
      className={`sn-btn-quiet sn-icon-btn ${className}`}
      aria-label={label}
      data-tip={tip}
    >
      {icon}
    </button>
  );
}
