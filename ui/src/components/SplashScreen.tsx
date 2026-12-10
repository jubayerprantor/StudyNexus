import React, { useEffect, useState } from "react";
import "./splash.css";

interface SplashScreenProps {
  /** Called once the fade-out completes so App.tsx can unmount the overlay. */
  onComplete?: () => void;
  /** Total visible time in ms before fade-out starts (default: 500ms). */
  holdMs?: number;
}

export const SplashScreen: React.FC<SplashScreenProps> = ({
  onComplete,
  holdMs = 500,
}) => {
  const [exiting, setExiting] = useState(false);

  useEffect(() => {
    const prefersReduced =
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    const fadeDelay = prefersReduced ? 180 : holdMs;
    const unmountDelay = prefersReduced ? 320 : holdMs + 340;

    const fadeTimer = window.setTimeout(() => setExiting(true), fadeDelay);
    const doneTimer = window.setTimeout(() => onComplete?.(), unmountDelay);

    return () => {
      window.clearTimeout(fadeTimer);
      window.clearTimeout(doneTimer);
    };
  }, [holdMs, onComplete]);

  return (
    <div
      className={`sn-splash${exiting ? " sn-splash--exit" : ""}`}
      role="status"
      aria-label="Loading StudyNexus"
    >
      <div className="sn-splash__lockup">
        <svg
          className="sn-splash__mark"
          xmlns="http://www.w3.org/2000/svg"
          viewBox="96 112 320 288"
          width="72"
          height="65"
          aria-hidden="true"
        >
          <path className="sn-splash__upper" d="M 356 124 H 188 A 80 80 0 0 0 188 284 H 246 L 190 228 H 188 A 24 24 0 0 1 188 180 H 356 Z" />
          <path className="sn-splash__bridge" d="M 206 228 H 250 L 306 284 H 262 Z" />
          <path className="sn-splash__lower" d="M 266 228 H 324 A 80 80 0 0 1 324 388 H 156 V 332 H 324 A 24 24 0 0 0 324 284 H 322 Z" />
        </svg>
        <div className="sn-splash__wordmark">StudyNexus</div>
      </div>
    </div>
  );
};
