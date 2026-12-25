import { CURATED_SWATCHES } from "../types";

interface ColorSwatchesProps {
  value: string;
  onChange: (hex: string) => void;
}

/** The color choices for a roadmap, routine or calendar. */
export function ColorSwatches({ value, onChange }: ColorSwatchesProps) {
  return (
    <div className="flex flex-wrap gap-2" role="group" aria-label="Color">
      {CURATED_SWATCHES.map((swatch) => {
        const selected = value === swatch.hex;
        return (
          <button
            key={swatch.hex}
            type="button"
            className="sn-btn"
            aria-pressed={selected}
            style={{
              borderColor: selected ? "var(--ink)" : "var(--border)",
              backgroundColor: selected ? "var(--bg-active)" : "var(--bg)",
            }}
            onClick={() => onChange(swatch.hex)}
          >
            <span
              className="sn-swatch-dot"
              style={{ backgroundColor: swatch.hex }}
              aria-hidden="true"
            />
            <span>{swatch.name}</span>
          </button>
        );
      })}
    </div>
  );
}
