import { useEffect, useState } from "react";
import type { ReactElement, SyntheticEvent } from "react";
import {
  MAX_PASSWORD_LENGTH,
  MAX_ROOM_ID_LENGTH,
  MIN_PASSWORD_LENGTH,
} from "../config/AppLimits";
import type { RoomController } from "../controller/RoomController";
import type { RoomSummary } from "../model/DomainTypes";
import { saveJudgeName } from "../util/DraftStorage";
import { toErrorMessage } from "../util/GuardHelper";
import { ConfirmDialog } from "./components/ConfirmDialog";
import { FormFieldHeader } from "./components/FormFieldHeader";
import { ModalDialog } from "./components/ModalDialog";
import { PasswordInput } from "./components/PasswordInput";
import { TooltipWrapper } from "./components/TooltipWrapper";
import { navigateToHash, parseP2PNetworkConfigInput } from "./RouterHelper";

interface HomePageProps {
  controller: RoomController;
  judgeName: string;
  judgeId: string;
  onJudgeNameChange: (name: string) => void;
  onRoomJoined: (isHost: boolean) => void;
}

/**
 * Renders the home page for joining an existing room, creating a room, or resuming stored host rooms.
 *
 * @param props controller, judge display name state, and session callbacks
 * @returns home page component
 */
