import { useEffect, useState } from "react";
import type { ReactElement, SyntheticEvent } from "react";
import type { RoomController } from "../controller/RoomController";
import type { RoomSnapshot, SubmissionItem } from "../model/DomainTypes";
import { saveJudgeName } from "../util/DraftStorage";
import { toErrorMessage } from "../util/GuardHelper";
import { DashboardView } from "./DashboardView";
import { DiffView } from "./DiffView";
import { GradingView } from "./GradingView";
import { navigateToHash } from "./RouterHelper";

type WorkspaceSubView =
  | { kind: "dashboard" }
  | { kind: "grading"; item: SubmissionItem }
  | { kind: "item_diff"; item: SubmissionItem }
  | { kind: "global_diff" };

interface RoomWorkspacePageProps {
  controller: RoomController;
  roomId: string;
  judgeName: string;
  isHost: boolean;
  onJudgeNameChange: (name: string) => void;
  onSessionStateChange: (isHost: boolean) => void;
}

/**
 * Manages active room connection, password prompt on direct room URL entry, and sub-view navigation.
 *
 * @param props controller, route roomId, viewer identity, and state callbacks
 * @returns active room workspace or room authentication gate
 */
export function RoomWorkspacePage({
  controller,
  roomId,
  judgeName,
  isHost,
  onJudgeNameChange,
  onSessionStateChange,
}: RoomWorkspacePageProps): ReactElement {
  const [snapshot, setSnapshot] = useState<RoomSnapshot | null>(null);
  const [subView, setSubView] = useState<WorkspaceSubView>({
    kind: "dashboard",
  });
  const [passwordInput, setPasswordInput] = useState<string>("");
  const [joinError, setJoinError] = useState<string | null>(null);
  const [isConnecting, setIsConnecting] = useState<boolean>(false);

  useEffect(() => {
    let active = true;
    void controller
      .getSnapshot()
      .then((current) => {
        if (active && current.config.roomId === roomId) {
          setSnapshot(current);
        } else if (active) {
          setSnapshot(null);
        }
      })
      .catch(() => {
        if (active) {
          setSnapshot(null);
        }
      });

    const unsubscribe = controller.subscribe((updated) => {
      if (updated.config.roomId === roomId) {
        setSnapshot(updated);
      }
    });

    return (): void => {
      active = false;
      unsubscribe();
    };
  }, [controller, roomId]);

  const handleDirectJoin = async (
    event: SyntheticEvent<HTMLFormElement>,
  ): Promise<void> => {
    event.preventDefault();
    setJoinError(null);
    const trimmedJudge = judgeName.trim();
    if (trimmedJudge.length === 0) {
      setJoinError("Enter your judge display name first.");
      return;
    }
    setIsConnecting(true);
    try {
      saveJudgeName(trimmedJudge);
      const joined = await controller.joinRoom({
        roomId,
        judgeName: trimmedJudge,
        password: passwordInput.trim(),
      });
      onSessionStateChange(false);
      setSnapshot(joined);
    } catch (error: unknown) {
      setJoinError(toErrorMessage(error));
    } finally {
      setIsConnecting(false);
    }
  };

  const handleRestoreAsHost = async (): Promise<void> => {
    setJoinError(null);
    setIsConnecting(true);
    try {
      const restored = await controller.restoreHostRoom(
        roomId,
        passwordInput.trim(),
      );
      const resolvedName =
        judgeName.trim().length > 0
          ? judgeName.trim()
          : restored.config.hostName;
      saveJudgeName(resolvedName);
      onJudgeNameChange(resolvedName);
      onSessionStateChange(true);
      setSnapshot(restored);
    } catch (error: unknown) {
      setJoinError(toErrorMessage(error));
    } finally {
      setIsConnecting(false);
    }
  };

  if (snapshot === null) {
    return (
      <div className="max-w-md mx-auto card bg-base-100 border border-base-300 shadow-sm">
        <form
          onSubmit={(event) => {
            void handleDirectJoin(event);
          }}
          className="card-body gap-4"
        >
          <h1 className="card-title text-xl">Enter Room {roomId}</h1>
          {joinError !== null && (
            <div role="alert" className="alert alert-error text-sm">
              <span>{joinError}</span>
            </div>
          )}
          <div className="form-control">
            <label htmlFor="direct-judge-name" className="label">
              <span className="label-text font-medium">Judge Display Name</span>
            </label>
            <input
              id="direct-judge-name"
              type="text"
              className="input input-bordered"
              required
              value={judgeName}
              onChange={(event) => {
                onJudgeNameChange(event.target.value);
              }}
            />
          </div>
          <div className="form-control">
            <label htmlFor="direct-room-password" className="label">
              <span className="label-text font-medium">Room Password</span>
            </label>
            <input
              id="direct-room-password"
              type="password"
              autoComplete="current-password"
              className="input input-bordered"
              required
              value={passwordInput}
              onChange={(event) => {
                setPasswordInput(event.target.value);
              }}
            />
          </div>
          <div className="flex flex-wrap justify-between gap-2">
            <button
              type="button"
              className="btn btn-outline btn-sm"
              disabled={isConnecting}
              onClick={() => {
                void handleRestoreAsHost();
              }}
            >
              Restore as Host
            </button>
            <button
              type="submit"
              className="btn btn-primary btn-sm"
              disabled={isConnecting}
            >
              {isConnecting ? "Joining..." : "Join as Judge"}
            </button>
          </div>
        </form>
      </div>
    );
  }

  if (subView.kind === "grading") {
    return (
      <GradingView
        key={subView.item.id}
        controller={controller}
        snapshot={snapshot}
        item={subView.item}
        judgeName={judgeName || snapshot.config.hostName}
        onFinished={(nextItem) => {
          if (nextItem !== null) {
            setSubView({ kind: "grading", item: nextItem });
          } else {
            setSubView({ kind: "dashboard" });
          }
        }}
        onCancel={() => {
          setSubView({ kind: "dashboard" });
        }}
      />
    );
  }

  if (subView.kind === "item_diff") {
    return (
      <DiffView
        key={subView.item.id}
        controller={controller}
        snapshot={snapshot}
        selectedItem={subView.item}
        judgeName={judgeName || snapshot.config.hostName}
        isHost={isHost}
        onSelectItem={(item) => {
          setSubView({ kind: "item_diff", item });
        }}
        onRegradeItem={(item) => {
          setSubView({ kind: "grading", item });
        }}
        onBackToDashboard={() => {
          setSubView({ kind: "dashboard" });
        }}
      />
    );
  }

  if (subView.kind === "global_diff") {
    return (
      <DiffView
        controller={controller}
        snapshot={snapshot}
        selectedItem={null}
        judgeName={judgeName || snapshot.config.hostName}
        isHost={isHost}
        onSelectItem={(item) => {
          setSubView({ kind: "item_diff", item });
        }}
        onRegradeItem={(item) => {
          setSubView({ kind: "grading", item });
        }}
        onBackToDashboard={() => {
          setSubView({ kind: "dashboard" });
        }}
      />
    );
  }

  return (
    <div className="space-y-4">
      <DashboardView
        controller={controller}
        snapshot={snapshot}
        judgeName={judgeName || snapshot.config.hostName}
        isHost={isHost}
        onStartGradingItem={(item) => {
          setSubView({ kind: "grading", item });
        }}
        onOpenItemDiff={(item) => {
          setSubView({ kind: "item_diff", item });
        }}
        onOpenGlobalDiff={() => {
          setSubView({ kind: "global_diff" });
        }}
      />
      <div className="flex justify-start">
        <button
          type="button"
          className="btn btn-xs btn-ghost"
          onClick={() => {
            void controller.leaveRoom().then(() => {
              navigateToHash("/");
            });
          }}
        >
          Leave Room
        </button>
      </div>
    </div>
  );
}
