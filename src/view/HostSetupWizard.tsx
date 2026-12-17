import { useEffect, useMemo, useRef, useState } from "react";
import type { ChangeEvent, ReactElement, SyntheticEvent } from "react";
import type ExcelJS from "exceljs";
import {
  MAX_CRITERION_CATEGORY_LENGTH,
  MAX_CRITERION_NAME_LENGTH,
  MAX_CRITERION_TEXT_LENGTH,
  MAX_EXTERNAL_URL_LENGTH,
  MAX_ITEM_EMAIL_LENGTH,
  MAX_ITEM_ID_LENGTH,
  MAX_ITEM_NAME_LENGTH,
  MAX_ITEM_TAG_LENGTH,
  MAX_PASSWORD_LENGTH,
  MAX_ROOM_TITLE_LENGTH,
  MIN_PASSWORD_LENGTH,
} from "../config/AppLimits";
import {
  createDefaultRoomRules,
  parseRoomRulesJson,
  serializeRoomRules,
} from "../config/DefaultRules";
import type { RoomController } from "../controller/RoomController";
import { computeRubricMaxTotal } from "../controller/ScoringEngine";
import { RoomBackupSchema } from "../model/DomainSchemas";
import type {
  ColumnMapping,
  Criterion,
  MediaUploadEntry,
  RoomRules,
  Rubric,
  RubricColumnMapping,
  SubmissionItem,
} from "../model/DomainTypes";
import { generateRoomId } from "../util/CryptoHelper";
import { saveJudgeName } from "../util/DraftStorage";
import {
  extractSelectedFolderName,
  filterDirectFolderFiles,
  matchFilesToItems,
  matchFolderFilesByReference,
} from "../util/FilenameMatcher";
import { toErrorMessage } from "../util/GuardHelper";
import { detectMediaKind, resolveMimeType } from "../util/MediaHelper";
import {
  buildItemsFromRows,
  buildRubricFromRows,
  buildRubricWorkbookBytes,
  buildSubmissionsWorkbookBytes,
  inferColumnMapping,
  inferRubricColumnMapping,
  loadXlsxWorkbook,
  parseLoadedXlsxWorkbook,
  parseTabularBytes,
  serializeRubricCsv,
  serializeSubmissionsCsv,
} from "../util/TabularParser";
import { ConfirmDialog } from "./components/ConfirmDialog";
import {
  CriterionFormModal,
  type CriterionFormSubmitPayload,
  type CriterionFormValues,
} from "./components/CriterionFormModal";
import { FormFieldHeader } from "./components/FormFieldHeader";
import { HelpTooltip } from "./components/HelpTooltip";
import { ModalDialog } from "./components/ModalDialog";
import { PasswordInput } from "./components/PasswordInput";
import { ReorderButtons } from "./components/ReorderButtons";
import {
  RoomRulesFormFields,
  type RoomRulesFieldValues,
} from "./components/RoomRulesFormFields";
import {
  SortableHeader,
  type SortDirection,
} from "./components/SortableHeader";
import {
  SubmissionFormModal,
  type SubmissionFormSubmitPayload,
  type SubmissionFormValues,
} from "./components/SubmissionFormModal";
import { toggleTableSort } from "./components/TableSortHelper";
import { TableToolbar } from "./components/TableToolbar";
import { TooltipWrapper } from "./components/TooltipWrapper";
import { navigateToHash } from "./RouterHelper";

interface HostSetupWizardProps {
  controller: RoomController;
  initialJudgeName: string;
  judgeId: string;
  onJudgeNameChange: (name: string) => void;
  onRoomReady: (isHost: boolean) => void;
}

type WizardStep = 1 | 2 | 3;
type WizardRubricSortKey = "index" | "category" | "name" | "range";
type WizardSubmissionSortKey = "index" | "id" | "name" | "tag";

interface EditableSubmissionRow {
  rowKey: string;
  item: SubmissionItem;
  attachedFile: File | null;
}

interface RoomInfoFieldErrors {
  title?: string;
  password?: string;
  hostPassword?: string;
}

interface WizardCriterionModalTarget {
  readonly mode: "add" | "edit";
  readonly index: number | null;
  readonly id: string;
  readonly initialValues: CriterionFormValues;
}

interface WizardSubmissionModalTarget {
  readonly mode: "add" | "edit";
  readonly index: number | null;
  readonly rowKey: string;
  readonly fileReference: string;
  readonly existingAttachedFile: File | null;
  readonly initialValues: SubmissionFormValues;
}

type NumericRuleFieldKey =
  | "judgesPerItem"
  | "passCutoff"
  | "totalDiffThreshold"
  | "criterionDiffThreshold"
  | "lockTimeoutSeconds"
  | "heartbeatIntervalSeconds";

type NumericRuleDrafts = Partial<Record<NumericRuleFieldKey, string>>;

function parseFiniteNumericRuleInput(raw: string): number | null {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return null;
  }
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : null;
}

function formatWizardCriterionDetails(criterion: Criterion): string | null {
  const parts: string[] = [];
  if (criterion.description.trim().length > 0) {
    parts.push(criterion.description.trim());
  }
  if (criterion.notes.trim().length > 0) {
    parts.push(`Notes: ${criterion.notes.trim()}`);
  }
  return parts.length > 0 ? parts.join(" · ") : null;
}

let nextSubmissionRowKeyCounter = 1;

function createSubmissionRowKey(): string {
  nextSubmissionRowKeyCounter += 1;
  return `sub-row-${String(Date.now())}-${String(nextSubmissionRowKeyCounter)}`;
}

function createInitialRubric(): Rubric {
  return {
    id: `rubric-${String(Date.now())}`,
    criteria: [],
  };
}

function createEmptyRubricMapping(): RubricColumnMapping {
  return {
    category: "",
    name: "",
    description: "",
    notes: "",
    maxScore: "",
    minScore: "",
  };
}

function createEmptySubmissionMapping(): ColumnMapping {
  return {
    id: "",
    name: "",
    email: "",
    tag: "",
    externalUrl: "",
    fileReference: "",
  };
}

function parseHeaderRowInput(raw: string): number | null {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) {
    return null;
  }
  const parsed = Number(trimmed);
  if (!Number.isInteger(parsed) || parsed < 1) {
    return null;
  }
  return parsed;
}

function deriveNameFromFilename(fileName: string): {
  id: string;
  name: string;
} {
  const stem = fileName.replace(/\.[^/.]+$/, "").trim();
  const idMatch = /^([A-Za-z0-9-]+)[_\s]+(.+)$/.exec(stem);
  if (idMatch?.[1] !== undefined && idMatch[2] !== undefined) {
    return {
      id: idMatch[1].trim(),
      name: idMatch[2].replaceAll(/[_-]+/g, " ").trim(),
    };
  }
  return {
    id:
      stem.replaceAll(/\s+/g, "-").slice(0, 24) || `ITEM-${String(Date.now())}`,
    name: stem.replaceAll(/[_-]+/g, " ").trim() || fileName,
  };
}

/**
 * Renders the 3-step Host Setup Wizard for Rubric, Submissions, and Rules.
 *
 * @param props controller, initial judge name, and session callbacks
 * @returns host setup wizard component
 */
