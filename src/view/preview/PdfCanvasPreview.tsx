import { useCallback, useEffect, useRef, useState } from "react";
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
  defaultPageWidth: number;
  defaultPageHeight: number;
  errorMessage: string;
}

interface PdfPageCanvasProps {
  readonly document: PDFDocumentProxy;
  readonly pageNumber: number;
  readonly fileName: string;
  readonly scale: number;
  readonly fitWidth: boolean;
  readonly containerWidth: number;
  readonly defaultPageWidth: number;
  readonly defaultPageHeight: number;
  readonly isNearViewport: boolean;
  readonly registerSlot: (page: number, element: HTMLDivElement | null) => void;
  readonly onRenderError: (message: string) => void;
}

const MIN_SCALE = 0.5;
const MAX_SCALE = 2.5;
const SCALE_STEP = 0.25;
const DEFAULT_PAGE_WIDTH = 612;
const DEFAULT_PAGE_HEIGHT = 792;

function computeEffectiveScale(
  baseWidth: number,
  containerWidth: number,
  fitWidth: boolean,
  manualScale: number,
): number {
  if (fitWidth && containerWidth > 48 && baseWidth > 0) {
    return Math.min(
      MAX_SCALE,
      Math.max(MIN_SCALE, (containerWidth - 32) / baseWidth),
    );
  }
  return manualScale;
}

function PdfPageCanvas({
  document,
  pageNumber,
  fileName,
  scale,
  fitWidth,
  containerWidth,
  defaultPageWidth,
  defaultPageHeight,
  isNearViewport,
  registerSlot,
  onRenderError,
}: PdfPageCanvasProps): ReactElement {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [baseSize, setBaseSize] = useState<{
    width: number;
    height: number;
  }>({
    width: defaultPageWidth,
    height: defaultPageHeight,
  });

  const effectiveScale = computeEffectiveScale(
    baseSize.width,
    containerWidth,
    fitWidth,
    scale,
  );
  const displayWidth = Math.max(1, Math.floor(baseSize.width * effectiveScale));
  const displayHeight = Math.max(
    1,
    Math.floor(baseSize.height * effectiveScale),
  );

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!isNearViewport) {
      if (canvas !== null) {
        canvas.width = 0;
        canvas.height = 0;
      }
      return undefined;
    }

    let active = true;
    let renderTask: RenderTask | null = null;

    void document
      .getPage(pageNumber)
      .then((page) => {
        if (!active) {
          return undefined;
        }
        const currentCanvas = canvasRef.current;
        if (currentCanvas === null) {
          return undefined;
        }

        const baseViewport = page.getViewport({ scale: 1 });
        setBaseSize((prev) =>
          Math.abs(prev.width - baseViewport.width) > 1 ||
          Math.abs(prev.height - baseViewport.height) > 1
            ? { width: baseViewport.width, height: baseViewport.height }
            : prev,
        );

        const pageScale = computeEffectiveScale(
          baseViewport.width,
          containerWidth,
          fitWidth,
          scale,
        );
        const viewport = page.getViewport({ scale: pageScale });
        const dpr = Math.min(window.devicePixelRatio || 1, 2);

        currentCanvas.width = Math.max(1, Math.floor(viewport.width * dpr));
        currentCanvas.height = Math.max(1, Math.floor(viewport.height * dpr));
        currentCanvas.style.width = `${String(Math.floor(viewport.width))}px`;
        currentCanvas.style.height = `${String(Math.floor(viewport.height))}px`;

        renderTask = page.render({
          canvas: currentCanvas,
          viewport,
          transform: dpr === 1 ? undefined : [dpr, 0, 0, dpr, 0, 0],
        });

        return renderTask.promise;
      })
      .then(() => {
        if (active) {
          onRenderError("");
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
        onRenderError(message);
      });

    return (): void => {
      active = false;
      if (renderTask !== null) {
        renderTask.cancel();
      }
    };
  }, [
    containerWidth,
    document,
    fitWidth,
    isNearViewport,
    onRenderError,
    pageNumber,
    scale,
  ]);

  return (
    <div
      ref={(node) => {
        registerSlot(pageNumber, node);
      }}
      data-page-number={pageNumber}
      style={{
        width: `${String(displayWidth)}px`,
        height: `${String(displayHeight)}px`,
      }}
      className="bg-white shadow-sm rounded border border-base-300 shrink-0 flex items-center justify-center overflow-hidden"
    >
      <canvas
        ref={canvasRef}
        data-page-number={pageNumber}
        aria-label={`PDF page ${String(pageNumber)} of ${fileName}`}
        className="block"
      />
    </div>
  );
}

/**
 * Renders PDF documents as a continuous vertical multi-page scroll view using pdfjs-dist with lazy rendering.
 *
 * @param props sanitized PDF bytes, file name, and download blob URL
 * @returns interactive continuous-scroll PDF viewer
 */
