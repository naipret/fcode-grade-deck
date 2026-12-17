import { Suspense, lazy, useEffect, useState } from "react";
import type { ReactElement } from "react";
import type { RoomController } from "../controller/RoomController";
import type { SubmissionItem } from "../model/DomainTypes";
import { toErrorMessage } from "../util/GuardHelper";
import {
  canOpenMediaInNewTab,
  formatByteSize,
  resolveMimeType,
  resolvePreviewKind,
} from "../util/MediaHelper";
import { isPdfMedia, sanitizePdfBytes } from "../util/PdfSanitizer";
import { ExternalEmbedPreview } from "./preview/ExternalEmbedPreview";
import { TextCodePreview } from "./preview/TextCodePreview";

const LazyPdfCanvasPreview = lazy(() => import("./preview/PdfCanvasPreview"));
const LazyDocxDocumentPreview = lazy(
  () => import("./preview/DocxDocumentPreview"),
);
const LazySpreadsheetPreview = lazy(
  () => import("./preview/SpreadsheetPreview"),
);
const LazyZipArchivePreview = lazy(() => import("./preview/ZipArchivePreview"));

interface MediaViewerPaneProps {
  controller: RoomController;
  item: SubmissionItem;
  compactMetadata?: boolean;
}

interface LoadedMediaState {
  mediaKey: string;
  status: "idle" | "loading" | "ready" | "error";
  blobUrl: string | null;
  bytes: Uint8Array | null;
  fileName: string;
  mimeType: string;
  byteLength: number;
  receivedBytes: number;
  totalBytes: number;
  errorMessage: string;
}

const INITIAL_MEDIA_STATE: LoadedMediaState = {
  mediaKey: "",
  status: "idle",
  blobUrl: null,
  bytes: null,
  fileName: "",
  mimeType: "application/octet-stream",
  byteLength: 0,
  receivedBytes: 0,
  totalBytes: 0,
  errorMessage: "",
};

/**
 * Renders submission metadata and on-demand streamed or chunked media previews.
 *
 * @param props controller instance, target submission item, and optional compact mode
 * @returns media viewer and metadata panel
 */
