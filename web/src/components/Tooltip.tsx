import type { ReactNode } from "react";

interface TooltipProps {
  label: string;
  position?: "top" | "bottom";
  align?: "center" | "left" | "right";
  children: ReactNode;
}

export function Tooltip({
  label,
  position = "bottom",
  align = "center",
  children,
}: TooltipProps) {
  const posClass =
    position === "top"
      ? "bottom-full mb-2"
      : "top-full mt-2";

  const alignClass =
    align === "left"
      ? "left-0"
      : align === "right"
      ? "right-0"
      : "left-1/2 -translate-x-1/2";

  return (
    <span className="group/tip relative inline-flex">
      {children}
      <span
        role="tooltip"
        className={`pointer-events-none absolute z-50 w-max max-w-[220px] whitespace-nowrap rounded-md border border-[var(--border-strong)] bg-[var(--ink-primary)] px-2.5 py-1 text-[11px] font-medium text-[var(--bg-surface)] opacity-0 shadow-md transition-opacity duration-150 delay-150 group-hover/tip:opacity-100 ${posClass} ${alignClass}`}
      >
        {label}
      </span>
    </span>
  );
}
