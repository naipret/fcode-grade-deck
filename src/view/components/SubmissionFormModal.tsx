import {
  useRef,
  useState,
  type ReactElement,
  type SyntheticEvent,
} from "react";
import {
  MAX_EXTERNAL_URL_LENGTH,
  MAX_ITEM_EMAIL_LENGTH,
  MAX_ITEM_ID_LENGTH,
  MAX_ITEM_NAME_LENGTH,
  MAX_ITEM_TAG_LENGTH,
} from "../../config/AppLimits";
import { FormFieldHeader } from "./FormFieldHeader";
import { ModalDialog } from "./ModalDialog";

/**
 * Editable text values for a submission form modal.
 */
export interface SubmissionFormValues {
  readonly id: string;
  readonly name: string;
  readonly email: string;
  readonly tag: string;
  readonly externalUrl: string;
  readonly existingFileName?: string;
}

/**
 * Validated payload emitted when submitting a submission form modal.
 */
export interface SubmissionFormSubmitPayload {
  readonly id: string;
  readonly name: string;
  readonly email: string;
  readonly tag: string;
  readonly externalUrl: string;
  readonly file: File | null;
}

interface SubmissionFormModalProps {
  readonly open: boolean;
  readonly mode: "add" | "edit";
  readonly title: string;
  readonly idPrefix: string;
  readonly initialValues: SubmissionFormValues;
  readonly showIdField?: boolean;
  readonly lockedWarning?: string;
  readonly isBusy?: boolean;
  readonly externalError?: string | null;
  readonly onClose: () => void;
  readonly onSubmit: (
    payload: SubmissionFormSubmitPayload,
  ) => void | Promise<void>;
}

/**
 * Renders a shared Add or Edit Submission modal with optional file attachment picker.
 *
 * @param props modal visibility, mode, field defaults, validation warnings, and submit callback
 * @returns submission modal dialog component
 */
