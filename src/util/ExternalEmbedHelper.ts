/**
 * Identifies external hosting providers supported for inline iframe embedding.
 */
export type ExternalEmbedProvider =
  | "google-drive"
  | "google-docs"
  | "google-sheets"
  | "google-slides"
  | "youtube"
  | "figma"
  | "canva";

/**
 * Describes a validated embeddable external preview target.
 */
export interface ExternalEmbedTarget {
  provider: ExternalEmbedProvider;
  providerLabel: string;
  embedUrl: string;
  isVideoAspect: boolean;
}

const SAFE_ID_PATTERN = /^[A-Za-z0-9_-]{6,128}$/;

const FIGMA_PATH_PREFIXES: readonly string[] = [
  "/file/",
  "/design/",
  "/proto/",
  "/board/",
  "/slides/",
  "/deck/",
];

function parseHttpUrl(rawUrl: string): URL | null {
  const trimmed = rawUrl.trim();
  if (trimmed.length === 0) {
    return null;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

/**
 * Verifies that a URL uses an HTTP or HTTPS scheme safe for navigation links.
 *
 * @param rawUrl candidate external URL
 * @returns true when the URL is a valid HTTP or HTTPS address
 */
export function isSafeHttpUrl(rawUrl: string): boolean {
  return parseHttpUrl(rawUrl) !== null;
}

function resolveGoogleDriveEmbed(parsed: URL): ExternalEmbedTarget | null {
  const fileMatch = /^(?:\/u\/\d+)?\/file\/d\/([A-Za-z0-9_-]+)/.exec(
    parsed.pathname,
  );
  const queryId = parsed.searchParams.get("id");
  const fileId = fileMatch?.[1] ?? queryId ?? "";
  if (!SAFE_ID_PATTERN.test(fileId)) {
    return null;
  }
  return {
    provider: "google-drive",
    providerLabel: "Google Drive",
    embedUrl: `https://drive.google.com/file/d/${fileId}/preview`,
    isVideoAspect: false,
  };
}

function resolveGoogleDocsEmbed(parsed: URL): ExternalEmbedTarget | null {
  const docMatch = /^\/document(?:\/u\/\d+)?\/d\/([A-Za-z0-9_-]+)/.exec(
    parsed.pathname,
  );
  if (docMatch?.[1] !== undefined && SAFE_ID_PATTERN.test(docMatch[1])) {
    return {
      provider: "google-docs",
      providerLabel: "Google Docs",
      embedUrl: `https://docs.google.com/document/d/${docMatch[1]}/preview`,
      isVideoAspect: false,
    };
  }
  const sheetMatch = /^\/spreadsheets(?:\/u\/\d+)?\/d\/([A-Za-z0-9_-]+)/.exec(
    parsed.pathname,
  );
  if (sheetMatch?.[1] !== undefined && SAFE_ID_PATTERN.test(sheetMatch[1])) {
    return {
      provider: "google-sheets",
      providerLabel: "Google Sheets",
      embedUrl: `https://docs.google.com/spreadsheets/d/${sheetMatch[1]}/preview`,
      isVideoAspect: false,
    };
  }
  const slideMatch = /^\/presentation(?:\/u\/\d+)?\/d\/([A-Za-z0-9_-]+)/.exec(
    parsed.pathname,
  );
  if (slideMatch?.[1] !== undefined && SAFE_ID_PATTERN.test(slideMatch[1])) {
    return {
      provider: "google-slides",
      providerLabel: "Google Slides",
      embedUrl: `https://docs.google.com/presentation/d/${slideMatch[1]}/embed`,
      isVideoAspect: true,
    };
  }
  return null;
}

function extractYouTubeVideoId(parsed: URL, host: string): string {
  if (host === "youtu.be") {
    return (
      parsed.pathname.split("/").find((segment) => segment.length > 0) ?? ""
    );
  }
  if (parsed.pathname === "/watch") {
    return parsed.searchParams.get("v") ?? "";
  }
  const pathMatch = /^\/(?:embed|shorts|live)\/([A-Za-z0-9_-]+)/.exec(
    parsed.pathname,
  );
  return pathMatch?.[1] ?? "";
}

function resolveYouTubeEmbed(
  parsed: URL,
  host: string,
): ExternalEmbedTarget | null {
  const videoId = extractYouTubeVideoId(parsed, host);
  if (!SAFE_ID_PATTERN.test(videoId)) {
    return null;
  }
  return {
    provider: "youtube",
    providerLabel: "YouTube",
    embedUrl: `https://www.youtube-nocookie.com/embed/${videoId}`,
    isVideoAspect: true,
  };
}

function resolveFigmaEmbed(parsed: URL): ExternalEmbedTarget | null {
  const hasSupportedPath = FIGMA_PATH_PREFIXES.some((prefix) =>
    parsed.pathname.startsWith(prefix),
  );
  if (!hasSupportedPath) {
    return null;
  }
  return {
    provider: "figma",
    providerLabel: "Figma",
    embedUrl: `https://www.figma.com/embed?embed_host=share&url=${encodeURIComponent(parsed.toString())}`,
    isVideoAspect: false,
  };
}

function resolveCanvaEmbed(parsed: URL): ExternalEmbedTarget | null {
  const segments = parsed.pathname.split("/").filter(Boolean);
  if (segments[0] !== "design" || segments[1] === undefined) {
    return null;
  }
  const designId = segments[1];
  if (!SAFE_ID_PATTERN.test(designId)) {
    return null;
  }
  const tokenSegment =
    segments[2] !== undefined &&
    segments[2] !== "view" &&
    segments[2] !== "edit" &&
    segments[2] !== "watch" &&
    /^[A-Za-z0-9_-]{1,128}$/.test(segments[2])
      ? `/${segments[2]}`
      : "";
  const mode = segments.includes("watch") ? "watch" : "view";
  return {
    provider: "canva",
    providerLabel: "Canva",
    embedUrl: `https://www.canva.com/design/${designId}${tokenSegment}/${mode}?embed`,
    isVideoAspect: true,
  };
}

/**
 * Resolves a supported external submission link into an embeddable preview URL.
 *
 * @param rawUrl external submission URL
 * @returns embed target descriptor or null when unsupported or invalid
 */
export function resolveExternalEmbed(
  rawUrl: string,
): ExternalEmbedTarget | null {
  const parsed = parseHttpUrl(rawUrl);
  if (parsed === null) {
    return null;
  }
  const host = parsed.hostname.toLowerCase();

  if (host === "drive.google.com") {
    return resolveGoogleDriveEmbed(parsed);
  }
  if (host === "docs.google.com") {
    return resolveGoogleDocsEmbed(parsed);
  }
  if (
    host === "youtube.com" ||
    host === "www.youtube.com" ||
    host === "m.youtube.com" ||
    host === "youtube-nocookie.com" ||
    host === "www.youtube-nocookie.com" ||
    host === "youtu.be"
  ) {
    return resolveYouTubeEmbed(parsed, host);
  }
  if (host === "figma.com" || host === "www.figma.com") {
    return resolveFigmaEmbed(parsed);
  }
  if (host === "canva.com" || host === "www.canva.com") {
    return resolveCanvaEmbed(parsed);
  }
  return null;
}
