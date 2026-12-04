import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import { parseZipArchivePreview } from "../src/util/ArchivePreviewHelper";
import { createExcelWorkbook } from "../src/util/ExcelJsHelper";
import {
  isSafeHttpUrl,
  resolveExternalEmbed,
} from "../src/util/ExternalEmbedHelper";
import {
  canOpenMediaInNewTab,
  detectMediaKind,
  isSvgMedia,
  resolveMimeType,
  resolvePreviewKind,
} from "../src/util/MediaHelper";
import { parseSpreadsheetPreview } from "../src/util/SpreadsheetPreviewHelper";
import { decodeTextPreview } from "../src/util/TextPreviewHelper";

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
    expect(resolveMimeType("main.ts", "video/mp2t")).toBe("text/typescript");
    expect(resolveMimeType("index.ts", "video/vnd.dlna.mpeg-tts")).toBe(
      "text/typescript",
    );
    expect(resolvePreviewKind("index.ts", "video/vnd.dlna.mpeg-tts")).toBe(
      "text",
    );
    expect(resolveMimeType("config.toml", "")).toBe("text/plain");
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
    expect(resolvePreviewKind("index.ts", "video/mp2t")).toBe("text");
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
    expect(detectMediaKind("index.ts", "video/mp2t", "")).toBe("binary");
    expect(isSvgMedia("diagram.svg", "application/octet-stream")).toBe(true);
    expect(isSvgMedia("diagram.bin", "image/svg+xml")).toBe(true);
    expect(isSvgMedia("photo.png", "image/png")).toBe(false);
    expect(canOpenMediaInNewTab("diagram.svg", "image/svg+xml")).toBe(false);
    expect(canOpenMediaInNewTab("page.html", "text/html")).toBe(false);
    expect(canOpenMediaInNewTab("feed.xml", "application/xml")).toBe(false);
    expect(canOpenMediaInNewTab("report.pdf", "application/pdf")).toBe(true);
    expect(canOpenMediaInNewTab("photo.png", "image/png")).toBe(true);
  });
});

describe("ExternalEmbedHelper URL resolution", () => {
  it("resolves Google Drive, Docs, Sheets, and Slides links", () => {
    expect(
      resolveExternalEmbed(
        "https://drive.google.com/file/d/1AbCdEfGhIjKlMnOp/view?usp=sharing",
      )?.embedUrl,
    ).toBe("https://drive.google.com/file/d/1AbCdEfGhIjKlMnOp/preview");
    expect(
      resolveExternalEmbed("https://drive.google.com/open?id=1AbCdEfGhIjKlMnOp")
        ?.embedUrl,
    ).toBe("https://drive.google.com/file/d/1AbCdEfGhIjKlMnOp/preview");
    expect(
      resolveExternalEmbed(
        "https://docs.google.com/document/d/1AbCdEfGhIjKlMnOp/edit",
      )?.embedUrl,
    ).toBe("https://docs.google.com/document/d/1AbCdEfGhIjKlMnOp/preview");
    expect(
      resolveExternalEmbed(
        "https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOp/edit#gid=0",
      )?.embedUrl,
    ).toBe("https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOp/preview");
    expect(
      resolveExternalEmbed(
        "https://docs.google.com/presentation/d/1AbCdEfGhIjKlMnOp/edit",
      )?.embedUrl,
    ).toBe("https://docs.google.com/presentation/d/1AbCdEfGhIjKlMnOp/embed");
    expect(
      resolveExternalEmbed(
        "https://drive.google.com/u/0/file/d/1AbCdEfGhIjKlMnOp/view",
      )?.embedUrl,
    ).toBe("https://drive.google.com/file/d/1AbCdEfGhIjKlMnOp/preview");
    expect(
      resolveExternalEmbed(
        "https://docs.google.com/document/u/1/d/1AbCdEfGhIjKlMnOp/edit",
      )?.embedUrl,
    ).toBe("https://docs.google.com/document/d/1AbCdEfGhIjKlMnOp/preview");
    expect(
      resolveExternalEmbed(
        "https://docs.google.com/spreadsheets/u/0/d/1AbCdEfGhIjKlMnOp/edit",
      )?.embedUrl,
    ).toBe("https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOp/preview");
    expect(
      resolveExternalEmbed(
        "https://docs.google.com/presentation/u/2/d/1AbCdEfGhIjKlMnOp/edit",
      )?.embedUrl,
    ).toBe("https://docs.google.com/presentation/d/1AbCdEfGhIjKlMnOp/embed");
  });

  it("resolves YouTube, Figma, and Canva links and rejects unsafe schemes", () => {
    expect(
      resolveExternalEmbed("https://www.youtube.com/watch?v=dQw4w9WgXcQ")
        ?.embedUrl,
    ).toBe("https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ");
    expect(resolveExternalEmbed("https://youtu.be/dQw4w9WgXcQ")?.embedUrl).toBe(
      "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ",
    );
    expect(
      resolveExternalEmbed("https://www.youtube.com/shorts/dQw4w9WgXcQ")
        ?.embedUrl,
    ).toBe("https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ");
    expect(
      resolveExternalEmbed("https://www.figma.com/design/abc123XYZ/Demo-File")
        ?.embedUrl,
    ).toBe(
      "https://www.figma.com/embed?embed_host=share&url=https%3A%2F%2Fwww.figma.com%2Fdesign%2Fabc123XYZ%2FDemo-File",
    );
    expect(
      resolveExternalEmbed(
        "https://www.canva.com/design/DAF1234567/shareToken/edit",
      )?.embedUrl,
    ).toBe("https://www.canva.com/design/DAF1234567/shareToken/view?embed");
    expect(resolveExternalEmbed("javascript:alert(1)")).toBeNull();
    expect(isSafeHttpUrl("javascript:alert(1)")).toBe(false);
    expect(isSafeHttpUrl("https://example.com/demo")).toBe(true);
    expect(resolveExternalEmbed("https://example.com/plain")).toBeNull();
  });
});

