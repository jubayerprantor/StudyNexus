interface CheckButtonProps {
  /** What the box ticks off. */
  title: string;
  checked: boolean;
  onToggle: (checked: boolean) => void;
  className?: string;
}

/** The checkbox of a task, routine or topic. */
export function CheckButton({
  title,
  checked,
  onToggle,
  className = "sn-chk-btn",
}: CheckButtonProps) {
  return (
    <button
      type="button"
      role="checkbox"
      className={className}
      aria-label={`Mark ${title} ${checked ? "not done" : "done"}`}
      aria-checked={checked}
      onClick={() => onToggle(!checked)}
    >
      <span className="sn-chk-box" />
    </button>
  );
}
