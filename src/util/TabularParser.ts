import { RubricSchema } from "../model/DomainSchemas";
import type {
  ColumnMapping,
  Criterion,
  Rubric,
  SubmissionItem,
} from "../model/DomainTypes";
import { createExcelWorkbook } from "./ExcelJsHelper";
import { detectMediaKind } from "./MediaHelper";

/**
 * Result of parsing a CSV or XLSX dataset file.
 */
export interface ParsedTabularData {
  headers: string[];
  rows: Record<string, string>[];
}

interface CsvParseState {
  rows: string[][];
  currentRow: string[];
  currentField: string;
  inQuotes: boolean;
  index: number;
}

/**
 * Parses RFC 4180 CSV text with UTF-8 BOM and multiline quoted field support.
 *
 * @param csvText raw CSV string
 * @returns matrix of rows and cell strings
 */
export function parseCsvText(csvText: string): string[][] {
  const cleaned = csvText.startsWith("\ufeff") ? csvText.slice(1) : csvText;
  const state: CsvParseState = {
    rows: [],
    currentRow: [],
    currentField: "",
    inQuotes: false,
    index: 0,
  };

  while (state.index < cleaned.length) {
    stepCsvCharacter(cleaned, state);
  }

  if (state.currentField.length > 0 || state.currentRow.length > 0) {
    state.currentRow.push(state.currentField);
    state.rows.push(state.currentRow);
  }

  return state.rows.filter((row) => row.some((cell) => cell.trim().length > 0));
}

function stepCsvCharacter(text: string, state: CsvParseState): void {
  const character = text.charAt(state.index);
  if (state.inQuotes) {
    handleQuotedCharacter(text, character, state);
    return;
  }
  handleUnquotedCharacter(text, character, state);
}

function handleQuotedCharacter(
  text: string,
  character: string,
  state: CsvParseState,
): void {
  if (character === '"' && text.charAt(state.index + 1) === '"') {
    state.currentField += '"';
    state.index += 2;
    return;
  }
  if (character === '"') {
    state.inQuotes = false;
    state.index += 1;
    return;
  }
  state.currentField += character;
  state.index += 1;
}

function handleUnquotedCharacter(
  text: string,
  character: string,
  state: CsvParseState,
): void {
  if (character === '"') {
    state.inQuotes = true;
    state.index += 1;
    return;
  }
  if (character === ",") {
    state.currentRow.push(state.currentField);
    state.currentField = "";
    state.index += 1;
    return;
  }
  if (character === "\r" || character === "\n") {
    state.currentRow.push(state.currentField);
    state.rows.push(state.currentRow);
    state.currentRow = [];
    state.currentField = "";
    state.index +=
      character === "\r" && text.charAt(state.index + 1) === "\n" ? 2 : 1;
    return;
  }
  state.currentField += character;
  state.index += 1;
}

/**
 * Escapes a single cell value for CSV serialization.
 *
 * @param value raw text value
 * @returns RFC 4180 safe CSV cell string
 */
export function escapeCsvCell(value: string): string {
  const needsQuotes =
    value.includes(",") ||
    value.includes('"') ||
    value.includes("\n") ||
    value.includes("\r");
  if (!needsQuotes) {
    return value;
  }
  return `"${value.replaceAll('"', '""')}"`;
}

/**
 * Parses uploaded .csv or .xlsx bytes into normalized column headers and row objects.
 *
 * @param bytes raw file bytes
 * @param fileName original file name used to distinguish CSV from XLSX
 * @returns headers list and row dictionaries keyed by header
 * @throws Error when workbook contains no readable rows
 */
export async function parseTabularBytes(
  bytes: Uint8Array,
  fileName: string,
): Promise<ParsedTabularData> {
  if (fileName.trim().toLowerCase().endsWith(".csv")) {
    const decoded = new TextDecoder("utf-8").decode(bytes);
    return matrixToTabularData(parseCsvText(decoded));
  }
  return parseXlsxBytes(bytes);
}

async function parseXlsxBytes(bytes: Uint8Array): Promise<ParsedTabularData> {
  const workbook = await createExcelWorkbook();
  const bufferCopy = new Uint8Array(bytes.byteLength);
  bufferCopy.set(bytes);
  await workbook.xlsx.load(bufferCopy.buffer);
  const sheet = workbook.worksheets[0];
  if (sheet === undefined) {
    throw new Error("The spreadsheet contains no worksheets.");
  }

  const matrix: string[][] = [];
  sheet.eachRow({ includeEmpty: false }, (row) => {
    const values = row.values;
    if (!Array.isArray(values)) {
      return;
    }
    const cells = values.slice(1).map((cell) => formatExcelCellValue(cell));
    matrix.push(cells);
  });

  return matrixToTabularData(matrix);
}

