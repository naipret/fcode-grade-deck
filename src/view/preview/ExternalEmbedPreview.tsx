import { useMemo, useState } from "react";
import type { ReactElement } from "react";
import {
  isSafeHttpUrl,
  resolveExternalEmbed,
} from "../../util/ExternalEmbedHelper";

interface ExternalEmbedPreviewProps {
  url: string;
  itemName: string;
  defaultExpanded?: boolean;
  fillHeight?: boolean;
}

/**
 * Renders a compact 1-line external link card with an optional inline embed frame for supported providers.
 *
 * @param props external URL, submission item display name, and embed layout flags
 * @returns external link card and optional embedded preview frame
 */
export function ExternalEmbedPreview({
  url,
  itemName,
  defaultExpanded = true,
  fillHeight = false,
}: ExternalEmbedPreviewProps): ReactElement {
  const [showEmbed, setShowEmbed] = useState<boolean>(defaultExpanded);
  const safeUrl = isSafeHttpUrl(url);
  const embedTarget = useMemo(() => resolveExternalEmbed(url), [url]);
  const expandFrame = embedTarget !== null && showEmbed;

  return (
    <div
      className={`bg-base-100 border border-base-300 rounded-xl overflow-hidden flex flex-col ${
        fillHeight && expandFrame ? "flex-1 min-h-0" : "shrink-0"
      }`}
    >
      <div className="bg-base-200 px-3.5 py-2 flex items-center justify-between gap-2.5">
        <div className="flex items-center gap-2 min-w-0 flex-1">
          <span className="text-xs font-semibold shrink-0">Link</span>
          {embedTarget !== null && (
            <span className="badge badge-outline badge-xs shrink-0">
              {embedTarget.providerLabel}
            </span>
          )}
          <span className="text-xs opacity-75 truncate min-w-0" title={url}>
            {url}
          </span>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {embedTarget !== null && (
            <button
              type="button"
              className="btn btn-xs btn-ghost"
              onClick={() => {
                setShowEmbed((prev) => !prev);
              }}
            >
              {showEmbed ? "Hide Embed" : "Show Embed"}
            </button>
          )}
          {safeUrl && (
            <a
              href={url}
              target="_blank"
              rel="noopener noreferrer"
              className="btn btn-xs btn-outline"
            >
              Open
            </a>
          )}
        </div>
      </div>

      {expandFrame && (
        <div
          className={`border-t border-base-300 bg-base-200/40 ${
            fillHeight ? "flex-1 min-h-0" : ""
          }`}
        >
          <iframe
            title={`${embedTarget.providerLabel} preview for ${itemName}`}
            src={embedTarget.embedUrl}
            referrerPolicy="no-referrer"
            loading="lazy"
            allowFullScreen
            className={
              fillHeight
                ? "w-full h-full min-h-[320px] bg-white"
                : embedTarget.isVideoAspect
                  ? "w-full aspect-video min-h-[280px] bg-black"
                  : "w-full h-[45vh] lg:h-[60vh] bg-white"
            }
          />
        </div>
      )}
    </div>
  );
}
