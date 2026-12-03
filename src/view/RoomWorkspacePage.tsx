import { useEffect, useState } from "react";
import type { ReactElement, SyntheticEvent } from "react";
import type { RoomController } from "../controller/RoomController";
import type { RoomSnapshot, SubmissionItem } from "../model/DomainTypes";
import { saveJudgeName } from "../util/DraftStorage";
import { toErrorMessage } from "../util/GuardHelper";
import { ConfirmDialog } from "./components/ConfirmDialog";
import { DashboardView } from "./DashboardView";
import { DiffView } from "./DiffView";
import { GradingView } from "./GradingView";
import { navigateToHash, type P2PNetworkConfig } from "./RouterHelper";

/**
 * Navigation target requested from the application sidebar while inside a room.
 */
export type RoomNavTarget = "dashboard" | "global_diff";

type WorkspaceSubView =
  | { kind: "dashboard" }
  | { kind: "grading"; item: SubmissionItem }
  | { kind: "item_diff"; item: SubmissionItem }
  | { kind: "global_diff" };

interface RoomWorkspacePageProps {
  controller: RoomController;
  roomId: string;
  judgeName: string;
  judgeId: string;
  networkConfig?: P2PNetworkConfig;
  isHost: boolean;
  navRequest: { target: RoomNavTarget; nonce: number } | null;
  onJudgeNameChange: (name: string) => void;
  onSessionStateChange: (isHost: boolean) => void;
  onHostOnlineChange: (online: boolean) => void;
  onActiveSectionChange: (section: "dashboard" | "grading" | "diff") => void;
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
  judgeId,
  networkConfig,
  isHost,
  navRequest,
  onJudgeNameChange,
  onSessionStateChange,
  onHostOnlineChange,
  onActiveSectionChange,
}: RoomWorkspacePageProps): ReactElement {
  const [snapshot, setSnapshot] = useState<RoomSnapshot | null>(null);
  const [subView, setSubView] = useState<WorkspaceSubView>({
    kind: "dashboard",
  });
  const [lastNavNonce, setLastNavNonce] = useState<number | null>(null);
  const [roomPasswordInput, setRoomPasswordInput] = useState<string>("");
  const [hostPasswordInput, setHostPasswordInput] = useState<string>("");
  const [joinError, setJoinError] = useState<string | null>(null);
  const [isConnecting, setIsConnecting] = useState<boolean>(false);
  const [confirmLeaveOpen, setConfirmLeaveOpen] = useState<boolean>(false);

  if (navRequest !== null && navRequest.nonce !== lastNavNonce) {
    setLastNavNonce(navRequest.nonce);
    setSubView({ kind: navRequest.target });
  }

  useEffect(() => {
    if (subView.kind === "grading") {
      onActiveSectionChange("grading");
      return;
    }
    if (subView.kind === "item_diff" || subView.kind === "global_diff") {
      onActiveSectionChange("diff");
      return;
    }
    onActiveSectionChange("dashboard");
  }, [onActiveSectionChange, subView.kind]);

  useEffect(() => {
    let active = true;
    void controller
      .getSnapshot()
      .then((current) => {
        if (!active) {
          return;
        }
        if (current.config.roomId === roomId) {
          setSnapshot(current);
          onHostOnlineChange(current.hostOnline);
        } else {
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
        onHostOnlineChange(updated.hostOnline);
      }
    });

    return (): void => {
      active = false;
      unsubscribe();
    };
  }, [controller, onHostOnlineChange, roomId]);

  const handleDirectJoin = async (
    event: SyntheticEvent<HTMLFormElement>,
  ): Promise<void> => {
    event.preventDefault();
    setJoinError(null);
    const trimmedJudge = judgeName.trim();
    if (trimmedJudge.length === 0) {
      setJoinError("Enter your display name first.");
      return;
    }
    setIsConnecting(true);
    try {
      saveJudgeName(trimmedJudge);
      const joined = await controller.joinRoom({
        roomId,
        judgeName: trimmedJudge,
        judgeId,
        password: roomPasswordInput.trim(),
        ...(networkConfig !== undefined
          ? {
              p2pRelays: networkConfig.p2pRelays,
              iceServers: networkConfig.iceServers,
            }
          : {}),
      });
      onSessionStateChange(false);
      onHostOnlineChange(joined.hostOnline);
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
        hostPasswordInput.trim(),
      );
      const resolvedName =
        judgeName.trim().length > 0
          ? judgeName.trim()
          : restored.config.hostName;
      saveJudgeName(resolvedName);
      onJudgeNameChange(resolvedName);
      onSessionStateChange(true);
      onHostOnlineChange(restored.hostOnline);
      setSnapshot(restored);
    } catch (error: unknown) {
      setJoinError(toErrorMessage(error));
    } finally {
      setIsConnecting(false);
    }
  };

  if (snapshot === null) {
    return (
      <div className="max-w-md mx-auto card bg-base-100 border border-base-300 mt-8">
        <form
          onSubmit={(event) => {
            void handleDirectJoin(event);
          }}
          className="card-body gap-4"
        >
          <div>
            <h2 className="text-lg font-bold">Enter Room</h2>
            <p className="text-xs font-mono opacity-70 mt-0.5">{roomId}</p>
          </div>
          {joinError !== null && (
            <div role="alert" className="alert alert-error text-xs">
              <span>{joinError}</span>
            </div>
          )}
          <div className="form-control">
            <label htmlFor="direct-judge-name" className="label py-1">
              <span className="label-text text-xs font-medium opacity-75">
                Name
              </span>
            </label>
            <input
              id="direct-judge-name"
              type="text"
              className="input input-bordered w-full"
              required
              value={judgeName}
              onChange={(event) => {
                onJudgeNameChange(event.target.value);
              }}
            />
          </div>
          <div className="form-control">
            <label htmlFor="direct-room-password" className="label py-1">
              <span className="label-text text-xs font-medium opacity-75">
                Room Password
              </span>
            </label>
            <input
              id="direct-room-password"
              type="password"
              autoComplete="current-password"
              className="input input-bordered w-full"
              required
              value={roomPasswordInput}
              onChange={(event) => {
                setRoomPasswordInput(event.target.value);
              }}
            />
          </div>
          <div className="form-control">
            <label htmlFor="direct-host-password" className="label py-1">
              <span className="label-text text-xs font-medium opacity-75">
                Host Password
              </span>
            </label>
            <input
              id="direct-host-password"
              type="password"
              autoComplete="current-password"
              className="input input-bordered w-full"
              value={hostPasswordInput}
              onChange={(event) => {
                setHostPasswordInput(event.target.value);
              }}
            />
          </div>
          <div className="flex flex-wrap justify-between gap-2 pt-1">
            <button
              type="button"
              className="btn btn-outline btn-sm"
              disabled={isConnecting}
              onClick={() => {
                void handleRestoreAsHost();
              }}
            >
              Restore
            </button>
            <button
              type="submit"
              className="btn btn-primary btn-sm"
              disabled={isConnecting}
            >
              {isConnecting ? "Joining..." : "Join"}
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
        judgeId={judgeId}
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
        judgeId={judgeId}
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
        judgeId={judgeId}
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
        judgeId={judgeId}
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
          className="btn btn-xs btn-ghost text-base-content/75"
          onClick={() => {
            setConfirmLeaveOpen(true);
          }}
        >
          Leave
        </button>
      </div>

      <ConfirmDialog
        open={confirmLeaveOpen}
        title="Leave Room"
        message="Leave the current room and return to Home?"
        confirmLabel="Leave"
        destructive
        onConfirm={() => {
          setConfirmLeaveOpen(false);
          void controller.leaveRoom().then(() => {
            navigateToHash("/");
          });
        }}
        onCancel={() => {
          setConfirmLeaveOpen(false);
        }}
      />
    </div>
  );
}