export function SubmissionFormModal({
  open,
  mode,
  title,
  idPrefix,
  initialValues,
  showIdField = mode === "add",
  lockedWarning,
  isBusy = false,
  externalError = null,
  onClose,
  onSubmit,
}: SubmissionFormModalProps): ReactElement {
  const [values, setValues] = useState<SubmissionFormValues>(initialValues);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);
  const [wasOpen, setWasOpen] = useState<boolean>(open);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setValues(initialValues);
      setSelectedFile(null);
      setLocalError(null);
    }
  }

  const hasLengthError =
    (showIdField && values.id.length > MAX_ITEM_ID_LENGTH) ||
    values.name.length > MAX_ITEM_NAME_LENGTH ||
    values.email.length > MAX_ITEM_EMAIL_LENGTH ||
    values.tag.length > MAX_ITEM_TAG_LENGTH ||
    values.externalUrl.length > MAX_EXTERNAL_URL_LENGTH;

  const displayError = externalError ?? localError;
  const activeFileName =
    selectedFile?.name ?? values.existingFileName ?? undefined;

  const handleSubmit = (event: SyntheticEvent<HTMLFormElement>): void => {
    event.preventDefault();
    setLocalError(null);

    const trimmedId = values.id.trim();
    const trimmedName = values.name.trim();
    if (showIdField && trimmedId.length === 0) {
      setLocalError("Submission ID is required.");
      return;
    }
    if (trimmedName.length === 0) {
      setLocalError("Submission Name is required.");
      return;
    }

    void onSubmit({
      id: trimmedId,
      name: trimmedName,
      email: values.email.trim(),
      tag: values.tag.trim(),
      externalUrl: values.externalUrl.trim(),
      file: selectedFile,
    });
  };

  return (
    <ModalDialog
      open={open}
      title={title}
      onClose={() => {
        if (!isBusy) {
          onClose();
        }
      }}
    >
      {open && (
        <form onSubmit={handleSubmit} className="space-y-3">
          {lockedWarning !== undefined && (
            <div role="status" className="alert alert-warning text-xs">
              <span>{lockedWarning}</span>
            </div>
          )}
          {displayError !== null && (
            <div role="alert" className="alert alert-error text-xs">
              <span>{displayError}</span>
            </div>
          )}
          {showIdField ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="form-control">
                <FormFieldHeader
                  htmlFor={`${idPrefix}-id`}
                  label="ID"
                  required
                  count={{
                    current: values.id.length,
                    max: MAX_ITEM_ID_LENGTH,
                  }}
                />
                <input
                  id={`${idPrefix}-id`}
                  type="text"
                  className={`input input-bordered input-sm w-full ${
                    values.id.length > MAX_ITEM_ID_LENGTH ? "input-error" : ""
                  }`}
                  value={values.id}
                  onChange={(event) => {
                    setValues((prev) => ({ ...prev, id: event.target.value }));
                  }}
                  required
                />
              </div>
              <div className="form-control">
                <FormFieldHeader
                  htmlFor={`${idPrefix}-name`}
                  label="Name"
                  required
                  count={{
                    current: values.name.length,
                    max: MAX_ITEM_NAME_LENGTH,
                  }}
                />
                <input
                  id={`${idPrefix}-name`}
                  type="text"
                  className={`input input-bordered input-sm w-full ${
                    values.name.length > MAX_ITEM_NAME_LENGTH
                      ? "input-error"
                      : ""
                  }`}
                  value={values.name}
                  onChange={(event) => {
                    setValues((prev) => ({
                      ...prev,
                      name: event.target.value,
                    }));
                  }}
                  required
                />
              </div>
            </div>
          ) : (
            <div className="form-control">
              <FormFieldHeader
                htmlFor={`${idPrefix}-name`}
                label="Name"
                required
                count={{
                  current: values.name.length,
                  max: MAX_ITEM_NAME_LENGTH,
                }}
              />
              <input
                id={`${idPrefix}-name`}
                type="text"
                className={`input input-bordered input-sm w-full ${
                  values.name.length > MAX_ITEM_NAME_LENGTH ? "input-error" : ""
                }`}
                value={values.name}
                onChange={(event) => {
                  setValues((prev) => ({ ...prev, name: event.target.value }));
                }}
                required
              />
            </div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="form-control">
              <FormFieldHeader
                htmlFor={`${idPrefix}-email`}
                label="Email"
                count={{
                  current: values.email.length,
                  max: MAX_ITEM_EMAIL_LENGTH,
                }}
              />
              <input
                id={`${idPrefix}-email`}
                type="email"
                className={`input input-bordered input-sm w-full ${
                  values.email.length > MAX_ITEM_EMAIL_LENGTH
                    ? "input-error"
                    : ""
                }`}
                value={values.email}
                onChange={(event) => {
                  setValues((prev) => ({ ...prev, email: event.target.value }));
                }}
              />
            </div>
            <div className="form-control">
              <FormFieldHeader
                htmlFor={`${idPrefix}-tag`}
                label="Tag"
                count={{
                  current: values.tag.length,
                  max: MAX_ITEM_TAG_LENGTH,
                }}
              />
              <input
                id={`${idPrefix}-tag`}
                type="text"
                className={`input input-bordered input-sm w-full ${
                  values.tag.length > MAX_ITEM_TAG_LENGTH ? "input-error" : ""
                }`}
                value={values.tag}
                onChange={(event) => {
                  setValues((prev) => ({ ...prev, tag: event.target.value }));
                }}
              />
            </div>
          </div>
          <div className="form-control">
            <FormFieldHeader
              htmlFor={`${idPrefix}-url`}
              label="External Link"
              count={{
                current: values.externalUrl.length,
                max: MAX_EXTERNAL_URL_LENGTH,
              }}
            />
            <input
              id={`${idPrefix}-url`}
              type="url"
              className={`input input-bordered input-sm w-full ${
                values.externalUrl.length > MAX_EXTERNAL_URL_LENGTH
                  ? "input-error"
                  : ""
              }`}
              value={values.externalUrl}
              onChange={(event) => {
                setValues((prev) => ({
                  ...prev,
                  externalUrl: event.target.value,
                }));
              }}
            />
          </div>
          <div className="form-control">
            <FormFieldHeader htmlFor={`${idPrefix}-file`} label="Attachment" />
            <input
              ref={fileInputRef}
              id={`${idPrefix}-file`}
              type="file"
              className="hidden"
              onChange={(event) => {
                setSelectedFile(event.target.files?.[0] ?? null);
              }}
            />
            <div className="flex items-center justify-between gap-2 rounded-lg border border-base-300 bg-base-100 px-3 py-2">
              <span className="text-xs font-mono truncate opacity-75">
                {activeFileName !== undefined && activeFileName.length > 0
                  ? activeFileName
                  : "No file"}
              </span>
              <button
                type="button"
                className="btn btn-xs btn-outline w-16 shrink-0"
                onClick={() => {
                  fileInputRef.current?.click();
                }}
              >
                {activeFileName !== undefined && activeFileName.length > 0
                  ? "Replace"
                  : "Attach"}
              </button>
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              className="btn btn-sm btn-outline"
              disabled={isBusy}
              onClick={onClose}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="btn btn-sm btn-primary"
              disabled={isBusy || hasLengthError}
            >
              {isBusy ? "Saving..." : mode === "edit" ? "Save" : "Add"}
            </button>
          </div>
        </form>
      )}
    </ModalDialog>
  );
}
