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
  compactMetadata?: boolean;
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
 * @param props controller instance, target submission item, and optional compact mode
 * @returns media viewer and metadata panel
 */
export function MediaViewerPane({
  controller,
  item,
  compactMetadata = false,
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
        <div className="bg-base-200 border border-base-300 rounded-xl px-3.5 py-2.5 flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <div className="text-xs font-semibold">Link</div>
            <p className="text-xs opacity-75 truncate">{item.externalUrl}</p>
          </div>
          <a
            href={item.externalUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="btn btn-xs btn-outline shrink-0"
          >
            Open
          </a>
        </div>
      )}

      {hasAttachedBinary && mediaState.status === "loading" && (
        <div className="flex-1 bg-base-200 border border-base-300 rounded-xl p-6 flex flex-col items-center justify-center text-center gap-3">
          <span className="loading loading-spinner loading-md" />
          <p className="text-xs font-medium">
            Loading ({formatByteSize(mediaState.receivedBytes)} of{" "}
            {formatByteSize(mediaState.totalBytes)})
          </p>
          <progress
            className="progress progress-primary w-full max-w-sm"
            value={progressPercent}
            max={100}
          />
        </div>
      )}

      {hasAttachedBinary && mediaState.status === "error" && (
        <div className="alert alert-error text-xs">
          <span>{mediaState.errorMessage}</span>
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
        mediaState.status === "ready" &&
        mediaState.blobUrl !== null && (
          <div className="flex-1 min-h-0 flex flex-col bg-base-100 border border-base-300 rounded-xl overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2 bg-base-200 border-b border-base-300 shrink-0">
              <span
                className="text-xs font-mono truncate max-w-xs"
                title={mediaState.fileName}
              >
                {mediaState.fileName} · {formatByteSize(mediaState.byteLength)}
              </span>
              <div className="flex items-center gap-1.5">
                {item.media?.kind === "image" && (
                  <>
                    <button
                      type="button"
                      className="btn btn-xs btn-outline"
                      onClick={() => {
                        setZoomPercent((value) => Math.max(50, value - 25));
                      }}
                    >
                      -
                    </button>
                    <button
                      type="button"
                      className="btn btn-xs btn-outline font-mono"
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
                      +
                    </button>
                  </>
                )}
                <a
                  href={mediaState.blobUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn btn-xs btn-outline"
                >
                  Open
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
                className="w-full flex-1 min-h-[60vh] bg-white"
              />
            )}

            {item.media?.kind === "image" && (
              <div className="overflow-auto flex-1 min-h-[60vh] p-4 bg-base-200 flex justify-center">
                <img
                  src={mediaState.blobUrl}
                  alt={`Submission image for ${item.name}`}
                  style={{ width: `${String(zoomPercent)}%` }}
                  className="max-w-none rounded border border-base-300"
                />
              </div>
            )}

            {item.media?.kind === "video" && (
              <div className="p-2 bg-black flex-1 flex items-center justify-center">
                <video
                  controls
                  src={mediaState.blobUrl}
                  className="w-full max-h-[65vh]"
                />
              </div>
            )}

            {item.media?.kind === "binary" && (
              <div className="p-8 text-center space-y-3 flex-1 flex flex-col items-center justify-center">
                <p className="text-xs opacity-75">
                  Inline preview is unavailable for this file format.
                </p>
                <a
                  href={mediaState.blobUrl}
                  download={mediaState.fileName}
                  className="btn btn-primary btn-sm"
                >
                  Download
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