export function HostSetupWizard({
  controller,
  initialJudgeName,
  judgeId,
  onJudgeNameChange,
  onRoomReady,
}: HostSetupWizardProps): ReactElement {
  const [step, setStep] = useState<WizardStep>(1);
  const [roomId, setRoomId] = useState<string>(() => generateRoomId());
  const [title, setTitle] = useState<string>("Grading Session");
  const [password, setPassword] = useState<string>("");
  const [hostPassword, setHostPassword] = useState<string>("");

  const [rubric, setRubric] = useState<Rubric>(() => createInitialRubric());
  const [rubricSearch, setRubricSearch] = useState<string>("");
  const [rubricSortKey, setRubricSortKey] =
    useState<WizardRubricSortKey>("index");
  const [rubricSortDir, setRubricSortDir] = useState<SortDirection>("asc");
  const [criterionModal, setCriterionModal] =
    useState<WizardCriterionModalTarget | null>(null);
  const [criterionModalError, setCriterionModalError] = useState<string | null>(
    null,
  );
  const [submissionRows, setSubmissionRows] = useState<EditableSubmissionRow[]>(
    [],
  );
  const [submissionSearch, setSubmissionSearch] = useState<string>("");
  const [submissionSortKey, setSubmissionSortKey] =
    useState<WizardSubmissionSortKey>("index");
  const [submissionSortDir, setSubmissionSortDir] =
    useState<SortDirection>("asc");
  const [submissionModal, setSubmissionModal] =
    useState<WizardSubmissionModalTarget | null>(null);
  const [submissionModalError, setSubmissionModalError] = useState<
    string | null
  >(null);
  const [roomInfoErrors, setRoomInfoErrors] = useState<RoomInfoFieldErrors>({});
  const [rules, setRules] = useState<RoomRules>(() => createDefaultRoomRules());
  const [ruleNumericDrafts, setRuleNumericDrafts] = useState<NumericRuleDrafts>(
    {},
  );
  const [relaysText, setRelaysText] = useState<string>("");
  const [iceServersJson, setIceServersJson] = useState<string>(() =>
    JSON.stringify(createDefaultRoomRules().iceServers, null, 2),
  );

  const [rubricMappingOpen, setRubricMappingOpen] = useState<boolean>(false);
  const [pendingRubricFileName, setPendingRubricFileName] =
    useState<string>("");
  const [pendingRubricBytes, setPendingRubricBytes] =
    useState<Uint8Array | null>(null);
  const [pendingRubricWorkbook, setPendingRubricWorkbook] =
    useState<ExcelJS.Workbook | null>(null);
  const [pendingRubricSheetNames, setPendingRubricSheetNames] = useState<
    string[]
  >([]);
  const [pendingRubricSheetName, setPendingRubricSheetName] =
    useState<string>("");
  const [pendingRubricHeaderRowInput, setPendingRubricHeaderRowInput] =
    useState<string>("1");
  const [pendingRubricModalError, setPendingRubricModalError] = useState<
    string | null
  >(null);
  const [isReparsingRubric, setIsReparsingRubric] = useState<boolean>(false);
  const [pendingRubricHeaders, setPendingRubricHeaders] = useState<string[]>(
    [],
  );
  const [pendingRubricRows, setPendingRubricRows] = useState<
    Record<string, string>[]
  >([]);
  const [pendingRubricMapping, setPendingRubricMapping] =
    useState<RubricColumnMapping>(() => createEmptyRubricMapping());

  const [submissionMappingOpen, setSubmissionMappingOpen] =
    useState<boolean>(false);
  const [pendingSubmissionFileName, setPendingSubmissionFileName] =
    useState<string>("");
  const [pendingSubmissionBytes, setPendingSubmissionBytes] =
    useState<Uint8Array | null>(null);
  const [pendingSubmissionWorkbook, setPendingSubmissionWorkbook] =
    useState<ExcelJS.Workbook | null>(null);
  const [pendingSubmissionSheetNames, setPendingSubmissionSheetNames] =
    useState<string[]>([]);
  const [pendingSubmissionSheetName, setPendingSubmissionSheetName] =
    useState<string>("");
  const [pendingSubmissionHeaderRowInput, setPendingSubmissionHeaderRowInput] =
    useState<string>("1");
  const [pendingSubmissionModalError, setPendingSubmissionModalError] =
    useState<string | null>(null);
  const [isReparsingSubmission, setIsReparsingSubmission] =
    useState<boolean>(false);
  const [pendingHeaders, setPendingHeaders] = useState<string[]>([]);
  const [pendingRows, setPendingRows] = useState<Record<string, string>[]>([]);
  const [pendingMapping, setPendingMapping] = useState<ColumnMapping>(() =>
    createEmptySubmissionMapping(),
  );
  const [pendingFolderFiles, setPendingFolderFiles] = useState<File[]>([]);
  const [pendingFolderName, setPendingFolderName] = useState<string>("");
  const [pendingFolderSelected, setPendingFolderSelected] =
    useState<boolean>(false);

  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [isExporting, setIsExporting] = useState<boolean>(false);
  const [exportTarget, setExportTarget] = useState<
    "rubric" | "submissions" | null
  >(null);
  const [confirmClearTarget, setConfirmClearTarget] = useState<
    "rubric" | "submissions" | null
  >(null);

  const rubricInputRef = useRef<HTMLInputElement | null>(null);
  const datasetInputRef = useRef<HTMLInputElement | null>(null);
  const filesInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const rulesInputRef = useRef<HTMLInputElement | null>(null);
  const backupInputRef = useRef<HTMLInputElement | null>(null);
  const replaceFileTargetRef = useRef<number | null>(null);
  const replaceFileInputRef = useRef<HTMLInputElement | null>(null);
  const titleInputRef = useRef<HTMLInputElement | null>(null);
  const passwordInputRef = useRef<HTMLInputElement | null>(null);
  const hostPasswordInputRef = useRef<HTMLInputElement | null>(null);
  const rubricReparseTimerRef = useRef<number | null>(null);
  const submissionReparseTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return (): void => {
      if (rubricReparseTimerRef.current !== null) {
        window.clearTimeout(rubricReparseTimerRef.current);
      }
      if (submissionReparseTimerRef.current !== null) {
        window.clearTimeout(submissionReparseTimerRef.current);
      }
    };
  }, []);

  const attachedCount = useMemo(
    () => submissionRows.filter((row) => row.attachedFile !== null).length,
    [submissionRows],
  );

  const uniqueCategoryCount = useMemo(
    () =>
      new Set(
        rubric.criteria.map(
          (criterion) => criterion.category.trim() || "General",
        ),
      ).size,
    [rubric.criteria],
  );

  const folderMatchPreview = useMemo(() => {
    if (
      !submissionMappingOpen ||
      pendingMapping.fileReference.length === 0 ||
      !pendingFolderSelected
    ) {
      return null;
    }
    const previewItems = buildItemsFromRows(pendingRows, pendingMapping);
    const referencedCount = previewItems.filter(
      (item) => item.fileReference.trim().length > 0,
    ).length;
    const result = matchFolderFilesByReference(
      previewItems,
      pendingFolderFiles,
    );
    return {
      matchedCount: result.matched.length,
      referencedCount,
    };
  }, [
    pendingFolderFiles,
    pendingFolderSelected,
    pendingMapping,
    pendingRows,
    submissionMappingOpen,
  ]);

  const handleFolderInputRef = (node: HTMLInputElement | null): void => {
    folderInputRef.current = node;
    if (node !== null) {
      node.setAttribute("webkitdirectory", "");
      node.setAttribute("directory", "");
    }
  };

  const openAddCriterionModal = (): void => {
    setErrorMessage(null);
    setCriterionModalError(null);
    setCriterionModal({
      mode: "add",
      index: null,
      id: `criterion-${String(Date.now())}-${String(rubric.criteria.length + 1)}`,
      initialValues: {
        category: "General",
        name: "",
        description: "",
        notes: "",
        minText: "0",
        maxText: "10",
      },
    });
  };

  const openEditCriterionModal = (
    criterion: Criterion,
    index: number,
  ): void => {
    setErrorMessage(null);
    setCriterionModalError(null);
    setCriterionModal({
      mode: "edit",
      index,
      id: criterion.id,
      initialValues: {
        category: criterion.category,
        name: criterion.name,
        description: criterion.description,
        notes: criterion.notes,
        minText: criterion.minScore === null ? "?" : String(criterion.minScore),
        maxText: String(criterion.maxScore),
      },
    });
  };

  const handleCriterionModalSubmit = (
    payload: CriterionFormSubmitPayload,
  ): void => {
    if (criterionModal === null) {
      return;
    }
    setCriterionModalError(null);
    const nextCriterion: Criterion = {
      id: criterionModal.id,
      category: payload.category,
      name: payload.name,
      description: payload.description,
      notes: payload.notes,
      minScore: payload.minScore,
      maxScore: payload.maxScore,
    };
    if (criterionModal.mode === "add") {
      setRubric((prev) => ({
        ...prev,
        criteria: [...prev.criteria, nextCriterion],
      }));
    } else if (criterionModal.index !== null) {
      const targetIndex = criterionModal.index;
      setRubric((prev) => ({
        ...prev,
        criteria: prev.criteria.map((entry, idx) =>
          idx === targetIndex ? nextCriterion : entry,
        ),
      }));
    }
    setCriterionModal(null);
  };

  const handleMoveCriterion = (index: number, direction: -1 | 1): void => {
    const targetIndex = index + direction;
    if (targetIndex < 0 || targetIndex >= rubric.criteria.length) {
      return;
    }
    setRubric((prev) => {
      const next = [...prev.criteria];
      const current = next[index];
      const target = next[targetIndex];
      if (current === undefined || target === undefined) {
        return prev;
      }
      next[index] = target;
      next[targetIndex] = current;
      return { ...prev, criteria: next };
    });
  };

  const handleRemoveCriterion = (index: number): void => {
    setRubric((prev) => ({
      ...prev,
      criteria: prev.criteria.filter((_, idx) => idx !== index),
    }));
  };

  const clearRubricReparseTimer = (): void => {
    if (rubricReparseTimerRef.current !== null) {
      window.clearTimeout(rubricReparseTimerRef.current);
      rubricReparseTimerRef.current = null;
    }
  };

  const clearSubmissionReparseTimer = (): void => {
    if (submissionReparseTimerRef.current !== null) {
      window.clearTimeout(submissionReparseTimerRef.current);
      submissionReparseTimerRef.current = null;
    }
  };

  const reparseRubricPreview = async (
    workbook: ExcelJS.Workbook | null,
    bytes: Uint8Array | null,
    fileName: string,
    sheetName: string,
    headerRowText: string,
  ): Promise<void> => {
    const headerRow = parseHeaderRowInput(headerRowText);
    if (headerRow === null) {
      setPendingRubricModalError(
        "Header row must be a whole number of at least 1.",
      );
      setPendingRubricHeaders([]);
      setPendingRubricRows([]);
      setIsReparsingRubric(false);
      return;
    }
    try {
      const parsed =
        workbook !== null
          ? parseLoadedXlsxWorkbook(workbook, { sheetName, headerRow })
          : await parseTabularBytes(bytes ?? new Uint8Array(), fileName, {
              headerRow,
            });
      setPendingRubricModalError(null);
      setPendingRubricHeaders(parsed.headers);
      setPendingRubricRows(parsed.rows);
      setPendingRubricMapping(inferRubricColumnMapping(parsed.headers));
    } catch (error: unknown) {
      setPendingRubricModalError(toErrorMessage(error));
      setPendingRubricHeaders([]);
      setPendingRubricRows([]);
    } finally {
      setIsReparsingRubric(false);
    }
  };

  const reparseSubmissionPreview = async (
    workbook: ExcelJS.Workbook | null,
    bytes: Uint8Array | null,
    fileName: string,
    sheetName: string,
    headerRowText: string,
  ): Promise<void> => {
    const headerRow = parseHeaderRowInput(headerRowText);
    if (headerRow === null) {
      setPendingSubmissionModalError(
        "Header row must be a whole number of at least 1.",
      );
      setPendingHeaders([]);
      setPendingRows([]);
      setIsReparsingSubmission(false);
      return;
    }
    try {
      const parsed =
        workbook !== null
          ? parseLoadedXlsxWorkbook(workbook, { sheetName, headerRow })
          : await parseTabularBytes(bytes ?? new Uint8Array(), fileName, {
              headerRow,
            });
      setPendingSubmissionModalError(null);
      setPendingHeaders(parsed.headers);
      setPendingRows(parsed.rows);
      setPendingMapping(inferColumnMapping(parsed.headers));
    } catch (error: unknown) {
      setPendingSubmissionModalError(toErrorMessage(error));
      setPendingHeaders([]);
      setPendingRows([]);
    } finally {
      setIsReparsingSubmission(false);
    }
  };

  const handleImportRubricFile = async (
    event: ChangeEvent<HTMLInputElement>,
  ): Promise<void> => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (file === undefined) {
      return;
    }
    clearRubricReparseTimer();
    setIsReparsingRubric(false);
    setErrorMessage(null);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const isCsv = file.name.trim().toLowerCase().endsWith(".csv");
      setPendingRubricFileName(file.name);
      setPendingRubricHeaderRowInput("1");

      if (isCsv) {
        const parsed = await parseTabularBytes(bytes, file.name, {
          headerRow: 1,
        });
        setPendingRubricBytes(bytes);
        setPendingRubricWorkbook(null);
        setPendingRubricSheetNames([]);
        setPendingRubricSheetName("");
        setPendingRubricModalError(null);
        setPendingRubricHeaders(parsed.headers);
        setPendingRubricRows(parsed.rows);
        setPendingRubricMapping(inferRubricColumnMapping(parsed.headers));
        setRubricMappingOpen(true);
        return;
      }

      const workbook = await loadXlsxWorkbook(bytes);
      const sheetNames = workbook.worksheets.map((sheet) => sheet.name);
      if (sheetNames.length === 0) {
        throw new Error("The spreadsheet contains no worksheets.");
      }
      const initialSheet = sheetNames[0] ?? "";
      setPendingRubricBytes(null);
      setPendingRubricWorkbook(workbook);
      setPendingRubricSheetNames(sheetNames);
      setPendingRubricSheetName(initialSheet);
      try {
        const parsed = parseLoadedXlsxWorkbook(workbook, {
          sheetName: initialSheet,
          headerRow: 1,
        });
        setPendingRubricModalError(null);
        setPendingRubricHeaders(parsed.headers);
        setPendingRubricRows(parsed.rows);
        setPendingRubricMapping(inferRubricColumnMapping(parsed.headers));
      } catch (parseError: unknown) {
        setPendingRubricModalError(toErrorMessage(parseError));
        setPendingRubricHeaders([]);
        setPendingRubricRows([]);
        setPendingRubricMapping(createEmptyRubricMapping());
      }
      setRubricMappingOpen(true);
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error));
    }
  };

  const handleApplyRubricColumnMapping = (
    event: SyntheticEvent<HTMLFormElement>,
  ): void => {
    event.preventDefault();
    if (pendingRubricModalError !== null) {
      return;
    }
    setErrorMessage(null);
    try {
      const imported = buildRubricFromRows(
        pendingRubricRows,
        pendingRubricMapping,
      );
      setRubric(imported);
      setRubricMappingOpen(false);
      setPendingRubricModalError(null);
      setStatusMessage(
        `Loaded ${String(imported.criteria.length)} criteria from ${pendingRubricFileName}.`,
      );
    } catch (error: unknown) {
      setPendingRubricModalError(toErrorMessage(error));
    }
  };

  const handleImportDatasetFile = async (
    event: ChangeEvent<HTMLInputElement>,
  ): Promise<void> => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (file === undefined) {
      return;
    }
    clearSubmissionReparseTimer();
    setIsReparsingSubmission(false);
    setErrorMessage(null);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const isCsv = file.name.trim().toLowerCase().endsWith(".csv");
      setPendingSubmissionFileName(file.name);
      setPendingSubmissionHeaderRowInput("1");
      setPendingFolderFiles([]);
      setPendingFolderName("");
      setPendingFolderSelected(false);

      if (isCsv) {
        const parsed = await parseTabularBytes(bytes, file.name, {
          headerRow: 1,
        });
        setPendingSubmissionBytes(bytes);
        setPendingSubmissionWorkbook(null);
        setPendingSubmissionSheetNames([]);
        setPendingSubmissionSheetName("");
        setPendingSubmissionModalError(null);
        setPendingHeaders(parsed.headers);
        setPendingRows(parsed.rows);
        setPendingMapping(inferColumnMapping(parsed.headers));
        setSubmissionMappingOpen(true);
        return;
      }

      const workbook = await loadXlsxWorkbook(bytes);
      const sheetNames = workbook.worksheets.map((sheet) => sheet.name);
      if (sheetNames.length === 0) {
        throw new Error("The spreadsheet contains no worksheets.");
      }
      const initialSheet = sheetNames[0] ?? "";
      setPendingSubmissionBytes(null);
      setPendingSubmissionWorkbook(workbook);
      setPendingSubmissionSheetNames(sheetNames);
      setPendingSubmissionSheetName(initialSheet);
      try {
        const parsed = parseLoadedXlsxWorkbook(workbook, {
          sheetName: initialSheet,
          headerRow: 1,
        });
        setPendingSubmissionModalError(null);
        setPendingHeaders(parsed.headers);
        setPendingRows(parsed.rows);
        setPendingMapping(inferColumnMapping(parsed.headers));
      } catch (parseError: unknown) {
        setPendingSubmissionModalError(toErrorMessage(parseError));
        setPendingHeaders([]);
        setPendingRows([]);
        setPendingMapping(createEmptySubmissionMapping());
      }
      setSubmissionMappingOpen(true);
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error));
    }
  };

  const handleFolderSelected = (event: ChangeEvent<HTMLInputElement>): void => {
    const fileList = event.target.files;
    if (fileList === null || fileList.length === 0) {
      return;
    }
    const rawFiles = Array.from(fileList);
    event.target.value = "";
    const directFiles = filterDirectFolderFiles(rawFiles);
    const folderName = extractSelectedFolderName(rawFiles);
    setPendingFolderFiles(directFiles);
    setPendingFolderName(folderName);
    setPendingFolderSelected(true);
  };

  const handleApplyColumnMapping = (
    event: SyntheticEvent<HTMLFormElement>,
  ): void => {
    event.preventDefault();
    if (pendingSubmissionModalError !== null) {
      return;
    }
    const parsedItems = buildItemsFromRows(pendingRows, pendingMapping);
    const hasFileReferenceMapping = pendingMapping.fileReference.length > 0;

    if (hasFileReferenceMapping && pendingFolderSelected) {
      const matched = matchFolderFilesByReference(
        parsedItems,
        pendingFolderFiles,
      );
      const fileByItemId = new Map<string, File>();
      for (const pair of matched.matched) {
        fileByItemId.set(pair.itemId, pair.file);
      }
      setSubmissionRows(
        parsedItems.map((item) => ({
          rowKey: createSubmissionRowKey(),
          item,
          attachedFile: fileByItemId.get(item.id) ?? null,
        })),
      );
      setSubmissionMappingOpen(false);
      setPendingFolderFiles([]);
      setPendingFolderName("");
      setPendingFolderSelected(false);
      setStatusMessage(
        `Imported ${String(parsedItems.length)} submissions (${String(matched.matched.length)} files attached).`,
      );
      return;
    }

    if (hasFileReferenceMapping) {
      setSubmissionRows(
        parsedItems.map((item) => ({
          rowKey: createSubmissionRowKey(),
          item,
          attachedFile: null,
        })),
      );
      setSubmissionMappingOpen(false);
      setPendingFolderFiles([]);
      setPendingFolderName("");
      setPendingFolderSelected(false);
      setStatusMessage(`Imported ${String(parsedItems.length)} submissions.`);
      return;
    }

    const existingFiles = submissionRows
      .map((row) => row.attachedFile)
      .filter((file): file is File => file !== null);
    const matched = matchFilesToItems(parsedItems, existingFiles);
    const fileByItemId = new Map<string, File>();
    for (const pair of matched.matched) {
      fileByItemId.set(pair.itemId, pair.file);
    }
    setSubmissionRows(
      parsedItems.map((item) => ({
        rowKey: createSubmissionRowKey(),
        item,
        attachedFile: fileByItemId.get(item.id) ?? null,
      })),
    );
    setSubmissionMappingOpen(false);
    setPendingFolderFiles([]);
    setPendingFolderName("");
    setPendingFolderSelected(false);
    setStatusMessage(`Imported ${String(parsedItems.length)} submissions.`);
  };

  const handleExportFormat = async (format: "xlsx" | "csv"): Promise<void> => {
    if (exportTarget === null) {
      return;
    }
    setErrorMessage(null);
    setIsExporting(true);
    try {
      if (exportTarget === "rubric") {
        if (format === "xlsx") {
          const bytes = await buildRubricWorkbookBytes(rubric);
          downloadBinaryFile(
            bytes,
            "rubric.xlsx",
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          );
        } else {
          downloadTextFile(
            serializeRubricCsv(rubric),
            "rubric.csv",
            "text/csv;charset=utf-8",
          );
        }
        setExportTarget(null);
        return;
      }

      const exportItems: SubmissionItem[] = submissionRows.map(
        ({ item, attachedFile }) => ({
          ...item,
          fileReference: attachedFile?.name ?? item.fileReference,
        }),
      );
      if (format === "xlsx") {
        const bytes = await buildSubmissionsWorkbookBytes(exportItems);
        downloadBinaryFile(
          bytes,
          "submissions.xlsx",
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        );
      } else {
        downloadTextFile(
          serializeSubmissionsCsv(exportItems),
          "submissions.csv",
          "text/csv;charset=utf-8",
        );
      }
      setExportTarget(null);
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error));
    } finally {
      setIsExporting(false);
    }
  };

  const handleBatchFilesSelected = (
    event: ChangeEvent<HTMLInputElement>,
  ): void => {
    const fileList = event.target.files;
    if (fileList === null || fileList.length === 0) {
      return;
    }
    const incomingFiles = Array.from(fileList);
    event.target.value = "";

    const currentItems = submissionRows.map((row) => row.item);
    const matchResult = matchFilesToItems(currentItems, incomingFiles);
    const matchedMap = new Map<string, File>();
    for (const pair of matchResult.matched) {
      matchedMap.set(pair.itemId, pair.file);
    }

    const updatedExisting = submissionRows.map((row) => ({
      rowKey: row.rowKey,
      item: row.item,
      attachedFile: matchedMap.get(row.item.id) ?? row.attachedFile,
    }));

    const appendedRows: EditableSubmissionRow[] =
      matchResult.unmatchedFiles.map((file) => {
        const derived = deriveNameFromFilename(file.name);
        return {
          rowKey: createSubmissionRowKey(),
          item: {
            id: derived.id,
            name: derived.name,
            email: "",
            tag: "",
            externalUrl: "",
            fileReference: file.name,
            metadata: {},
            media: null,
          },
          attachedFile: file,
        };
      });

    setSubmissionRows([...updatedExisting, ...appendedRows]);
    setStatusMessage(
      `Attached ${String(incomingFiles.length)} files (${String(matchResult.matched.length)} matched, ${String(appendedRows.length)} added).`,
    );
  };

  const handleReplaceRowFile = (event: ChangeEvent<HTMLInputElement>): void => {
    const file = event.target.files?.[0];
    const targetIndex = replaceFileTargetRef.current;
    event.target.value = "";
    replaceFileTargetRef.current = null;
    if (file === undefined || targetIndex === null) {
      return;
    }
    setSubmissionRows((prev) =>
      prev.map((row, idx) =>
        idx === targetIndex
          ? {
              rowKey: row.rowKey,
              item: { ...row.item, fileReference: file.name },
              attachedFile: file,
            }
          : row,
      ),
    );
  };

  const openAddSubmissionModal = (): void => {
    setErrorMessage(null);
    setSubmissionModalError(null);
    setSubmissionModal({
      mode: "add",
      index: null,
      rowKey: createSubmissionRowKey(),
      fileReference: "",
      existingAttachedFile: null,
      initialValues: {
        id: "",
        name: "",
        email: "",
        tag: "",
        externalUrl: "",
      },
    });
  };

  const openEditSubmissionModal = (
    row: EditableSubmissionRow,
    index: number,
  ): void => {
    setErrorMessage(null);
    setSubmissionModalError(null);
    setSubmissionModal({
      mode: "edit",
      index,
      rowKey: row.rowKey,
      fileReference: row.item.fileReference,
      existingAttachedFile: row.attachedFile,
      initialValues: {
        id: row.item.id,
        name: row.item.name,
        email: row.item.email,
        tag: row.item.tag,
        externalUrl: row.item.externalUrl,
        existingFileName:
          row.attachedFile?.name ??
          (row.item.fileReference.length > 0
            ? row.item.fileReference
            : undefined),
      },
    });
  };

  const handleSubmissionModalSubmit = (
    payload: SubmissionFormSubmitPayload,
  ): void => {
    if (submissionModal === null) {
      return;
    }
    setSubmissionModalError(null);
    const isDuplicate = submissionRows.some(
      (entry, idx) =>
        idx !== submissionModal.index &&
        entry.item.id.trim().toLowerCase() === payload.id.toLowerCase(),
    );
    if (isDuplicate) {
      setSubmissionModalError(`Submission ID ${payload.id} already exists.`);
      return;
    }
    const nextAttachedFile =
      payload.file ?? submissionModal.existingAttachedFile;
    const fileName = nextAttachedFile?.name ?? submissionModal.fileReference;
    const nextRow: EditableSubmissionRow = {
      rowKey: submissionModal.rowKey,
      item: {
        id: payload.id,
        name: payload.name,
        email: payload.email,
        tag: payload.tag,
        externalUrl: payload.externalUrl,
        fileReference: fileName,
        metadata:
          submissionModal.index !== null
            ? (submissionRows[submissionModal.index]?.item.metadata ?? {})
            : {},
        media:
          submissionModal.index !== null
            ? (submissionRows[submissionModal.index]?.item.media ?? null)
            : null,
      },
      attachedFile: nextAttachedFile,
    };
    if (submissionModal.mode === "add") {
      setSubmissionRows((prev) => [...prev, nextRow]);
    } else if (submissionModal.index !== null) {
      const targetIndex = submissionModal.index;
      setSubmissionRows((prev) =>
        prev.map((entry, idx) => (idx === targetIndex ? nextRow : entry)),
      );
    }
    setSubmissionModal(null);
  };

  const handleMoveSubmissionRow = (index: number, direction: -1 | 1): void => {
    const targetIndex = index + direction;
    if (targetIndex < 0 || targetIndex >= submissionRows.length) {
      return;
    }
    setSubmissionRows((prev) => {
      const next = [...prev];
      const current = next[index];
      const target = next[targetIndex];
      if (current === undefined || target === undefined) {
        return prev;
      }
      next[index] = target;
      next[targetIndex] = current;
      return next;
    });
  };

  const handleRemoveSubmissionRow = (index: number): void => {
    setSubmissionRows((prev) => prev.filter((_, idx) => idx !== index));
  };

  const handleImportRulesJson = async (
    event: ChangeEvent<HTMLInputElement>,
  ): Promise<void> => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (file === undefined) {
      return;
    }
    setErrorMessage(null);
    try {
      const imported = parseRoomRulesJson(await file.text());
      setRules(imported);
      setRuleNumericDrafts({});
      setRelaysText(imported.p2pRelays.join(", "));
      setIceServersJson(JSON.stringify(imported.iceServers, null, 2));
      setStatusMessage("Imported room rules.");
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error));
    }
  };

  const handleImportBackupPrefill = async (
    event: ChangeEvent<HTMLInputElement>,
  ): Promise<void> => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (file === undefined) {
      return;
    }
    setErrorMessage(null);
    try {
      const parsed: unknown = JSON.parse(await file.text());
      const backup = RoomBackupSchema.parse(parsed);
      setRoomId(backup.config.roomId);
      setTitle(backup.config.title);
      setRubric(backup.config.rubric);
      setRules(backup.config.rules);
      setRuleNumericDrafts({});
      setRelaysText(backup.config.rules.p2pRelays.join(", "));
      setIceServersJson(
        JSON.stringify(backup.config.rules.iceServers, null, 2),
      );
      setSubmissionRows(
        backup.items.map((item) => ({
          rowKey: createSubmissionRowKey(),
          item: {
            id: item.id,
            name: item.name,
            email: item.email,
            tag: item.tag,
            externalUrl: item.externalUrl,
            fileReference: item.fileReference,
            metadata: item.metadata,
            media: item.media,
          },
          attachedFile: null,
        })),
      );
      setStatusMessage(`Loaded backup ${backup.config.roomId}.`);
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error));
    }
  };

  const handleLaunchRoom = async (
    event: SyntheticEvent<HTMLFormElement>,
  ): Promise<void> => {
    event.preventDefault();
    setErrorMessage(null);
    const infoErrors = validateRoomInfoFields();
    setRoomInfoErrors(infoErrors);
    if (Object.keys(infoErrors).length > 0) {
      if (infoErrors.title !== undefined) {
        titleInputRef.current?.focus();
      } else if (infoErrors.password !== undefined) {
        passwordInputRef.current?.focus();
      } else if (infoErrors.hostPassword !== undefined) {
        hostPasswordInputRef.current?.focus();
      }
      return;
    }
    const stepOneError = validateWizardStep(1);
    if (stepOneError !== null) {
      setErrorMessage(stepOneError);
      setStep(1);
      return;
    }
    const stepTwoError = validateWizardStep(2);
    if (stepTwoError !== null) {
      setErrorMessage(stepTwoError);
      setStep(2);
      return;
    }

    setIsSubmitting(true);
    try {
      const parsedIceServers: unknown = JSON.parse(iceServersJson);
      const customRelays = relaysText
        .split(",")
        .map((entry) => entry.trim())
        .filter((entry) => entry.length > 0);
      const configuredRelays =
        relaysText.trim().length === 0 ? rules.p2pRelays : customRelays;
      const nextRules = parseRoomRulesJson(
        JSON.stringify({
          ...rules,
          p2pRelays: configuredRelays,
          iceServers: parsedIceServers,
        }),
      );

      const mediaEntries: MediaUploadEntry[] = [];
      const hydratedItems: SubmissionItem[] = [];
      for (const row of submissionRows) {
        if (row.attachedFile !== null) {
          const mimeType = resolveMimeType(
            row.attachedFile.name,
            row.attachedFile.type,
          );
          const kind = detectMediaKind(
            row.attachedFile.name,
            mimeType,
            row.item.externalUrl,
          );
          mediaEntries.push({
            itemId: row.item.id,
            fileName: row.attachedFile.name,
            mimeType,
            file: row.attachedFile,
          });
          hydratedItems.push({
            ...row.item,
            media: {
              fileName: row.attachedFile.name,
              mimeType,
              byteLength: row.attachedFile.size,
              kind,
            },
          });
        } else {
          hydratedItems.push(row.item);
        }
      }

      const trimmedHost = initialJudgeName.trim() || "Host";
      saveJudgeName(trimmedHost);
      onJudgeNameChange(trimmedHost);

      const trimmedRubric: Rubric = {
        id: rubric.id,
        criteria: rubric.criteria.map((criterion) => ({
          ...criterion,
          name: criterion.name.trim(),
          category: criterion.category.trim(),
          description: criterion.description.trim(),
          notes: criterion.notes.trim(),
        })),
      };

      await controller.createRoom({
        roomId: roomId.trim() || generateRoomId(),
        title: title.trim() || "Grading Session",
        hostName: trimmedHost,
        hostId: judgeId,
        password: password.trim(),
        hostPassword: hostPassword.trim(),
        rules: nextRules,
        rubric: trimmedRubric,
        items: hydratedItems,
        mediaEntries,
      });

      onRoomReady(true);
      navigateToHash(`/room/${encodeURIComponent(roomId.trim())}`);
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error));
    } finally {
      setIsSubmitting(false);
    }
  };

  const stepOneHasFieldErrors = useMemo(() => {
    if (title.length > MAX_ROOM_TITLE_LENGTH) {
      return true;
    }
    for (const criterion of rubric.criteria) {
      if (
        criterion.name.trim().length === 0 ||
        criterion.name.length > MAX_CRITERION_NAME_LENGTH ||
        criterion.category.length > MAX_CRITERION_CATEGORY_LENGTH ||
        criterion.description.length > MAX_CRITERION_TEXT_LENGTH ||
        criterion.notes.length > MAX_CRITERION_TEXT_LENGTH ||
        (criterion.minScore !== null && criterion.minScore > criterion.maxScore)
      ) {
        return true;
      }
    }
    return false;
  }, [rubric, title]);

  const duplicateSubmissionIds = useMemo(() => {
    const counts = new Map<string, number>();
    for (const { item } of submissionRows) {
      const normalized = item.id.trim().toLowerCase();
      if (normalized.length > 0) {
        counts.set(normalized, (counts.get(normalized) ?? 0) + 1);
      }
    }
    const duplicates = new Set<string>();
    for (const [id, count] of counts.entries()) {
      if (count > 1) {
        duplicates.add(id);
      }
    }
    return duplicates;
  }, [submissionRows]);

  const stepTwoHasFieldErrors = useMemo(() => {
    if (duplicateSubmissionIds.size > 0) {
      return true;
    }
    return submissionRows.some(
      ({ item }) =>
        item.id.trim().length === 0 ||
        item.name.trim().length === 0 ||
        item.id.length > MAX_ITEM_ID_LENGTH ||
        item.name.length > MAX_ITEM_NAME_LENGTH ||
        item.email.length > MAX_ITEM_EMAIL_LENGTH ||
        item.tag.length > MAX_ITEM_TAG_LENGTH ||
        item.externalUrl.length > MAX_EXTERNAL_URL_LENGTH,
    );
  }, [duplicateSubmissionIds, submissionRows]);

  const validateRoomInfoFields = (): RoomInfoFieldErrors => {
    const errors: RoomInfoFieldErrors = {};
    if (title.trim().length === 0) {
      errors.title = "Enter a room title.";
    } else if (title.length > MAX_ROOM_TITLE_LENGTH) {
      errors.title = `Cannot exceed ${String(MAX_ROOM_TITLE_LENGTH)} characters.`;
    }
    if (password.trim().length === 0) {
      errors.password = `Enter a room password (minimum ${String(MIN_PASSWORD_LENGTH)} characters).`;
    } else if (password.trim().length < MIN_PASSWORD_LENGTH) {
      errors.password = `Must be at least ${String(MIN_PASSWORD_LENGTH)} characters.`;
    }
    if (hostPassword.trim().length === 0) {
      errors.hostPassword = `Enter a host password (minimum ${String(MIN_PASSWORD_LENGTH)} characters).`;
    } else if (hostPassword.trim().length < MIN_PASSWORD_LENGTH) {
      errors.hostPassword = `Must be at least ${String(MIN_PASSWORD_LENGTH)} characters.`;
    }
    return errors;
  };

  const validateWizardStep = (targetStep: WizardStep): string | null => {
    if (targetStep === 1) {
      if (rubric.criteria.length === 0) {
        return "Add at least one rubric criterion in Step 1.";
      }
      if (stepOneHasFieldErrors) {
        return "Fix highlighted fields in Step 1 before launching.";
      }
    }
    if (targetStep === 2) {
      if (submissionRows.length === 0) {
        return "Add or upload at least one submission in Step 2.";
      }
      if (duplicateSubmissionIds.size > 0) {
        return "Remove or rename duplicate submission IDs in Step 2.";
      }
      if (stepTwoHasFieldErrors) {
        return "Fix highlighted fields in Step 2 before launching.";
      }
    }
    return null;
  };

  const handleStepChange = (nextStep: WizardStep): void => {
    if (nextStep === step) {
      return;
    }
    setErrorMessage(null);
    setStep(nextStep);
  };

  const handleRubricSortToggle = (key: WizardRubricSortKey): void => {
    const next = toggleTableSort(rubricSortKey, rubricSortDir, key, "index");
    setRubricSortKey(next.key);
    setRubricSortDir(next.direction);
  };

  const handleSubmissionSortToggle = (key: WizardSubmissionSortKey): void => {
    const next = toggleTableSort(
      submissionSortKey,
      submissionSortDir,
      key,
      "index",
    );
    setSubmissionSortKey(next.key);
    setSubmissionSortDir(next.direction);
  };

  const normalizedRubricSearch = rubricSearch.trim().toLowerCase();
  const isRubricSearchActive = normalizedRubricSearch.length > 0;
  const isRubricCustomSort = !(
    rubricSortKey === "index" && rubricSortDir === "asc"
  );
  const rubricReorderBlockedReason =
    isRubricSearchActive || isRubricCustomSort
      ? "Clear search and sort to reorder criteria."
      : undefined;

  const displayedCriteria = rubric.criteria
    .map((criterion, index) => ({ criterion, index, originalIndex: index + 1 }))
    .filter(
      ({ criterion }) =>
        !isRubricSearchActive ||
        criterion.name.toLowerCase().includes(normalizedRubricSearch) ||
        criterion.category.toLowerCase().includes(normalizedRubricSearch) ||
        criterion.description.toLowerCase().includes(normalizedRubricSearch) ||
        criterion.notes.toLowerCase().includes(normalizedRubricSearch),
    );
  if (isRubricCustomSort) {
    const factor = rubricSortDir === "asc" ? 1 : -1;
    displayedCriteria.sort((left, right) => {
      if (rubricSortKey === "index") {
        return (left.originalIndex - right.originalIndex) * factor;
      }
      if (rubricSortKey === "category") {
        return (
          left.criterion.category.localeCompare(right.criterion.category) *
          factor
        );
      }
      if (rubricSortKey === "name") {
        return left.criterion.name.localeCompare(right.criterion.name) * factor;
      }
      return (left.criterion.maxScore - right.criterion.maxScore) * factor;
    });
  }

  const normalizedSubmissionSearch = submissionSearch.trim().toLowerCase();
  const isSubmissionSearchActive = normalizedSubmissionSearch.length > 0;
  const isSubmissionCustomSort = !(
    submissionSortKey === "index" && submissionSortDir === "asc"
  );
  const submissionReorderBlockedReason =
    isSubmissionSearchActive || isSubmissionCustomSort
      ? "Clear search and sort to reorder submissions."
      : undefined;

  const displayedSubmissions = submissionRows
    .map((row, index) => ({ row, index, originalIndex: index + 1 }))
    .filter(
      ({ row }) =>
        !isSubmissionSearchActive ||
        row.item.id.toLowerCase().includes(normalizedSubmissionSearch) ||
        row.item.name.toLowerCase().includes(normalizedSubmissionSearch) ||
        row.item.tag.toLowerCase().includes(normalizedSubmissionSearch),
    );
  if (isSubmissionCustomSort) {
    const factor = submissionSortDir === "asc" ? 1 : -1;
    displayedSubmissions.sort((left, right) => {
      if (submissionSortKey === "index") {
        return (left.originalIndex - right.originalIndex) * factor;
      }
      if (submissionSortKey === "id") {
        return left.row.item.id.localeCompare(right.row.item.id) * factor;
      }
      if (submissionSortKey === "name") {
        return left.row.item.name.localeCompare(right.row.item.name) * factor;
      }
      return left.row.item.tag.localeCompare(right.row.item.tag) * factor;
    });
  }

  const maxPossibleScore = Math.max(100, computeRubricMaxTotal(rubric));
  const ruleFieldValues: RoomRulesFieldValues = {
    judgesPerItem:
      ruleNumericDrafts.judgesPerItem ?? String(rules.judgesPerItem),
    aggregation: rules.aggregation,
    visibility: rules.visibility,
    assignmentMode: rules.assignmentMode ?? "random",
    passCutoff: ruleNumericDrafts.passCutoff ?? String(rules.passCutoff),
    totalDiffThreshold:
      ruleNumericDrafts.totalDiffThreshold ?? String(rules.totalDiffThreshold),
    criterionDiffThreshold:
      ruleNumericDrafts.criterionDiffThreshold ??
      String(rules.criterionDiffThreshold),
    diffRowHighlight: rules.diffRowHighlight,
    alertRowHighlight: rules.alertRowHighlight,
    lockTimeoutSeconds:
      ruleNumericDrafts.lockTimeoutSeconds ?? String(rules.lockTimeoutSeconds),
    heartbeatIntervalSeconds:
      ruleNumericDrafts.heartbeatIntervalSeconds ??
      String(rules.heartbeatIntervalSeconds),
    allowRegrading: rules.allowRegrading,
    allowNegativeScores: rules.allowNegativeScores,
    allowBlankScores: rules.allowBlankScores ?? false,
    itemLockMode: rules.itemLockMode ?? "single",
    requireComment: rules.requireComment ?? false,
    p2pRelaysText: relaysText,
    iceServersText: iceServersJson,
  };

  const handleRuleFieldsChange = (
    patch: Partial<RoomRulesFieldValues>,
  ): void => {
    if (patch.p2pRelaysText !== undefined) {
      setRelaysText(patch.p2pRelaysText);
    }
    if (patch.iceServersText !== undefined) {
      setIceServersJson(patch.iceServersText);
    }
    const numericPatch: NumericRuleDrafts = {};
    if (patch.judgesPerItem !== undefined) {
      numericPatch.judgesPerItem = patch.judgesPerItem;
    }
    if (patch.passCutoff !== undefined) {
      numericPatch.passCutoff = patch.passCutoff;
    }
    if (patch.totalDiffThreshold !== undefined) {
      numericPatch.totalDiffThreshold = patch.totalDiffThreshold;
    }
    if (patch.criterionDiffThreshold !== undefined) {
      numericPatch.criterionDiffThreshold = patch.criterionDiffThreshold;
    }
    if (patch.lockTimeoutSeconds !== undefined) {
      numericPatch.lockTimeoutSeconds = patch.lockTimeoutSeconds;
    }
    if (patch.heartbeatIntervalSeconds !== undefined) {
      numericPatch.heartbeatIntervalSeconds = patch.heartbeatIntervalSeconds;
    }
    if (Object.keys(numericPatch).length > 0) {
      setRuleNumericDrafts((prev) => ({ ...prev, ...numericPatch }));
    }
    const parsedJudgesPerItem =
      patch.judgesPerItem !== undefined
        ? parseFiniteNumericRuleInput(patch.judgesPerItem)
        : null;
    const parsedPassCutoff =
      patch.passCutoff !== undefined
        ? parseFiniteNumericRuleInput(patch.passCutoff)
        : null;
    const parsedTotalDiffThreshold =
      patch.totalDiffThreshold !== undefined
        ? parseFiniteNumericRuleInput(patch.totalDiffThreshold)
        : null;
    const parsedCriterionDiffThreshold =
      patch.criterionDiffThreshold !== undefined
        ? parseFiniteNumericRuleInput(patch.criterionDiffThreshold)
        : null;
    const parsedLockTimeoutSeconds =
      patch.lockTimeoutSeconds !== undefined
        ? parseFiniteNumericRuleInput(patch.lockTimeoutSeconds)
        : null;
    const parsedHeartbeatIntervalSeconds =
      patch.heartbeatIntervalSeconds !== undefined
        ? parseFiniteNumericRuleInput(patch.heartbeatIntervalSeconds)
        : null;
    setRules((prev) => ({
      ...prev,
      ...(parsedJudgesPerItem !== null
        ? { judgesPerItem: parsedJudgesPerItem }
        : {}),
      ...(patch.aggregation !== undefined
        ? { aggregation: patch.aggregation }
        : {}),
      ...(patch.visibility !== undefined
        ? { visibility: patch.visibility }
        : {}),
      ...(patch.assignmentMode !== undefined
        ? { assignmentMode: patch.assignmentMode }
        : {}),
      ...(parsedPassCutoff !== null ? { passCutoff: parsedPassCutoff } : {}),
      ...(parsedTotalDiffThreshold !== null
        ? { totalDiffThreshold: parsedTotalDiffThreshold }
        : {}),
      ...(parsedCriterionDiffThreshold !== null
        ? { criterionDiffThreshold: parsedCriterionDiffThreshold }
        : {}),
      ...(patch.diffRowHighlight !== undefined
        ? { diffRowHighlight: patch.diffRowHighlight }
        : {}),
      ...(patch.alertRowHighlight !== undefined
        ? { alertRowHighlight: patch.alertRowHighlight }
        : {}),
      ...(parsedLockTimeoutSeconds !== null
        ? { lockTimeoutSeconds: parsedLockTimeoutSeconds }
        : {}),
      ...(parsedHeartbeatIntervalSeconds !== null
        ? { heartbeatIntervalSeconds: parsedHeartbeatIntervalSeconds }
        : {}),
      ...(patch.allowRegrading !== undefined
        ? { allowRegrading: patch.allowRegrading }
        : {}),
      ...(patch.allowNegativeScores !== undefined
        ? { allowNegativeScores: patch.allowNegativeScores }
        : {}),
      ...(patch.allowBlankScores !== undefined
        ? { allowBlankScores: patch.allowBlankScores }
        : {}),
      ...(patch.itemLockMode !== undefined
        ? { itemLockMode: patch.itemLockMode }
        : {}),
      ...(patch.requireComment !== undefined
        ? { requireComment: patch.requireComment }
        : {}),
    }));
  };

  return (
    <div className="max-w-5xl mx-auto space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold">Create Room</h2>
        </div>
        <div className="flex items-center gap-2">
          <span className="rounded-md font-mono text-xs bg-base-200 border border-base-300 px-2.5 py-0.5 text-base-content/80 tabular-nums">
            {roomId}
          </span>
          <button
            type="button"
            className="btn btn-xs btn-outline"
            onClick={() => {
              backupInputRef.current?.click();
            }}
          >
            Import Backup
          </button>
        </div>
      </div>

      <input
        ref={rulesInputRef}
        type="file"
        accept=".json"
        className="hidden"
        onChange={(event) => {
          void handleImportRulesJson(event);
        }}
      />
      <input
        ref={backupInputRef}
        type="file"
        accept=".json"
        className="hidden"
        onChange={(event) => {
          void handleImportBackupPrefill(event);
        }}
      />

      <form
        noValidate
        onSubmit={(event) => {
          void handleLaunchRoom(event);
        }}
        className="space-y-4"
      >
        <div className="bg-base-100 border border-base-300 rounded-xl p-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="form-control">
              <FormFieldHeader
                htmlFor="host-room-title"
                label="Title"
                required
                count={{
                  current: title.length,
                  max: MAX_ROOM_TITLE_LENGTH,
                }}
              />
              <input
                ref={titleInputRef}
                id="host-room-title"
                type="text"
                aria-invalid={
                  roomInfoErrors.title !== undefined ||
                  title.length > MAX_ROOM_TITLE_LENGTH
                }
                className={`input input-bordered input-sm w-full ${
                  roomInfoErrors.title !== undefined ||
                  title.length > MAX_ROOM_TITLE_LENGTH
                    ? "input-error"
                    : ""
                }`}
                required
                value={title}
                onChange={(event) => {
                  const nextValue = event.target.value;
                  setTitle(nextValue);
                  if (roomInfoErrors.title !== undefined) {
                    setRoomInfoErrors((prev) => ({
                      ...prev,
                      title: undefined,
                    }));
                  }
                }}
              />
              {roomInfoErrors.title !== undefined && (
                <p role="alert" className="text-xs text-error mt-1">
                  {roomInfoErrors.title}
                </p>
              )}
            </div>

            <div className="form-control">
              <FormFieldHeader
                htmlFor="host-room-password"
                label="Room Password"
                required
              />
              <PasswordInput
                ref={passwordInputRef}
                id="host-room-password"
                autoComplete="new-password"
                minLength={MIN_PASSWORD_LENGTH}
                maxLength={MAX_PASSWORD_LENGTH}
                aria-invalid={roomInfoErrors.password !== undefined}
                className={`input input-bordered input-sm w-full ${
                  roomInfoErrors.password !== undefined ? "input-error" : ""
                }`}
                placeholder={`Min ${String(MIN_PASSWORD_LENGTH)} characters`}
                required
                value={password}
                onChange={(event) => {
                  setPassword(event.target.value);
                  if (roomInfoErrors.password !== undefined) {
                    setRoomInfoErrors((prev) => ({
                      ...prev,
                      password: undefined,
                    }));
                  }
                }}
              />
            </div>

            <div className="form-control">
              <FormFieldHeader
                htmlFor="host-host-password"
                label="Host Password"
                required
              />
              <PasswordInput
                ref={hostPasswordInputRef}
                id="host-host-password"
                autoComplete="new-password"
                minLength={MIN_PASSWORD_LENGTH}
                maxLength={MAX_PASSWORD_LENGTH}
                aria-invalid={roomInfoErrors.hostPassword !== undefined}
                className={`input input-bordered input-sm w-full ${
                  roomInfoErrors.hostPassword !== undefined ? "input-error" : ""
                }`}
                placeholder={`Min ${String(MIN_PASSWORD_LENGTH)} characters`}
                required
                value={hostPassword}
                onChange={(event) => {
                  setHostPassword(event.target.value);
                  if (roomInfoErrors.hostPassword !== undefined) {
                    setRoomInfoErrors((prev) => ({
                      ...prev,
                      hostPassword: undefined,
                    }));
                  }
                }}
              />
            </div>
          </div>
        </div>

        <div className="bg-base-100 border border-base-300 rounded-xl p-2 grid grid-cols-3 gap-2">
          {(
            [
              [1, "1. Rubric"],
              [2, "2. Submissions"],
              [3, "3. Rules"],
            ] as const
          ).map(([stepNumber, label]) => (
            <button
              key={stepNumber}
              type="button"
              onClick={() => {
                handleStepChange(stepNumber);
              }}
              className={`text-left px-3.5 py-2 rounded-lg border text-xs font-semibold transition-colors ${
                step === stepNumber
                  ? "border-primary bg-primary/15 text-primary"
                  : "border-base-300 opacity-75 hover:opacity-100"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {statusMessage !== null && (
          <div
            role="status"
            className="bg-primary/10 border border-primary/30 text-base-content rounded-xl px-4 py-2.5 text-xs"
          >
            <span>{statusMessage}</span>
          </div>
        )}

        {errorMessage !== null && (
          <div role="alert" className="alert alert-error text-xs py-2.5">
            <span>{errorMessage}</span>
          </div>
        )}

        {step === 1 && (
          <div className="bg-base-100 border border-base-300 rounded-xl p-5 space-y-4">
            <input
              ref={rubricInputRef}
              type="file"
              accept=".xlsx,.csv"
              className="hidden"
              onChange={(event) => {
                void handleImportRubricFile(event);
              }}
            />

            <TableToolbar
              left={
                <span className="text-sm font-semibold">
                  Criteria ({rubric.criteria.length}{" "}
                  {rubric.criteria.length === 1 ? "criterion" : "criteria"},{" "}
                  {uniqueCategoryCount}{" "}
                  {uniqueCategoryCount === 1 ? "category" : "categories"})
                </span>
              }
              rightExtra={
                <>
                  <TooltipWrapper
                    text={
                      rubric.criteria.length === 0
                        ? "Add at least one criterion first."
                        : undefined
                    }
                    focusable={rubric.criteria.length === 0}
                  >
                    <button
                      type="button"
                      className="btn btn-xs btn-outline btn-error"
                      disabled={rubric.criteria.length === 0}
                      onClick={() => {
                        setConfirmClearTarget("rubric");
                      }}
                    >
                      Delete All
                    </button>
                  </TooltipWrapper>
                  <button
                    type="button"
                    className="btn btn-xs btn-outline"
                    onClick={() => {
                      rubricInputRef.current?.click();
                    }}
                  >
                    Import
                  </button>
                  <TooltipWrapper
                    text={
                      rubric.criteria.length === 0
                        ? "Add at least one criterion first."
                        : undefined
                    }
                    focusable={rubric.criteria.length === 0}
                  >
                    <button
                      type="button"
                      className="btn btn-xs btn-outline"
                      disabled={rubric.criteria.length === 0}
                      onClick={() => {
                        setExportTarget("rubric");
                      }}
                    >
                      Export
                    </button>
                  </TooltipWrapper>
                </>
              }
              addButton={{
                onClick: openAddCriterionModal,
              }}
              search={
                rubric.criteria.length > 0
                  ? {
                      value: rubricSearch,
                      onChange: setRubricSearch,
                      ariaLabel: "Search criteria",
                    }
                  : undefined
              }
            />

            {rubric.criteria.length === 0 ? (
              <div className="bg-base-200 border border-dashed border-base-300 rounded-xl p-8 text-center text-xs opacity-75">
                <p>
                  Import an Excel or CSV rubric, or add a criterion manually.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto bg-base-100 rounded-xl border border-base-300">
                <table className="table table-sm w-full">
                  <thead className="bg-base-200 text-xs uppercase tracking-wider">
                    <tr>
                      <SortableHeader
                        label="#"
                        columnKey="index"
                        activeKey={rubricSortKey}
                        direction={rubricSortDir}
                        onToggle={handleRubricSortToggle}
                        className="w-12"
                      />
                      <SortableHeader
                        label="Category"
                        columnKey="category"
                        activeKey={rubricSortKey}
                        direction={rubricSortDir}
                        onToggle={handleRubricSortToggle}
                      />
                      <SortableHeader
                        label="Name"
                        columnKey="name"
                        activeKey={rubricSortKey}
                        direction={rubricSortDir}
                        onToggle={handleRubricSortToggle}
                      />
                      <SortableHeader
                        label="Range"
                        columnKey="range"
                        activeKey={rubricSortKey}
                        direction={rubricSortDir}
                        onToggle={handleRubricSortToggle}
                        align="center"
                      />
                      <th scope="col">Details</th>
                      <th scope="col" className="text-right">
                        Action
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {displayedCriteria.length === 0 && (
                      <tr>
                        <td
                          colSpan={6}
                          className="text-center text-xs opacity-60 py-6"
                        >
                          No criteria match the current search.
                        </td>
                      </tr>
                    )}
                    {displayedCriteria.map(
                      ({ criterion, index, originalIndex }) => {
                        const detailsPreview =
                          formatWizardCriterionDetails(criterion);
                        const rangeLabel = `${criterion.minScore === null ? "?" : String(criterion.minScore)} to ${String(criterion.maxScore)}`;
                        const hasRowError =
                          criterion.name.trim().length === 0 ||
                          criterion.name.length > MAX_CRITERION_NAME_LENGTH ||
                          criterion.category.length >
                            MAX_CRITERION_CATEGORY_LENGTH ||
                          criterion.description.length >
                            MAX_CRITERION_TEXT_LENGTH ||
                          criterion.notes.length > MAX_CRITERION_TEXT_LENGTH ||
                          (criterion.minScore !== null &&
                            criterion.minScore > criterion.maxScore);
                        return (
                          <tr
                            key={criterion.id}
                            className={
                              hasRowError
                                ? "bg-error/10 hover:bg-error/15"
                                : "hover:bg-base-200/60"
                            }
                          >
                            <td className="font-mono text-xs opacity-70 tabular-nums">
                              {originalIndex}
                            </td>
                            <td className="text-xs">
                              {criterion.category || "-"}
                            </td>
                            <td className="font-medium">{criterion.name}</td>
                            <td className="text-center font-mono text-xs tabular-nums whitespace-nowrap">
                              {rangeLabel}
                            </td>
                            <td
                              className="text-xs opacity-75 max-w-xs truncate"
                              title={detailsPreview ?? undefined}
                            >
                              {detailsPreview ?? "-"}
                            </td>
                            <td className="text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-1.5">
                                <ReorderButtons
                                  itemLabel={criterion.name}
                                  isFirst={index === 0}
                                  isLast={index === rubric.criteria.length - 1}
                                  blockedReason={rubricReorderBlockedReason}
                                  onMoveUp={() => {
                                    handleMoveCriterion(index, -1);
                                  }}
                                  onMoveDown={() => {
                                    handleMoveCriterion(index, 1);
                                  }}
                                />
                                <button
                                  type="button"
                                  className="btn btn-xs btn-outline"
                                  onClick={() => {
                                    openEditCriterionModal(criterion, index);
                                  }}
                                >
                                  Edit
                                </button>
                                <button
                                  type="button"
                                  className="btn btn-xs btn-outline btn-error"
                                  onClick={() => {
                                    handleRemoveCriterion(index);
                                  }}
                                >
                                  Delete
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      },
                    )}
                  </tbody>
                </table>
              </div>
            )}

            <div className="flex justify-end pt-1">
              <TooltipWrapper
                text={
                  stepOneHasFieldErrors
                    ? "Fix highlighted fields before continuing."
                    : undefined
                }
                focusable={stepOneHasFieldErrors}
              >
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={stepOneHasFieldErrors}
                  onClick={() => {
                    handleStepChange(2);
                  }}
                >
                  Next
                </button>
              </TooltipWrapper>
            </div>
          </div>
        )}

        {step === 2 && (
          <div className="bg-base-100 border border-base-300 rounded-xl p-5 space-y-5">
            <input
              ref={datasetInputRef}
              type="file"
              accept=".xlsx,.csv"
              className="hidden"
              onChange={(event) => {
                void handleImportDatasetFile(event);
              }}
            />
            <input
              ref={filesInputRef}
              type="file"
              multiple
              className="hidden"
              onChange={handleBatchFilesSelected}
            />
            <input
              ref={replaceFileInputRef}
              type="file"
              className="hidden"
              onChange={handleReplaceRowFile}
            />
            <TableToolbar
              left={
                <div className="text-sm font-semibold">
                  Submissions ({submissionRows.length} items, {attachedCount}{" "}
                  files)
                </div>
              }
              rightExtra={
                <>
                  <TooltipWrapper
                    text={
                      submissionRows.length === 0
                        ? "Add at least one submission first."
                        : undefined
                    }
                    focusable={submissionRows.length === 0}
                  >
                    <button
                      type="button"
                      className="btn btn-xs btn-outline btn-error"
                      disabled={submissionRows.length === 0}
                      onClick={() => {
                        setConfirmClearTarget("submissions");
                      }}
                    >
                      Delete All
                    </button>
                  </TooltipWrapper>
                  <button
                    type="button"
                    className="btn btn-xs btn-outline"
                    onClick={() => {
                      datasetInputRef.current?.click();
                    }}
                  >
                    Import
                  </button>
                  <TooltipWrapper
                    text={
                      submissionRows.length === 0
                        ? "Add at least one submission first."
                        : undefined
                    }
                    focusable={submissionRows.length === 0}
                  >
                    <button
                      type="button"
                      className="btn btn-xs btn-outline"
                      disabled={submissionRows.length === 0}
                      onClick={() => {
                        setExportTarget("submissions");
                      }}
                    >
                      Export
                    </button>
                  </TooltipWrapper>
                  <button
                    type="button"
                    className="btn btn-xs btn-outline"
                    onClick={() => {
                      filesInputRef.current?.click();
                    }}
                  >
                    Files
                  </button>
                </>
              }
              addButton={{
                onClick: openAddSubmissionModal,
              }}
              search={
                submissionRows.length > 0
                  ? {
                      value: submissionSearch,
                      onChange: setSubmissionSearch,
                      ariaLabel: "Search submissions",
                    }
                  : undefined
              }
            />

            {submissionRows.length === 0 ? (
              <div className="bg-base-200 border border-dashed border-base-300 rounded-xl p-8 text-center text-xs opacity-75 space-y-2">
                <p>
                  Upload submission files, import an Excel or CSV roster, or add
                  an item manually.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto bg-base-100 rounded-xl border border-base-300">
                <table className="table table-sm w-full">
                  <thead className="bg-base-200 text-xs uppercase tracking-wider">
                    <tr>
                      <SortableHeader
                        label="#"
                        columnKey="index"
                        activeKey={submissionSortKey}
                        direction={submissionSortDir}
                        onToggle={handleSubmissionSortToggle}
                        className="w-12"
                      />
                      <SortableHeader
                        label="ID"
                        columnKey="id"
                        activeKey={submissionSortKey}
                        direction={submissionSortDir}
                        onToggle={handleSubmissionSortToggle}
                      />
                      <SortableHeader
                        label="Name"
                        columnKey="name"
                        activeKey={submissionSortKey}
                        direction={submissionSortDir}
                        onToggle={handleSubmissionSortToggle}
                      />
                      <SortableHeader
                        label="Tag"
                        columnKey="tag"
                        activeKey={submissionSortKey}
                        direction={submissionSortDir}
                        onToggle={handleSubmissionSortToggle}
                      />
                      <th scope="col">Media or Link</th>
                      <th scope="col" className="text-right">
                        Action
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {displayedSubmissions.length === 0 && (
                      <tr>
                        <td
                          colSpan={6}
                          className="text-center text-xs opacity-60 py-6"
                        >
                          No submissions match the current search.
                        </td>
                      </tr>
                    )}
                    {displayedSubmissions.map(
                      ({ row, index, originalIndex }) => {
                        const { rowKey, item, attachedFile } = row;
                        const isDuplicateId = duplicateSubmissionIds.has(
                          item.id.trim().toLowerCase(),
                        );
                        const hasRowError =
                          isDuplicateId ||
                          item.id.trim().length === 0 ||
                          item.name.trim().length === 0 ||
                          item.id.length > MAX_ITEM_ID_LENGTH ||
                          item.name.length > MAX_ITEM_NAME_LENGTH ||
                          item.email.length > MAX_ITEM_EMAIL_LENGTH ||
                          item.tag.length > MAX_ITEM_TAG_LENGTH ||
                          item.externalUrl.length > MAX_EXTERNAL_URL_LENGTH;
                        const mediaSummary =
                          attachedFile?.name ??
                          (item.fileReference.length > 0
                            ? item.fileReference
                            : item.externalUrl.length > 0
                              ? "Link"
                              : "None");
                        return (
                          <tr
                            key={rowKey}
                            className={
                              hasRowError
                                ? "bg-error/10 hover:bg-error/15"
                                : "hover:bg-base-200/60"
                            }
                          >
                            <td className="font-mono text-xs opacity-70 tabular-nums">
                              {originalIndex}
                            </td>
                            <td className="font-mono text-xs">
                              <div className="flex items-center gap-1.5">
                                <span>{item.id || "-"}</span>
                                {isDuplicateId && (
                                  <span className="badge badge-error badge-xs">
                                    Duplicate
                                  </span>
                                )}
                              </div>
                            </td>
                            <td className="font-medium max-w-xs truncate">
                              <div className="truncate" title={item.name}>
                                {item.name || "-"}
                              </div>
                              {item.email.length > 0 && (
                                <div
                                  className="text-xs opacity-65 truncate font-normal"
                                  title={item.email}
                                >
                                  {item.email}
                                </div>
                              )}
                            </td>
                            <td className="text-xs">{item.tag || "-"}</td>
                            <td className="text-xs font-mono max-w-44 truncate">
                              <span
                                className={
                                  attachedFile !== null
                                    ? "text-primary font-medium"
                                    : "opacity-75"
                                }
                                title={
                                  attachedFile?.name ??
                                  (item.fileReference || item.externalUrl)
                                }
                              >
                                {mediaSummary}
                              </span>
                            </td>
                            <td className="text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  className="btn btn-xs btn-outline w-16"
                                  onClick={() => {
                                    replaceFileTargetRef.current = index;
                                    replaceFileInputRef.current?.click();
                                  }}
                                >
                                  {attachedFile !== null ? "Replace" : "Attach"}
                                </button>
                                <ReorderButtons
                                  itemLabel={item.name || item.id}
                                  isFirst={index === 0}
                                  isLast={index === submissionRows.length - 1}
                                  blockedReason={submissionReorderBlockedReason}
                                  onMoveUp={() => {
                                    handleMoveSubmissionRow(index, -1);
                                  }}
                                  onMoveDown={() => {
                                    handleMoveSubmissionRow(index, 1);
                                  }}
                                />
                                <button
                                  type="button"
                                  className="btn btn-xs btn-outline"
                                  onClick={() => {
                                    openEditSubmissionModal(row, index);
                                  }}
                                >
                                  Edit
                                </button>
                                <button
                                  type="button"
                                  className="btn btn-xs btn-outline btn-error"
                                  onClick={() => {
                                    handleRemoveSubmissionRow(index);
                                  }}
                                >
                                  Delete
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      },
                    )}
                  </tbody>
                </table>
              </div>
            )}

            <div className="flex justify-between pt-1">
              <button
                type="button"
                className="btn btn-outline btn-sm"
                onClick={() => {
                  handleStepChange(1);
                }}
              >
                Back
              </button>
              <TooltipWrapper
                text={
                  stepTwoHasFieldErrors
                    ? "Fix highlighted fields before continuing."
                    : undefined
                }
                focusable={stepTwoHasFieldErrors}
              >
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={stepTwoHasFieldErrors}
                  onClick={() => {
                    handleStepChange(3);
                  }}
                >
                  Next
                </button>
              </TooltipWrapper>
            </div>
          </div>
        )}

        {step === 3 && (
          <div className="bg-base-100 border border-base-300 rounded-xl p-5 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-sm font-semibold">Rules</span>
              <div className="flex gap-2">
                <button
                  type="button"
                  className="btn btn-xs btn-outline"
                  onClick={() => {
                    rulesInputRef.current?.click();
                  }}
                >
                  Import
                </button>
                <button
                  type="button"
                  className="btn btn-xs btn-outline"
                  onClick={() => {
                    downloadTextFile(
                      serializeRoomRules(rules),
                      "room-rules.json",
                      "application/json",
                    );
                  }}
                >
                  Export
                </button>
              </div>
            </div>

            <RoomRulesFormFields
              idPrefix="rule"
              values={ruleFieldValues}
              maxPossibleScore={maxPossibleScore}
              onChange={handleRuleFieldsChange}
            />

            <div className="flex justify-between pt-2 border-t border-base-300">
              <button
                type="button"
                className="btn btn-outline btn-sm"
                onClick={() => {
                  handleStepChange(2);
                }}
              >
                Back
              </button>
              <TooltipWrapper
                text={
                  stepOneHasFieldErrors || stepTwoHasFieldErrors
                    ? "Fix highlighted fields before launching."
                    : undefined
                }
                focusable={stepOneHasFieldErrors || stepTwoHasFieldErrors}
              >
                <button
                  type="submit"
                  className="btn btn-primary btn-sm"
                  disabled={
                    isSubmitting ||
                    stepOneHasFieldErrors ||
                    stepTwoHasFieldErrors
                  }
                >
                  {isSubmitting ? "Launching..." : "Launch"}
                </button>
              </TooltipWrapper>
            </div>
          </div>
        )}
      </form>

      <CriterionFormModal
        open={criterionModal !== null}
        mode={criterionModal?.mode === "edit" ? "edit" : "add"}
        idPrefix="wizard-criterion"
        initialValues={
          criterionModal?.initialValues ?? {
            category: "General",
            name: "",
            minText: "0",
            maxText: "10",
            description: "",
            notes: "",
          }
        }
        externalError={criterionModalError}
        onClose={() => {
          setCriterionModal(null);
          setCriterionModalError(null);
        }}
        onSubmit={handleCriterionModalSubmit}
      />

      <SubmissionFormModal
        open={submissionModal !== null}
        mode={submissionModal?.mode === "edit" ? "edit" : "add"}
        title={
          submissionModal?.mode === "edit"
            ? "Edit Submission"
            : "Add Submission"
        }
        idPrefix="wizard-submission"
        showIdField
        initialValues={
          submissionModal?.initialValues ?? {
            id: "",
            name: "",
            email: "",
            tag: "",
            externalUrl: "",
          }
        }
        externalError={submissionModalError}
        onClose={() => {
          setSubmissionModal(null);
          setSubmissionModalError(null);
        }}
        onSubmit={handleSubmissionModalSubmit}
      />

      <ModalDialog
        open={rubricMappingOpen}
        title="Map Rubric Columns"
        subtitle={`Review detected spreadsheet columns for ${String(pendingRubricRows.length)} imported rows.`}
        maxWidthClass="max-w-lg"
        onClose={() => {
          clearRubricReparseTimer();
          setIsReparsingRubric(false);
          setRubricMappingOpen(false);
        }}
      >
        <form onSubmit={handleApplyRubricColumnMapping} className="space-y-4">
          {rubric.criteria.length > 0 && (
            <p className="text-xs text-secondary">
              Applying this import will replace the current{" "}
              {rubric.criteria.length} criteria.
            </p>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {pendingRubricSheetNames.length >= 2 && (
              <div className="form-control">
                <label htmlFor="rubric-worksheet-select" className="label py-1">
                  <span className="label-text text-xs">Worksheet</span>
                </label>
                <select
                  id="rubric-worksheet-select"
                  className="select select-bordered select-sm w-full"
                  value={pendingRubricSheetName}
                  onChange={(event) => {
                    const nextSheet = event.target.value;
                    setPendingRubricSheetName(nextSheet);
                    clearRubricReparseTimer();
                    setIsReparsingRubric(true);
                    void reparseRubricPreview(
                      pendingRubricWorkbook,
                      pendingRubricBytes,
                      pendingRubricFileName,
                      nextSheet,
                      pendingRubricHeaderRowInput,
                    );
                  }}
                >
                  {pendingRubricSheetNames.map((sheetName) => (
                    <option key={sheetName} value={sheetName}>
                      {sheetName}
                    </option>
                  ))}
                </select>
              </div>
            )}
            <div className="form-control">
              <label htmlFor="rubric-header-row-input" className="label py-1">
                <span className="label-text text-xs">Header Row</span>
              </label>
              <input
                id="rubric-header-row-input"
                type="number"
                min={1}
                step={1}
                className="input input-bordered input-sm w-full"
                value={pendingRubricHeaderRowInput}
                onChange={(event) => {
                  const nextValue = event.target.value;
                  setPendingRubricHeaderRowInput(nextValue);
                  setIsReparsingRubric(true);
                  clearRubricReparseTimer();
                  rubricReparseTimerRef.current = window.setTimeout(() => {
                    rubricReparseTimerRef.current = null;
                    void reparseRubricPreview(
                      pendingRubricWorkbook,
                      pendingRubricBytes,
                      pendingRubricFileName,
                      pendingRubricSheetName,
                      nextValue,
                    );
                  }, 150);
                }}
              />
            </div>
          </div>

          {pendingRubricModalError !== null && (
            <div role="alert" className="alert alert-error text-xs py-2">
              <span>{pendingRubricModalError}</span>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {(
              [
                ["category", "Category"],
                ["name", "Name"],
                ["description", "Description"],
                ["notes", "Notes"],
                ["maxScore", "Max Score"],
                ["minScore", "Min Score"],
              ] as const
            ).map(([fieldKey, label]) => (
              <div key={fieldKey} className="form-control">
                <label
                  htmlFor={`map-rubric-${fieldKey}`}
                  className="label py-1"
                >
                  <span className="label-text text-xs">{label}</span>
                </label>
                <select
                  id={`map-rubric-${fieldKey}`}
                  className="select select-bordered select-sm w-full"
                  value={pendingRubricMapping[fieldKey]}
                  onChange={(event) => {
                    setPendingRubricMapping((prev) => ({
                      ...prev,
                      [fieldKey]: event.target.value,
                    }));
                  }}
                >
                  <option value="">Unmapped</option>
                  {pendingRubricHeaders.map((header) => (
                    <option key={header} value={header}>
                      {header}
                    </option>
                  ))}
                </select>
              </div>
            ))}
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              className="btn btn-sm btn-outline"
              onClick={() => {
                clearRubricReparseTimer();
                setIsReparsingRubric(false);
                setRubricMappingOpen(false);
              }}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="btn btn-sm btn-primary"
              disabled={
                isReparsingRubric ||
                pendingRubricModalError !== null ||
                pendingRubricHeaders.length === 0
              }
            >
              Apply
            </button>
          </div>
        </form>
      </ModalDialog>

      <ModalDialog
        open={submissionMappingOpen}
        title="Map Submission Columns"
        subtitle={`Review detected spreadsheet columns for ${String(pendingRows.length)} imported rows.`}
        maxWidthClass="max-w-lg"
        onClose={() => {
          clearSubmissionReparseTimer();
          setIsReparsingSubmission(false);
          setSubmissionMappingOpen(false);
        }}
      >
        <form onSubmit={handleApplyColumnMapping} className="space-y-4">
          {submissionRows.length > 0 && (
            <p className="text-xs text-secondary">
              Applying this import will replace the current{" "}
              {submissionRows.length} submissions.
            </p>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {pendingSubmissionSheetNames.length >= 2 && (
              <div className="form-control">
                <label
                  htmlFor="submission-worksheet-select"
                  className="label py-1"
                >
                  <span className="label-text text-xs">Worksheet</span>
                </label>
                <select
                  id="submission-worksheet-select"
                  className="select select-bordered select-sm w-full"
                  value={pendingSubmissionSheetName}
                  onChange={(event) => {
                    const nextSheet = event.target.value;
                    setPendingSubmissionSheetName(nextSheet);
                    clearSubmissionReparseTimer();
                    setIsReparsingSubmission(true);
                    void reparseSubmissionPreview(
                      pendingSubmissionWorkbook,
                      pendingSubmissionBytes,
                      pendingSubmissionFileName,
                      nextSheet,
                      pendingSubmissionHeaderRowInput,
                    );
                  }}
                >
                  {pendingSubmissionSheetNames.map((sheetName) => (
                    <option key={sheetName} value={sheetName}>
                      {sheetName}
                    </option>
                  ))}
                </select>
              </div>
            )}
            <div className="form-control">
              <label
                htmlFor="submission-header-row-input"
                className="label py-1"
              >
                <span className="label-text text-xs">Header Row</span>
              </label>
              <input
                id="submission-header-row-input"
                type="number"
                min={1}
                step={1}
                className="input input-bordered input-sm w-full"
                value={pendingSubmissionHeaderRowInput}
                onChange={(event) => {
                  const nextValue = event.target.value;
                  setPendingSubmissionHeaderRowInput(nextValue);
                  setIsReparsingSubmission(true);
                  clearSubmissionReparseTimer();
                  submissionReparseTimerRef.current = window.setTimeout(() => {
                    submissionReparseTimerRef.current = null;
                    void reparseSubmissionPreview(
                      pendingSubmissionWorkbook,
                      pendingSubmissionBytes,
                      pendingSubmissionFileName,
                      pendingSubmissionSheetName,
                      nextValue,
                    );
                  }, 150);
                }}
              />
            </div>
          </div>

          {pendingSubmissionModalError !== null && (
            <div role="alert" className="alert alert-error text-xs py-2">
              <span>{pendingSubmissionModalError}</span>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {(
              [
                ["id", "ID"],
                ["name", "Name"],
                ["email", "Email"],
                ["tag", "Tag"],
                ["externalUrl", "External URL"],
                ["fileReference", "File Reference"],
              ] as const
            ).map(([fieldKey, label]) => (
              <div key={fieldKey} className="form-control">
                <label htmlFor={`map-${fieldKey}`} className="label py-1">
                  <span className="label-text text-xs">{label}</span>
                </label>
                <select
                  id={`map-${fieldKey}`}
                  className="select select-bordered select-sm w-full"
                  value={pendingMapping[fieldKey]}
                  onChange={(event) => {
                    const nextValue = event.target.value;
                    setPendingMapping((prev) => ({
                      ...prev,
                      [fieldKey]: nextValue,
                    }));
                    if (
                      fieldKey === "fileReference" &&
                      nextValue.length === 0
                    ) {
                      setPendingFolderFiles([]);
                      setPendingFolderName("");
                      setPendingFolderSelected(false);
                    }
                  }}
                >
                  <option value="">Unmapped</option>
                  {pendingHeaders.map((header) => (
                    <option key={header} value={header}>
                      {header}
                    </option>
                  ))}
                </select>
              </div>
            ))}
          </div>

          {submissionMappingOpen && pendingMapping.fileReference.length > 0 && (
            <div className="form-control border-t border-base-300 pt-3">
              <input
                ref={handleFolderInputRef}
                id="submission-folder-input"
                type="file"
                multiple
                className="hidden"
                onChange={handleFolderSelected}
              />
              <label className="label py-1">
                <span className="label-text text-xs inline-flex items-center gap-1">
                  Attachment Folder
                  <HelpTooltip text="Optional folder containing files listed in the mapped File Reference column." />
                </span>
              </label>
              <div className="flex items-center justify-between gap-2 rounded-lg border border-base-300 bg-base-100 px-3 py-2">
                <div className="min-w-0 flex-1 text-xs">
                  {!pendingFolderSelected ? (
                    <span className="opacity-60">
                      Optional. Leave empty to keep file names only.
                    </span>
                  ) : (
                    <div className="space-y-0.5">
                      <div className="font-mono truncate">
                        {pendingFolderName.length > 0
                          ? `${pendingFolderName} (${String(pendingFolderFiles.length)} files)`
                          : `${String(pendingFolderFiles.length)} files selected`}
                      </div>
                      {folderMatchPreview !== null && (
                        <div className="text-primary">
                          Matched {folderMatchPreview.matchedCount} of{" "}
                          {folderMatchPreview.referencedCount} file references.
                        </div>
                      )}
                    </div>
                  )}
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {pendingFolderSelected && (
                    <button
                      type="button"
                      className="btn btn-xs btn-ghost"
                      onClick={() => {
                        setPendingFolderFiles([]);
                        setPendingFolderName("");
                        setPendingFolderSelected(false);
                      }}
                    >
                      Clear
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn btn-xs btn-outline"
                    onClick={() => {
                      folderInputRef.current?.click();
                    }}
                  >
                    {pendingFolderSelected ? "Change" : "Choose Folder"}
                  </button>
                </div>
              </div>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              className="btn btn-sm btn-outline"
              onClick={() => {
                clearSubmissionReparseTimer();
                setIsReparsingSubmission(false);
                setSubmissionMappingOpen(false);
              }}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="btn btn-sm btn-primary"
              disabled={
                isReparsingSubmission ||
                pendingSubmissionModalError !== null ||
                pendingHeaders.length === 0
              }
            >
              Apply
            </button>
          </div>
        </form>
      </ModalDialog>

      <ModalDialog
        open={exportTarget !== null}
        title={
          exportTarget === "rubric" ? "Export Rubric" : "Export Submissions"
        }
        onClose={() => {
          setExportTarget(null);
        }}
      >
        <div className="space-y-2.5">
          <button
            type="button"
            className="btn btn-outline w-full justify-start h-auto py-3 text-left"
            disabled={isExporting}
            onClick={() => {
              void handleExportFormat("xlsx");
            }}
          >
            <div>
              <div className="text-sm font-semibold">Excel (.xlsx)</div>
              <div className="text-xs font-normal opacity-75">
                Standard Excel workbook format.
              </div>
            </div>
          </button>
          <button
            type="button"
            className="btn btn-outline w-full justify-start h-auto py-3 text-left"
            disabled={isExporting}
            onClick={() => {
              void handleExportFormat("csv");
            }}
          >
            <div>
              <div className="text-sm font-semibold">CSV (.csv)</div>
              <div className="text-xs font-normal opacity-75">
                Comma-separated plain text table.
              </div>
            </div>
          </button>
          <div className="flex justify-end pt-2">
            <button
              type="button"
              className="btn btn-sm btn-outline"
              disabled={isExporting}
              onClick={() => {
                setExportTarget(null);
              }}
            >
              Cancel
            </button>
          </div>
        </div>
      </ModalDialog>

      <ConfirmDialog
        open={confirmClearTarget !== null}
        title={
          confirmClearTarget === "rubric"
            ? "Delete All Criteria"
            : "Delete All Submissions"
        }
        message={
          confirmClearTarget === "rubric"
            ? `Delete all ${String(rubric.criteria.length)} criteria from the rubric?`
            : `Delete all ${String(submissionRows.length)} submissions and attached files?`
        }
        confirmLabel="Delete All"
        destructive
        onConfirm={() => {
          if (confirmClearTarget === "rubric") {
            setRubric((prev) => ({ ...prev, criteria: [] }));
          } else if (confirmClearTarget === "submissions") {
            setSubmissionRows([]);
          }
          setConfirmClearTarget(null);
        }}
        onCancel={() => {
          setConfirmClearTarget(null);
        }}
      />
    </div>
  );
}

function downloadBinaryFile(
  bytes: Uint8Array,
  fileName: string,
  mimeType: string,
): void {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

function downloadTextFile(
  content: string,
  fileName: string,
  mimeType: string,
): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}
