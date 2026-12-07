import type { CSSProperties } from "react";
import { MATERIAL_ICON_PATHS } from "./materialIconPaths";

interface MIconProps {
  name: string;
  size?: number;
  filled?: boolean;
  className?: string;
  style?: CSSProperties;
}

/** Offline-bundled Google Material Symbols Rounded inline SVG icon. */
export function MIcon({
  name,
  size = 18,
  filled = false,
  className = "",
  style,
}: MIconProps) {
  const entry = MATERIAL_ICON_PATHS[name] ?? MATERIAL_ICON_PATHS.circle;
  const d = filled ? entry.filled : entry.outline;

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 -960 960 960"
      width={size}
      height={size}
      fill="currentColor"
      aria-hidden="true"
      className={className ? `sf-icon ${className}` : "sf-icon"}
      style={style}
    >
      <path d={d} />
    </svg>
  );
}
