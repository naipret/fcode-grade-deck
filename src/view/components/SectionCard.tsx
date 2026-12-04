import type { ReactElement, ReactNode } from "react";

interface SectionCardProps {
  title?: string;
  description?: string;
  actions?: ReactNode;
  className?: string;
  children: ReactNode;
}

/**
 * Shared bordered section container matching the application card hierarchy.
 *
 * @param props optional header title, description, action slot, and body content
 * @returns styled section card
 */
export function SectionCard({
  title,
  description,
  actions,
  className = "",
  children,
}: SectionCardProps): ReactElement {
  return (
    <section
      className={`bg-base-100 border border-base-300 rounded-xl p-4 sm:p-5 space-y-4 ${className}`}
    >
      {(title !== undefined || actions !== undefined) && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            {title !== undefined && (
              <h3 className="text-sm font-semibold truncate">{title}</h3>
            )}
            {description !== undefined && description.length > 0 && (
              <p className="text-xs text-base-content/75 mt-0.5">
                {description}
              </p>
            )}
          </div>
          {actions !== undefined && (
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {actions}
            </div>
          )}
        </div>
      )}
      {children}
    </section>
  );
}
