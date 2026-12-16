import { useEffect, useRef, useState } from "react";
import type { ReactElement } from "react";
import * as pdfjsLib from "pdfjs-dist";
import type { PDFDocumentProxy, RenderTask } from "pdfjs-dist";
import pdfWorkerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { toErrorMessage } from "../../util/GuardHelper";
import { formatByteSize } from "../../util/MediaHelper";

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

interface PdfCanvasPreviewProps {
  bytes: Uint8Array;
  fileName: string;
  byteLength: number;
  blobUrl: string;
  allowOpenInNewTab: boolean;
}

interface PdfLoadResult {
  bytesRef: Uint8Array;
  status: "ready" | "error";
  document: PDFDocumentProxy | null;
  pageCount: number;
  errorMessage: string;
}

const MIN_SCALE = 0.5;
const MAX_SCALE = 2.5;
const SCALE_STEP = 0.25;

/**
 * Renders PDF documents page by page onto a high-DPI canvas using pdfjs-dist.
 *
 * @param props sanitized PDF bytes, file name, and download blob URL
 * @returns interactive paginated PDF viewer
 */
export default function PdfCanvasPreview({
  bytes,
  fileName,
  byteLength,
  blobUrl,
  allowOpenInNewTab,
}: PdfCanvasPreviewProps): ReactElement {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const [loadResult, setLoadResult] = useState<PdfLoadResult | null>(null);
  const [pageNumber, setPageNumber] = useState<number>(1);
  const [scale, setScale] = useState<number>(1.25);
  const [fitWidth, setFitWidth] = useState<boolean>(true);
  const [observedWidth, setObservedWidth] = useState<number>(0);
  const [renderError, setRenderError] = useState<string>("");

  const isCurrentDocument =
    loadResult !== null && loadResult.bytesRef === bytes;
  const activeDocument =
    isCurrentDocument && loadResult.status === "ready"
      ? loadResult.document
      : null;
  const pageCount = isCurrentDocument ? loadResult.pageCount : 0;
  const clampedPage =
    pageCount > 0 ? Math.min(Math.max(1, pageNumber), pageCount) : 1;

  useEffect(() => {
    let active = true;
    const copiedBytes = bytes.slice();
    const loadingTask = pdfjsLib.getDocument({
      data: copiedBytes,
      disableWorkerRendering: true,
    });

    void loadingTask.promise
      .then((doc) => {
        if (!active) {
          return;
        }
        setPageNumber(1);
        setRenderError("");
        setLoadResult({
          bytesRef: bytes,
          status: "ready",
          document: doc,
          pageCount: doc.numPages,
          errorMessage: "",
        });
      })
      .catch((error: unknown) => {
        if (!active) {
          return;
        }
        setLoadResult({
          bytesRef: bytes,
          status: "error",
          document: null,
          pageCount: 0,
          errorMessage: toErrorMessage(error),
        });
      });

    return (): void => {
      active = false;
      void loadingTask.destroy();
    };
  }, [bytes]);

  useEffect(() => {
    const container = containerRef.current;
    if (
      !fitWidth ||
      activeDocument === null ||
      container === null ||
      typeof ResizeObserver === "undefined"
    ) {
      return undefined;
    }
    const observer = new ResizeObserver((entries) => {
      const nextWidth = Math.round(
        entries[0]?.contentRect.width ?? container.clientWidth,
      );
      setObservedWidth((prev) =>
        Math.abs(prev - nextWidth) >= 4 ? nextWidth : prev,
      );
    });
    observer.observe(container);
    return (): void => {
      observer.disconnect();
    };
  }, [activeDocument, fitWidth]);

  useEffect(() => {
    if (activeDocument === null) {
      return undefined;
    }

    let active = true;
    let renderTask: RenderTask | null = null;

    void activeDocument
      .getPage(clampedPage)
      .then((page) => {
        if (!active) {
          return undefined;
        }
        const canvas = canvasRef.current;
        if (canvas === null) {
          return undefined;
        }

        const baseViewport = page.getViewport({ scale: 1 });
        const containerWidth =
          observedWidth > 48
            ? observedWidth
            : (containerRef.current?.clientWidth ?? 0);
        const effectiveScale =
          fitWidth && containerWidth > 48
            ? Math.min(
                MAX_SCALE,
                Math.max(MIN_SCALE, (containerWidth - 32) / baseViewport.width),
              )
            : scale;

        const viewport = page.getViewport({ scale: effectiveScale });
        const dpr = Math.min(window.devicePixelRatio || 1, 2);

        canvas.width = Math.max(1, Math.floor(viewport.width * dpr));
        canvas.height = Math.max(1, Math.floor(viewport.height * dpr));
        canvas.style.width = `${String(Math.floor(viewport.width))}px`;
        canvas.style.height = `${String(Math.floor(viewport.height))}px`;

        renderTask = page.render({
          canvas,
          viewport,
          transform: dpr === 1 ? undefined : [dpr, 0, 0, dpr, 0, 0],
        });

        return renderTask.promise;
      })
      .then(() => {
        if (active) {
          setRenderError("");
        }
      })
      .catch((error: unknown) => {
        if (!active) {
          return;
        }
        const message = toErrorMessage(error);
        if (message.toLowerCase().includes("cancel")) {
          return;
        }
        setRenderError(message);
      });

    return (): void => {
      active = false;
      if (renderTask !== null) {
        renderTask.cancel();
      }
    };
  }, [activeDocument, clampedPage, fitWidth, observedWidth, scale]);

  if (!isCurrentDocument) {
    return (
      <div className="flex-1 min-h-[60vh] flex flex-col items-center justify-center gap-3 p-6 bg-base-200/50">
        <span className="loading loading-spinner loading-md" />
        <p className="text-xs opacity-75">Rendering PDF document...</p>
      </div>
    );
  }

  if (loadResult.status === "error") {
    return (
      <div className="flex-1 min-h-[60vh] flex flex-col items-center justify-center gap-3 p-8 text-center">
        <p className="text-xs text-error">
          Unable to render {fileName}: {loadResult.errorMessage}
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
    <div className="flex-1 min-h-0 flex flex-col bg-base-200/60">
      <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2 bg-base-200 border-b border-base-300 text-xs shrink-0">
        <span
          className="font-mono truncate max-w-44 xl:max-w-64"
          title={`${fileName} · ${formatByteSize(byteLength)}`}
        >
          {fileName} · {formatByteSize(byteLength)}
        </span>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            className="btn btn-xs btn-outline"
            disabled={clampedPage <= 1}
            onClick={() => {
              setPageNumber((prev) => Math.max(1, prev - 1));
            }}
          >
            Prev
          </button>
          <span className="font-mono px-1 whitespace-nowrap">
            Page {clampedPage} of {pageCount}
          </span>
          <button
            type="button"
            className="btn btn-xs btn-outline"
            disabled={clampedPage >= pageCount}
            onClick={() => {
              setPageNumber((prev) => Math.min(pageCount, prev + 1));
            }}
          >
            Next
          </button>

          <span className="hidden sm:inline-block w-px h-4 bg-base-300 mx-0.5" />

          <button
            type="button"
            className={`btn btn-xs ${fitWidth ? "btn-primary" : "btn-outline"}`}
            onClick={() => {
              setFitWidth((prev) => !prev);
            }}
          >
            Fit Width
          </button>
          <button
            type="button"
            className="btn btn-xs btn-outline"
            onClick={() => {
              setFitWidth(false);
              setScale((prev) =>
                Math.max(MIN_SCALE, Number((prev - SCALE_STEP).toFixed(2))),
              );
            }}
          >
            -
          </button>
          <span className="font-mono w-11 text-center">
            {fitWidth ? "Auto" : `${String(Math.round(scale * 100))}%`}
          </span>
          <button
            type="button"
            className="btn btn-xs btn-outline"
            onClick={() => {
              setFitWidth(false);
              setScale((prev) =>
                Math.min(MAX_SCALE, Number((prev + SCALE_STEP).toFixed(2))),
              );
            }}
          >
            +
          </button>

          <span className="hidden sm:inline-block w-px h-4 bg-base-300 mx-0.5" />

          {allowOpenInNewTab && (
            <a
              href={blobUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="btn btn-xs btn-outline"
            >
              Open
            </a>
          )}
          <a
            href={blobUrl}
            download={fileName}
            className="btn btn-xs btn-primary"
          >
            Download
          </a>
        </div>
      </div>

      {renderError.length > 0 && (
        <div className="px-3.5 py-2 bg-error/15 text-error text-xs border-b border-error/30 shrink-0">
          Page render warning: {renderError}
        </div>
      )}

      <div
        ref={containerRef}
        className="flex-1 min-h-0 overflow-auto p-4 flex justify-center items-start"
      >
        <canvas
          ref={canvasRef}
          aria-label={`PDF page ${String(clampedPage)} of ${fileName}`}
          className="bg-white shadow-sm rounded border border-base-300"
        />
      </div>
    </div>
  );
}
