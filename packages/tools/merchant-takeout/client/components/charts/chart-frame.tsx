"use client";

import type { ReactNode } from "react";

interface ChartFrameProps {
  title: string;
  description: string;
  ariaLabel: string;
  empty?: boolean;
  emptyText?: string;
  legend?: ReactNode;
  details?: ReactNode;
  children?: ReactNode;
}

export default function ChartFrame({
  title,
  description,
  ariaLabel,
  empty,
  emptyText,
  legend,
  details,
  children,
}: ChartFrameProps) {
  return (
    <div className="brutal bg-card p-3">
      <div className="text-sm font-bold text-foreground mb-0.5">{title}</div>
      <div className="text-[11px] text-muted-foreground mb-2">{description}</div>

      {empty ? (
        <div className="text-xs text-muted-foreground py-6 text-center">
          {emptyText || "数据不足，暂无法绘图"}
        </div>
      ) : (
        <div role="img" aria-label={ariaLabel}>
          {children}
        </div>
      )}

      {legend}

      {details && <div className="mt-2">{details}</div>}
    </div>
  );
}
