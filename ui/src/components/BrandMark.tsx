import React from "react";

interface BrandMarkProps {
  size?: number;
  className?: string;
}

export const BrandMark: React.FC<BrandMarkProps> = ({ size = 20, className }) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    viewBox="96 112 320 288"
    width={size}
    height={Math.round(size * 0.9)}
    className={className}
    role="img"
    aria-label="StudyNexus"
  >
    <path
      fill="currentColor"
      d="M 356 124 H 188 A 80 80 0 0 0 188 284 H 246 L 190 228 H 188 A 24 24 0 0 1 188 180 H 356 Z"
    />
    <path
      fill="var(--accent, #DF7443)"
      d="M 206 228 H 250 L 306 284 H 262 Z"
    />
    <path
      fill="currentColor"
      d="M 266 228 H 324 A 80 80 0 0 1 324 388 H 156 V 332 H 324 A 24 24 0 0 0 324 284 H 322 Z"
    />
  </svg>
);