function formatExcelCellValue(value: unknown): string {
  if (value === null || value === undefined) {
    return "";
  }
  if (typeof value === "string") {
    return value.trim();
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (typeof value === "object") {
    return extractObjectCellText(value as Record<string, unknown>);
  }
  return "";
}

function extractObjectCellText(record: Record<string, unknown>): string {
  if (typeof record.text === "string") {
    return record.text.trim();
  }
  if (typeof record.hyperlink === "string") {
    return record.hyperlink.trim();
  }
  if (Array.isArray(record.richText)) {
    return record.richText
      .map((part) => {
        if (typeof part === "object" && part !== null) {
          const textValue = (part as Record<string, unknown>).text;
          return typeof textValue === "string" ? textValue : "";
        }
        return "";
      })
      .join("")
      .trim();
  }
  if (record.result !== undefined) {
    return formatExcelCellValue(record.result);
  }
  return "";
}

function matrixToTabularData(matrix: string[][]): ParsedTabularData {
  const headerRow = matrix[0];
  if (headerRow === undefined || headerRow.length === 0) {
    throw new Error("The dataset file has no header row.");
  }
  const headers = headerRow.map((header, index) => {
    const trimmed = header.trim();
    return trimmed.length > 0 ? trimmed : `Column_${String(index + 1)}`;
  });

  const rows: Record<string, string>[] = [];
  for (let rowIndex = 1; rowIndex < matrix.length; rowIndex += 1) {
    const rawRow = matrix[rowIndex];
    if (rawRow === undefined) {
      continue;
    }
    const rowRecord: Record<string, string> = {};
    for (let colIndex = 0; colIndex < headers.length; colIndex += 1) {
      const header = headers[colIndex];
      if (header !== undefined) {
        rowRecord[header] = (rawRow[colIndex] ?? "").trim();
      }
    }
    rows.push(rowRecord);
  }

  return { headers, rows };
}

/**
 * Infers default ColumnMapping values from arbitrary spreadsheet header names.
 *
 * @param headers list of spreadsheet column names
 * @returns best-effort ColumnMapping structure
 */
export function inferColumnMapping(headers: readonly string[]): ColumnMapping {
  return {
    id: findMatchingHeader(headers, [
      "student id",
      "item id",
      "submission id",
      "id",
      "code",
    ]),
    name: findMatchingHeader(headers, [
      "full name",
      "name",
      "candidate",
      "team",
      "title",
      "first name",
    ]),
    email: findMatchingHeader(headers, ["personal email", "email", "mail"]),
    tag: findMatchingHeader(headers, [
      "tag",
      "cohort",
      "track",
      "category",
      "semester",
      "major",
    ]),
    externalUrl: findMatchingHeader(headers, [
      "url",
      "link",
      "github",
      "figma",
      "demo",
      "website",
      "facebook url",
    ]),
    fileReference: findMatchingHeader(headers, [
      "pdf file",
      "file",
      "filename",
      "file reference",
      "attachment",
      "resume",
      "document",
    ]),
  };
}

function findMatchingHeader(
  headers: readonly string[],
  candidates: readonly string[],
): string {
  const lowerPairs = headers.map((header) => ({
    original: header,
    lower: header.trim().toLowerCase(),
  }));

  for (const candidate of candidates) {
    const exact = lowerPairs.find((entry) => entry.lower === candidate);
    if (exact !== undefined) {
      return exact.original;
    }
  }

  for (const candidate of candidates) {
    const partial = lowerPairs.find((entry) => entry.lower.includes(candidate));
    if (partial !== undefined) {
      return partial.original;
    }
  }

  return "";
}

/**
 * Converts parsed spreadsheet rows into SubmissionItem models using the chosen column mapping.
 *
 * @param rows parsed spreadsheet row records
 * @param mapping selected column mapping
 * @returns array of normalized SubmissionItem objects
 */
export function buildItemsFromRows(
  rows: readonly Record<string, string>[],
  mapping: ColumnMapping,
): SubmissionItem[] {
  const mappedHeaders = new Set(
    [
      mapping.id,
      mapping.name,
      mapping.email,
      mapping.tag,
      mapping.externalUrl,
      mapping.fileReference,
    ].filter((value) => value.length > 0),
  );

  return rows.map((row, index) =>
    buildSingleItem(row, index, mapping, mappedHeaders),
  );
}

function buildSingleItem(
  row: Record<string, string>,
  index: number,
  mapping: ColumnMapping,
  mappedHeaders: Set<string>,
): SubmissionItem {
  const rawId = mapping.id.length > 0 ? (row[mapping.id] ?? "").trim() : "";
  const id = rawId.length > 0 ? rawId : `ITEM-${String(index + 1)}`;
  const name = resolveItemName(row, mapping, id);
  const email =
    mapping.email.length > 0 ? (row[mapping.email] ?? "").trim() : "";
  const tag = mapping.tag.length > 0 ? (row[mapping.tag] ?? "").trim() : "";
  const externalUrl =
    mapping.externalUrl.length > 0
      ? (row[mapping.externalUrl] ?? "").trim()
      : "";
  const fileReference =
    mapping.fileReference.length > 0
      ? (row[mapping.fileReference] ?? "").trim()
      : "";

  const metadata: Record<string, string> = {};
  for (const [key, value] of Object.entries(row)) {
    if (!mappedHeaders.has(key) && value.trim().length > 0) {
      metadata[key] = value.trim();
    }
  }

  const detectedKind = detectMediaKind(fileReference, "", externalUrl);
  const media =
    detectedKind === "link" && externalUrl.length > 0
      ? {
          fileName: externalUrl,
          mimeType: "text/uri-list",
          byteLength: 0,
          kind: "link" as const,
        }
      : null;

  return {
    id,
    name,
    email,
    tag,
    externalUrl,
    fileReference,
    metadata,
    media,
  };
}

function resolveItemName(
  row: Record<string, string>,
  mapping: ColumnMapping,
  fallbackId: string,
): string {
  const firstNameHeader = findHeaderKeyIgnoreCase(row, "first name");
  const lastNameHeader = findHeaderKeyIgnoreCase(row, "last name");
  const primaryValue =
    mapping.name.length > 0 ? (row[mapping.name] ?? "").trim() : "";

  if (
    mapping.name.toLowerCase() === "first name" &&
    firstNameHeader !== null &&
    lastNameHeader !== null
  ) {
    const combined =
      `${row[lastNameHeader] ?? ""} ${row[firstNameHeader] ?? ""}`.trim();
    if (combined.length > 0) {
      return combined;
    }
  }

  if (primaryValue.length > 0) {
    return primaryValue;
  }

  if (firstNameHeader !== null || lastNameHeader !== null) {
    const combined =
      `${lastNameHeader !== null ? (row[lastNameHeader] ?? "") : ""} ${firstNameHeader !== null ? (row[firstNameHeader] ?? "") : ""}`.trim();
    if (combined.length > 0) {
      return combined;
    }
  }

  return fallbackId;
}

function findHeaderKeyIgnoreCase(
  row: Record<string, string>,
  targetLower: string,
): string | null {
  for (const key of Object.keys(row)) {
    if (key.trim().toLowerCase() === targetLower) {
      return key;
    }
  }
  return null;
}

/**
 * Parses a rubric CSV file supporting category, name, description, notes, maxScore, minScore, and quickScores.
 *
 * @param csvText raw CSV content
 * @param rubricName optional display title for the imported rubric
 * @returns validated Rubric object
 * @throws Error when no criteria rows exist
 */
export function parseRubricCsv(
  csvText: string,
  rubricName = "Imported Rubric",
): Rubric {
  const matrix = parseCsvText(csvText);
  const { headers, rows } = matrixToTabularData(matrix);
  const categoryCol = findMatchingHeader(headers, ["category", "section"]);
  const nameCol = findMatchingHeader(headers, ["name", "criterion", "title"]);
  const descCol = findMatchingHeader(headers, ["description", "details"]);
  const notesCol = findMatchingHeader(headers, [
    "notes",
    "penalty",
    "guidance",
  ]);
  const maxCol = findMatchingHeader(headers, ["maxscore", "max score", "max"]);
  const minCol = findMatchingHeader(headers, ["minscore", "min score", "min"]);
  const quickCol = findMatchingHeader(headers, [
    "quickscores",
    "quick scores",
    "presets",
  ]);

  const criteria: Criterion[] = rows.map((row, index) =>
    buildCriterionFromRow(row, index, {
      categoryCol,
      nameCol,
      descCol,
      notesCol,
      maxCol,
      minCol,
      quickCol,
    }),
  );

  if (criteria.length === 0) {
    throw new Error("The rubric CSV contains no criterion rows.");
  }

  return {
    id: `imported-${String(Date.now())}`,
    name: rubricName,
    description: "Imported from CSV rubric definition.",
    criteria,
  };
}

interface RubricColumnNames {
  categoryCol: string;
  nameCol: string;
  descCol: string;
  notesCol: string;
  maxCol: string;
  minCol: string;
  quickCol: string;
}

function buildCriterionFromRow(
  row: Record<string, string>,
  index: number,
  columns: RubricColumnNames,
): Criterion {
  const rawName =
    columns.nameCol.length > 0 ? (row[columns.nameCol] ?? "") : "";
  const maxParsed = parseNumberOrDefault(
    columns.maxCol.length > 0 ? (row[columns.maxCol] ?? "") : "",
    10,
  );
  const rawMin =
    columns.minCol.length > 0 ? (row[columns.minCol] ?? "").trim() : "0";
  const minScore = parseNullableMinScore(rawMin);
  const quickScores = parseQuickScores(
    columns.quickCol.length > 0 ? (row[columns.quickCol] ?? "") : "",
    maxParsed,
    minScore,
  );

  return {
    id: `criterion-${String(index + 1)}`,
    category:
      columns.categoryCol.length > 0 &&
      (row[columns.categoryCol] ?? "").length > 0
        ? (row[columns.categoryCol] ?? "General")
        : "General",
    name: rawName.length > 0 ? rawName : `Criterion ${String(index + 1)}`,
    description: columns.descCol.length > 0 ? (row[columns.descCol] ?? "") : "",
    notes: columns.notesCol.length > 0 ? (row[columns.notesCol] ?? "") : "",
    maxScore: maxParsed,
    minScore,
    quickScores,
  };
}

function parseNumberOrDefault(rawValue: string, fallback: number): number {
  const parsed = Number(rawValue.trim());
  return Number.isFinite(parsed) ? parsed : fallback;
}

function parseNullableMinScore(rawMin: string): number | null {
  if (rawMin === "?" || rawMin.toLowerCase() === "null") {
    return null;
  }
  if (rawMin.length === 0) {
    return 0;
  }
  const parsed = Number(rawMin);
  return Number.isFinite(parsed) ? parsed : 0;
}

function parseQuickScores(
  rawQuick: string,
  maxScore: number,
  minScore: number | null,
): number[] {
  const parts = rawQuick
    .split(/[;|,\s]+/)
    .map((token) => Number(token.trim()))
    .filter((value) => Number.isFinite(value));
  if (parts.length > 0) {
    return parts;
  }
  const values = new Set<number>();
  if (minScore !== null) {
    values.add(minScore);
  }
  values.add(0);
  values.add(maxScore);
  return Array.from(values).sort((left, right) => left - right);
}

/**
 * Exports a Rubric definition to portable CSV format.
 *
 * @param rubric rubric object to serialize
 * @returns CSV formatted string with headers
 */
export function serializeRubricCsv(rubric: Rubric): string {
  const header = [
    "category",
    "name",
    "description",
    "notes",
    "maxScore",
    "minScore",
    "quickScores",
  ].join(",");

  const lines = rubric.criteria.map((criterion) =>
    [
      escapeCsvCell(criterion.category),
      escapeCsvCell(criterion.name),
      escapeCsvCell(criterion.description),
      escapeCsvCell(criterion.notes),
      String(criterion.maxScore),
      criterion.minScore === null ? "?" : String(criterion.minScore),
      escapeCsvCell(criterion.quickScores.join(";")),
    ].join(","),
  );

  return [header, ...lines].join("\n");
}

/**
 * Parses and validates a JSON string representing a Rubric definition.
 *
 * @param jsonText raw JSON text
 * @returns validated Rubric object
 * @throws Error when JSON syntax or schema validation fails
 */
export function parseRubricJson(jsonText: string): Rubric {
  const parsed: unknown = JSON.parse(jsonText);
  return RubricSchema.parse(parsed);
}

/**
 * Serializes a Rubric definition into formatted JSON text.
 *
 * @param rubric rubric object to export
 * @returns indented JSON string
 */
export function serializeRubricJson(rubric: Rubric): string {
  return JSON.stringify(rubric, null, 2);
}
