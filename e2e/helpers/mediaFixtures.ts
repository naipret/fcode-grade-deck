import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import ExcelJS from "exceljs";
import JSZip from "jszip";

const TINY_PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=";

const TINY_WEBM_BASE64 =
  "GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQRChYECGFOAZwEAAAAAAAGsEU2bdLlNu4tTq4QVSalmU6yBbk27i1OrhBZUrmtTrIGTTbuLU6uEH0O2dVOsgdRNu4xTq4QcU7trU6yCAZrsrgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAVSalmoCrXsYMPQkBEiYRCzQAATYCGQ2hyb21lV0GGQ2hyb21lFlSua7yuuteBAXPFh2nNYDK9PeyDgQFV7oEBhoVWX1ZQOOCdsIEQuoEQU8CBAVWwkFWxgQFVuYECVbqBDVW7gQEfQ7Z1AQAAAAAAALrngQCg6KG9gQAAAPACAJ0BKhAAEAAABwiFhYiZhIgBJBATrVAfwB/QEGpvcP76eV//29J+gkTb/29L/+wAhiL0n/r4YHWhpqak7oEBpZ8QAgCdASoQABAAAAcIhYWImYSIASQQAGBrAP7/uoMAoMuhqoEAZgCxAQAAEAkgAMABgf+gYAYQ/m8f/xWsOs4v/Fb//1XHEyOg//qnIHWhmaaX7oEBpZLRAQAAEAkgAMAAwsF/oABAAAD7gQAcU7trjbuLs4EAt4b3gQHxgdQ=";

/**
 * Paths to generated synthetic media files for E2E preview verification.
 */
export interface GeneratedMediaFixtures {
  directory: string;
  pdfPath: string;
  docxPath: string;
  xlsxPath: string;
  csvPath: string;
  pngPath: string;
  svgPath: string;
  wavPath: string;
  webmPath: string;
  tsPath: string;
  htmlPath: string;
  zipPath: string;
  pptxPath: string;
  allFilePaths: string[];
  cleanup: () => void;
}

function buildTwoPagePdfBytes(): Uint8Array {
  const objects: string[] = [
    "1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
    "2 0 obj\n<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>\nendobj\n",
    "3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 144] /Contents 5 0 R /Resources << /Font << /F1 7 0 R >> >> >>\nendobj\n",
    "4 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 144] /Contents 6 0 R /Resources << /Font << /F1 7 0 R >> >> >>\nendobj\n",
    "5 0 obj\n<< /Length 44 >>\nstream\nBT /F1 18 Tf 24 80 Td (Page 1 E2E PDF) Tj ET\nendstream\nendobj\n",
    "6 0 obj\n<< /Length 44 >>\nstream\nBT /F1 18 Tf 24 80 Td (Page 2 E2E PDF) Tj ET\nendstream\nendobj\n",
    "7 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n",
  ];

  let body = "%PDF-1.4\n";
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(body, "utf8"));
    body += obj;
  }

  const xrefOffset = Buffer.byteLength(body, "utf8");
  let xref = `xref\n0 ${String(objects.length + 1)}\n0000000000 65535 f \n`;
  for (let idx = 1; idx < offsets.length; idx += 1) {
    const offset = offsets[idx] ?? 0;
    xref += `${String(offset).padStart(10, "0")} 00000 n \n`;
  }
  const trailer = `trailer\n<< /Size ${String(objects.length + 1)} /Root 1 0 R >>\nstartxref\n${String(xrefOffset)}\n%%EOF\n`;
  return new Uint8Array(Buffer.from(body + xref + trailer, "utf8"));
}

async function buildDocxBytes(): Promise<Uint8Array> {
  const zip = new JSZip();
  zip.file(
    "[Content_Types].xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`,
  );
  zip.file(
    "_rels/.rels",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`,
  );
  zip.file(
    "word/document.xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:p><w:r><w:t>E2E Word Document Heading</w:t></w:r></w:p>
    <w:p><w:r><w:t>Sample paragraph for docx preview</w:t></w:r></w:p>
  </w:body>
</w:document>`,
  );
  return zip.generateAsync({ type: "uint8array" });
}

async function buildWorkbookBytes(): Promise<Uint8Array> {
  const workbook = new ExcelJS.Workbook();
  const scoresSheet = workbook.addWorksheet("Scores");
  scoresSheet.addRow(["Candidate", "Points"]);
  scoresSheet.addRow(["Alice", 95]);
  const summarySheet = workbook.addWorksheet("Summary");
  summarySheet.addRow(["Metric", "Value"]);
  summarySheet.addRow(["Average", 95]);
  const buffer = await workbook.xlsx.writeBuffer();
  return new Uint8Array(buffer);
}

