import { useEffect, useState } from "react";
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
 * Renders the landing page for setting judge identity, joining a room, hosting a new room, or restoring stored host rooms.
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
  const [restoreTargetId, setRestoreTargetId] = useState<string>("");
  const [restorePassword, setRestorePassword] = useState<string>("");
  const [storedRooms, setStoredRooms] = useState<RoomSummary[]>([]);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isBusy, setIsBusy] = useState<boolean>(false);

  useEffect(() => {
    void controller
      .listStoredRooms()
      .then((rooms) => {
        setStoredRooms(rooms);
        const firstRoom = rooms[0];
        if (firstRoom !== undefined) {
          setRestoreTargetId(firstRoom.roomId);
        }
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
      setErrorMessage("Enter your judge display name before joining.");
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

  const handleRestoreSubmit = async (
    event: SyntheticEvent<HTMLFormElement>,
  ): Promise<void> => {
    event.preventDefault();
    setErrorMessage(null);
    if (restoreTargetId.length === 0) {
      return;
    }
    setIsBusy(true);
    try {
      const snapshot = await controller.restoreHostRoom(
        restoreTargetId,
        restorePassword.trim(),
      );
      const activeName =
        judgeName.trim().length > 0
          ? judgeName.trim()
          : snapshot.config.hostName;
      saveJudgeName(activeName);
      onJudgeNameChange(activeName);
      onRoomJoined(true);
      navigateToHash(`/room/${encodeURIComponent(restoreTargetId)}`);
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error));
    } finally {
      setIsBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <section className="card bg-base-100 border border-base-300 shadow-sm">
        <div className="card-body gap-3">
          <h1 className="text-2xl font-bold">
            Collaborative Rubric Grading Workspace
          </h1>
          <p className="text-sm opacity-80">
            Host or join password-protected grading rooms using either
            serverless browser WebRTC peer-to-peer sync or the localhost SQLite
            server.
          </p>

          <div className="form-control max-w-md">
            <label htmlFor="home-judge-name" className="label">
              <span className="label-text font-semibold">
                Your Judge Display Name
              </span>
            </label>
            <input
              id="home-judge-name"
              type="text"
              className="input input-bordered"
              placeholder="Enter your name"
              value={judgeName}
              onChange={(event) => {
                onJudgeNameChange(event.target.value);
                saveJudgeName(event.target.value);
              }}
            />
          </div>
        </div>
      </section>

      {errorMessage !== null && (
        <div role="alert" className="alert alert-error">
          <span>{errorMessage}</span>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <form
          onSubmit={(event) => {
            void handleJoinSubmit(event);
          }}
          className="card bg-base-100 border border-base-300 shadow-sm"
        >
          <div className="card-body gap-4">
            <h2 className="card-title text-lg">Join Existing Room</h2>
            <div className="form-control">
              <label htmlFor="join-room-id" className="label">
                <span className="label-text font-medium">Room ID</span>
              </label>
              <input
                id="join-room-id"
                type="text"
                className="input input-bordered font-mono"
                required
                value={joinRoomId}
                onChange={(event) => {
                  setJoinRoomId(event.target.value);
                }}
              />
            </div>

            <div className="form-control">
              <label htmlFor="join-room-password" className="label">
                <span className="label-text font-medium">Room Password</span>
              </label>
              <input
                id="join-room-password"
                type="password"
                autoComplete="current-password"
                className="input input-bordered"
                required
                value={joinPassword}
                onChange={(event) => {
                  setJoinPassword(event.target.value);
                }}
              />
            </div>

            <div className="card-actions justify-end">
              <button
                type="submit"
                className="btn btn-primary"
                disabled={isBusy}
              >
                {isBusy ? "Connecting..." : "Join Room"}
              </button>
            </div>
          </div>
        </form>

        <div className="card bg-base-100 border border-base-300 shadow-sm">
          <div className="card-body gap-4">
            <h2 className="card-title text-lg">Host or Restore Room</h2>
            <p className="text-sm opacity-80">
              Create a new grading room from a built-in preset or custom rubric,
              or resume a previously hosted room with the same Room ID.
            </p>
            <div>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => {
                  navigateToHash("/host");
                }}
              >
                Create New Grading Room
              </button>
            </div>

            {storedRooms.length > 0 && (
              <form
                onSubmit={(event) => {
                  void handleRestoreSubmit(event);
                }}
                className="pt-3 border-t border-base-300 space-y-3"
              >
                <div className="form-control">
                  <label htmlFor="restore-room-select" className="label">
                    <span className="label-text font-medium">
                      Stored Host Rooms
                    </span>
                  </label>
                  <select
                    id="restore-room-select"
                    className="select select-bordered select-sm"
                    value={restoreTargetId}
                    onChange={(event) => {
                      setRestoreTargetId(event.target.value);
                    }}
                  >
                    {storedRooms.map((room) => (
                      <option key={room.roomId} value={room.roomId}>
                        {room.title} ({room.roomId}) - {room.itemCount} items,{" "}
                        {room.gradeCount} grades
                      </option>
                    ))}
                  </select>
                </div>

                <div className="form-control">
                  <label htmlFor="restore-room-password" className="label">
                    <span className="label-text font-medium">
                      Host Room Password
                    </span>
                  </label>
                  <input
                    id="restore-room-password"
                    type="password"
                    autoComplete="current-password"
                    className="input input-bordered input-sm"
                    required
                    value={restorePassword}
                    onChange={(event) => {
                      setRestorePassword(event.target.value);
                    }}
                  />
                </div>

                <button
                  type="submit"
                  className="btn btn-outline btn-sm"
                  disabled={isBusy}
                >
                  Restore Host Room
                </button>
              </form>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
