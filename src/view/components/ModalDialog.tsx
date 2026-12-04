import { useEffect, useRef } from "react";
import type { ReactElement, ReactNode } from "react";

interface ModalDialogProps {
  open: boolean;
  title: string;
  subtitle?: string;
  maxWidthClass?: string;
  dismissible?: boolean;
  onClose?: () => void;
  children: ReactNode;
}

/**
 * Shared accessible native modal dialog wrapper using DaisyUI styling.
 *
 * @param props open state, title, optional subtitle, and body content
 * @returns native dialog element
 */
export function ModalDialog({
  open,
  title,
  subtitle,
  maxWidthClass = "max-w-md",
  dismissible = true,
  onClose,
  children,
}: ModalDialogProps): ReactElement {
  const dialogRef = useRef<HTMLDialogElement | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog === null) {
      return;
    }
    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  return (
    <dialog
      ref={dialogRef}
      className="modal"
      onCancel={(event) => {
        if (!dismissible) {
          event.preventDefault();
          return;
        }
        onClose?.();
      }}
    >
      <div
        className={`modal-box bg-base-100 border border-base-300 ${maxWidthClass}`}
      >
        <div className="mb-3">
          <h3 className="text-base font-bold">{title}</h3>
          {subtitle !== undefined && subtitle.length > 0 && (
            <p className="text-xs text-base-content/75 mt-0.5 truncate">
              {subtitle}
            </p>
          )}
        </div>
        {children}
      </div>
      {dismissible && (
        <form method="dialog" className="modal-backdrop">
          <button
            type="button"
            aria-label="Close"
            onClick={() => {
              onClose?.();
            }}
          >
            close
          </button>
        </form>
      )}
    </dialog>
  );
}
