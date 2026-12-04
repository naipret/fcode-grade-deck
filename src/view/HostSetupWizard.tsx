import { useMemo, useRef, useState } from "react";
import type { ChangeEvent, ReactElement, SyntheticEvent } from "react";
import {
  MAX_CRITERION_NAME_LENGTH,
  MAX_CRITERION_TEXT_LENGTH,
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
import { RoomBackupSchema } from "../model/DomainSchemas";
import type {
  AggregationMode,
  AssignmentMode,
  ColumnMapping,
  Criterion,
  MediaUploadEntry,
  RoomRules,
  Rubric,
  SubmissionItem,
  VisibilityMode,
} from "../model/DomainTypes";
import { generateRoomId } from "../util/CryptoHelper";
import { saveJudgeName } from "../util/DraftStorage";
import { matchFilesToItems } from "../util/FilenameMatcher";
import { toErrorMessage } from "../util/GuardHelper";
import { detectMediaKind, resolveMimeType } from "../util/MediaHelper";
import {
  buildItemsFromRows,
  escapeCsvCell,
  inferColumnMapping,
  parseRubricCsv,
  parseRubricJson,
  parseTabularBytes,
  serializeRubricJson,
} from "../util/TabularParser";
import { ConfirmDialog } from "./components/ConfirmDialog";
import { navigateToHash } from "./RouterHelper";

interface HostSetupWizardProps {
  controller: RoomController;
  initialJudgeName: string;
  judgeId: string;
  onJudgeNameChange: (name: string) => void;
  onRoomReady: (isHost: boolean) => void;
}

type WizardStep = 1 | 2 | 3;

interface EditableSubmissionRow {
  item: SubmissionItem;
  attachedFile: File | null;
}

function createInitialRubric(): Rubric {
  return {
    id: `rubric-${String(Date.now())}`,
    name: "Evaluation Rubric",
    description: "",
    criteria: [],
  };
}

function serializeSubmissionsCsv(
  rows: readonly EditableSubmissionRow[],
): string {
  const header = [
    "ID",
    "Name",
    "Email",
    "Tag",
    "External URL",
    "File Reference",
  ].join(",");
  const lines = rows.map(({ item, attachedFile }) =>
    [
      escapeCsvCell(item.id),
      escapeCsvCell(item.name),
      escapeCsvCell(item.email),
      escapeCsvCell(item.tag),
      escapeCsvCell(item.externalUrl),
      escapeCsvCell(attachedFile?.name ?? item.fileReference),
    ].join(","),
  );
  return [header, ...lines].join("\n");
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
  onJudgeNameChange,
  onRoomReady,
}: HostSetupWizardProps): ReactElement {
  const [step, setStep] = useState<WizardStep>(1);
  const [roomId, setRoomId] = useState<string>(() => generateRoomId());
  const [title, setTitle] = useState<string>("Grading Session");
  const [password, setPassword] = useState<string>("");
  const [hostPassword, setHostPassword] = useState<string>("");

  const [rubric, setRubric] = useState<Rubric>(() => createInitialRubric());
  const [submissionRows, setSubmissionRows] = useState<EditableSubmissionRow[]>(
    [],
  );
  const [rules, setRules] = useState<RoomRules>(() => createDefaultRoomRules());
  const [relaysText, setRelaysText] = useState<string>("");
  const [iceServersJson, setIceServersJson] = useState<string>(() =>
    JSON.stringify(createDefaultRoomRules().iceServers, null, 2),
  );

  const [pendingHeaders, setPendingHeaders] = useState<string[]>([]);
  const [pendingRows, setPendingRows] = useState<Record<string, string>[]>([]);
  const [pendingMapping, setPendingMapping] = useState<ColumnMapping>({
    id: "",
    name: "",
    email: "",
    tag: "",
    externalUrl: "",
    fileReference: "",
  });

  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [confirmClearTarget, setConfirmClearTarget] = useState<
    "rubric" | "submissions" | null
  >(null);
  const [pendingRubricImport, setPendingRubricImport] = useState<{
    rubric: Rubric;
    fileName: string;
  } | null>(null);

  const rubricInputRef = useRef<HTMLInputElement | null>(null);
  const datasetInputRef = useRef<HTMLInputElement | null>(null);
  const filesInputRef = useRef<HTMLInputElement | null>(null);
  const rulesInputRef = useRef<HTMLInputElement | null>(null);
  const backupInputRef = useRef<HTMLInputElement | null>(null);
  const mappingDialogRef = useRef<HTMLDialogElement | null>(null);
  const replaceFileTargetRef = useRef<number | null>(null);
  const replaceFileInputRef = useRef<HTMLInputElement | null>(null);

  const attachedCount = useMemo(
    () => submissionRows.filter((row) => row.attachedFile !== null).length,
    [submissionRows],
  );

  const handleCriterionUpdate = (
    index: number,
    patch: Partial<Criterion>,
  ): void => {
    setRubric((prev) => ({
      ...prev,
      criteria: prev.criteria.map((entry, idx) =>
        idx === index ? { ...entry, ...patch } : entry,
      ),
    }));
  };

  const handleAddCriterion = (): void => {
    setRubric((prev) => ({
      ...prev,
      criteria: [
        ...prev.criteria,
        {
          id: `criterion-${String(Date.now())}-${String(prev.criteria.length + 1)}`,
          category: "General",
          name: `Criterion ${String(prev.criteria.length + 1)}`,
          description: "",
          notes: "",
          maxScore: 10,
          minScore: 0,
          quickScores: [0, 10],
        },
      ],
    }));
  };

  const handleRemoveCriterion = (index: number): void => {
    setRubric((prev) => ({
      ...prev,
      criteria: prev.criteria.filter((_, idx) => idx !== index),
    }));
  };

  const handleImportRubricFile = async (
    event: ChangeEvent<HTMLInputElement>,
  ): Promise<void> => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (file === undefined) {
      return;
    }
    setErrorMessage(null);
    try {
      const text = await file.text();
      const imported = file.name.toLowerCase().endsWith(".json")
        ? parseRubricJson(text)
        : parseRubricCsv(text, file.name.replace(/\.csv$/i, ""));
      if (rubric.criteria.length > 0) {
        setPendingRubricImport({ rubric: imported, fileName: file.name });
        return;
      }
      setRubric(imported);
      setStatusMessage(
        `Loaded ${String(imported.criteria.length)} criteria from ${file.name}.`,
      );
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error));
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
    setErrorMessage(null);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const parsed = await parseTabularBytes(bytes, file.name);
      setPendingHeaders(parsed.headers);
      setPendingRows(parsed.rows);
      setPendingMapping(inferColumnMapping(parsed.headers));
      mappingDialogRef.current?.showModal();
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error));
    }
  };

  const handleApplyColumnMapping = (
    event: SyntheticEvent<HTMLFormElement>,
  ): void => {
    event.preventDefault();
    const parsedItems = buildItemsFromRows(pendingRows, pendingMapping);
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
        item,
        attachedFile: fileByItemId.get(item.id) ?? null,
      })),
    );
    mappingDialogRef.current?.close();
    setStatusMessage(`Imported ${String(parsedItems.length)} submissions.`);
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
      item: row.item,
      attachedFile: matchedMap.get(row.item.id) ?? row.attachedFile,
    }));

    const appendedRows: EditableSubmissionRow[] =
      matchResult.unmatchedFiles.map((file) => {
        const derived = deriveNameFromFilename(file.name);
        return {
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
              item: { ...row.item, fileReference: file.name },
              attachedFile: file,
            }
          : row,
      ),
    );
  };

  const handleAddSubmissionRow = (): void => {
    const nextNum = submissionRows.length + 1;
    setSubmissionRows((prev) => [
      ...prev,
      {
        item: {
          id: `ITEM-${String(nextNum)}`,
          name: `Submission ${String(nextNum)}`,
          email: "",
          tag: "",
          externalUrl: "",
          fileReference: "",
          metadata: {},
          media: null,
        },
        attachedFile: null,
      },
    ]);
  };

  const handleUpdateSubmissionField = (
    index: number,
    patch: Partial<SubmissionItem>,
  ): void => {
    setSubmissionRows((prev) =>
      prev.map((row, idx) =>
        idx === index ? { ...row, item: { ...row.item, ...patch } } : row,
      ),
    );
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
      setRelaysText(backup.config.rules.p2pRelays.join(", "));
      setIceServersJson(
        JSON.stringify(backup.config.rules.iceServers, null, 2),
      );
      setSubmissionRows(
        backup.items.map((item) => ({ item, attachedFile: null })),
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

      await controller.createRoom({
        roomId: roomId.trim() || generateRoomId(),
        title: title.trim() || "Grading Session",
        hostName: trimmedHost,
        password: password.trim(),
        hostPassword: hostPassword.trim(),
        rules: nextRules,
        rubric,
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

  const validateWizardStep = (targetStep: WizardStep): string | null => {
    if (targetStep === 1) {
      if (title.trim().length === 0) {
        return "Enter a room title in Step 1 before continuing.";
      }
      if (password.trim().length === 0 || hostPassword.trim().length === 0) {
        return "Enter both passwords in Step 1 before continuing.";
      }
      if (
        password.trim().length < MIN_PASSWORD_LENGTH ||
        hostPassword.trim().length < MIN_PASSWORD_LENGTH
      ) {
        return `Passwords must be at least ${String(MIN_PASSWORD_LENGTH)} characters.`;
      }
      if (rubric.criteria.length === 0) {
        return "Add at least one rubric criterion in Step 1.";
      }
    }
    if (targetStep === 2 && submissionRows.length === 0) {
      return "Add or upload at least one submission in Step 2.";
    }
    return null;
  };

  const handleStepChange = (nextStep: WizardStep): void => {
    if (nextStep === step) {
      return;
    }
    if (nextStep < step) {
      setErrorMessage(null);
      setStep(nextStep);
      return;
    }
    for (const checkStep of [1, 2] as const) {
      if (checkStep >= step && checkStep < nextStep) {
        const validationError = validateWizardStep(checkStep);
        if (validationError !== null) {
          setErrorMessage(validationError);
          setStep(checkStep);
          return;
        }
      }
    }
    setErrorMessage(null);
    setStep(nextStep);
  };

  return (
    <div className="max-w-5xl mx-auto space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold">Host</h2>
          <p className="text-xs opacity-70 mt-0.5">
            Configure your rubric, attach submissions, and launch the room.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-xs font-mono px-2.5 py-1 rounded-md bg-base-100 border border-base-300 opacity-80">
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
        ref={rubricInputRef}
        type="file"
        accept=".csv,.json"
        className="hidden"
        onChange={(event) => {
          void handleImportRubricFile(event);
        }}
      />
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

      <form
        onSubmit={(event) => {
          void handleLaunchRoom(event);
        }}
      >
        {step === 1 && (
          <div className="bg-base-100 border border-base-300 rounded-xl p-5 space-y-5">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="form-control">
                <label htmlFor="host-room-title" className="label py-1">
                  <span className="label-text text-xs font-medium">
                    Title{" "}
                    <span className="text-error" aria-hidden="true">
                      *
                    </span>
                  </span>
                </label>
                <input
                  id="host-room-title"
                  type="text"
                  maxLength={MAX_ROOM_TITLE_LENGTH}
                  className="input input-bordered w-full"
                  required
                  value={title}
                  onChange={(event) => {
                    setTitle(event.target.value);
                  }}
                />
              </div>

              <div className="form-control">
                <label htmlFor="host-room-password" className="label py-1">
                  <span className="label-text text-xs font-medium">
                    Room Password{" "}
                    <span className="text-error" aria-hidden="true">
                      *
                    </span>
                  </span>
                </label>
                <input
                  id="host-room-password"
                  type="password"
                  autoComplete="new-password"
                  minLength={MIN_PASSWORD_LENGTH}
                  maxLength={MAX_PASSWORD_LENGTH}
                  className="input input-bordered w-full"
                  placeholder="Required"
                  required
                  value={password}
                  onChange={(event) => {
                    setPassword(event.target.value);
                  }}
                />
              </div>

              <div className="form-control">
                <label htmlFor="host-host-password" className="label py-1">
                  <span className="label-text text-xs font-medium">
                    Host Password{" "}
                    <span className="text-error" aria-hidden="true">
                      *
                    </span>
                  </span>
                </label>
                <input
                  id="host-host-password"
                  type="password"
                  autoComplete="new-password"
                  minLength={MIN_PASSWORD_LENGTH}
                  maxLength={MAX_PASSWORD_LENGTH}
                  className="input input-bordered w-full"
                  placeholder="Required"
                  required
                  value={hostPassword}
                  onChange={(event) => {
                    setHostPassword(event.target.value);
                  }}
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-base-300 pt-4">
              <span className="text-sm font-semibold">
                Criteria ({rubric.criteria.length})
              </span>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  className="btn btn-xs btn-outline btn-error"
                  disabled={rubric.criteria.length === 0}
                  onClick={() => {
                    setConfirmClearTarget("rubric");
                  }}
                >
                  Remove All
                </button>
                <button
                  type="button"
                  className="btn btn-xs btn-outline"
                  onClick={() => {
                    rubricInputRef.current?.click();
                  }}
                >
                  Import
                </button>
                <button
                  type="button"
                  className="btn btn-xs btn-outline"
                  onClick={() => {
                    downloadTextFile(
                      serializeRubricJson(rubric),
                      "rubric.json",
                      "application/json",
                    );
                  }}
                >
                  Export
                </button>
                <button
                  type="button"
                  className="btn btn-xs btn-primary"
                  onClick={handleAddCriterion}
                >
                  Add
                </button>
              </div>
            </div>

            <div className="space-y-3">
              {rubric.criteria.map((criterion, index) => (
                <div
                  key={criterion.id}
                  className="bg-base-200 border border-base-300 rounded-xl p-4 space-y-3"
                >
                  <div className="flex flex-wrap items-center gap-2.5">
                    <input
                      type="text"
                      maxLength={MAX_CRITERION_NAME_LENGTH}
                      className="input input-bordered input-sm flex-1 min-w-48 font-semibold"
                      placeholder="Criterion"
                      aria-label={`Criterion ${String(index + 1)}`}
                      value={criterion.name}
                      onChange={(event) => {
                        handleCriterionUpdate(index, {
                          name: event.target.value,
                        });
                      }}
                    />
                    <div className="flex items-center gap-1.5">
                      <span className="text-xs opacity-70">Min</span>
                      <input
                        type="text"
                        className="input input-bordered input-sm w-20 font-mono text-right"
                        aria-label={`Minimum score for criterion ${String(index + 1)}`}
                        value={
                          criterion.minScore === null
                            ? "?"
                            : String(criterion.minScore)
                        }
                        onChange={(event) => {
                          const raw = event.target.value.trim();
                          if (raw === "?") {
                            handleCriterionUpdate(index, { minScore: null });
                            return;
                          }
                          const parsed = Number(raw);
                          if (Number.isFinite(parsed)) {
                            handleCriterionUpdate(index, { minScore: parsed });
                          }
                        }}
                      />
                    </div>
                    <div className="flex items-center gap-1.5">
                      <span className="text-xs opacity-70">Max</span>
                      <input
                        type="number"
                        step="any"
                        min={0}
                        className="input input-bordered input-sm w-20 font-mono text-right"
                        aria-label={`Maximum score for criterion ${String(index + 1)}`}
                        value={criterion.maxScore}
                        onChange={(event) => {
                          const parsed = Number(event.target.value);
                          if (Number.isFinite(parsed) && parsed >= 0) {
                            handleCriterionUpdate(index, { maxScore: parsed });
                          }
                        }}
                      />
                    </div>
                    <button
                      type="button"
                      className="btn btn-xs btn-outline btn-error"
                      onClick={() => {
                        handleRemoveCriterion(index);
                      }}
                    >
                      Remove
                    </button>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs opacity-70 mb-1">
                        Description
                      </label>
                      <textarea
                        rows={3}
                        maxLength={MAX_CRITERION_TEXT_LENGTH}
                        className="textarea textarea-bordered w-full text-xs resize-y leading-relaxed"
                        placeholder="Criterion description..."
                        value={criterion.description}
                        onChange={(event) => {
                          handleCriterionUpdate(index, {
                            description: event.target.value,
                          });
                        }}
                      />
                    </div>
                    <div>
                      <label className="block text-xs opacity-70 mb-1">
                        Notes
                      </label>
                      <textarea
                        rows={3}
                        maxLength={MAX_CRITERION_TEXT_LENGTH}
                        className="textarea textarea-bordered w-full text-xs resize-y leading-relaxed"
                        placeholder="Scoring notes or penalties..."
                        value={criterion.notes}
                        onChange={(event) => {
                          handleCriterionUpdate(index, {
                            notes: event.target.value,
                          });
                        }}
                      />
                    </div>
                  </div>
                </div>
              ))}
            </div>

            <div className="flex justify-end pt-1">
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => {
                  handleStepChange(2);
                }}
              >
                Next
              </button>
            </div>
          </div>
        )}

        {step === 2 && (
          <div className="bg-base-100 border border-base-300 rounded-xl p-5 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="text-sm font-semibold">
                  Submissions ({submissionRows.length} items, {attachedCount}{" "}
                  files)
                </div>
                <div className="text-xs opacity-70">
                  Upload files directly and fill candidate details inline, or
                  import a spreadsheet.
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  className="btn btn-xs btn-outline btn-error"
                  disabled={submissionRows.length === 0}
                  onClick={() => {
                    setConfirmClearTarget("submissions");
                  }}
                >
                  Remove All
                </button>
                <button
                  type="button"
                  className="btn btn-xs btn-outline"
                  onClick={() => {
                    datasetInputRef.current?.click();
                  }}
                >
                  Import
                </button>
                <button
                  type="button"
                  className="btn btn-xs btn-outline"
                  disabled={submissionRows.length === 0}
                  onClick={() => {
                    downloadTextFile(
                      serializeSubmissionsCsv(submissionRows),
                      "submissions.csv",
                      "text/csv;charset=utf-8",
                    );
                  }}
                >
                  Export
                </button>
                <button
                  type="button"
                  className="btn btn-xs btn-outline"
                  onClick={() => {
                    filesInputRef.current?.click();
                  }}
                >
                  Files
                </button>
                <button
                  type="button"
                  className="btn btn-xs btn-primary"
                  onClick={handleAddSubmissionRow}
                >
                  Add
                </button>
              </div>
            </div>

            {submissionRows.length === 0 ? (
              <div className="bg-base-200 border border-dashed border-base-300 rounded-xl p-8 text-center text-xs opacity-75 space-y-2">
                <p>
                  Upload submission files, import an Excel or CSV roster, or add
                  an item manually.
                </p>
              </div>
            ) : (
              <div className="space-y-2.5">
                {submissionRows.map(({ item, attachedFile }, index) => (
                  <div
                    key={`${item.id}-${String(index)}`}
                    className="bg-base-200 border border-base-300 rounded-xl p-3 space-y-2.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className={`text-xs font-mono px-2 py-0.5 rounded truncate max-w-xs ${
                            attachedFile !== null
                              ? "bg-primary/15 text-primary"
                              : "bg-base-100 border border-base-300 opacity-70"
                          }`}
                          title={attachedFile?.name ?? item.fileReference}
                        >
                          {attachedFile?.name ??
                            (item.fileReference || "No file")}
                        </span>
                        <button
                          type="button"
                          className="btn btn-xs btn-outline shrink-0"
                          onClick={() => {
                            replaceFileTargetRef.current = index;
                            replaceFileInputRef.current?.click();
                          }}
                        >
                          {attachedFile !== null ? "Replace" : "Attach"}
                        </button>
                      </div>
                      <button
                        type="button"
                        className="btn btn-xs btn-outline btn-error shrink-0"
                        onClick={() => {
                          handleRemoveSubmissionRow(index);
                        }}
                      >
                        Remove
                      </button>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                      <input
                        type="text"
                        maxLength={MAX_ITEM_ID_LENGTH}
                        className="input input-bordered input-xs font-mono sm:col-span-2"
                        placeholder="ID"
                        aria-label={`ID for row ${String(index + 1)}`}
                        value={item.id}
                        onChange={(event) => {
                          handleUpdateSubmissionField(index, {
                            id: event.target.value,
                          });
                        }}
                      />
                      <input
                        type="text"
                        maxLength={MAX_ITEM_NAME_LENGTH}
                        className="input input-bordered input-xs sm:col-span-4"
                        placeholder="Name"
                        aria-label={`Name for row ${String(index + 1)}`}
                        value={item.name}
                        onChange={(event) => {
                          handleUpdateSubmissionField(index, {
                            name: event.target.value,
                          });
                        }}
                      />
                      <input
                        type="email"
                        maxLength={MAX_ITEM_EMAIL_LENGTH}
                        className="input input-bordered input-xs sm:col-span-4"
                        placeholder="Email"
                        aria-label={`Email for row ${String(index + 1)}`}
                        value={item.email}
                        onChange={(event) => {
                          handleUpdateSubmissionField(index, {
                            email: event.target.value,
                          });
                        }}
                      />
                      <input
                        type="text"
                        maxLength={MAX_ITEM_TAG_LENGTH}
                        className="input input-bordered input-xs sm:col-span-2"
                        placeholder="Tag"
                        aria-label={`Tag for row ${String(index + 1)}`}
                        value={item.tag}
                        onChange={(event) => {
                          handleUpdateSubmissionField(index, {
                            tag: event.target.value,
                          });
                        }}
                      />
                    </div>
                  </div>
                ))}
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
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => {
                  handleStepChange(3);
                }}
              >
                Next
              </button>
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

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="form-control">
                <label htmlFor="rule-judges" className="label py-1">
                  <span className="label-text text-xs">Judges</span>
                </label>
                <input
                  id="rule-judges"
                  type="number"
                  min={1}
                  max={20}
                  className="input input-bordered input-sm w-full"
                  value={rules.judgesPerItem}
                  onChange={(event) => {
                    setRules((prev) => ({
                      ...prev,
                      judgesPerItem: Math.max(1, Number(event.target.value)),
                    }));
                  }}
                />
              </div>

              <div className="form-control">
                <label htmlFor="rule-aggregation" className="label py-1">
                  <span className="label-text text-xs">Aggregation</span>
                </label>
                <select
                  id="rule-aggregation"
                  className="select select-bordered select-sm w-full"
                  value={rules.aggregation}
                  onChange={(event) => {
                    setRules((prev) => ({
                      ...prev,
                      aggregation: event.target.value as AggregationMode,
                    }));
                  }}
                >
                  <option value="average">Average</option>
                  <option value="trimmed_mean">Trimmed Mean</option>
                  <option value="sum">Sum</option>
                </select>
              </div>

              <div className="form-control">
                <label htmlFor="rule-visibility" className="label py-1">
                  <span className="label-text text-xs">Visibility</span>
                </label>
                <select
                  id="rule-visibility"
                  className="select select-bordered select-sm w-full"
                  value={rules.visibility}
                  onChange={(event) => {
                    setRules((prev) => ({
                      ...prev,
                      visibility: event.target.value as VisibilityMode,
                    }));
                  }}
                >
                  <option value="public">Public</option>
                  <option value="blind">Blind</option>
                </select>
              </div>

              <div className="form-control">
                <label htmlFor="rule-assignment" className="label py-1">
                  <span className="label-text text-xs">Assignment</span>
                </label>
                <select
                  id="rule-assignment"
                  className="select select-bordered select-sm w-full"
                  value={rules.assignmentMode ?? "random"}
                  onChange={(event) => {
                    setRules((prev) => ({
                      ...prev,
                      assignmentMode: event.target.value as AssignmentMode,
                    }));
                  }}
                >
                  <option value="random">Random</option>
                  <option value="manual">Manual</option>
                </select>
              </div>

              <div className="form-control">
                <label htmlFor="rule-cutoff" className="label py-1">
                  <span className="label-text text-xs">Cutoff</span>
                </label>
                <input
                  id="rule-cutoff"
                  type="number"
                  step="any"
                  className="input input-bordered input-sm w-full"
                  value={rules.passCutoff}
                  onChange={(event) => {
                    setRules((prev) => ({
                      ...prev,
                      passCutoff: Number(event.target.value),
                    }));
                  }}
                />
              </div>

              <div className="form-control">
                <label htmlFor="rule-total-diff" className="label py-1">
                  <span className="label-text text-xs">Total Diff</span>
                </label>
                <input
                  id="rule-total-diff"
                  type="number"
                  min={0}
                  step="any"
                  className="input input-bordered input-sm w-full"
                  value={rules.totalDiffThreshold}
                  onChange={(event) => {
                    setRules((prev) => ({
                      ...prev,
                      totalDiffThreshold: Math.max(
                        0,
                        Number(event.target.value),
                      ),
                    }));
                  }}
                />
              </div>

              <div className="form-control">
                <label htmlFor="rule-criterion-diff" className="label py-1">
                  <span className="label-text text-xs">Criterion Diff</span>
                </label>
                <input
                  id="rule-criterion-diff"
                  type="number"
                  min={0}
                  step="any"
                  className="input input-bordered input-sm w-full"
                  value={rules.criterionDiffThreshold}
                  onChange={(event) => {
                    setRules((prev) => ({
                      ...prev,
                      criterionDiffThreshold: Math.max(
                        0,
                        Number(event.target.value),
                      ),
                    }));
                  }}
                />
              </div>

              <div className="form-control">
                <label htmlFor="rule-lock-timeout" className="label py-1">
                  <span className="label-text text-xs">Lock (s)</span>
                </label>
                <input
                  id="rule-lock-timeout"
                  type="number"
                  min={15}
                  className="input input-bordered input-sm w-full"
                  value={rules.lockTimeoutSeconds}
                  onChange={(event) => {
                    setRules((prev) => ({
                      ...prev,
                      lockTimeoutSeconds: Math.max(
                        15,
                        Number(event.target.value),
                      ),
                    }));
                  }}
                />
              </div>

              <div className="form-control">
                <label htmlFor="rule-heartbeat" className="label py-1">
                  <span className="label-text text-xs">Heartbeat (s)</span>
                </label>
                <input
                  id="rule-heartbeat"
                  type="number"
                  min={5}
                  className="input input-bordered input-sm w-full"
                  value={rules.heartbeatIntervalSeconds}
                  onChange={(event) => {
                    setRules((prev) => ({
                      ...prev,
                      heartbeatIntervalSeconds: Math.max(
                        5,
                        Number(event.target.value),
                      ),
                    }));
                  }}
                />
              </div>
              <div className="form-control">
                <label htmlFor="rule-regrading" className="label py-1">
                  <span className="label-text text-xs">Regrading</span>
                </label>
                <select
                  id="rule-regrading"
                  className="select select-bordered select-sm w-full"
                  value={rules.allowRegrading ? "allowed" : "disabled"}
                  onChange={(event) => {
                    setRules((prev) => ({
                      ...prev,
                      allowRegrading: event.target.value === "allowed",
                    }));
                  }}
                >
                  <option value="allowed">Allowed</option>
                  <option value="disabled">Disabled</option>
                </select>
              </div>

              <div className="form-control">
                <label htmlFor="rule-negative" className="label py-1">
                  <span className="label-text text-xs">Negative</span>
                </label>
                <select
                  id="rule-negative"
                  className="select select-bordered select-sm w-full"
                  value={rules.allowNegativeScores ? "allowed" : "disabled"}
                  onChange={(event) => {
                    setRules((prev) => ({
                      ...prev,
                      allowNegativeScores: event.target.value === "allowed",
                    }));
                  }}
                >
                  <option value="allowed">Allowed</option>
                  <option value="disabled">Disabled</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 border-t border-base-300 pt-4">
              <div className="form-control">
                <label htmlFor="rule-relays" className="label py-1">
                  <span className="label-text text-xs">Relays</span>
                </label>
                <input
                  id="rule-relays"
                  type="text"
                  className="input input-bordered input-sm font-mono text-xs w-full"
                  placeholder="Default public relays"
                  value={relaysText}
                  onChange={(event) => {
                    setRelaysText(event.target.value);
                  }}
                />
              </div>

              <div className="form-control">
                <label htmlFor="rule-ice" className="label py-1">
                  <span className="label-text text-xs">ICE Servers</span>
                </label>
                <textarea
                  id="rule-ice"
                  rows={2}
                  className="textarea textarea-bordered font-mono text-xs w-full resize-y"
                  value={iceServersJson}
                  onChange={(event) => {
                    setIceServersJson(event.target.value);
                  }}
                />
              </div>
            </div>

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
              <button
                type="submit"
                className="btn btn-primary btn-sm"
                disabled={isSubmitting}
              >
                {isSubmitting ? "Launching..." : "Launch"}
              </button>
            </div>
          </div>
        )}
      </form>

      <dialog ref={mappingDialogRef} className="modal">
        <div className="modal-box bg-base-100 border border-base-300 max-w-lg">
          <form onSubmit={handleApplyColumnMapping} className="space-y-4">
            <div>
              <h3 className="text-base font-bold">Confirm Columns</h3>
              <p className="text-xs text-base-content/75 mt-0.5">
                Review detected spreadsheet columns for {pendingRows.length}{" "}
                imported rows.
              </p>
              {submissionRows.length > 0 && (
                <p className="text-xs text-secondary mt-1">
                  Applying this import will replace the current{" "}
                  {submissionRows.length} submissions.
                </p>
              )}
            </div>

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
                      setPendingMapping((prev) => ({
                        ...prev,
                        [fieldKey]: event.target.value,
                      }));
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

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                className="btn btn-sm btn-outline"
                onClick={() => {
                  mappingDialogRef.current?.close();
                }}
              >
                Cancel
              </button>
              <button type="submit" className="btn btn-sm btn-primary">
                Apply
              </button>
            </div>
          </form>
        </div>
        <form method="dialog" className="modal-backdrop">
          <button type="submit" aria-label="Close">
            close
          </button>
        </form>
      </dialog>

      <ConfirmDialog
        open={confirmClearTarget !== null}
        title={
          confirmClearTarget === "rubric"
            ? "Remove All Criteria"
            : "Remove All Submissions"
        }
        message={
          confirmClearTarget === "rubric"
            ? `Remove all ${String(rubric.criteria.length)} criteria from the rubric?`
            : `Remove all ${String(submissionRows.length)} submissions and attached files?`
        }
        confirmLabel="Remove All"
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

      <ConfirmDialog
        open={pendingRubricImport !== null}
        title="Replace Rubric"
        message={
          pendingRubricImport !== null
            ? `Replace the current ${String(rubric.criteria.length)} criteria with ${String(pendingRubricImport.rubric.criteria.length)} criteria from ${pendingRubricImport.fileName}?`
            : ""
        }
        confirmLabel="Replace"
        destructive
        onConfirm={() => {
          if (pendingRubricImport !== null) {
            setRubric(pendingRubricImport.rubric);
            setStatusMessage(
              `Loaded ${String(pendingRubricImport.rubric.criteria.length)} criteria from ${pendingRubricImport.fileName}.`,
            );
          }
          setPendingRubricImport(null);
        }}
        onCancel={() => {
          setPendingRubricImport(null);
        }}
      />
    </div>
  );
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
