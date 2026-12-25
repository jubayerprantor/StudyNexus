interface SegmentedProps<T extends string> {
  /** What is being chosen, for screen readers. */
  label: string;
  options: readonly { id: T; label: string; tip?: string }[];
  value: T;
  onChange: (value: T) => void;
  /** For use inside a card header. */
  small?: boolean;
}

/** The one look for choosing between a few options that are all visible. */
export function Segmented<T extends string>({
  label,
  options,
  value,
  onChange,
  small = false,
}: SegmentedProps<T>) {
  return (
    <div className="sn-segmented" data-small={small} role="group" aria-label={label}>
      {options.map((option) => (
        <button
          key={option.id}
          type="button"
          aria-pressed={option.id === value}
          data-tip={option.tip}
          onClick={() => onChange(option.id)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}
