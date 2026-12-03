import type { ReactElement } from "react";

interface IconProps {
  className?: string;
}

/**
 * Renders the Home grid icon.
 *
 * @param props optional SVG class name
 * @returns SVG icon element
 */
export function HomeIcon({
  className = "w-4 h-4 shrink-0",
}: IconProps): ReactElement {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      aria-hidden="true"
      className={className}
    >
      <rect x="3" y="3" width="7" height="7" rx="1.5" />
      <rect x="14" y="3" width="7" height="7" rx="1.5" />
      <rect x="3" y="14" width="7" height="7" rx="1.5" />
      <rect x="14" y="14" width="7" height="7" rx="1.5" />
    </svg>
  );
}

/**
 * Renders the Host plus-circle icon.
 *
 * @param props optional SVG class name
 * @returns SVG icon element
 */
export function PlusCircleIcon({
  className = "w-4 h-4 shrink-0",
}: IconProps): ReactElement {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      aria-hidden="true"
      className={className}
    >
      <circle cx="12" cy="12" r="9" />
      <path d="M12 8v8M8 12h8" strokeLinecap="round" />
    </svg>
  );
}

/**
 * Renders the Dashboard list icon.
 *
 * @param props optional SVG class name
 * @returns SVG icon element
 */
export function ListIcon({
  className = "w-4 h-4 shrink-0",
}: IconProps): ReactElement {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      aria-hidden="true"
      className={className}
    >
      <path d="M4 6h16M4 12h16M4 18h10" strokeLinecap="round" />
    </svg>
  );
}

/**
 * Renders the Grade check-square icon.
 *
 * @param props optional SVG class name
 * @returns SVG icon element
 */
export function CheckSquareIcon({
  className = "w-4 h-4 shrink-0",
}: IconProps): ReactElement {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      aria-hidden="true"
      className={className}
    >
      <path d="M9 11l3 3L22 4" strokeLinecap="round" strokeLinejoin="round" />
      <path
        d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"
        strokeLinecap="round"
      />
    </svg>
  );
}

/**
 * Renders the Diff comparison icon.
 *
 * @param props optional SVG class name
 * @returns SVG icon element
 */
export function DiffIcon({
  className = "w-4 h-4 shrink-0",
}: IconProps): ReactElement {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      aria-hidden="true"
      className={className}
    >
      <path
        d="M16 3h5v5M8 3H3v5M16 21h5v-5M8 21H3v-5M12 8v8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/**
 * Renders the sidebar collapse chevron icon.
 *
 * @param props optional SVG class name
 * @returns SVG icon element
 */
export function ChevronLeftIcon({
  className = "w-4 h-4 shrink-0",
}: IconProps): ReactElement {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      aria-hidden="true"
      className={className}
    >
      <path d="M15 18l-6-6 6-6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/**
 * Renders the Sun icon for light mode toggle.
 *
 * @param props optional SVG class name
 * @returns SVG icon element
 */
export function SunIcon({
  className = "w-4 h-4 shrink-0",
}: IconProps): ReactElement {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      aria-hidden="true"
      className={className}
    >
      <circle cx="12" cy="12" r="4" />
      <path
        d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41"
        strokeLinecap="round"
      />
    </svg>
  );
}

/**
 * Renders the Moon icon for dark mode toggle.
 *
 * @param props optional SVG class name
 * @returns SVG icon element
 */
export function MoonIcon({
  className = "w-4 h-4 shrink-0",
}: IconProps): ReactElement {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      aria-hidden="true"
      className={className}
    >
      <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
    </svg>
  );
}

/**
 * Renders the mobile drawer menu icon.
 *
 * @param props optional SVG class name
 * @returns SVG icon element
 */
export function MenuIcon({
  className = "w-4 h-4 shrink-0",
}: IconProps): ReactElement {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      aria-hidden="true"
      className={className}
    >
      <path d="M4 7h16M4 12h16M4 17h16" strokeLinecap="round" />
    </svg>
  );
}
