import type { ReactElement } from "react";
import { ModalDialog } from "./ModalDialog";

/**
 * Supported tabular export file formats.
 */
export type TabularExportFormat = "xlsx" | "csv";

/**
 * Props for the shared tabular export format picker modal.
 */
export interface TabularExportModalProps {
  readonly open: boolean;
  readonly title: string;
  readonly isExporting: boolean;
  readonly onExport: (format: TabularExportFormat) => void;
  readonly onClose: () => void;
}

/**
 * Renders a shared modal dialog for exporting tabular data as Excel or CSV.
 *
 * @param props modal visibility, heading, export state, and callbacks
 * @returns tabular export format modal element
 */
export function TabularExportModal({
  open,
  title,
  isExporting,
  onExport,
  onClose,
}: TabularExportModalProps): ReactElement {
  return (
    <ModalDialog open={open} title={title} onClose={onClose}>
      <div className="space-y-2.5">
        <button
          type="button"
          className="btn btn-outline w-full justify-start h-auto py-3 text-left"
          disabled={isExporting}
          onClick={() => {
            onExport("xlsx");
          }}
        >
          <div>
            <div className="text-sm font-semibold">Excel (.xlsx)</div>
            <div className="text-xs font-normal opacity-75">
              Standard Excel workbook format.
            </div>
          </div>
        </button>
        <button
          type="button"
          className="btn btn-outline w-full justify-start h-auto py-3 text-left"
          disabled={isExporting}
          onClick={() => {
            onExport("csv");
          }}
        >
          <div>
            <div className="text-sm font-semibold">CSV (.csv)</div>
            <div className="text-xs font-normal opacity-75">
              Comma-separated plain text table.
            </div>
          </div>
        </button>
        <div className="flex justify-end pt-2">
          <button
            type="button"
            className="btn btn-sm btn-outline"
            disabled={isExporting}
            onClick={onClose}
          >
            Cancel
          </button>
        </div>
      </div>
    </ModalDialog>
  );
}
