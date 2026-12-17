import { useEffect, useState } from "react";
import type { ReactElement, SyntheticEvent } from "react";
import type { RoomController } from "../controller/RoomController";
import type { ConnectionStatus, RoomSnapshot } from "../model/DomainTypes";
import { saveJudgeName } from "../util/DraftStorage";
import { toErrorMessage } from "../util/GuardHelper";
import { ConfirmDialog } from "./components/ConfirmDialog";
import { FormFieldHeader } from "./components/FormFieldHeader";
import { PasswordInput } from "./components/PasswordInput";
import {
  MAX_JUDGE_NAME_LENGTH,
  MAX_PASSWORD_LENGTH,
  MIN_PASSWORD_LENGTH,
} from "../config/AppLimits";
import { DashboardView } from "./DashboardView";
import { DiffView } from "./DiffView";
import { GradingView } from "./GradingView";
import { ManageView } from "./ManageView";
import {
  buildRoomHash,
  navigateToHash,
  type P2PNetworkConfig,
  type RoomRouteSection,
} from "./RouterHelper";

interface RoomWorkspacePageProps {
  controller: RoomController;
  roomId: string;
  routeSection: RoomRouteSection;
  routeItemId?: string;
  routeQuery?: string;
  judgeName: string;
  judgeId: string;
  networkConfig?: P2PNetworkConfig;
  isHost: boolean;
  onJudgeNameChange: (name: string) => void;
  onSessionStateChange: (isHost: boolean) => void;
  onActiveSectionChange: (
    section: "dashboard" | "grading" | "diff" | "manage",
  ) => void;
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
  routeSection,
  routeItemId,
  routeQuery,
  judgeName,
  judgeId,
  networkConfig,
  isHost,
  onJudgeNameChange,
  onSessionStateChange,
  onActiveSectionChange,
}: RoomWorkspacePageProps): ReactElement {
  const [snapshot, setSnapshot] = useState<RoomSnapshot | null>(null);
  const [connectionStatus, setConnectionStatus] = useState<ConnectionStatus>(
    () => controller.getConnectionStatus(),
  );
  const [lastController, setLastController] =
    useState<RoomController>(controller);
  const [returnSection, setReturnSection] = useState<"dashboard" | "diff">(
    "dashboard",
  );
  const [roomPasswordInput, setRoomPasswordInput] = useState<string>("");
  const [joinError, setJoinError] = useState<string | null>(null);
  const [isConnecting, setIsConnecting] = useState<boolean>(false);
  const [confirmLeaveOpen, setConfirmLeaveOpen] = useState<boolean>(false);

  if (controller !== lastController) {
    setLastController(controller);
    setConnectionStatus(controller.getConnectionStatus());
  }

  const navigateSection = (
    section: RoomRouteSection,
    itemId?: string,
  ): void => {
    navigateToHash(buildRoomHash(roomId, section, itemId, routeQuery));
  };

  useEffect(() => {
    if (
      snapshot !== null &&
      routeItemId !== undefined &&
      (routeSection === "grade" || routeSection === "diff") &&
      !snapshot.items.some((entry) => entry.id === routeItemId)
    ) {
      navigateToHash(buildRoomHash(roomId, "dashboard", undefined, routeQuery));
    }
  }, [roomId, routeItemId, routeQuery, routeSection, snapshot]);

  useEffect(() => {
    if (routeSection === "grade") {
      onActiveSectionChange("grading");
      return;
    }
    if (routeSection === "diff") {
      onActiveSectionChange("diff");
      return;
    }
    if (routeSection === "manage") {
      onActiveSectionChange("manage");
      return;
    }
    onActiveSectionChange("dashboard");
  }, [onActiveSectionChange, routeSection]);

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
      }
    });

    const unsubscribeStatus = controller.subscribeConnectionStatus((status) => {
      setConnectionStatus(status);
    });

    return (): void => {
      active = false;
      unsubscribe();
      unsubscribeStatus();
    };
  }, [controller, roomId]);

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
      setSnapshot(joined);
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
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-lg font-bold">Enter Room</h2>
            <span className="rounded-md font-mono text-xs bg-base-200 border border-base-300 px-2.5 py-0.5 text-base-content/80 tabular-nums">
              {roomId}
            </span>
          </div>
          {joinError !== null && (
            <div role="alert" className="alert alert-error text-xs">
              <span>{joinError}</span>
            </div>
          )}
          <div className="form-control">
            <FormFieldHeader
              htmlFor="direct-judge-name"
              label="Name"
              required
              count={{
                current: judgeName.length,
                max: MAX_JUDGE_NAME_LENGTH,
              }}
            />
            <input
              id="direct-judge-name"
              type="text"
              className="input input-bordered input-sm w-full"
              maxLength={MAX_JUDGE_NAME_LENGTH}
              required
              value={judgeName}
              onChange={(event) => {
                onJudgeNameChange(event.target.value);
              }}
            />
          </div>
          <div className="form-control">
            <FormFieldHeader
              htmlFor="direct-room-password"
              label="Room Password"
              required
            />
            <PasswordInput
              id="direct-room-password"
              autoComplete="current-password"
              className="input input-bordered input-sm w-full"
              minLength={MIN_PASSWORD_LENGTH}
              maxLength={MAX_PASSWORD_LENGTH}
              required
              value={roomPasswordInput}
              onChange={(event) => {
                setRoomPasswordInput(event.target.value);
              }}
            />
          </div>
          <div className="flex justify-end pt-1">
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

  const isGradingLocked = snapshot.config.rules.gradingLocked === true;

  const renderWorkspaceBanners = (compact = false): ReactElement | null => {
    const spacingClass = compact ? "" : "mb-4";
    const hasConnectionBanner =
      connectionStatus === "reconnecting" ||
      connectionStatus === "disconnected";
    if (!hasConnectionBanner && !isGradingLocked) {
      return null;
    }
    return (
      <div className={`space-y-2 shrink-0 ${spacingClass}`.trim()}>
        {connectionStatus === "reconnecting" && (
          <div role="status" className="alert alert-warning text-xs">
            <span>Reconnecting...</span>
          </div>
        )}
        {connectionStatus === "disconnected" && (
          <div
            role="alert"
            className="alert alert-error text-xs flex items-center justify-between gap-2"
          >
            <span>
              Disconnected from the room. Reconnect to resume syncing.
            </span>
            <button
              type="button"
              className="btn btn-xs btn-outline"
              onClick={() => {
                void controller.leaveRoom().then(() => {
                  setSnapshot(null);
                });
              }}
            >
              Reconnect
            </button>
          </div>
        )}
        {isGradingLocked && (
          <div role="status" className="alert alert-warning text-xs">
            <span>Grading is locked by the host.</span>
          </div>
        )}
      </div>
    );
  };

  if (routeSection === "grade" && routeItemId !== undefined) {
    const activeItem = snapshot.items.find((entry) => entry.id === routeItemId);
    if (activeItem !== undefined) {
      return (
        <div className="flex flex-col gap-3 lg:h-[calc(100vh-5.5rem)]">
          {renderWorkspaceBanners(true)}
          <GradingView
            key={activeItem.id}
            controller={controller}
            snapshot={snapshot}
            item={activeItem}
            judgeName={judgeName || snapshot.config.hostName}
            judgeId={judgeId}
            isHost={isHost}
            onFinished={() => {
              navigateSection(returnSection);
            }}
            onCancel={() => {
              navigateSection(returnSection);
            }}
          />
        </div>
      );
    }
  }

  if (routeSection === "manage") {
    return (
      <>
        {renderWorkspaceBanners()}
        <ManageView
          controller={controller}
          snapshot={snapshot}
          judgeName={judgeName || snapshot.config.hostName}
          judgeId={judgeId}
          isHost={isHost}
          onHostAuthenticated={() => {
            onSessionStateChange(true);
          }}
          onBackToDashboard={() => {
            navigateSection("dashboard");
          }}
        />
      </>
    );
  }

  if (routeSection === "diff" && routeItemId !== undefined) {
    const activeItem = snapshot.items.find((entry) => entry.id === routeItemId);
    if (activeItem !== undefined) {
      return (
        <>
          {renderWorkspaceBanners()}
          <DiffView
            key={activeItem.id}
            controller={controller}
            snapshot={snapshot}
            selectedItem={activeItem}
            judgeName={judgeName || snapshot.config.hostName}
            judgeId={judgeId}
            isHost={isHost}
            onSelectItem={(item) => {
              setReturnSection("diff");
              navigateSection("diff", item.id);
            }}
            onRegradeItem={(item) => {
              setReturnSection("diff");
              navigateSection("grade", item.id);
            }}
            onBackToDashboard={() => {
              navigateSection(returnSection);
            }}
          />
        </>
      );
    }
  }

  if (routeSection === "diff") {
    return (
      <>
        {renderWorkspaceBanners()}
        <DiffView
          controller={controller}
          snapshot={snapshot}
          selectedItem={null}
          judgeName={judgeName || snapshot.config.hostName}
          judgeId={judgeId}
          isHost={isHost}
          onSelectItem={(item) => {
            setReturnSection("diff");
            navigateSection("diff", item.id);
          }}
          onRegradeItem={(item) => {
            setReturnSection("diff");
            navigateSection("grade", item.id);
          }}
          onBackToDashboard={() => {
            navigateSection("dashboard");
          }}
        />
      </>
    );
  }

  return (
    <div className="space-y-4">
      {renderWorkspaceBanners(true)}
      <DashboardView
        controller={controller}
        snapshot={snapshot}
        judgeName={judgeName || snapshot.config.hostName}
        judgeId={judgeId}
        isHost={isHost}
        onStartGradingItem={(item) => {
          setReturnSection("dashboard");
          navigateSection("grade", item.id);
        }}
        onOpenItemDiff={(item) => {
          setReturnSection("dashboard");
          navigateSection("diff", item.id);
        }}
        onLeaveRoom={() => {
          setConfirmLeaveOpen(true);
        }}
      />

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
