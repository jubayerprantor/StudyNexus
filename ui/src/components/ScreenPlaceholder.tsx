interface ScreenPlaceholderProps {
  title: string;
  subtitle: string;
  stepHint: string;
  selectedRoadmapId?: string | null;
  onBackToToday: () => void;
}

export function ScreenPlaceholder({
  title,
  subtitle,
  stepHint,
  selectedRoadmapId,
  onBackToToday,
}: ScreenPlaceholderProps) {
  return (
    <section aria-labelledby="placeholder-title">
      <header className="mb-7 flex items-baseline justify-between border-b border-[var(--border)] pb-5">
        <h1 id="placeholder-title" className="text-[1.375rem] font-semibold tracking-tight">
          {title}
        </h1>
        <span className="section-lbl">{stepHint}</span>
      </header>

      <div className="sn-empty-block max-w-xl">
        <h2 className="mb-2 text-base font-semibold">{title} screen is next</h2>
        <p className="mb-4 text-sm text-[var(--muted)]">{subtitle}</p>
        {selectedRoadmapId && (
          <p className="mb-4 text-xs text-[var(--muted)] tabular">
            Selected roadmap ID: {selectedRoadmapId}
          </p>
        )}
        <button type="button" className="sn-btn" onClick={onBackToToday}>
          Back to Today
        </button>
      </div>
    </section>
  );
}
