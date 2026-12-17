import { useEffect, useMemo, useState } from "react";
import type { ReactElement } from "react";
import { parseZipArchivePreview } from "../../util/ArchivePreviewHelper";
import type { ArchivePreviewSummary } from "../../util/ArchivePreviewHelper";
import { toErrorMessage } from "../../util/GuardHelper";
import { formatByteSize } from "../../util/MediaHelper";

interface ZipArchivePreviewProps {
  bytes: Uint8Array;
  fileName: string;
  blobUrl: string;
}

interface ZipLoadState {
  bytesRef: Uint8Array;
  status: "ready" | "error";
  summary: ArchivePreviewSummary | null;
  errorMessage: string;
}

/**
 * Renders a searchable file and directory listing for attached ZIP archives.
 *
 * @param props raw ZIP bytes, file name, and download blob URL
 * @returns scrollable archive content inspector
 */
export default function ZipArchivePreview({
  bytes,
  fileName,
  blobUrl,
}: ZipArchivePreviewProps): ReactElement {
  const [loadState, setLoadState] = useState<ZipLoadState | null>(null);
  const [filterQuery, setFilterQuery] = useState<string>("");

  useEffect(() => {
    let active = true;

    void parseZipArchivePreview(bytes)
      .then((summary) => {
        if (!active) {
          return;
        }
        setFilterQuery("");
        setLoadState({
          bytesRef: bytes,
          status: "ready",
          summary,
          errorMessage: "",
        });
      })
      .catch((error: unknown) => {
        if (!active) {
          return;
        }
        setLoadState({
          bytesRef: bytes,
          status: "error",
          summary: null,
          errorMessage: toErrorMessage(error),
        });
      });

    return (): void => {
      active = false;
    };
  }, [bytes]);

  const summary =
    loadState?.bytesRef === bytes && loadState.status === "ready"
      ? loadState.summary
      : null;

  const filteredEntries = useMemo(() => {
    if (summary === null) {
      return [];
    }
    const query = filterQuery.trim().toLowerCase();
    if (query.length === 0) {
      return summary.entries;
    }
    return summary.entries.filter((entry) =>
      entry.path.toLowerCase().includes(query),
    );
  }, [filterQuery, summary]);

  if (loadState?.bytesRef !== bytes) {
    return (
      <div className="flex-1 min-h-[220px] max-h-[45vh] lg:min-h-[60vh] lg:max-h-none flex flex-col items-center justify-center gap-3 p-6 bg-base-200/50">
        <span className="loading loading-spinner loading-md" />
        <p className="text-xs opacity-75">Inspecting ZIP archive...</p>
      </div>
    );
  }

  if (loadState.status === "error" || summary === null) {
    return (
      <div className="flex-1 min-h-[220px] max-h-[45vh] lg:min-h-[60vh] lg:max-h-none flex flex-col items-center justify-center gap-3 p-8 text-center">
        <p className="text-xs text-error">
          Unable to read {fileName}: {loadState.errorMessage}
        </p>
        <a
          href={blobUrl}
          download={fileName}
          className="btn btn-primary btn-sm"
        >
          Download
        </a>
      </div>
    );
  }

  return (
    <div className="flex-1 min-h-0 flex flex-col bg-base-100">
      <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-1.5 bg-base-200/70 border-b border-base-300 text-xs shrink-0">
        <span className="opacity-75">
          {summary.fileCount} files · {summary.folderCount} folders ·{" "}
          {formatByteSize(summary.totalUncompressedBytes)} uncompressed
        </span>
        <input
          type="search"
          value={filterQuery}
          onChange={(event) => {
            setFilterQuery(event.target.value);
          }}
          placeholder="Filter files..."
          aria-label={`Filter entries inside ${fileName}`}
          className="input input-bordered input-xs w-48"
        />
      </div>

      {summary.truncated && (
        <div className="px-3.5 py-2 bg-warning/15 border-b border-warning/30 text-xs shrink-0">
          Showing the first {summary.entries.length} of{" "}
          {summary.totalEntryCount} entries. Download {fileName} to inspect all
          files.
        </div>
      )}

      {filteredEntries.length === 0 ? (
        <div className="p-8 text-center text-xs opacity-70">
          {summary.totalEntryCount === 0
            ? "This archive is empty."
            : "No archive entries match the current filter."}
        </div>
      ) : (
        <div
          tabIndex={0}
          role="region"
          aria-label={`Archive contents for ${fileName}`}
          className="flex-1 min-h-[220px] max-h-[45vh] lg:min-h-[60vh] lg:max-h-none overflow-auto"
        >
          <table className="table table-xs table-pin-rows">
            <thead>
              <tr className="bg-base-200">
                <th scope="col">Path</th>
                <th scope="col" className="w-24">
                  Type
                </th>
                <th scope="col" className="w-28 text-right">
                  Size
                </th>
                <th scope="col" className="w-36 text-right">
                  Modified
                </th>
              </tr>
            </thead>
            <tbody>
              {filteredEntries.map((entry) => (
                <tr key={entry.path} className="hover:bg-base-200/40">
                  <td
                    className="font-mono text-xs break-all"
                    title={entry.path}
                  >
                    {entry.path}
                  </td>
                  <td className="text-xs opacity-75">
                    {entry.isDirectory ? "Folder" : "File"}
                  </td>
                  <td className="font-mono text-xs text-right opacity-80">
                    {entry.uncompressedSize !== null
                      ? formatByteSize(entry.uncompressedSize)
                      : "-"}
                  </td>
                  <td className="font-mono text-xs text-right opacity-65">
                    {entry.modifiedAt || "-"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
