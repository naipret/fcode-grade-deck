import { useMemo, useState } from "react";
import type { ReactElement } from "react";
import {
  isSafeHttpUrl,
  resolveExternalEmbed,
} from "../../util/ExternalEmbedHelper";

interface ExternalEmbedPreviewProps {
  url: string;
  itemName: string;
}

/**
 * Renders an external submission link bar with an inline embed frame for supported providers.
 *
 * @param props external URL and submission item display name
 * @returns external link bar and optional embedded preview frame
 */
export function ExternalEmbedPreview({
  url,
  itemName,
}: ExternalEmbedPreviewProps): ReactElement {
  const [showEmbed, setShowEmbed] = useState<boolean>(true);
  const safeUrl = isSafeHttpUrl(url);
  const embedTarget = useMemo(() => resolveExternalEmbed(url), [url]);

  return (
    <div className="bg-base-100 border border-base-300 rounded-xl overflow-hidden flex flex-col shrink-0">
      <div className="bg-base-200 px-3.5 py-2.5 flex items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="text-xs font-semibold">Link</span>
            {embedTarget !== null && (
              <span className="badge badge-outline badge-xs">
                {embedTarget.providerLabel}
              </span>
            )}
          </div>
          <p className="text-xs opacity-75 truncate" title={url}>
            {url}
          </p>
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

      {embedTarget !== null && showEmbed && (
        <div className="border-t border-base-300 bg-base-200/40">
          <iframe
            title={`${embedTarget.providerLabel} preview for ${itemName}`}
            src={embedTarget.embedUrl}
            referrerPolicy="no-referrer"
            loading="lazy"
            allowFullScreen
            className={
              embedTarget.isVideoAspect
                ? "w-full aspect-video min-h-[280px] bg-black"
                : "w-full h-[60vh] bg-white"
            }
          />
        </div>
      )}
    </div>
  );
}