export function MediaViewerPane({
  controller,
  item,
  compactMetadata = false,
}: MediaViewerPaneProps): ReactElement {
  const mediaKind = item.media?.kind ?? "none";
  const mediaFileName = item.media?.fileName ?? "";
  const mediaMimeType = item.media?.mimeType ?? "";
  const mediaByteLength = item.media?.byteLength ?? 0;
  const mediaSha256 = item.media?.sha256 ?? "";

  const hasAttachedBinary =
    item.media !== null && mediaKind !== "link" && mediaKind !== "none";

  const [zoomState, setZoomState] = useState<{
    mediaKey: string;
    percent: number;
  }>({ mediaKey: "", percent: 100 });
  const [reloadCounter, setReloadCounter] = useState<number>(0);

  const activeMediaKey = hasAttachedBinary
    ? `${item.id}|${mediaFileName}|${mediaMimeType}|${String(mediaByteLength)}|${mediaSha256}|${String(reloadCounter)}`
    : "";

  const zoomPercent =
    zoomState.mediaKey === activeMediaKey ? zoomState.percent : 100;

  const [mediaState, setMediaState] =
    useState<LoadedMediaState>(INITIAL_MEDIA_STATE);

  useEffect(() => {
    let active = true;
    let createdUrl: string | null = null;

    if (!hasAttachedBinary) {
      return (): void => {
        active = false;
      };
    }

    void controller
      .fetchMedia(item.id, (receivedBytes, totalBytes) => {
        if (!active) {
          return;
        }
        setMediaState((prev) => ({
          ...(prev.mediaKey === activeMediaKey ? prev : INITIAL_MEDIA_STATE),
          mediaKey: activeMediaKey,
          status: "loading",
          receivedBytes,
          totalBytes: totalBytes > 0 ? totalBytes : mediaByteLength,
        }));
      })
      .then((result) => {
        if (!active) {
          return;
        }
        const resolvedMime = resolveMimeType(result.fileName, result.mimeType);
        const finalBytes = isPdfMedia(result.fileName, resolvedMime)
          ? sanitizePdfBytes(result.bytes)
          : result.bytes;
        const bufferCopy = new Uint8Array(finalBytes.byteLength);
        bufferCopy.set(finalBytes);
        const blob = new Blob([bufferCopy], { type: resolvedMime });
        createdUrl = URL.createObjectURL(blob);
        setMediaState({
          mediaKey: activeMediaKey,
          status: "ready",
          blobUrl: createdUrl,
          bytes: bufferCopy,
          fileName: result.fileName,
          mimeType: resolvedMime,
          byteLength: bufferCopy.byteLength,
          receivedBytes: bufferCopy.byteLength,
          totalBytes: bufferCopy.byteLength,
          errorMessage: "",
        });
      })
      .catch((error: unknown) => {
        if (!active) {
          return;
        }
        setMediaState({
          ...INITIAL_MEDIA_STATE,
          mediaKey: activeMediaKey,
          status: "error",
          errorMessage: toErrorMessage(error),
        });
      });

    return (): void => {
      active = false;
      if (createdUrl !== null) {
        URL.revokeObjectURL(createdUrl);
      }
    };
  }, [activeMediaKey, controller, hasAttachedBinary, item.id, mediaByteLength]);

  const effectiveState: LoadedMediaState = !hasAttachedBinary
    ? INITIAL_MEDIA_STATE
    : mediaState.mediaKey === activeMediaKey
      ? mediaState
      : {
          ...INITIAL_MEDIA_STATE,
          mediaKey: activeMediaKey,
          status: "loading",
          totalBytes: mediaByteLength,
        };

  const progressPercent =
    effectiveState.totalBytes > 0
      ? Math.min(
          100,
          Math.round(
            (effectiveState.receivedBytes / effectiveState.totalBytes) * 100,
          ),
        )
      : 0;

  const previewKind =
    effectiveState.status === "ready"
      ? resolvePreviewKind(effectiveState.fileName, effectiveState.mimeType)
      : "unsupported";

  const allowOpenInNewTab =
    effectiveState.status === "ready" &&
    canOpenMediaInNewTab(effectiveState.fileName, effectiveState.mimeType);

  return (
    <div className="flex flex-col gap-3 h-full min-h-0">
      {!compactMetadata && (
        <div className="bg-base-200 border border-base-300 rounded-xl p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="min-w-0">
            <div className="font-semibold truncate" title={item.name}>
              {item.id} · {item.name}
            </div>
            {item.email.length > 0 && (
              <div className="opacity-70 truncate">{item.email}</div>
            )}
          </div>
          {item.tag.length > 0 && (
            <span className="badge badge-outline badge-xs">{item.tag}</span>
          )}
        </div>
      )}

      {item.externalUrl.length > 0 && (
        <ExternalEmbedPreview
          key={`${item.id}-${String(hasAttachedBinary)}`}
          url={item.externalUrl}
          itemName={item.name}
          defaultExpanded={!hasAttachedBinary}
          fillHeight={!hasAttachedBinary}
        />
      )}

      {hasAttachedBinary && effectiveState.status === "loading" && (
        <div className="flex-1 bg-base-200 border border-base-300 rounded-xl p-6 flex flex-col items-center justify-center text-center gap-3">
          <span className="loading loading-spinner loading-md" />
          <p className="text-xs font-medium">
            Loading ({formatByteSize(effectiveState.receivedBytes)} of{" "}
            {formatByteSize(effectiveState.totalBytes)})
          </p>
          <progress
            className="progress progress-primary w-full max-w-sm"
            value={progressPercent}
            max={100}
          />
        </div>
      )}

      {hasAttachedBinary && effectiveState.status === "error" && (
        <div className="alert alert-error text-xs">
          <span>{effectiveState.errorMessage}</span>
          <button
            type="button"
            className="btn btn-xs btn-outline"
            onClick={() => {
              setReloadCounter((count) => count + 1);
            }}
          >
            Retry
          </button>
        </div>
      )}

      {hasAttachedBinary &&
        effectiveState.status === "ready" &&
        effectiveState.blobUrl !== null && (
          <div className="flex-1 min-h-0 flex flex-col bg-base-100 border border-base-300 rounded-xl overflow-hidden">
            {previewKind !== "pdf" && (
              <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2 bg-base-200 border-b border-base-300 shrink-0">
                <span
                  className="text-xs font-mono truncate max-w-xs"
                  title={effectiveState.fileName}
                >
                  {effectiveState.fileName} ·{" "}
                  {formatByteSize(effectiveState.byteLength)}
                </span>
                <div className="flex items-center gap-1.5">
                  {previewKind === "image" && (
                    <>
                      <button
                        type="button"
                        className="btn btn-xs btn-outline"
                        onClick={() => {
                          setZoomState({
                            mediaKey: activeMediaKey,
                            percent: Math.max(50, zoomPercent - 25),
                          });
                        }}
                      >
                        -
                      </button>
                      <button
                        type="button"
                        className="btn btn-xs btn-outline font-mono"
                        onClick={() => {
                          setZoomState({
                            mediaKey: activeMediaKey,
                            percent: 100,
                          });
                        }}
                      >
                        {zoomPercent}%
                      </button>
                      <button
                        type="button"
                        className="btn btn-xs btn-outline"
                        onClick={() => {
                          setZoomState({
                            mediaKey: activeMediaKey,
                            percent: Math.min(250, zoomPercent + 25),
                          });
                        }}
                      >
                        +
                      </button>
                    </>
                  )}
                  {allowOpenInNewTab && (
                    <a
                      href={effectiveState.blobUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="btn btn-xs btn-outline"
                    >
                      Open
                    </a>
                  )}
                  <a
                    href={effectiveState.blobUrl}
                    download={effectiveState.fileName}
                    className="btn btn-xs btn-primary"
                  >
                    Download
                  </a>
                </div>
              </div>
            )}

            {previewKind === "pdf" && effectiveState.bytes !== null && (
              <Suspense
                fallback={
                  <div className="flex-1 min-h-0 flex flex-col items-center justify-center gap-3 p-6 bg-base-200/50">
                    <span className="loading loading-spinner loading-md" />
                    <p className="text-xs opacity-75">Loading PDF viewer...</p>
                  </div>
                }
              >
                <LazyPdfCanvasPreview
                  bytes={effectiveState.bytes}
                  fileName={effectiveState.fileName}
                  byteLength={effectiveState.byteLength}
                  blobUrl={effectiveState.blobUrl}
                  allowOpenInNewTab={allowOpenInNewTab}
                />
              </Suspense>
            )}

            {previewKind === "docx" && effectiveState.bytes !== null && (
              <Suspense
                fallback={
                  <div className="flex-1 min-h-[220px] max-h-[45vh] lg:min-h-[60vh] lg:max-h-none flex flex-col items-center justify-center gap-3 p-6 bg-base-200/50">
                    <span className="loading loading-spinner loading-md" />
                    <p className="text-xs opacity-75">
                      Loading Word document viewer...
                    </p>
                  </div>
                }
              >
                <LazyDocxDocumentPreview
                  bytes={effectiveState.bytes}
                  fileName={effectiveState.fileName}
                  blobUrl={effectiveState.blobUrl}
                />
              </Suspense>
            )}

            {previewKind === "image" && (
              <div className="overflow-auto flex-1 min-h-[220px] max-h-[45vh] lg:min-h-[60vh] lg:max-h-none p-4 bg-base-200 flex justify-center items-start">
                <img
                  src={effectiveState.blobUrl}
                  alt={`Submission image for ${item.name}`}
                  style={{ width: `${String(zoomPercent)}%` }}
                  className="max-w-none rounded border border-base-300"
                />
              </div>
            )}

            {previewKind === "spreadsheet" && effectiveState.bytes !== null && (
              <Suspense
                fallback={
                  <div className="flex-1 min-h-[220px] max-h-[45vh] lg:min-h-[60vh] lg:max-h-none flex flex-col items-center justify-center gap-3 p-6 bg-base-200/50">
                    <span className="loading loading-spinner loading-md" />
                    <p className="text-xs opacity-75">
                      Loading spreadsheet viewer...
                    </p>
                  </div>
                }
              >
                <LazySpreadsheetPreview
                  bytes={effectiveState.bytes}
                  fileName={effectiveState.fileName}
                  mimeType={effectiveState.mimeType}
                  blobUrl={effectiveState.blobUrl}
                />
              </Suspense>
            )}

            {previewKind === "video" && (
              <div className="p-2 bg-black flex-1 flex items-center justify-center">
                <video
                  controls
                  src={effectiveState.blobUrl}
                  className="w-full max-h-[45vh] lg:max-h-[65vh]"
                />
              </div>
            )}

            {previewKind === "audio" && (
              <div className="p-8 bg-base-200/60 flex-1 flex flex-col items-center justify-center gap-4">
                <div className="text-xs font-mono opacity-80 truncate max-w-md">
                  {effectiveState.fileName}
                </div>
                <audio
                  controls
                  src={effectiveState.blobUrl}
                  className="w-full max-w-md"
                />
              </div>
            )}

            {previewKind === "text" && effectiveState.bytes !== null && (
              <TextCodePreview
                bytes={effectiveState.bytes}
                fileName={effectiveState.fileName}
              />
            )}

            {previewKind === "archive" && effectiveState.bytes !== null && (
              <Suspense
                fallback={
                  <div className="flex-1 min-h-[220px] max-h-[45vh] lg:min-h-[60vh] lg:max-h-none flex flex-col items-center justify-center gap-3 p-6 bg-base-200/50">
                    <span className="loading loading-spinner loading-md" />
                    <p className="text-xs opacity-75">
                      Loading archive viewer...
                    </p>
                  </div>
                }
              >
                <LazyZipArchivePreview
                  bytes={effectiveState.bytes}
                  fileName={effectiveState.fileName}
                  blobUrl={effectiveState.blobUrl}
                />
              </Suspense>
            )}

            {previewKind === "unsupported" && (
              <div className="p-8 text-center space-y-3 flex-1 min-h-[220px] max-h-[45vh] lg:min-h-[60vh] lg:max-h-none flex flex-col items-center justify-center">
                <p className="text-xs font-mono opacity-80 break-all max-w-md">
                  {effectiveState.fileName}
                </p>
                <p className="text-xs opacity-75 max-w-md">
                  Inline preview is unavailable for this file format. Download
                  the file to open it locally.
                </p>
                <a
                  href={effectiveState.blobUrl}
                  download={effectiveState.fileName}
                  className="btn btn-primary btn-sm"
                >
                  Download File
                </a>
              </div>
            )}
          </div>
        )}

      {!hasAttachedBinary && item.externalUrl.length === 0 && (
        <div className="flex-1 bg-base-200 border border-base-300 rounded-xl p-8 flex items-center justify-center text-center text-xs opacity-70">
          No file or external link is attached to this item.
        </div>
      )}
    </div>
  );
}
