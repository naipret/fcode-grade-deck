import { useEffect, useRef, useState } from "react";
import type { ReactElement } from "react";
import { renderAsync } from "docx-preview";
import { toErrorMessage } from "../../util/GuardHelper";

interface DocxDocumentPreviewProps {
  bytes: Uint8Array;
  fileName: string;
  blobUrl: string;
}

interface DocxRenderState {
  bytesRef: Uint8Array;
  status: "ready" | "error";
  errorMessage: string;
}

const DOCX_MIME_TYPE =
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

/**
 * Renders Microsoft Word DOCX submissions into an isolated scrollable container using docx-preview.
 *
 * @param props raw DOCX bytes, file name, and download blob URL
 * @returns scrollable Word document preview or download fallback on error
 */
export default function DocxDocumentPreview({
  bytes,
  fileName,
  blobUrl,
}: DocxDocumentPreviewProps): ReactElement {
  const bodyContainerRef = useRef<HTMLDivElement | null>(null);
  const styleContainerRef = useRef<HTMLDivElement | null>(null);
  const [renderState, setRenderState] = useState<DocxRenderState | null>(null);

  useEffect(() => {
    let active = true;
    const bodyContainer = bodyContainerRef.current;
    const styleContainer = styleContainerRef.current;
    if (bodyContainer === null || styleContainer === null) {
      return undefined;
    }

    bodyContainer.replaceChildren();
    styleContainer.replaceChildren();

    const docxBlob = new Blob([bytes.slice()], { type: DOCX_MIME_TYPE });

    void renderAsync(docxBlob, bodyContainer, styleContainer, {
      inWrapper: true,
      ignoreWidth: false,
      ignoreHeight: false,
      breakPages: true,
      useBase64URL: true,
      className: "docx-preview-sheet",
    })
      .then(() => {
        if (!active) {
          return;
        }
        setRenderState({
          bytesRef: bytes,
          status: "ready",
          errorMessage: "",
        });
      })
      .catch((error: unknown) => {
        if (!active) {
          return;
        }
        bodyContainer.replaceChildren();
        styleContainer.replaceChildren();
        setRenderState({
          bytesRef: bytes,
          status: "error",
          errorMessage: toErrorMessage(error),
        });
      });

    return (): void => {
      active = false;
      bodyContainer.replaceChildren();
      styleContainer.replaceChildren();
    };
  }, [bytes]);

  const isCurrent = renderState !== null && renderState.bytesRef === bytes;
  const isError = isCurrent && renderState.status === "error";
  const isLoading = !isCurrent;

  return (
    <div className="flex-1 min-h-0 flex flex-col bg-base-200/60 relative">
      {isLoading && (
        <div className="p-6 flex flex-col items-center justify-center gap-3 text-center">
          <span className="loading loading-spinner loading-md" />
          <p className="text-xs opacity-75">Rendering Word document...</p>
        </div>
      )}

      {isError && (
        <div className="flex-1 min-h-[220px] max-h-[45vh] lg:min-h-[60vh] lg:max-h-none flex flex-col items-center justify-center gap-3 p-8 text-center">
          <p className="text-xs text-error">
            Unable to render {fileName}: {renderState.errorMessage}
          </p>
          <a
            href={blobUrl}
            download={fileName}
            className="btn btn-primary btn-sm"
          >
            Download
          </a>
        </div>
      )}

      <div ref={styleContainerRef} className="hidden" />
      <div
        ref={bodyContainerRef}
        aria-label={`Word document preview for ${fileName}`}
        className={`flex-1 min-h-[220px] max-h-[45vh] lg:min-h-[60vh] lg:max-h-none overflow-auto p-3 text-black ${
          isError ? "hidden" : ""
        }`}
      />
    </div>
  );
}
