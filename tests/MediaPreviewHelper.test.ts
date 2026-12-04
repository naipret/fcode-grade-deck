import { describe, expect, it } from "vitest";
import {
  detectMediaKind,
  isSvgMedia,
  resolveMimeType,
  resolvePreviewKind,
} from "../src/util/MediaHelper";

describe("MediaHelper preview classification and MIME resolution", () => {
  it("resolves MIME types when browser omits type or reports octet-stream", () => {
    expect(resolveMimeType("report.pdf", "")).toBe("application/pdf");
    expect(resolveMimeType("report.pdf", "application/octet-stream")).toBe(
      "application/pdf",
    );
    expect(resolveMimeType("diagram.svg", "application/octet-stream")).toBe(
      "image/svg+xml",
    );
    expect(resolveMimeType("photo.avif", "")).toBe("image/avif");
    expect(resolveMimeType("bitmap.bmp", "")).toBe("image/bmp");
    expect(resolveMimeType("clip.mov", "")).toBe("video/quicktime");
    expect(resolveMimeType("voice.mp3", "")).toBe("audio/mpeg");
    expect(resolveMimeType("track.flac", "binary/octet-stream")).toBe(
      "audio/flac",
    );
    expect(resolveMimeType("essay.docx", "")).toBe(
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    );
    expect(resolveMimeType("grades.xlsx", "")).toBe(
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    );
    expect(resolveMimeType("bundle.zip", "")).toBe("application/zip");
    expect(resolveMimeType("main.ts", "")).toBe("text/typescript");
    expect(resolveMimeType("custom.pdf", "application/pdf")).toBe(
      "application/pdf",
    );
    expect(resolveMimeType("archive.unknown", "")).toBe(
      "application/octet-stream",
    );
  });

  it("classifies preview kinds across supported and explicitly unsupported formats", () => {
    expect(resolvePreviewKind("paper.pdf", "application/octet-stream")).toBe(
      "pdf",
    );
    expect(resolvePreviewKind("essay.docx", "application/octet-stream")).toBe(
      "docx",
    );
    expect(resolvePreviewKind("sheet.xlsx", "")).toBe("spreadsheet");
    expect(resolvePreviewKind("scores.csv", "")).toBe("spreadsheet");
    expect(resolvePreviewKind("project.zip", "")).toBe("archive");
    expect(resolvePreviewKind("vector.svg", "")).toBe("image");
    expect(resolvePreviewKind("hero.avif", "")).toBe("image");
    expect(resolvePreviewKind("scan.bmp", "")).toBe("image");
    expect(resolvePreviewKind("demo.mov", "")).toBe("video");
    expect(resolvePreviewKind("narration.m4a", "")).toBe("audio");
    expect(resolvePreviewKind("audio.ogg", "")).toBe("audio");
    expect(resolvePreviewKind("app.tsx", "")).toBe("text");
    expect(resolvePreviewKind("README.md", "")).toBe("text");
    expect(resolvePreviewKind("config.yaml", "")).toBe("text");
    expect(resolvePreviewKind("schema.sql", "")).toBe("text");
    expect(resolvePreviewKind("slides.pptx", "")).toBe("unsupported");
    expect(
      resolvePreviewKind(
        "slides.pptx",
        "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      ),
    ).toBe("unsupported");
    expect(resolvePreviewKind("legacy.ppt", "")).toBe("unsupported");
    expect(resolvePreviewKind("legacy.doc", "")).toBe("unsupported");
    expect(resolvePreviewKind("legacy.xls", "")).toBe("unsupported");
  });

  it("detects extended image extensions and SVG guards accurately", () => {
    expect(detectMediaKind("diagram.svg", "", "")).toBe("image");
    expect(detectMediaKind("photo.avif", "", "")).toBe("image");
    expect(detectMediaKind("bitmap.bmp", "", "")).toBe("image");
    expect(detectMediaKind("essay.docx", "", "")).toBe("binary");
    expect(isSvgMedia("diagram.svg", "application/octet-stream")).toBe(true);
    expect(isSvgMedia("diagram.bin", "image/svg+xml")).toBe(true);
    expect(isSvgMedia("photo.png", "image/png")).toBe(false);
  });
});
