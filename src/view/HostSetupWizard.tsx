import { useMemo, useState } from "react";
import type { ChangeEvent, ReactElement, SyntheticEvent } from "react";
import {
  createDefaultRoomRules,
  parseRoomRulesJson,
  serializeRoomRules,
} from "../config/DefaultRules";
import {
  BUILT_IN_RUBRIC_PRESETS,
  cloneRubricPreset,
} from "../config/RubricPresets";
import type { RoomController } from "../controller/RoomController";
import { RoomBackupSchema } from "../model/DomainSchemas";
import type {
  AggregationMode,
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
  inferColumnMapping,
  parseRubricCsv,
  parseRubricJson,
  parseTabularBytes,
  serializeRubricCsv,
  serializeRubricJson,
} from "../util/TabularParser";
import { navigateToHash } from "./RouterHelper";

interface HostSetupWizardProps {
  controller: RoomController;
  initialJudgeName: string;
  onJudgeNameChange: (name: string) => void;
  onRoomReady: (isHost: boolean) => void;
}

/**
 * Renders the Host Setup Wizard supporting presets, inline rubric editing, dataset mapping, file matching, and advanced rules.
 *
 * @param props controller, initial host name, and session callbacks
 * @returns host setup wizard page
 */
export function HostSetupWizard({
  controller,
  initialJudgeName,
  onJudgeNameChange,
  onRoomReady,
}: HostSetupWizardProps): ReactElement {
  const [roomId, setRoomId] = useState<string>(() => generateRoomId());
  const [title, setTitle] = useState<string>("Collaborative Rubric Review");
  const [hostName, setHostName] = useState<string>(initialJudgeName || "Host");
  const [password, setPassword] = useState<string>("");

  const [rubric, setRubric] = useState<Rubric>(() =>
    cloneRubricPreset("hackathon-project"),
  );
  const [rules, setRules] = useState<RoomRules>(() => createDefaultRoomRules());
  const [showAdvancedRules, setShowAdvancedRules] = useState<boolean>(false);
  const [iceServersJson, setIceServersJson] = useState<string>(() =>
    JSON.stringify(createDefaultRoomRules().iceServers, null, 2),
  );

  const [headers, setHeaders] = useState<string[]>([]);
  const [rows, setRows] = useState<Record<string, string>[]>([]);
  const [mapping, setMapping] = useState<ColumnMapping>({
    id: "",
    name: "",
    email: "",
    tag: "",
    externalUrl: "",
    fileReference: "",
  });
  const [manualItems, setManualItems] = useState<SubmissionItem[]>([]);
  const [mediaFiles, setMediaFiles] = useState<File[]>([]);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);

  const items = useMemo<SubmissionItem[]>(() => {
    if (rows.length > 0) {
      return buildItemsFromRows(rows, mapping);
    }
    return manualItems;
  }, [manualItems, mapping, rows]);

  const matchPreview = useMemo(
    () => matchFilesToItems(items, mediaFiles),
    [items, mediaFiles],
  );

  const handlePresetSelect = (presetId: string): void => {
    setRubric(cloneRubricPreset(presetId));
  };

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

  const handleMoveCriterion = (index: number, delta: number): void => {
    const target = index + delta;
    if (target < 0 || target >= rubric.criteria.length) {
      return;
    }
    setRubric((prev) => {
      const copy = [...prev.criteria];
      const current = copy[index];
      const swap = copy[target];
      if (current === undefined || swap === undefined) {
        return prev;
      }
      copy[index] = swap;
      copy[target] = current;
      return { ...prev, criteria: copy };
    });
  };

  const handleAddCriterion = (): void => {
    setRubric((prev) => ({
      ...prev,
      criteria: [
        ...prev.criteria,
        {
          id: `criterion-${String(Date.now())}`,
          category: "General",
          name: "New Criterion",
          description: "",
          notes: "",
          maxScore: 10,
          minScore: 0,
          quickScores: [0, 5, 10],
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
    if (file === undefined) {
      return;
    }
    setErrorMessage(null);
    try {
      const text = await file.text();
      const imported = file.name.toLowerCase().endsWith(".json")
        ? parseRubricJson(text)
        : parseRubricCsv(text, file.name.replace(/\.csv$/i, ""));
      setRubric(imported);
      setStatusMessage(
        `Loaded rubric "${imported.name}" with ${String(imported.criteria.length)} criteria.`,
      );
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error));
    }
  };

  const handleImportDatasetFile = async (
    event: ChangeEvent<HTMLInputElement>,
  ): Promise<void> => {
    const file = event.target.files?.[0];
    if (file === undefined) {
      return;
    }
    setErrorMessage(null);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const parsed = await parseTabularBytes(bytes, file.name);
      setHeaders(parsed.headers);
      setRows(parsed.rows);
      setMapping(inferColumnMapping(parsed.headers));
      setStatusMessage(
        `Imported ${String(parsed.rows.length)} submission rows from ${file.name}.`,
      );
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error));
    }
  };

  const handleMediaSelection = (event: ChangeEvent<HTMLInputElement>): void => {
    const files = event.target.files;
    if (files === null) {
      return;
    }
    setMediaFiles(Array.from(files));
  };

  const handleAddSampleItem = (): void => {
    const nextIndex = manualItems.length + 1;
    setManualItems((prev) => [
      ...prev,
      {
        id: `ITEM-${String(nextIndex)}`,
        name: `Submission ${String(nextIndex)}`,
        email: "",
        tag: "",
        externalUrl: "",
        fileReference: "",
        metadata: {},
        media: null,
      },
    ]);
  };

  const handleImportRulesJson = async (
    event: ChangeEvent<HTMLInputElement>,
  ): Promise<void> => {
    const file = event.target.files?.[0];
    if (file === undefined) {
      return;
    }
    setErrorMessage(null);
    try {
      const imported = parseRoomRulesJson(await file.text());
      setRules(imported);
      setIceServersJson(JSON.stringify(imported.iceServers, null, 2));
      setStatusMessage("Imported room rules configuration.");
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error));
    }
  };

  const handleImportBackupPrefill = async (
    event: ChangeEvent<HTMLInputElement>,
  ): Promise<void> => {
    const file = event.target.files?.[0];
    if (file === undefined) {
      return;
    }
    setErrorMessage(null);
    try {
      const parsed: unknown = JSON.parse(await file.text());
      const backup = RoomBackupSchema.parse(parsed);
      setRoomId(backup.config.roomId);
      setTitle(backup.config.title);
      setHostName(backup.config.hostName);
      setRubric(backup.config.rubric);
      setRules(backup.config.rules);
      setIceServersJson(
        JSON.stringify(backup.config.rules.iceServers, null, 2),
      );
      setRows([]);
      setHeaders([]);
      setManualItems(backup.items);
      setStatusMessage(
        `Loaded backup configuration for ${backup.config.roomId} (${String(backup.items.length)} items). Set a password and re-attach media files if needed.`,
      );
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error));
    }
  };

  const handleCreateRoom = async (
    event: SyntheticEvent<HTMLFormElement>,
  ): Promise<void> => {
    event.preventDefault();
    setErrorMessage(null);
    if (password.trim().length === 0) {
      setErrorMessage("Enter a room password before starting.");
      return;
    }
    if (rubric.criteria.length === 0) {
      setErrorMessage("Add at least one rubric criterion.");
      return;
    }
    if (items.length === 0) {
      setErrorMessage("Import a dataset or add at least one submission item.");
      return;
    }

    setIsSubmitting(true);
    try {
      const parsedIceServers: unknown = JSON.parse(iceServersJson);
      const nextRules = parseRoomRulesJson(
        JSON.stringify({ ...rules, iceServers: parsedIceServers }),
      );

      const mediaEntries: MediaUploadEntry[] = [];
      const matchedMap = new Map<string, File>();
      for (const pair of matchPreview.matched) {
        matchedMap.set(pair.itemId, pair.file);
      }

      const hydratedItems: SubmissionItem[] = [];
      for (const item of items) {
        const matchedFile = matchedMap.get(item.id);
        if (matchedFile !== undefined) {
          const bytes = new Uint8Array(await matchedFile.arrayBuffer());
          const mimeType = resolveMimeType(matchedFile.name, matchedFile.type);
          const kind = detectMediaKind(
            matchedFile.name,
            mimeType,
            item.externalUrl,
          );
          mediaEntries.push({
            itemId: item.id,
            fileName: matchedFile.name,
            mimeType,
            bytes,
          });
          hydratedItems.push({
            ...item,
            media: {
              fileName: matchedFile.name,
              mimeType,
              byteLength: bytes.byteLength,
              kind,
            },
          });
        } else {
          hydratedItems.push(item);
        }
      }

      const trimmedHost = hostName.trim() || "Host";
      saveJudgeName(trimmedHost);
      onJudgeNameChange(trimmedHost);

      await controller.createRoom({
        roomId: roomId.trim(),
        title: title.trim() || "Grading Room",
        hostName: trimmedHost,
        password: password.trim(),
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

  return (
    <form
      onSubmit={(event) => void handleCreateRoom(event)}
      className="space-y-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-2xl font-bold">Host Setup Wizard</h1>
          <p className="text-sm opacity-75">
            Configure room credentials, rubric criteria, submission dataset,
            attached files, and operational rules.
          </p>
        </div>
        <label className="btn btn-sm btn-outline">
          Load Room Backup JSON
          <input
            type="file"
            accept=".json,application/json"
            className="hidden"
            onChange={(event) => {
              void handleImportBackupPrefill(event);
            }}
          />
        </label>
      </div>

      {statusMessage !== null && (
        <div role="status" className="alert alert-info">
          <span>{statusMessage}</span>
        </div>
      )}

      {errorMessage !== null && (
        <div role="alert" className="alert alert-error">
          <span>{errorMessage}</span>
        </div>
      )}

      <section className="card bg-base-100 border border-base-300 shadow-sm">
        <div className="card-body gap-4">
          <h2 className="card-title text-lg">1. Room Identity and Access</h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="form-control">
              <label htmlFor="host-room-title" className="label">
                <span className="label-text font-medium">Room Title</span>
              </label>
              <input
                id="host-room-title"
                type="text"
                className="input input-bordered"
                required
                value={title}
                onChange={(event) => {
                  setTitle(event.target.value);
                }}
              />
            </div>

            <div className="form-control">
              <label htmlFor="host-display-name" className="label">
                <span className="label-text font-medium">
                  Host Display Name
                </span>
              </label>
              <input
                id="host-display-name"
                type="text"
                className="input input-bordered"
                required
                value={hostName}
                onChange={(event) => {
                  setHostName(event.target.value);
                }}
              />
            </div>

            <div className="form-control">
              <label htmlFor="host-room-id" className="label">
                <span className="label-text font-medium">Room ID</span>
              </label>
              <div className="join">
                <input
                  id="host-room-id"
                  type="text"
                  className="input input-bordered join-item flex-1 font-mono"
                  required
                  value={roomId}
                  onChange={(event) => {
                    setRoomId(event.target.value);
                  }}
                />
                <button
                  type="button"
                  className="btn btn-outline join-item"
                  onClick={() => {
                    setRoomId(generateRoomId());
                  }}
                >
                  Regenerate
                </button>
              </div>
            </div>

            <div className="form-control">
              <label htmlFor="host-room-password" className="label">
                <span className="label-text font-medium">Room Password</span>
              </label>
              <input
                id="host-room-password"
                type="password"
                autoComplete="new-password"
                className="input input-bordered"
                required
                value={password}
                onChange={(event) => {
                  setPassword(event.target.value);
                }}
              />
            </div>
          </div>
        </div>
      </section>

      <section className="card bg-base-100 border border-base-300 shadow-sm">
        <div className="card-body gap-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="card-title text-lg">2. Rubric Presets and Editor</h2>
            <div className="flex flex-wrap gap-2">
              <label className="btn btn-xs btn-outline">
                Import Rubric CSV or JSON
                <input
                  type="file"
                  accept=".csv,.json,text/csv,application/json"
                  className="hidden"
                  onChange={(event) => {
                    void handleImportRubricFile(event);
                  }}
                />
              </label>
              <button
                type="button"
                className="btn btn-xs btn-outline"
                onClick={() => {
                  downloadTextFile(
                    serializeRubricCsv(rubric),
                    `${rubric.id}.csv`,
                    "text/csv",
                  );
                }}
              >
                Export CSV
              </button>
              <button
                type="button"
                className="btn btn-xs btn-outline"
                onClick={() => {
                  downloadTextFile(
                    serializeRubricJson(rubric),
                    `${rubric.id}.json`,
                    "application/json",
                  );
                }}
              >
                Export JSON
              </button>
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            {BUILT_IN_RUBRIC_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                className={`btn btn-sm ${
                  rubric.id === preset.id ? "btn-primary" : "btn-outline"
                }`}
                onClick={() => {
                  handlePresetSelect(preset.id);
                }}
              >
                {preset.name}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div className="form-control">
              <label htmlFor="rubric-name" className="label">
                <span className="label-text font-medium">Rubric Name</span>
              </label>
              <input
                id="rubric-name"
                type="text"
                className="input input-bordered input-sm"
                value={rubric.name}
                onChange={(event) => {
                  setRubric((prev) => ({ ...prev, name: event.target.value }));
                }}
              />
            </div>
            <div className="form-control">
              <label htmlFor="rubric-description" className="label">
                <span className="label-text font-medium">
                  Rubric Description
                </span>
              </label>
              <input
                id="rubric-description"
                type="text"
                className="input input-bordered input-sm"
                value={rubric.description}
                onChange={(event) => {
                  setRubric((prev) => ({
                    ...prev,
                    description: event.target.value,
                  }));
                }}
              />
            </div>
          </div>

          <div className="space-y-3">
            {rubric.criteria.map((criterion, index) => (
              <div
                key={criterion.id}
                className="p-3 rounded-box bg-base-200 border border-base-300 space-y-2"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-sm">
                    Criterion {index + 1}
                  </span>
                  <div className="flex gap-1">
                    <button
                      type="button"
                      className="btn btn-xs btn-ghost"
                      onClick={() => {
                        handleMoveCriterion(index, -1);
                      }}
                    >
                      Move Up
                    </button>
                    <button
                      type="button"
                      className="btn btn-xs btn-ghost"
                      onClick={() => {
                        handleMoveCriterion(index, 1);
                      }}
                    >
                      Move Down
                    </button>
                    <button
                      type="button"
                      className="btn btn-xs btn-error btn-outline"
                      onClick={() => {
                        handleRemoveCriterion(index);
                      }}
                    >
                      Remove
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-4 gap-2">
                  <input
                    aria-label={`Criterion ${String(index + 1)} category`}
                    type="text"
                    className="input input-bordered input-xs"
                    placeholder="Category"
                    value={criterion.category}
                    onChange={(event) => {
                      handleCriterionUpdate(index, {
                        category: event.target.value,
                      });
                    }}
                  />
                  <input
                    aria-label={`Criterion ${String(index + 1)} name`}
                    type="text"
                    className="input input-bordered input-xs md:col-span-2"
                    placeholder="Criterion Name"
                    value={criterion.name}
                    onChange={(event) => {
                      handleCriterionUpdate(index, {
                        name: event.target.value,
                      });
                    }}
                  />
                  <input
                    aria-label={`Criterion ${String(index + 1)} quick scores`}
                    type="text"
                    className="input input-bordered input-xs font-mono"
                    placeholder="Quick scores: 0, 5, 10"
                    value={criterion.quickScores.join(", ")}
                    onChange={(event) => {
                      const values = event.target.value
                        .split(/[,\s;]+/)
                        .map((token) => Number(token.trim()))
                        .filter((num) => Number.isFinite(num));
                      handleCriterionUpdate(index, { quickScores: values });
                    }}
                  />
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                  <input
                    aria-label={`Criterion ${String(index + 1)} description`}
                    type="text"
                    className="input input-bordered input-xs"
                    placeholder="Description"
                    value={criterion.description}
                    onChange={(event) => {
                      handleCriterionUpdate(index, {
                        description: event.target.value,
                      });
                    }}
                  />
                  <input
                    aria-label={`Criterion ${String(index + 1)} notes`}
                    type="text"
                    className="input input-bordered input-xs"
                    placeholder="Guidance or penalty notes"
                    value={criterion.notes}
                    onChange={(event) => {
                      handleCriterionUpdate(index, {
                        notes: event.target.value,
                      });
                    }}
                  />
                </div>

                <div className="flex flex-wrap items-center gap-3 text-xs">
                  <label className="flex items-center gap-1">
                    <span>Max Score:</span>
                    <input
                      type="number"
                      step="any"
                      className="input input-bordered input-xs w-20 font-mono"
                      value={criterion.maxScore}
                      onChange={(event) => {
                        const parsed = Number(event.target.value);
                        if (Number.isFinite(parsed)) {
                          handleCriterionUpdate(index, { maxScore: parsed });
                        }
                      }}
                    />
                  </label>
                  <label className="flex items-center gap-1">
                    <input
                      type="checkbox"
                      className="checkbox checkbox-xs"
                      checked={criterion.minScore === null}
                      onChange={(event) => {
                        handleCriterionUpdate(index, {
                          minScore: event.target.checked ? null : 0,
                        });
                      }}
                    />
                    <span>Open-ended negative penalty (?)</span>
                  </label>
                  {criterion.minScore !== null && (
                    <label className="flex items-center gap-1">
                      <span>Min Score:</span>
                      <input
                        type="number"
                        step="any"
                        className="input input-bordered input-xs w-20 font-mono"
                        value={criterion.minScore}
                        onChange={(event) => {
                          const parsed = Number(event.target.value);
                          if (Number.isFinite(parsed)) {
                            handleCriterionUpdate(index, { minScore: parsed });
                          }
                        }}
                      />
                    </label>
                  )}
                </div>
              </div>
            ))}
          </div>

          <button
            type="button"
            className="btn btn-sm btn-outline self-start"
            onClick={handleAddCriterion}
          >
            Add Criterion
          </button>
        </div>
      </section>

      <section className="card bg-base-100 border border-base-300 shadow-sm">
        <div className="card-body gap-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="card-title text-lg">
              3. Submission Dataset and Media Files
            </h2>
            <button
              type="button"
              className="btn btn-xs btn-outline"
              onClick={handleAddSampleItem}
            >
              Add Manual Item
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="form-control">
              <label htmlFor="dataset-file-input" className="label">
                <span className="label-text font-medium">
                  Import Dataset (.xlsx or .csv)
                </span>
              </label>
              <input
                id="dataset-file-input"
                type="file"
                accept=".xlsx,.csv"
                className="file-input file-input-bordered file-input-sm"
                onChange={(event) => {
                  void handleImportDatasetFile(event);
                }}
              />
            </div>

            <div className="form-control">
              <label htmlFor="media-files-input" className="label">
                <span className="label-text font-medium">
                  Attach Submission Files (PDF, Image, Video, Binary)
                </span>
              </label>
              <input
                id="media-files-input"
                type="file"
                multiple
                className="file-input file-input-bordered file-input-sm"
                onChange={handleMediaSelection}
              />
            </div>
          </div>

          {headers.length > 0 && (
            <div className="grid grid-cols-2 md:grid-cols-3 gap-3 bg-base-200 p-3 rounded-box">
              {(
                [
                  ["id", "ID Column"],
                  ["name", "Name Column"],
                  ["email", "Email Column"],
                  ["tag", "Tag Column"],
                  ["externalUrl", "External URL Column"],
                  ["fileReference", "File Reference Column"],
                ] as const
              ).map(([fieldKey, label]) => (
                <div key={fieldKey} className="form-control">
                  <label htmlFor={`map-${fieldKey}`} className="label py-1">
                    <span className="label-text text-xs font-medium">
                      {label}
                    </span>
                  </label>
                  <select
                    id={`map-${fieldKey}`}
                    className="select select-bordered select-xs"
                    value={mapping[fieldKey]}
                    onChange={(event) => {
                      setMapping((prev) => ({
                        ...prev,
                        [fieldKey]: event.target.value,
                      }));
                    }}
                  >
                    <option value="">None</option>
                    {headers.map((header) => (
                      <option key={header} value={header}>
                        {header}
                      </option>
                    ))}
                  </select>
                </div>
              ))}
            </div>
          )}

          <div className="text-sm flex flex-wrap gap-3">
            <span className="badge badge-neutral">
              Items Ready: {items.length}
            </span>
            <span className="badge badge-primary">
              Files Matched: {matchPreview.matched.length}
            </span>
            {matchPreview.unmatchedFiles.length > 0 && (
              <span className="badge badge-warning">
                Unmatched Files: {matchPreview.unmatchedFiles.length}
              </span>
            )}
          </div>
        </div>
      </section>

      <section className="card bg-base-100 border border-base-300 shadow-sm">
        <div className="card-body gap-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="card-title text-lg">4. Room Rules and Settings</h2>
            <div className="flex flex-wrap gap-2">
              <label className="btn btn-xs btn-outline">
                Import Rules JSON
                <input
                  type="file"
                  accept=".json,application/json"
                  className="hidden"
                  onChange={(event) => {
                    void handleImportRulesJson(event);
                  }}
                />
              </label>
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
                Export Rules JSON
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="form-control">
              <label htmlFor="rule-judges-per-item" className="label">
                <span className="label-text font-medium">Judges per Item</span>
              </label>
              <input
                id="rule-judges-per-item"
                type="number"
                min={1}
                max={20}
                className="input input-bordered input-sm"
                value={rules.judgesPerItem}
                onChange={(event) => {
                  const parsed = Number(event.target.value);
                  if (Number.isInteger(parsed) && parsed >= 1) {
                    setRules((prev) => ({ ...prev, judgesPerItem: parsed }));
                  }
                }}
              />
            </div>

            <div className="form-control">
              <label htmlFor="rule-aggregation" className="label">
                <span className="label-text font-medium">
                  Score Aggregation
                </span>
              </label>
              <select
                id="rule-aggregation"
                className="select select-bordered select-sm"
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
              <label htmlFor="rule-visibility" className="label">
                <span className="label-text font-medium">Score Visibility</span>
              </label>
              <select
                id="rule-visibility"
                className="select select-bordered select-sm"
                value={rules.visibility}
                onChange={(event) => {
                  setRules((prev) => ({
                    ...prev,
                    visibility: event.target.value as VisibilityMode,
                  }));
                }}
              >
                <option value="public">Public (Immediate)</option>
                <option value="blind">Blind Until Target Met</option>
              </select>
            </div>

            <div className="form-control">
              <label htmlFor="rule-pass-cutoff" className="label">
                <span className="label-text font-medium">Pass Cutoff</span>
              </label>
              <input
                id="rule-pass-cutoff"
                type="number"
                step="any"
                className="input input-bordered input-sm"
                value={rules.passCutoff}
                onChange={(event) => {
                  const parsed = Number(event.target.value);
                  if (Number.isFinite(parsed)) {
                    setRules((prev) => ({ ...prev, passCutoff: parsed }));
                  }
                }}
              />
            </div>

            <label className="label cursor-pointer justify-start gap-2 pt-6">
              <input
                type="checkbox"
                className="checkbox checkbox-sm"
                checked={rules.allowRegrading}
                onChange={(event) => {
                  setRules((prev) => ({
                    ...prev,
                    allowRegrading: event.target.checked,
                  }));
                }}
              />
              <span className="label-text">Allow Regrading</span>
            </label>

            <label className="label cursor-pointer justify-start gap-2 pt-6">
              <input
                type="checkbox"
                className="checkbox checkbox-sm"
                checked={rules.allowNegativeScores}
                onChange={(event) => {
                  setRules((prev) => ({
                    ...prev,
                    allowNegativeScores: event.target.checked,
                  }));
                }}
              />
              <span className="label-text">Allow Negative Totals</span>
            </label>
          </div>

          <div>
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              aria-expanded={showAdvancedRules}
              aria-controls="advanced-rules-panel"
              onClick={() => {
                setShowAdvancedRules((prev) => !prev);
              }}
            >
              {showAdvancedRules
                ? "Hide Advanced Settings"
                : "Show Advanced Settings"}
            </button>

            {showAdvancedRules && (
              <div
                id="advanced-rules-panel"
                className="mt-3 p-4 bg-base-200 rounded-box grid grid-cols-1 md:grid-cols-2 gap-4"
              >
                <div className="form-control">
                  <label htmlFor="rule-total-diff" className="label">
                    <span className="label-text text-xs font-medium">
                      Total Diff Threshold
                    </span>
                  </label>
                  <input
                    id="rule-total-diff"
                    type="number"
                    min={0}
                    className="input input-bordered input-sm"
                    value={rules.totalDiffThreshold}
                    onChange={(event) => {
                      const parsed = Number(event.target.value);
                      if (Number.isFinite(parsed) && parsed >= 0) {
                        setRules((prev) => ({
                          ...prev,
                          totalDiffThreshold: parsed,
                        }));
                      }
                    }}
                  />
                </div>

                <div className="form-control">
                  <label htmlFor="rule-criterion-diff" className="label">
                    <span className="label-text text-xs font-medium">
                      Criterion Diff Threshold
                    </span>
                  </label>
                  <input
                    id="rule-criterion-diff"
                    type="number"
                    min={0}
                    className="input input-bordered input-sm"
                    value={rules.criterionDiffThreshold}
                    onChange={(event) => {
                      const parsed = Number(event.target.value);
                      if (Number.isFinite(parsed) && parsed >= 0) {
                        setRules((prev) => ({
                          ...prev,
                          criterionDiffThreshold: parsed,
                        }));
                      }
                    }}
                  />
                </div>

                <div className="form-control">
                  <label htmlFor="rule-lock-timeout" className="label">
                    <span className="label-text text-xs font-medium">
                      Lock Timeout (Seconds)
                    </span>
                  </label>
                  <input
                    id="rule-lock-timeout"
                    type="number"
                    min={15}
                    max={3600}
                    className="input input-bordered input-sm"
                    value={rules.lockTimeoutSeconds}
                    onChange={(event) => {
                      const parsed = Number(event.target.value);
                      if (Number.isInteger(parsed) && parsed >= 15) {
                        setRules((prev) => ({
                          ...prev,
                          lockTimeoutSeconds: parsed,
                        }));
                      }
                    }}
                  />
                </div>

                <div className="form-control">
                  <label htmlFor="rule-heartbeat" className="label">
                    <span className="label-text text-xs font-medium">
                      Heartbeat Interval (Seconds)
                    </span>
                  </label>
                  <input
                    id="rule-heartbeat"
                    type="number"
                    min={5}
                    max={600}
                    className="input input-bordered input-sm"
                    value={rules.heartbeatIntervalSeconds}
                    onChange={(event) => {
                      const parsed = Number(event.target.value);
                      if (Number.isInteger(parsed) && parsed >= 5) {
                        setRules((prev) => ({
                          ...prev,
                          heartbeatIntervalSeconds: parsed,
                        }));
                      }
                    }}
                  />
                </div>

                <div className="form-control">
                  <label htmlFor="rule-p2p-relays" className="label">
                    <span className="label-text text-xs font-medium">
                      P2P Signaling Relays (One URL per Line)
                    </span>
                  </label>
                  <textarea
                    id="rule-p2p-relays"
                    className="textarea textarea-bordered text-xs font-mono h-24"
                    value={rules.p2pRelays.join("\n")}
                    onChange={(event) => {
                      const relays = event.target.value
                        .split(/\r?\n/)
                        .map((line) => line.trim())
                        .filter((line) => line.length > 0);
                      setRules((prev) => ({ ...prev, p2pRelays: relays }));
                    }}
                  />
                </div>

                <div className="form-control">
                  <label htmlFor="rule-ice-servers" className="label">
                    <span className="label-text text-xs font-medium">
                      ICE Servers (STUN and TURN JSON Array)
                    </span>
                  </label>
                  <textarea
                    id="rule-ice-servers"
                    className="textarea textarea-bordered text-xs font-mono h-24"
                    value={iceServersJson}
                    onChange={(event) => {
                      setIceServersJson(event.target.value);
                    }}
                  />
                </div>
              </div>
            )}
          </div>
        </div>
      </section>

      <div className="flex justify-end gap-3">
        <button
          type="button"
          className="btn btn-ghost"
          onClick={() => {
            navigateToHash("/");
          }}
        >
          Back Home
        </button>
        <button
          type="submit"
          className="btn btn-primary"
          disabled={isSubmitting}
        >
          {isSubmitting ? "Creating Room..." : "Create and Open Room"}
        </button>
      </div>
    </form>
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
