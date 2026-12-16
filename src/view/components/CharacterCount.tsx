import type { ReactElement } from "react";

interface CharacterCountProps {
  readonly current: number;
  readonly max: number;
  readonly className?: string;
}

/**
 * Renders a minimalist numeric character counter that highlights in red when exceeding the limit.
 *
 * @param props current character count, maximum allowed length, and optional CSS classes
 * @returns inline numeric counter element
 */
export function CharacterCount({
  current,
  max,
  className = "",
}: CharacterCountProps): ReactElement {
  const overLimit = current > max;
  return (
    <span
      className={`text-[11px] font-mono tabular-nums ${
        overLimit ? "text-error font-semibold" : "opacity-60"
      } ${className}`.trim()}
    >
      {current} / {max}
    </span>
  );
}
