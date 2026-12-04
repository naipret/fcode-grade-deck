import type { ReactElement, ReactNode } from "react";

interface StatCardProps {
  label: string;
  value: string;
  sublabel?: string;
  accentClass?: string;
  onClick?: () => void;
  footer?: ReactNode;
}

/**
 * Shared KPI summary card for dashboard and management metrics.
 *
 * @param props metric label, formatted value, optional sublabel, and optional click handler
 * @returns metric summary card
 */
export function StatCard({
  label,
  value,
  sublabel,
  accentClass = "",
  onClick,
  footer,
}: StatCardProps): ReactElement {
  const content = (
    <>
      <div className="text-xs font-medium opacity-70">{label}</div>
      <div className={`text-2xl font-bold tabular-nums ${accentClass}`}>
        {value}
      </div>
      {sublabel !== undefined && (
        <div className="text-xs opacity-70">{sublabel}</div>
      )}
      {footer}
    </>
  );

  if (onClick !== undefined) {
    return (
      <button
        type="button"
        onClick={onClick}
        className="bg-base-100 border border-base-300 rounded-xl p-4 space-y-1 text-left hover:bg-base-200 transition-colors"
      >
        {content}
      </button>
    );
  }

  return (
    <div className="bg-base-100 border border-base-300 rounded-xl p-4 space-y-1.5">
      {content}
    </div>
  );
}
