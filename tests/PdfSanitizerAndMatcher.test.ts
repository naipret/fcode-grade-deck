import { describe, expect, it } from "vitest";
import type { SubmissionItem } from "../src/model/DomainTypes";
import {
  extractSelectedFolderName,
  filterDirectFolderFiles,
  matchFilesToItems,
  matchFolderFilesByReference,
  normalizeForMatching,
} from "../src/util/FilenameMatcher";
import {
  findPdfHeaderOffset,
  isPdfMedia,
  sanitizePdfBytes,
} from "../src/util/PdfSanitizer";

function createItem(
  id: string,
  name: string,
  fileReference = "",
): SubmissionItem {
  return {
    id,
    name,
    email: "",
    tag: "",
    externalUrl: "",
    fileReference,
    metadata: {},
    media: null,
  };
}

describe("PdfSanitizer", () => {
  it("strips leading newline and whitespace bytes before %PDF-", () => {
    const encoder = new TextEncoder();
    const dirtyBytes = encoder.encode("\n%PDF-1.7\n1 0 obj\n");
    expect(findPdfHeaderOffset(dirtyBytes)).toBe(1);

    const cleanBytes = sanitizePdfBytes(dirtyBytes);
    const decoded = new TextDecoder().decode(cleanBytes);
    expect(decoded.startsWith("%PDF-1.7")).toBe(true);
  });

  it("strips UTF-8 BOM and arbitrary leading prefix bytes before %PDF-", () => {
    const body = new TextEncoder().encode("%PDF-1.4\n%%EOF");
    const prefixed = new Uint8Array([0xef, 0xbb, 0xbf, 0x0d, 0x0a, ...body]);
    const sanitized = sanitizePdfBytes(prefixed);
    expect(new TextDecoder().decode(sanitized)).toBe("%PDF-1.4\n%%EOF");
  });

  it("preserves already clean PDF buffers and detects PDF media types", () => {
    const clean = new TextEncoder().encode("%PDF-1.5\n");
    expect(sanitizePdfBytes(clean)).toBe(clean);
    expect(isPdfMedia("SUBMISSION.PDF", "")).toBe(true);
    expect(isPdfMedia("unknown.bin", "application/pdf")).toBe(true);
    expect(isPdfMedia("poster.png", "image/png")).toBe(false);
  });
});

describe("FilenameMatcher", () => {
  it("normalizes Vietnamese diacritics, spaces, ampersands, and en-dashes", () => {
    expect(normalizeForMatching("ST1001_Minh Hiền – Design & Notes.PDF")).toBe(
      "st1001 minh hien design notes",
    );
  });

  it("matches uppercase .PDF, ID prefixes, Vietnamese names, en-dash, and ampersands", () => {
    const items: SubmissionItem[] = [
      createItem("EX1001", "Trần Quốc Bảo", "EX1001_Tran_Quoc_Bao.pdf"),
      createItem("EX1002", "Lê Minh Hiền"),
      createItem("EX1003", "Phạm Gia & Huy"),
      createItem("EX1004", "Vũ Hoàng Nam"),
    ];

    const files = [
      { name: "EX1001_Tran_Quoc_Bao.PDF" },
      { name: "EX1002 – Lê Minh Hiền Portfolio.pdf" },
      { name: "Pham Gia & Huy - Resume.pdf" },
      { name: "EX1004_Vu_Hoang_Nam_v2.pdf" },
      { name: "Unrelated_Document.pdf" },
    ];

    const result = matchFilesToItems(items, files);
    expect(result.matched).toHaveLength(4);
    expect(result.unmatchedItemIds).toHaveLength(0);
    expect(result.unmatchedFiles.map((file) => file.name)).toEqual([
      "Unrelated_Document.pdf",
    ]);
  });

  it("matches folder files strictly inside the selected root folder across all supported file types", () => {
    const folderFiles = [
      {
        name: "sample-resume-01.pdf",
        webkitRelativePath: "pdfs/sample-resume-01.pdf",
      },
      {
        name: "poster_design.PNG",
        webkitRelativePath: "pdfs/poster_design.PNG",
      },
      {
        name: "report.docx",
        webkitRelativePath: "pdfs/report.docx",
      },
      {
        name: "nested_file.pdf",
        webkitRelativePath: "pdfs/sub/nested_file.pdf",
      },
    ];

    expect(extractSelectedFolderName(folderFiles)).toBe("pdfs");
    expect(
      filterDirectFolderFiles(folderFiles).map((file) => file.name),
    ).toEqual(["sample-resume-01.pdf", "poster_design.PNG", "report.docx"]);

    const items: SubmissionItem[] = [
      createItem("SUB-001", "Alice Nguyen", "pdfs/sample-resume-01.pdf"),
      createItem("SUB-002", "Bob Tran", "assets/poster_design.png"),
      createItem("SUB-003", "Carol Le", "report.docx"),
      createItem("SUB-004", "Nested Candidate", "pdfs/sub/nested_file.pdf"),
    ];

    const matched = matchFolderFilesByReference(items, folderFiles);
    expect(matched.matched.map((pair) => pair.itemId)).toEqual([
      "SUB-001",
      "SUB-002",
      "SUB-003",
    ]);
    expect(matched.unmatchedItemIds).toEqual(["SUB-004"]);
    expect(matched.unmatchedFiles).toHaveLength(0);
  });
});