export default function PdfCanvasPreview({
  bytes,
  fileName,
  byteLength,
  blobUrl,
  allowOpenInNewTab,
}: PdfCanvasPreviewProps): ReactElement {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const pageSlotsRef = useRef<Map<number, HTMLDivElement>>(new Map());

  const [loadResult, setLoadResult] = useState<PdfLoadResult | null>(null);
  const [pageNumber, setPageNumber] = useState<number>(1);
  const [scale, setScale] = useState<number>(1.25);
  const [fitWidth, setFitWidth] = useState<boolean>(true);
  const [observedWidth, setObservedWidth] = useState<number>(0);
  const [nearPages, setNearPages] = useState<ReadonlySet<number>>(
    () => new Set([1, 2]),
  );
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

  const registerSlot = useCallback(
    (page: number, element: HTMLDivElement | null): void => {
      if (element !== null) {
        pageSlotsRef.current.set(page, element);
      } else {
        pageSlotsRef.current.delete(page);
      }
    },
    [],
  );

  useEffect(() => {
    let active = true;
    const copiedBytes = bytes.slice();
    const loadingTask = pdfjsLib.getDocument({
      data: copiedBytes,
      disableWorkerRendering: true,
    });

    void loadingTask.promise
      .then(async (doc) => {
        let defaultPageWidth = DEFAULT_PAGE_WIDTH;
        let defaultPageHeight = DEFAULT_PAGE_HEIGHT;
        if (doc.numPages >= 1) {
          const firstPage = await doc.getPage(1);
          const firstViewport = firstPage.getViewport({ scale: 1 });
          defaultPageWidth = firstViewport.width;
          defaultPageHeight = firstViewport.height;
        }
        if (!active) {
          return;
        }
        setPageNumber(1);
        setNearPages(new Set(doc.numPages >= 2 ? [1, 2] : [1]));
        setRenderError("");
        setLoadResult({
          bytesRef: bytes,
          status: "ready",
          document: doc,
          pageCount: doc.numPages,
          defaultPageWidth,
          defaultPageHeight,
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
          defaultPageWidth: DEFAULT_PAGE_WIDTH,
          defaultPageHeight: DEFAULT_PAGE_HEIGHT,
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
      activeDocument === null ||
      container === null ||
      typeof ResizeObserver === "undefined"
    ) {
      return undefined;
    }
    setObservedWidth(Math.round(container.clientWidth));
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
  }, [activeDocument]);

  useEffect(() => {
    const container = containerRef.current;
    if (
      activeDocument === null ||
      container === null ||
      typeof IntersectionObserver === "undefined"
    ) {
      return undefined;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        setNearPages((prev) => {
          const next = new Set(prev);
          let changed = false;
          for (const entry of entries) {
            const pageAttr = entry.target.getAttribute("data-page-number");
            const page = Number(pageAttr);
            if (!Number.isInteger(page) || page < 1) {
              continue;
            }
            if (entry.isIntersecting) {
              if (!next.has(page)) {
                next.add(page);
                changed = true;
              }
            } else if (next.has(page)) {
              next.delete(page);
              changed = true;
            }
          }
          return changed ? next : prev;
        });
      },
      {
        root: container,
        rootMargin: "400px 0px",
        threshold: 0.01,
      },
    );

    for (const element of pageSlotsRef.current.values()) {
      observer.observe(element);
    }

    return (): void => {
      observer.disconnect();
    };
  }, [activeDocument, pageCount]);

  const handleContainerScroll = useCallback((): void => {
    const container = containerRef.current;
    if (container === null || pageCount <= 1) {
      return;
    }
    const anchorTop = container.scrollTop + container.clientHeight * 0.25;
    let bestPage = 1;
    let bestDistance = Number.POSITIVE_INFINITY;
    for (let page = 1; page <= pageCount; page += 1) {
      const element = pageSlotsRef.current.get(page);
      if (element === undefined) {
        continue;
      }
      const elementTop = element.offsetTop;
      const elementBottom = elementTop + element.offsetHeight;
      if (anchorTop >= elementTop && anchorTop <= elementBottom) {
        bestPage = page;
        break;
      }
      const distance = Math.abs(elementTop - anchorTop);
      if (distance < bestDistance) {
        bestDistance = distance;
        bestPage = page;
      }
    }
    setPageNumber((prev) => (prev !== bestPage ? bestPage : prev));
  }, [pageCount]);

  const scrollToPage = (targetPage: number): void => {
    const clampedTarget = Math.min(Math.max(1, targetPage), pageCount);
    setPageNumber(clampedTarget);
    setNearPages((prev) => {
      const next = new Set(prev);
      next.add(clampedTarget);
      return next;
    });
    const element = pageSlotsRef.current.get(clampedTarget);
    if (element !== undefined) {
      element.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  };

  if (!isCurrentDocument) {
    return (
      <div className="flex-1 min-h-[60vh] flex flex-col items-center justify-center gap-3 p-6 bg-base-200/50">
        <span className="loading loading-spinner loading-md" />
        <p className="text-xs opacity-75">Rendering PDF document...</p>
      </div>
    );
  }

  if (loadResult.status === "error" || activeDocument === null) {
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

  const pageNumbers = Array.from(
    { length: pageCount },
    (_, index) => index + 1,
  );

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
              scrollToPage(clampedPage - 1);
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
              scrollToPage(clampedPage + 1);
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
        onScroll={handleContainerScroll}
        className="flex-1 min-h-0 overflow-auto p-4 relative"
      >
        <div className="flex flex-col items-center gap-4">
          {pageNumbers.map((num) => (
            <PdfPageCanvas
              key={num}
              document={activeDocument}
              pageNumber={num}
              fileName={fileName}
              scale={scale}
              fitWidth={fitWidth}
              containerWidth={observedWidth}
              defaultPageWidth={loadResult.defaultPageWidth}
              defaultPageHeight={loadResult.defaultPageHeight}
              isNearViewport={nearPages.has(num) || num === clampedPage}
              registerSlot={registerSlot}
              onRenderError={setRenderError}
            />
          ))}
        </div>
      </div>
    </div>
  );
}
