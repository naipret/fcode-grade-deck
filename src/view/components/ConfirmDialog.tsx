import { useEffect, useRef } from "react";
import type { ReactElement, ReactNode } from "react";

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  destructive?: boolean;
  busy?: boolean;
  children?: ReactNode;
  onConfirm: () => void;
  onCancel: () => void;
}

/**
 * Renders a reusable confirmation modal dialog with optional destructive action styling.
 *
 * @param props dialog open state, copy, button labels, and action handlers
 * @returns accessible modal confirmation dialog
 */
export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel = "Confirm",
  cancelLabel = "Cancel",
  destructive = false,
  busy = false,
  children,
  onConfirm,
  onCancel,
}: ConfirmDialogProps): ReactElement {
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
        event.preventDefault();
        if (!busy) {
          onCancel();
        }
      }}
    >
      <div className="modal-box bg-base-100 border border-base-300 max-w-sm">
        <h3 className="text-base font-bold">{title}</h3>
        <p className="text-sm text-base-content/80 mt-2">{message}</p>
        {children}
        <div className="modal-action mt-5">
          <button
            type="button"
            className="btn btn-sm btn-outline"
            disabled={busy}
            onClick={onCancel}
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            className={`btn btn-sm ${destructive ? "btn-error" : "btn-primary"}`}
            disabled={busy}
            onClick={onConfirm}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
      <form
        method="dialog"
        className="modal-backdrop"
        onSubmit={(event) => {
          event.preventDefault();
          if (!busy) {
            onCancel();
          }
        }}
      >
        <button type="submit" aria-label="Close">
          close
        </button>
      </form>
    </dialog>
  );
}
