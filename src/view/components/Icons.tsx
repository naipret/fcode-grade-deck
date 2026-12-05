import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ChevronLeft,
  Eye,
  EyeOff,
  GitCompare,
  HelpCircle,
  LayoutDashboard,
  LayoutGrid,
  Menu,
  Moon,
  PlusCircle,
  SlidersHorizontal,
  Sun,
} from "lucide-react";
import type { ReactElement } from "react";

interface IconProps {
  className?: string;
}

/**
 * Renders the Home grid icon.
 *
 * @param props optional SVG class name
 * @returns icon element
 */
export function HomeIcon({
  className = "w-4 h-4 shrink-0",
}: IconProps): ReactElement {
  return <LayoutGrid aria-hidden="true" className={className} />;
}

/**
 * Renders the Create room plus-circle icon.
 *
 * @param props optional SVG class name
 * @returns icon element
 */
export function PlusCircleIcon({
  className = "w-4 h-4 shrink-0",
}: IconProps): ReactElement {
  return <PlusCircle aria-hidden="true" className={className} />;
}

/**
 * Renders the Dashboard icon.
 *
 * @param props optional SVG class name
 * @returns icon element
 */
export function ListIcon({
  className = "w-4 h-4 shrink-0",
}: IconProps): ReactElement {
  return <LayoutDashboard aria-hidden="true" className={className} />;
}

/**
 * Renders the Diff comparison icon.
 *
 * @param props optional SVG class name
 * @returns icon element
 */
export function DiffIcon({
  className = "w-4 h-4 shrink-0",
}: IconProps): ReactElement {
  return <GitCompare aria-hidden="true" className={className} />;
}

/**
 * Renders the Manage host settings icon.
 *
 * @param props optional SVG class name
 * @returns icon element
 */
export function ManageIcon({
  className = "w-4 h-4 shrink-0",
}: IconProps): ReactElement {
  return <SlidersHorizontal aria-hidden="true" className={className} />;
}

/**
 * Renders the sidebar collapse chevron icon.
 *
 * @param props optional SVG class name
 * @returns icon element
 */
export function ChevronLeftIcon({
  className = "w-4 h-4 shrink-0",
}: IconProps): ReactElement {
  return <ChevronLeft aria-hidden="true" className={className} />;
}

/**
 * Renders the Sun icon for light mode toggle.
 *
 * @param props optional SVG class name
 * @returns icon element
 */
export function SunIcon({
  className = "w-4 h-4 shrink-0",
}: IconProps): ReactElement {
  return <Sun aria-hidden="true" className={className} />;
}

/**
 * Renders the Moon icon for dark mode toggle.
 *
 * @param props optional SVG class name
 * @returns icon element
 */
export function MoonIcon({
  className = "w-4 h-4 shrink-0",
}: IconProps): ReactElement {
  return <Moon aria-hidden="true" className={className} />;
}

/**
 * Renders the mobile drawer menu icon.
 *
 * @param props optional SVG class name
 * @returns icon element
 */
export function MenuIcon({
  className = "w-4 h-4 shrink-0",
}: IconProps): ReactElement {
  return <Menu aria-hidden="true" className={className} />;
}

/**
 * Renders the eye icon to show password text.
 *
 * @param props optional SVG class name
 * @returns icon element
 */
export function EyeIcon({
  className = "w-4 h-4 shrink-0",
}: IconProps): ReactElement {
  return <Eye aria-hidden="true" className={className} />;
}

/**
 * Renders the eye-off icon to hide password text.
 *
 * @param props optional SVG class name
 * @returns icon element
 */
export function EyeOffIcon({
  className = "w-4 h-4 shrink-0",
}: IconProps): ReactElement {
  return <EyeOff aria-hidden="true" className={className} />;
}

/**
 * Renders the unsorted column indicator icon.
 *
 * @param props optional SVG class name
 * @returns icon element
 */
export function ArrowUpDownIcon({
  className = "w-3.5 h-3.5 shrink-0",
}: IconProps): ReactElement {
  return <ArrowUpDown aria-hidden="true" className={className} />;
}

/**
 * Renders the ascending sort indicator icon.
 *
 * @param props optional SVG class name
 * @returns icon element
 */
export function ArrowUpIcon({
  className = "w-3.5 h-3.5 shrink-0",
}: IconProps): ReactElement {
  return <ArrowUp aria-hidden="true" className={className} />;
}

/**
 * Renders the descending sort indicator icon.
 *
 * @param props optional SVG class name
 * @returns icon element
 */
export function ArrowDownIcon({
  className = "w-3.5 h-3.5 shrink-0",
}: IconProps): ReactElement {
  return <ArrowDown aria-hidden="true" className={className} />;
}

/**
 * Renders the help circle icon for field tooltips.
 *
 * @param props optional SVG class name
 * @returns icon element
 */
export function HelpCircleIcon({
  className = "w-3.5 h-3.5 shrink-0",
}: IconProps): ReactElement {
  return <HelpCircle aria-hidden="true" className={className} />;
}
