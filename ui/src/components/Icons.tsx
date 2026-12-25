import type { SVGProps } from "react";

const BASE_SVG_PROPS: SVGProps<SVGSVGElement> = {
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.5,
  strokeLinecap: "round",
  strokeLinejoin: "round",
  "aria-hidden": true,
};

export function ContrastThemeIcon({ size = 15, className }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} className={className} {...BASE_SVG_PROPS}>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 3.5a8.5 8.5 0 0 1 0 17z" fill="currentColor" stroke="none" />
    </svg>
  );
}

export function FullscreenIcon({ size = 13 }: { size?: number }) {
  return (
    <svg width={size} height={size} {...BASE_SVG_PROPS} strokeWidth={1.8}>
      <path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5" />
    </svg>
  );
}

export function CloseIcon({ size = 12 }: { size?: number }) {
  return (
    <svg width={size} height={size} {...BASE_SVG_PROPS} strokeWidth={1.8}>
      <path d="M6 6l12 12M18 6L6 18" />
    </svg>
  );
}

export function SnowflakeFreezeIcon({
  size = 14,
  className,
  style,
}: {
  size?: number;
  className?: string;
  style?: React.CSSProperties;
}) {
  return (
    <svg width={size} height={size} className={className} style={style} {...BASE_SVG_PROPS}>
      <path d="M12 2v20M2 12h20M4.93 4.93l14.14 14.14M19.07 4.93L4.93 19.07" />
      <path d="M10 4l2 2 2-2M10 20l2-2 2 2M4 10l2 2-2 2M20 10l-2 2 2 2" />
    </svg>
  );
}

export function PinIcon({ filled = false }: { filled?: boolean }) {
  return (
    <svg width={16} height={16} {...BASE_SVG_PROPS} fill={filled ? "currentColor" : "none"}>
      <path d="M9 4h6l-1 6 3 3v2H7v-2l3-3-1-6z" />
      <path d="M12 15v5" />
    </svg>
  );
}

const lineIcon = (path: string) =>
  function LineIcon({ size = 16 }: { size?: number }) {
    return (
      <svg width={size} height={size} {...BASE_SVG_PROPS}>
        <path d={path} />
      </svg>
    );
  };

export const ExportIcon = lineIcon("M12 4v11M8 11l4 4 4-4M5 19h14");
export const ArchiveIcon = lineIcon("M4 5h16v4H4zM6 9v10h12V9M10 13h4");
export const RestoreIcon = lineIcon("M4 5v5h5M4.6 10a8 8 0 1 1-.3 4.5");
export const TrashIcon = lineIcon("M5 7h14M9 7V4h6v3M7 7l1 13h8l1-13M10.5 11v5M13.5 11v5");
export const EditIcon = lineIcon("M4 20l1-4L16 5l3 3L8 19zM13.5 7.5l3 3");
export const ArrowUpIcon = lineIcon("M12 19V5M6 11l6-6 6 6");
export const ArrowDownIcon = lineIcon("M12 5v14M6 13l6 6 6-6");
export const ChevronDownIcon = lineIcon("M6 9l6 6 6-6");

export function MoreIcon() {
  return (
    <svg width={16} height={16} {...BASE_SVG_PROPS} strokeWidth={3}>
      <path d="M5 12h.01M12 12h.01M19 12h.01" />
    </svg>
  );
}
