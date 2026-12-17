import type { ReactElement } from "react";

/**
 * Supported four-character status badge states for submission items.
 */
export type ItemStatusBadgeVariant = "pass" | "fail" | "pend" | "disq" | "flag";

interface ItemStatusBadgeProps {
  readonly status: ItemStatusBadgeVariant;
  readonly title?: string;
}

const ITEM_STATUS_CONFIG: Record<
  ItemStatusBadgeVariant,
  { label: string; colorClass: string }
> = {
  pass: { label: "PASS", colorClass: "badge-success" },
  fail: { label: "FAIL", colorClass: "badge-error" },
  pend: { label: "PEND", colorClass: "badge-ghost" },
  disq: { label: "DISQ", colorClass: "badge-error" },
  flag: { label: "FLAG", colorClass: "badge-warning" },
};

/**
 * Renders a fixed-width four-character submission status badge.
 *
 * @param props status variant and optional native tooltip
 * @returns uniform-width status badge element
 */
export function ItemStatusBadge({
  status,
  title,
}: ItemStatusBadgeProps): ReactElement {
  const config = ITEM_STATUS_CONFIG[status];
  return (
    <span
      className={`badge badge-xs ${config.colorClass} w-12 justify-center font-mono font-semibold text-[11px] tracking-wider uppercase`}
      title={title}
    >
      {config.label}
    </span>
  );
}

interface PresenceBadgeProps {
  readonly online: boolean;
}

/**
 * Renders a fixed-width four-character online or offline presence badge for room judges.
 *
 * @param props online status boolean
 * @returns presence badge element
 */
export function PresenceBadge({ online }: PresenceBadgeProps): ReactElement {
  return (
    <span
      className={`badge badge-xs ${
        online ? "badge-success" : "badge-ghost"
      } w-12 justify-center font-mono font-semibold text-[11px] tracking-wider uppercase`}
      title={online ? "Online" : "Offline"}
    >
      {online ? "ONLN" : "OFFL"}
    </span>
  );
}

interface RoleBadgeProps {
  readonly isHost: boolean;
  readonly size?: "xs" | "sm";
}

/**
 * Renders a uniform-width Host or Judge role badge across header and management tables.
 *
 * @param props host privilege flag and optional badge size
 * @returns role badge element
 */
export function RoleBadge({
  isHost,
  size = "xs",
}: RoleBadgeProps): ReactElement {
  const sizeClass = size === "sm" ? "badge-sm" : "badge-xs";
  return (
    <span
      className={`badge ${sizeClass} w-16 justify-center shrink-0 ${
        isHost ? "badge-secondary" : "badge-outline"
      }`}
    >
      {isHost ? "Host" : "Judge"}
    </span>
  );
}