function buildWavBytes(): Uint8Array {
  const sampleCount = 800;
  const headerSize = 44;
  const bytes = new Uint8Array(headerSize + sampleCount);
  const view = new DataView(bytes.buffer);
  bytes.set(Buffer.from("RIFF", "ascii"), 0);
  view.setUint32(4, 36 + sampleCount, true);
  bytes.set(Buffer.from("WAVE", "ascii"), 8);
  bytes.set(Buffer.from("fmt ", "ascii"), 12);
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, 8000, true);
  view.setUint32(28, 8000, true);
  view.setUint16(32, 1, true);
  view.setUint16(34, 8, true);
  bytes.set(Buffer.from("data", "ascii"), 36);
  view.setUint32(40, sampleCount, true);
  bytes.fill(0x80, headerSize);
  return bytes;
}

async function buildSampleZipBytes(): Promise<Uint8Array> {
  const zip = new JSZip();
  zip.file("README.md", "# E2E Archive\n");
  zip.file("src/main.ts", "export const ok = true;\n");
  zip.file("nested/data.json", '{"status":"ok"}\n');
  return zip.generateAsync({ type: "uint8array" });
}

async function buildPptxStubBytes(): Promise<Uint8Array> {
  const zip = new JSZip();
  zip.file(
    "[Content_Types].xml",
    '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>',
  );
  return zip.generateAsync({ type: "uint8array" });
}

/**
 * Generates temporary synthetic sample files for every supported and fallback preview format.
 *
 * @returns file paths and cleanup callback
 */
export async function createMediaFixtures(): Promise<GeneratedMediaFixtures> {
  const directory = mkdtempSync(join(tmpdir(), "grade-deck-e2e-media-"));
  const pdfPath = join(directory, "01_sample.pdf");
  const docxPath = join(directory, "02_sample.docx");
  const xlsxPath = join(directory, "03_sample.xlsx");
  const csvPath = join(directory, "04_sample.csv");
  const pngPath = join(directory, "05_sample.png");
  const svgPath = join(directory, "06_sample.svg");
  const wavPath = join(directory, "07_sample.wav");
  const webmPath = join(directory, "08_sample.webm");
  const tsPath = join(directory, "09_sample.ts");
  const htmlPath = join(directory, "10_sample.html");
  const zipPath = join(directory, "11_sample.zip");
  const pptxPath = join(directory, "12_sample.pptx");

  writeFileSync(pdfPath, buildTwoPagePdfBytes());
  writeFileSync(docxPath, await buildDocxBytes());
  writeFileSync(xlsxPath, await buildWorkbookBytes());
  writeFileSync(
    csvPath,
    'Name,Role,Note\n"Alice, Nguyen",Lead,"Line 1"\nBob,Member,OK\n',
    "utf8",
  );
  writeFileSync(pngPath, Buffer.from(TINY_PNG_BASE64, "base64"));
  writeFileSync(
    svgPath,
    '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="40"><rect width="80" height="40" fill="#2563eb"/></svg>',
    "utf8",
  );
  writeFileSync(wavPath, buildWavBytes());
  writeFileSync(webmPath, Buffer.from(TINY_WEBM_BASE64, "base64"));
  writeFileSync(tsPath, "export const score: number = 10;\n", "utf8");
  writeFileSync(
    htmlPath,
    "<!doctype html><html><body><h1>Safe Preview</h1><script>window.__xss=1</script></body></html>\n",
    "utf8",
  );
  writeFileSync(zipPath, await buildSampleZipBytes());
  writeFileSync(pptxPath, await buildPptxStubBytes());

  return {
    directory,
    pdfPath,
    docxPath,
    xlsxPath,
    csvPath,
    pngPath,
    svgPath,
    wavPath,
    webmPath,
    tsPath,
    htmlPath,
    zipPath,
    pptxPath,
    allFilePaths: [
      pdfPath,
      docxPath,
      xlsxPath,
      csvPath,
      pngPath,
      svgPath,
      wavPath,
      webmPath,
      tsPath,
      htmlPath,
      zipPath,
      pptxPath,
    ],
    cleanup: (): void => {
      rmSync(directory, { recursive: true, force: true });
    },
  };
}
