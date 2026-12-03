import { useEffect, useRef, useState } from "react";
import type { ReactElement, SyntheticEvent } from "react";
import type { RoomController } from "../controller/RoomController";
import type { RoomSummary } from "../model/DomainTypes";
import { saveJudgeName } from "../util/DraftStorage";
import { toErrorMessage } from "../util/GuardHelper";
import { navigateToHash } from "./RouterHelper";

interface HomePageProps {
  controller: RoomController;
  judgeName: string;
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
  onJudgeNameChange,
  onRoomJoined,
}: HomePageProps): ReactElement {
  const [joinRoomId, setJoinRoomId] = useState<string>("");
  const [joinPassword, setJoinPassword] = useState<string>("");
  const [restoreTarget, setRestoreTarget] = useState<RoomSummary | null>(null);
  const [restorePassword, setRestorePassword] = useState<string>("");
  const [storedRooms, setStoredRooms] = useState<RoomSummary[]>([]);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isBusy, setIsBusy] = useState<boolean>(false);
  const restoreDialogRef = useRef<HTMLDialogElement | null>(null);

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
    const trimmedJudge = judgeName.trim();
    if (trimmedJudge.length === 0) {
      setErrorMessage("Set your display name in the top bar before joining.");
      return;
    }
    setIsBusy(true);
    try {
      saveJudgeName(trimmedJudge);
      await controller.joinRoom({
        roomId: joinRoomId.trim(),
        judgeName: trimmedJudge,
        password: joinPassword.trim(),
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
    setErrorMessage(null);
    restoreDialogRef.current?.showModal();
  };

  const handleRestoreSubmit = async (
    event: SyntheticEvent<HTMLFormElement>,
  ): Promise<void> => {
    event.preventDefault();
    if (restoreTarget === null) {
      return;
    }
    setErrorMessage(null);
    setIsBusy(true);
    try {
      const snapshot = await controller.restoreHostRoom(
        restoreTarget.roomId,
        restorePassword.trim(),
      );
      const activeName =
        judgeName.trim().length > 0
          ? judgeName.trim()
          : snapshot.config.hostName;
      saveJudgeName(activeName);
      onJudgeNameChange(activeName);
      onRoomJoined(true);
      restoreDialogRef.current?.close();
      navigateToHash(`/room/${encodeURIComponent(restoreTarget.roomId)}`);
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error));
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
          <h2 className="text-2xl font-bold tracking-tight truncate">
            Welcome, {displayName}
          </h2>
          <p className="text-sm opacity-70 mt-1">
            Create a grading room or join an active session.
          </p>
        </div>
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => {
            navigateToHash("/host");
          }}
        >
          Create
        </button>
      </div>

      {errorMessage !== null && (
        <div role="alert" className="alert alert-error">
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
              <label htmlFor="join-room-id" className="label py-1">
                <span className="label-text text-xs font-medium opacity-75">
                  Room
                </span>
              </label>
              <input
                id="join-room-id"
                type="text"
                className="input input-bordered font-mono w-full"
                placeholder="ROOM-842A"
                required
                value={joinRoomId}
                onChange={(event) => {
                  setJoinRoomId(event.target.value);
                }}
              />
            </div>

            <div className="form-control">
              <label htmlFor="join-room-password" className="label py-1">
                <span className="label-text text-xs font-medium opacity-75">
                  Password
                </span>
              </label>
              <input
                id="join-room-password"
                type="password"
                autoComplete="current-password"
                className="input input-bordered w-full"
                required
                value={joinPassword}
                onChange={(event) => {
                  setJoinPassword(event.target.value);
                }}
              />
            </div>

            <div className="flex justify-end pt-1">
              <button
                type="submit"
                className="btn btn-primary"
                disabled={isBusy}
              >
                {isBusy ? "Joining..." : "Enter"}
              </button>
            </div>
          </div>
        </form>

        <div className="card bg-base-100 border border-base-300">
          <div className="card-body gap-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold">Saved</h3>
              <button
                type="button"
                className="btn btn-sm btn-outline"
                onClick={() => {
                  navigateToHash("/host");
                }}
              >
                New
              </button>
            </div>

            {storedRooms.length === 0 ? (
              <div className="bg-base-200 border border-base-300 rounded-lg p-6 text-center text-xs opacity-70">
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
                      <div className="text-xs opacity-70 font-mono mt-0.5 truncate">
                        {room.roomId} · {room.itemCount} items ·{" "}
                        {room.gradeCount} grades
                      </div>
                    </div>
                    <button
                      type="button"
                      className="btn btn-xs btn-outline shrink-0"
                      onClick={() => {
                        openRestoreDialog(room);
                      }}
                    >
                      Resume
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      <dialog
        ref={restoreDialogRef}
        className="modal-box bg-base-100 border border-base-300 p-5 rounded-xl w-full max-w-sm m-auto"
      >
        <form
          onSubmit={(event) => {
            void handleRestoreSubmit(event);
          }}
          className="space-y-4"
        >
          <div>
            <h3 className="text-base font-bold">Resume Room</h3>
            {restoreTarget !== null && (
              <p className="text-xs opacity-70 mt-0.5 truncate">
                {restoreTarget.title} ({restoreTarget.roomId})
              </p>
            )}
          </div>

          <div className="form-control">
            <label htmlFor="restore-room-password" className="label py-1">
              <span className="label-text text-xs">Password</span>
            </label>
            <input
              id="restore-room-password"
              type="password"
              autoComplete="current-password"
              className="input input-bordered w-full"
              required
              value={restorePassword}
              onChange={(event) => {
                setRestorePassword(event.target.value);
              }}
            />
          </div>

          <div className="flex justify-end gap-2">
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              onClick={() => {
                restoreDialogRef.current?.close();
              }}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="btn btn-sm btn-primary"
              disabled={isBusy}
            >
              {isBusy ? "Restoring..." : "Resume"}
            </button>
          </div>
        </form>
      </dialog>
    </div>
  );
}
