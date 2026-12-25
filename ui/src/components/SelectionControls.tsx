import type { ReactNode } from "react";

interface SelectionControlsProps {
  active: boolean;
  onActiveChange: (active: boolean) => void;
  count: number;
  /** Leave out where there is no list to select all of. */
  onToggleAll?: () => void;
  allSelected?: boolean;
  disabled?: boolean;
  /** The actions for the selected items. */
  children?: ReactNode;
}

/**
 * The Select button. While selecting, the count and the actions open beside it, on the same line,
 * so that nothing below moves. The button itself stays where it is and becomes "Done".
 */
export function SelectionControls({
  active,
  onActiveChange,
  count,
  onToggleAll,
  allSelected = false,
  disabled = false,
  children,
}: SelectionControlsProps) {
  return (
    <div className="flex flex-wrap items-center justify-end gap-2">
      {active && (
        <>
          <span role="status" className="px-1 text-xs tabular-nums text-[var(--muted)]">
            {count} selected
          </span>
          {onToggleAll && (
            <button type="button" className="sn-btn-quiet min-w-[4.75rem]" onClick={onToggleAll}>
              {allSelected ? "Clear all" : "Select all"}
            </button>
          )}
          {children}
        </>
      )}
      <button
        type="button"
        className="sn-btn min-w-[4.75rem]"
        disabled={disabled && !active}
        onClick={() => onActiveChange(!active)}
      >
        {active ? "Done" : "Select"}
      </button>
    </div>
  );
}
