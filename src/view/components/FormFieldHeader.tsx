import type { ReactElement } from "react";
import { CharacterCount } from "./CharacterCount";
import { HelpTooltip } from "./HelpTooltip";

/**
 * Props for the standardized full-width form field header.
 */
export interface FormFieldHeaderProps {
  readonly htmlFor?: string;
  readonly label: string;
  readonly required?: boolean;
  readonly helpText?: string;
  readonly count?: { readonly current: number; readonly max: number };
  readonly className?: string;
}

/**
 * Renders a full-width form field header with left-aligned label, required marker, help tooltip, and flush-right character counter.
 *
 * @param props field association, label text, required indicator, optional help tooltip, and optional character count
 * @returns full-width form field header element
 */
export function FormFieldHeader({
  htmlFor,
  label,
  required = false,
  helpText,
  count,
  className = "",
}: FormFieldHeaderProps): ReactElement {
  return (
    <div
      className={`flex w-full items-center justify-between gap-2 pb-1 ${className}`.trim()}
    >
      <div className="min-w-0 flex items-center gap-1">
        {htmlFor !== undefined ? (
          <label
            htmlFor={htmlFor}
            className="text-xs font-medium text-base-content/85 truncate"
          >
            {label}
            {required && (
              <span className="text-error ml-0.5" aria-hidden="true">
                *
              </span>
            )}
          </label>
        ) : (
          <span className="text-xs font-medium text-base-content/85 truncate">
            {label}
            {required && (
              <span className="text-error ml-0.5" aria-hidden="true">
                *
              </span>
            )}
          </span>
        )}
        {helpText !== undefined && <HelpTooltip text={helpText} />}
      </div>
      {count !== undefined && (
        <CharacterCount
          current={count.current}
          max={count.max}
          className="shrink-0 ml-auto"
        />
      )}
    </div>
  );
}