export function HomePage({
  controller,
  judgeName,
  judgeId,
  onJudgeNameChange,
  onRoomJoined,
}: HomePageProps): ReactElement {
  const [joinRoomId, setJoinRoomId] = useState<string>("");
  const [joinPassword, setJoinPassword] = useState<string>("");
  const [networkExpanded, setNetworkExpanded] = useState<boolean>(false);
  const [networkConfigText, setNetworkConfigText] = useState<string>("");
  const [networkError, setNetworkError] = useState<string | null>(null);
  const [restoreTarget, setRestoreTarget] = useState<RoomSummary | null>(null);
  const [restorePassword, setRestorePassword] = useState<string>("");
  const [restoreError, setRestoreError] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<RoomSummary | null>(null);
  const [deletePassword, setDeletePassword] = useState<string>("");
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [storedRooms, setStoredRooms] = useState<RoomSummary[]>([]);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isBusy, setIsBusy] = useState<boolean>(false);

  useEffect(() => {
    void controller
      .listStoredRooms()
      .then((rooms) => {
        setStoredRooms(rooms);
      })
      .catch(() => {
        setStoredRooms([]);
      });
  }, [controller]);

  const handleJoinSubmit = async (
    event: SyntheticEvent<HTMLFormElement>,
  ): Promise<void> => {
    event.preventDefault();
    setErrorMessage(null);
    setNetworkError(null);
    const trimmedJudge = judgeName.trim();
    if (trimmedJudge.length === 0) {
      setErrorMessage("Set your display name in the top bar before joining.");
      return;
    }
    const networkConfig = parseP2PNetworkConfigInput(networkConfigText);
    if (
      controller.getMode() === "p2p" &&
      networkConfigText.trim().length > 0 &&
      networkConfig === null
    ) {
      if (networkExpanded) {
        setNetworkError("Network configuration is invalid.");
      } else {
        setErrorMessage("Network configuration is invalid.");
      }
      return;
    }
    setIsBusy(true);
    try {
      saveJudgeName(trimmedJudge);
      await controller.joinRoom({
        roomId: joinRoomId.trim(),
        judgeName: trimmedJudge,
        judgeId,
        password: joinPassword.trim(),
        ...(controller.getMode() === "p2p" && networkConfig !== null
          ? {
              p2pRelays: networkConfig.p2pRelays,
              iceServers: networkConfig.iceServers,
            }
          : {}),
      });
      onRoomJoined(false);
      navigateToHash(`/room/${encodeURIComponent(joinRoomId.trim())}`);
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error));
    } finally {
      setIsBusy(false);
    }
  };

  const openRestoreDialog = (room: RoomSummary): void => {
    setRestoreTarget(room);
    setRestorePassword("");
    setRestoreError(null);
    setErrorMessage(null);
  };

  const handleRestoreSubmit = async (
    event: SyntheticEvent<HTMLFormElement>,
  ): Promise<void> => {
    event.preventDefault();
    if (restoreTarget === null) {
      return;
    }
    setRestoreError(null);
    setIsBusy(true);
    try {
      const snapshot = await controller.restoreHostRoom(
        restoreTarget.roomId,
        restorePassword.trim(),
        judgeId,
      );
      const activeName =
        judgeName.trim().length > 0
          ? judgeName.trim()
          : snapshot.config.hostName;
      saveJudgeName(activeName);
      onJudgeNameChange(activeName);
      onRoomJoined(true);
      const targetRoomId = restoreTarget.roomId;
      setRestoreTarget(null);
      navigateToHash(`/room/${encodeURIComponent(targetRoomId)}`);
    } catch (error: unknown) {
      setRestoreError(toErrorMessage(error));
    } finally {
      setIsBusy(false);
    }
  };

  const handleConfirmDeleteRoom = async (): Promise<void> => {
    if (deleteTarget === null) {
      return;
    }
    const targetId = deleteTarget.roomId;
    if (deletePassword.trim().length === 0) {
      setDeleteError("Enter the Host Password to delete this room.");
      return;
    }
    setDeleteError(null);
    setIsBusy(true);
    try {
      await controller.deleteStoredRoom(targetId, deletePassword.trim());
      setStoredRooms((prev) => prev.filter((room) => room.roomId !== targetId));
      setDeleteTarget(null);
      setDeletePassword("");
    } catch (error: unknown) {
      setDeleteError(toErrorMessage(error));
    } finally {
      setIsBusy(false);
    }
  };

  const displayName =
    judgeName.trim().length > 0 ? judgeName.trim() : "Reviewer";

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <h2 className="text-xl font-bold truncate">Welcome, {displayName}</h2>
        </div>
        <button
          type="button"
          className="btn btn-sm btn-primary"
          onClick={() => {
            navigateToHash("/create");
          }}
        >
          Create
        </button>
      </div>

      {errorMessage !== null && (
        <div role="alert" className="alert alert-error text-xs">
          <span>{errorMessage}</span>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <form
          onSubmit={(event) => {
            void handleJoinSubmit(event);
          }}
          className="card bg-base-100 border border-base-300"
        >
          <div className="card-body gap-4">
            <h3 className="text-base font-semibold">Join</h3>
            <div className="form-control">
              <FormFieldHeader htmlFor="join-room-id" label="Room" required />
              <input
                id="join-room-id"
                type="text"
                className="input input-bordered input-sm font-mono w-full"
                placeholder="ROOM-842A"
                maxLength={MAX_ROOM_ID_LENGTH}
                required
                value={joinRoomId}
                onChange={(event) => {
                  setJoinRoomId(event.target.value);
                }}
              />
            </div>

            <div className="form-control">
              <FormFieldHeader
                htmlFor="join-room-password"
                label="Room Password"
                required
              />
              <PasswordInput
                id="join-room-password"
                autoComplete="current-password"
                className="input input-bordered input-sm w-full"
                minLength={MIN_PASSWORD_LENGTH}
                maxLength={MAX_PASSWORD_LENGTH}
                required
                value={joinPassword}
                onChange={(event) => {
                  setJoinPassword(event.target.value);
                }}
              />
            </div>

            {controller.getMode() === "p2p" && (
              <div className="form-control gap-2">
                <button
                  type="button"
                  className="btn btn-xs btn-outline self-start"
                  aria-expanded={networkExpanded}
                  onClick={() => {
                    setNetworkExpanded((expanded) => !expanded);
                  }}
                >
                  Network
                </button>
                {networkExpanded && (
                  <div className="space-y-1.5">
                    <p className="text-xs text-base-content/75">
                      Leave empty for default relays. Only paste a share link
                      containing ?cfg= or custom relay and ICE JSON when the
                      host uses custom network settings.
                    </p>
                    <textarea
                      className={`textarea textarea-bordered w-full font-mono text-xs ${
                        networkError !== null ? "textarea-error" : ""
                      }`}
                      rows={3}
                      aria-label="Network configuration"
                      placeholder="Share link, cfg token, or JSON"
                      value={networkConfigText}
                      onChange={(event) => {
                        setNetworkConfigText(event.target.value);
                        setNetworkError(null);
                      }}
                    />
                    {networkError !== null && (
                      <p role="alert" className="text-xs text-error">
                        {networkError}
                      </p>
                    )}
                  </div>
                )}
              </div>
            )}

            <div className="flex justify-end pt-1">
              <TooltipWrapper
                text={isBusy ? "Joining room..." : undefined}
                focusable={isBusy}
              >
                <button
                  type="submit"
                  className="btn btn-sm btn-primary"
                  disabled={isBusy}
                >
                  {isBusy ? "Joining..." : "Enter"}
                </button>
              </TooltipWrapper>
            </div>
          </div>
        </form>

        <div className="card bg-base-100 border border-base-300">
          <div className="card-body gap-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold">Saved</h3>
            </div>

            {storedRooms.length === 0 ? (
              <div className="flex-1 flex items-center justify-center bg-base-200 border border-base-300 rounded-lg p-6 text-center text-xs text-base-content/75">
                No saved host rooms found in this browser or server.
              </div>
            ) : (
              <div className="space-y-2.5">
                {storedRooms.map((room) => (
                  <div
                    key={room.roomId}
                    className="bg-base-200 border border-base-300 rounded-lg p-3 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <div
                        className="text-sm font-semibold truncate"
                        title={room.title}
                      >
                        {room.title}
                      </div>
                      <div className="text-xs text-base-content/75 font-mono mt-0.5 truncate">
                        {room.roomId} · {room.itemCount} items ·{" "}
                        {room.gradeCount} grades
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        className="btn btn-xs btn-outline"
                        onClick={() => {
                          openRestoreDialog(room);
                        }}
                      >
                        Resume
                      </button>
                      <button
                        type="button"
                        className="btn btn-xs btn-outline btn-error"
                        onClick={() => {
                          setDeletePassword("");
                          setDeleteError(null);
                          setErrorMessage(null);
                          setDeleteTarget(room);
                        }}
                      >
                        Delete
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      <ModalDialog
        open={restoreTarget !== null}
        title="Resume Room"
        subtitle={
          restoreTarget !== null
            ? `${restoreTarget.title} (${restoreTarget.roomId})`
            : undefined
        }
        maxWidthClass="max-w-sm"
        onClose={() => {
          setRestoreTarget(null);
          setRestoreError(null);
        }}
      >
        <form
          onSubmit={(event) => {
            void handleRestoreSubmit(event);
          }}
          className="space-y-4"
        >
          {restoreError !== null && (
            <div role="alert" className="alert alert-error text-xs">
              <span>{restoreError}</span>
            </div>
          )}

          <div className="form-control">
            <FormFieldHeader
              htmlFor="restore-room-password"
              label="Host Password"
              required
            />
            <PasswordInput
              id="restore-room-password"
              autoComplete="current-password"
              className="input input-bordered input-sm w-full"
              minLength={MIN_PASSWORD_LENGTH}
              maxLength={MAX_PASSWORD_LENGTH}
              required
              value={restorePassword}
              onChange={(event) => {
                setRestorePassword(event.target.value);
                setRestoreError(null);
              }}
            />
          </div>

          <div className="flex justify-end gap-2">
            <button
              type="button"
              className="btn btn-sm btn-outline"
              onClick={() => {
                setRestoreTarget(null);
                setRestoreError(null);
              }}
            >
              Cancel
            </button>
            <TooltipWrapper
              text={
                isBusy
                  ? "Restoring room..."
                  : restorePassword.trim().length < MIN_PASSWORD_LENGTH
                    ? `Enter at least ${String(MIN_PASSWORD_LENGTH)} characters.`
                    : undefined
              }
              focusable={
                isBusy || restorePassword.trim().length < MIN_PASSWORD_LENGTH
              }
            >
              <button
                type="submit"
                className="btn btn-sm btn-primary"
                disabled={
                  isBusy || restorePassword.trim().length < MIN_PASSWORD_LENGTH
                }
              >
                {isBusy ? "Restoring..." : "Resume"}
              </button>
            </TooltipWrapper>
          </div>
        </form>
      </ModalDialog>

      <ConfirmDialog
        open={deleteTarget !== null}
        title="Delete Saved Room"
        message={
          deleteTarget !== null
            ? `Permanently delete "${deleteTarget.title}" (${deleteTarget.roomId}), including all grades and attached files?`
            : ""
        }
        confirmLabel={isBusy ? "Deleting..." : "Delete"}
        destructive
        busy={isBusy}
        confirmDisabled={deletePassword.trim().length < MIN_PASSWORD_LENGTH}
        confirmDisabledReason={`Enter the Host Password (minimum ${String(MIN_PASSWORD_LENGTH)} characters).`}
        onConfirm={() => {
          void handleConfirmDeleteRoom();
        }}
        onCancel={() => {
          setDeleteTarget(null);
          setDeleteError(null);
        }}
      >
        <div className="form-control mt-4">
          {deleteError !== null && (
            <div role="alert" className="alert alert-error text-xs mb-2">
              <span>{deleteError}</span>
            </div>
          )}
          <FormFieldHeader
            htmlFor="delete-host-password"
            label="Host Password"
            required
          />
          <PasswordInput
            id="delete-host-password"
            autoComplete="current-password"
            className="input input-bordered input-sm w-full"
            minLength={MIN_PASSWORD_LENGTH}
            maxLength={MAX_PASSWORD_LENGTH}
            value={deletePassword}
            onChange={(event) => {
              setDeletePassword(event.target.value);
              setDeleteError(null);
            }}
          />
        </div>
      </ConfirmDialog>
    </div>
  );
}
