import { useMemo, useState } from "react";
import type { ReactElement } from "react";
import { formatByteSize } from "../../util/MediaHelper";
import { decodeTextPreview } from "../../util/TextPreviewHelper";

interface TextCodePreviewProps {
  bytes: Uint8Array;
  fileName: string;
}

/**
 * Renders UTF-8 text and source code files with line numbers and a size cap.
 *
 * @param props raw file bytes and file name
 * @returns scrollable text and code viewer
 */
export function TextCodePreview({
  bytes,
  fileName,
}: TextCodePreviewProps): ReactElement {
  const [wrapLines, setWrapLines] = useState<boolean>(false);
  const decoded = useMemo(() => decodeTextPreview(bytes), [bytes]);

  return (
    <div className="flex-1 min-h-0 flex flex-col bg-base-100">
      <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-1.5 bg-base-200/70 border-b border-base-300 text-xs shrink-0">
        <span className="opacity-75">
          {decoded.lines.length} lines ·{" "}
          {formatByteSize(decoded.displayedBytes)}
          {decoded.truncated
            ? ` shown of ${formatByteSize(decoded.totalBytes)}`
            : ""}
        </span>
        <button
          type="button"
          className={`btn btn-xs ${wrapLines ? "btn-primary" : "btn-outline"}`}
          onClick={() => {
            setWrapLines((prev) => !prev);
          }}
        >
          {wrapLines ? "Wrap On" : "Wrap Off"}
        </button>
      </div>

      {decoded.truncated && (
        <div className="px-3.5 py-2 bg-warning/15 border-b border-warning/30 text-xs">
          Preview is limited to the first{" "}
          {formatByteSize(decoded.displayedBytes)} of {fileName}. Download the
          file to inspect the complete contents.
        </div>
      )}

      {decoded.lines.length === 0 ? (
        <div className="p-8 text-center text-xs opacity-70">
          This file is empty.
        </div>
      ) : (
        <div
          tabIndex={0}
          role="region"
          aria-label={`Text preview for ${fileName}`}
          className="flex-1 min-h-[220px] max-h-[45vh] lg:min-h-[60vh] lg:max-h-none overflow-auto font-mono text-xs bg-base-100"
        >
          <table className="w-full border-collapse">
            <tbody>
              {decoded.lines.map((line, index) => (
                <tr key={index} className="hover:bg-base-200/40">
                  <td className="select-none text-right pr-3 pl-3 py-0.5 opacity-45 align-top border-r border-base-300 w-12">
                    {index + 1}
                  </td>
                  <td
                    className={`pl-3 pr-4 py-0.5 align-top ${
                      wrapLines
                        ? "whitespace-pre-wrap break-words"
                        : "whitespace-pre"
                    }`}
                  >
                    {line.length > 0 ? line : " "}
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
