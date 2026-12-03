import { useEffect, useState } from "react";
import type { ReactElement } from "react";
import type { RoomController } from "../controller/RoomController";
import type { SubmissionItem } from "../model/DomainTypes";
import { toErrorMessage } from "../util/GuardHelper";
import { formatByteSize } from "../util/MediaHelper";
import { isPdfMedia, sanitizePdfBytes } from "../util/PdfSanitizer";

interface MediaViewerPaneProps {
  controller: RoomController;
  item: SubmissionItem;
}

interface LoadedMediaState {
  status: "idle" | "loading" | "ready" | "error";
  blobUrl: string | null;
  fileName: string;
  mimeType: string;
  byteLength: number;
  receivedBytes: number;
  totalBytes: number;
  errorMessage: string;
}

const INITIAL_MEDIA_STATE: LoadedMediaState = {
  status: "idle",
  blobUrl: null,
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
 * @param props controller instance and target submission item
 * @returns media viewer and metadata panel
 */
export function MediaViewerPane({
  controller,
  item,
}: MediaViewerPaneProps): ReactElement {
  const hasAttachedBinary =
    item.media !== null &&
    item.media.kind !== "link" &&
    item.media.kind !== "none";

  const [mediaState, setMediaState] = useState<LoadedMediaState>(() =>
    hasAttachedBinary
      ? {
          ...INITIAL_MEDIA_STATE,
          status: "loading",
          totalBytes: item.media?.byteLength ?? 0,
        }
      : INITIAL_MEDIA_STATE,
  );
  const [zoomPercent, setZoomPercent] = useState<number>(100);
  const [reloadCounter, setReloadCounter] = useState<number>(0);

  useEffect(() => {
    let active = true;
    let createdUrl: string | null = null;
    const shouldLoadBinary =
      item.media !== null &&
      item.media.kind !== "link" &&
      item.media.kind !== "none";

    if (!shouldLoadBinary) {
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
          ...prev,
          receivedBytes,
          totalBytes,
        }));
      })
      .then((result) => {
        if (!active) {
          return;
        }
        const finalBytes = isPdfMedia(result.fileName, result.mimeType)
          ? sanitizePdfBytes(result.bytes)
          : result.bytes;
        const bufferCopy = new Uint8Array(finalBytes.byteLength);
        bufferCopy.set(finalBytes);
        const blob = new Blob([bufferCopy], { type: result.mimeType });
        createdUrl = URL.createObjectURL(blob);
        setMediaState({
          status: "ready",
          blobUrl: createdUrl,
          fileName: result.fileName,
          mimeType: result.mimeType,
          byteLength: finalBytes.byteLength,
          receivedBytes: finalBytes.byteLength,
          totalBytes: finalBytes.byteLength,
          errorMessage: "",
        });
      })
      .catch((error: unknown) => {
        if (!active) {
          return;
        }
        setMediaState({
          ...INITIAL_MEDIA_STATE,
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
  }, [controller, item.id, item.media, reloadCounter]);

  const progressPercent =
    mediaState.totalBytes > 0
      ? Math.min(
          100,
          Math.round((mediaState.receivedBytes / mediaState.totalBytes) * 100),
        )
      : 0;

  return (
    <div className="flex flex-col gap-4">
      <div className="card bg-base-100 shadow-sm border border-base-300">
        <div className="card-body p-4 gap-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-lg font-semibold">
                {item.id} - {item.name}
              </h2>
              {item.email.length > 0 && (
                <p className="text-sm opacity-75">{item.email}</p>
              )}
            </div>
            {item.tag.length > 0 && (
              <span className="badge badge-primary badge-outline">
                {item.tag}
              </span>
            )}
          </div>

          <div className="text-xs space-y-1">
            {(item.media?.fileName ?? item.fileReference).length > 0 && (
              <p>
                <span className="font-semibold">File Name:</span>{" "}
                <span className="font-mono break-all">
                  {item.media?.fileName ?? item.fileReference}
                </span>
              </p>
            )}
            {item.externalUrl.length > 0 && (
              <p>
                <span className="font-semibold">External Link:</span>{" "}
                <a
                  href={item.externalUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="link link-primary break-all"
                >
                  {item.externalUrl}
                </a>
              </p>
            )}
          </div>

          {Object.keys(item.metadata).length > 0 && (
            <div className="flex flex-wrap gap-2 pt-1">
              {Object.entries(item.metadata).map(([key, value]) => (
                <span
                  key={key}
                  className="badge badge-ghost text-xs max-w-full truncate"
                >
                  {key}: {value}
                </span>
              ))}
            </div>
          )}
        </div>
      </div>

      {item.externalUrl.length > 0 && (
        <div className="card bg-base-100 shadow-sm border border-base-300">
          <div className="card-body p-4 flex-row items-center justify-between gap-3">
            <div className="min-w-0">
              <h3 className="font-semibold text-sm">
                External Submission Link
              </h3>
              <p className="text-xs opacity-75 truncate">{item.externalUrl}</p>
            </div>
            <a
              href={item.externalUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="btn btn-sm btn-outline shrink-0"
            >
              Open Link
            </a>
          </div>
        </div>
      )}

      {hasAttachedBinary && mediaState.status === "loading" && (
        <div className="card bg-base-100 border border-base-300 p-6 items-center text-center gap-3">
          <span className="loading loading-spinner loading-md" />
          <p className="text-sm font-medium">
            Loading submission file ({formatByteSize(mediaState.receivedBytes)}{" "}
            of {formatByteSize(mediaState.totalBytes)})
          </p>
          <progress
            className="progress progress-primary w-full max-w-sm"
            value={progressPercent}
            max={100}
          />
        </div>
      )}

      {hasAttachedBinary && mediaState.status === "error" && (
        <div className="alert alert-error">
          <span>{mediaState.errorMessage}</span>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => {
              setReloadCounter((count) => count + 1);
            }}
          >
            Retry Media
          </button>
        </div>
      )}

      {hasAttachedBinary &&
        mediaState.status === "ready" &&
        mediaState.blobUrl !== null && (
          <div className="card bg-base-100 shadow-sm border border-base-300 overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 bg-base-200 border-b border-base-300">
              <span className="text-xs font-mono truncate">
                {mediaState.fileName} ({formatByteSize(mediaState.byteLength)})
              </span>
              <div className="flex items-center gap-2">
                {item.media?.kind === "image" && (
                  <>
                    <button
                      type="button"
                      className="btn btn-xs btn-outline"
                      onClick={() => {
                        setZoomPercent((value) => Math.max(50, value - 25));
                      }}
                    >
                      Zoom Out
                    </button>
                    <button
                      type="button"
                      className="btn btn-xs btn-ghost"
                      onClick={() => {
                        setZoomPercent(100);
                      }}
                    >
                      {zoomPercent}%
                    </button>
                    <button
                      type="button"
                      className="btn btn-xs btn-outline"
                      onClick={() => {
                        setZoomPercent((value) => Math.min(250, value + 25));
                      }}
                    >
                      Zoom In
                    </button>
                  </>
                )}
                <a
                  href={mediaState.blobUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn btn-xs btn-outline"
                >
                  Open in New Tab
                </a>
                <a
                  href={mediaState.blobUrl}
                  download={mediaState.fileName}
                  className="btn btn-xs btn-primary"
                >
                  Download
                </a>
              </div>
            </div>

            {item.media?.kind === "pdf" && (
              <iframe
                title={`PDF preview for ${item.name}`}
                src={mediaState.blobUrl}
                className="w-full h-[68vh] bg-white"
              />
            )}

            {item.media?.kind === "image" && (
              <div className="overflow-auto max-h-[68vh] p-4 bg-base-200 flex justify-center">
                <img
                  src={mediaState.blobUrl}
                  alt={`Submission image for ${item.name}`}
                  style={{ width: `${String(zoomPercent)}%` }}
                  className="max-w-none rounded border border-base-300"
                />
              </div>
            )}

            {item.media?.kind === "video" && (
              <div className="p-2 bg-black">
                <video
                  controls
                  src={mediaState.blobUrl}
                  className="w-full max-h-[65vh]"
                />
              </div>
            )}

            {item.media?.kind === "binary" && (
              <div className="p-8 text-center space-y-3">
                <p className="text-sm">
                  Browser inline preview is unavailable for this file format.
                </p>
                <a
                  href={mediaState.blobUrl}
                  download={mediaState.fileName}
                  className="btn btn-primary btn-sm"
                >
                  Download File
                </a>
              </div>
            )}
          </div>
        )}

      {!hasAttachedBinary && item.externalUrl.length === 0 && (
        <div className="card bg-base-100 border border-base-300 p-6 text-center text-sm opacity-75">
          No file or external link is attached to this item.
        </div>
      )}
    </div>
  );
}