describe("TextPreviewHelper decoding and truncation", () => {
  it("decodes UTF-8 lines and truncates payloads exceeding the byte cap", () => {
    const encoder = new TextEncoder();
    const shortResult = decodeTextPreview(encoder.encode("line1\r\nline2"));
    expect(shortResult.truncated).toBe(false);
    expect(shortResult.lines).toEqual(["line1", "line2"]);

    const cappedResult = decodeTextPreview(encoder.encode("abcdefghij"), 4);
    expect(cappedResult.truncated).toBe(true);
    expect(cappedResult.displayedBytes).toBe(4);
    expect(cappedResult.totalBytes).toBe(10);
    expect(cappedResult.text).toBe("abcd");
  });
});

describe("SpreadsheetPreviewHelper XLSX and CSV parsing", () => {
  it("parses CSV previews with row and column caps", async () => {
    const csv = "ID,Name,Score,Extra\n1,Alice,90,A\n2,Bob,85,B\n3,Cara,95,C";
    const sheets = await parseSpreadsheetPreview(
      new TextEncoder().encode(csv),
      "grades.csv",
      2,
      3,
    );
    expect(sheets).toHaveLength(1);
    const sheet = sheets[0];
    expect(sheet?.headers).toEqual(["ID", "Name", "Score"]);
    expect(sheet?.rows).toEqual([
      ["1", "Alice", "90"],
      ["2", "Bob", "85"],
    ]);
    expect(sheet?.totalRowCount).toBe(3);
    expect(sheet?.truncatedRows).toBe(true);
    expect(sheet?.truncatedColumns).toBe(true);

    const mimeSheets = await parseSpreadsheetPreview(
      new TextEncoder().encode("A,B\n1,2"),
      "export",
      10,
      10,
      "text/csv",
    );
    expect(mimeSheets[0]?.headers).toEqual(["A", "B"]);
    expect(mimeSheets[0]?.rows).toEqual([["1", "2"]]);
  });

  it("handles large CSV payloads without exceeding the call stack", async () => {
    const lines: string[] = ["ID,Value"];
    for (let index = 0; index < 130000; index += 1) {
      lines.push(`${String(index)},ok`);
    }
    const sheets = await parseSpreadsheetPreview(
      new TextEncoder().encode(lines.join("\n")),
      "large.csv",
      5,
      10,
    );
    expect(sheets[0]?.totalRowCount).toBe(130000);
    expect(sheets[0]?.rows).toHaveLength(5);
    expect(sheets[0]?.truncatedRows).toBe(true);
  });

  it("parses multi-sheet XLSX workbooks with row capping", async () => {
    const workbook = await createExcelWorkbook();
    const firstSheet = workbook.addWorksheet("Summary");
    firstSheet.addRow(["Candidate", "Total"]);
    firstSheet.addRow(["Alice", 92]);
    firstSheet.addRow(["Bob", 81]);
    firstSheet.addRow(["Cara", 88]);

    const secondSheet = workbook.addWorksheet("Notes");
    secondSheet.addRow(["Key", "Value"]);
    secondSheet.addRow(["Round", "Final"]);

    const buffer = await workbook.xlsx.writeBuffer();
    const bytes = new Uint8Array(buffer);
    const sheets = await parseSpreadsheetPreview(bytes, "results.xlsx", 2, 10);

    expect(sheets).toHaveLength(2);
    expect(sheets[0]?.name).toBe("Summary");
    expect(sheets[0]?.headers).toEqual(["Candidate", "Total"]);
    expect(sheets[0]?.rows).toEqual([
      ["Alice", "92"],
      ["Bob", "81"],
    ]);
    expect(sheets[0]?.totalRowCount).toBe(3);
    expect(sheets[0]?.truncatedRows).toBe(true);
    expect(sheets[1]?.name).toBe("Notes");
    expect(sheets[1]?.rows).toEqual([["Round", "Final"]]);
  });
});

describe("ArchivePreviewHelper ZIP inspection", () => {
  it("lists archive entries with counts, sizes, and entry cap", async () => {
    const zip = new JSZip();
    zip.folder("src");
    zip.file("README.md", "hello world");
    zip.file("src/index.ts", "export const ok = true;");
    const bytes = await zip.generateAsync({ type: "uint8array" });

    const summary = await parseZipArchivePreview(bytes, 2);
    expect(summary.totalEntryCount).toBe(3);
    expect(summary.fileCount).toBe(2);
    expect(summary.folderCount).toBe(1);
    expect(summary.truncated).toBe(true);
    expect(summary.entries).toHaveLength(2);
    expect(summary.entries.map((entry) => entry.path)).toEqual([
      "README.md",
      "src/",
    ]);
  });

  it("rejects corrupted ZIP payloads with an error", async () => {
    const invalidBytes = new TextEncoder().encode("not a zip archive");
    await expect(parseZipArchivePreview(invalidBytes)).rejects.toThrow();
  });
});
