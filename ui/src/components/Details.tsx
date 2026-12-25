import type { ReactNode } from "react";

/** Explanations that stay out of the way until someone wants them. */
export function Details({ summary, children }: { summary: string; children: ReactNode }) {
  return (
    <details className="sn-details">
      <summary>{summary}</summary>
      <ul>{children}</ul>
    </details>
  );
}
