import { useEffect, useRef, useState } from "react";
import type { ReactElement, SyntheticEvent } from "react";
import { MAX_JUDGE_NAME_LENGTH } from "../config/AppLimits";
import { RoomController } from "../controller/RoomController";
import type { TransportMode } from "../model/DomainTypes";
import { createTransport } from "../repository/TransportFactory";
import {
  loadJudgeName,
  loadOrCreateJudgeId,
  saveJudgeName,
} from "../util/DraftStorage";
import { ConfirmDialog } from "./components/ConfirmDialog";
import {
  ChevronLeftIcon,
  DiffIcon,
  HomeIcon,
  ListIcon,
  ManageIcon,
  MenuIcon,
  MoonIcon,
  PlusCircleIcon,
  SunIcon,
} from "./components/Icons";
import {
  getResolvedColorScheme,
  subscribeColorSchemeChanges,
  toggleColorScheme,
  type ResolvedColorScheme,
} from "./components/ThemeHelper";
import { HomePage } from "./HomePage";
import { HostSetupWizard } from "./HostSetupWizard";
import { RoomWorkspacePage } from "./RoomWorkspacePage";
import {
  navigateToHash,
  parseAppHash,
  type AppRoute,
  type RoomRouteSection,
} from "./RouterHelper";

/**
 * Root application component providing transport detection, collapsible sidebar shell, theme toggle, and hash routing.
 *
 * @returns root React application layout
 */
export function App(): ReactElement {
  const [route, setRoute] = useState<AppRoute>(() =>
    parseAppHash(window.location.hash),
  );
  const [controller, setController] = useState<RoomController | null>(null);
  const [transportMode, setTransportMode] = useState<TransportMode>("p2p");
  const [serverAvailable, setServerAvailable] = useState<boolean>(false);
  const [judgeName, setJudgeName] = useState<string>(() => loadJudgeName());
  const [judgeId] = useState<string>(() => loadOrCreateJudgeId());
  const [isHost, setIsHost] = useState<boolean>(false);
  const [activeRoomSection, setActiveRoomSection] = useState<
    "dashboard" | "grading" | "diff" | "manage"
  >("dashboard");
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(false);
  const [preGradingCollapsed, setPreGradingCollapsed] = useState<
    boolean | null
  >(null);
  const [wasGradingActive, setWasGradingActive] = useState<boolean>(false);
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState<boolean>(false);
  const [colorScheme, setColorScheme] = useState<ResolvedColorScheme>(() =>
    getResolvedColorScheme(),
  );
  const [draftJudgeName, setDraftJudgeName] = useState<string>(judgeName);
  const [pendingModeSwitch, setPendingModeSwitch] =
    useState<TransportMode | null>(null);
  const [pendingLeaveTarget, setPendingLeaveTarget] = useState<string | null>(
    null,
  );
  const judgeDialogRef = useRef<HTMLDialogElement | null>(null);
  const isNameRequired = judgeName.trim().length === 0;

  useEffect(() => {
    const onHashChange = (): void => {
      setRoute(parseAppHash(window.location.hash));
      setMobileDrawerOpen(false);
    };
    window.addEventListener("hashchange", onHashChange);
    return (): void => {
      window.removeEventListener("hashchange", onHashChange);
    };
  }, []);

  useEffect(() => {
    return subscribeColorSchemeChanges((resolved) => {
      setColorScheme(resolved);
    });
  }, []);

  useEffect(() => {
    let active = true;
    void createTransport().then(
      ({ mode, transport, serverAvailable: hasServer }) => {
        if (!active) {
          void transport.leaveRoom();
          return;
        }
        setTransportMode(mode);
        setServerAvailable(hasServer);
        setController(new RoomController(transport));
      },
    );
    return (): void => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const shouldWarnBeforeUnload =
      route.name === "room" && isHost && transportMode === "p2p";
    if (!shouldWarnBeforeUnload) {
      return undefined;
    }
    const handleBeforeUnload = (event: BeforeUnloadEvent): void => {
      event.preventDefault();
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return (): void => {
      window.removeEventListener("beforeunload", handleBeforeUnload);
    };
  }, [isHost, route.name, transportMode]);

  useEffect(() => {
    const dialog = judgeDialogRef.current;
    if (dialog === null) {
      return;
    }
    if (isNameRequired && !dialog.open) {
      setDraftJudgeName("");
      dialog.showModal();
    }
  }, [isNameRequired]);

  const handleModeSwitch = async (nextMode: TransportMode): Promise<void> => {
    if (controller !== null) {
      await controller.leaveRoom();
    }
    const { mode, transport } = await createTransport(nextMode);
    setTransportMode(mode);
    setController(new RoomController(transport));
    setMobileDrawerOpen(false);
    navigateToHash("/");
  };

  const openJudgeDialog = (): void => {
    setDraftJudgeName(judgeName);
    judgeDialogRef.current?.showModal();
  };

  const saveJudgeDialog = (event: SyntheticEvent<HTMLFormElement>): void => {
    event.preventDefault();
    const cleaned = draftJudgeName.trim().slice(0, MAX_JUDGE_NAME_LENGTH);
    if (cleaned.length === 0) {
      return;
    }
    setJudgeName(cleaned);
    saveJudgeName(cleaned);
    judgeDialogRef.current?.close();
  };

  const handleSidebarRouteClick = (
    event: SyntheticEvent<HTMLAnchorElement>,
    targetHash: string,
  ): void => {
    if (route.name === "room") {
      event.preventDefault();
      setPendingLeaveTarget(targetHash);
      setMobileDrawerOpen(false);
    }
  };

  const navigateRoomSection = (section: RoomRouteSection): void => {
    if (route.name !== "room") {
      return;
    }
    const base = `/room/${encodeURIComponent(route.roomId)}`;
    const suffix = section === "dashboard" ? "" : `/${section}`;
    navigateToHash(`${base}${suffix}`);
    setMobileDrawerOpen(false);
  };

  const pageTitle = resolvePageTitle(route, activeRoomSection);
  const isGradingActive =
    route.name === "room" && activeRoomSection === "grading";
  const showManageNav =
    route.name === "room" && (isHost || transportMode === "http");

  if (isGradingActive !== wasGradingActive) {
    setWasGradingActive(isGradingActive);
    if (isGradingActive) {
      setPreGradingCollapsed(sidebarCollapsed);
      setSidebarCollapsed(true);
    } else if (preGradingCollapsed !== null) {
      setSidebarCollapsed(preGradingCollapsed);
      setPreGradingCollapsed(null);
    }
  }

  return (
    <div className="min-h-screen flex bg-base-200 text-base-content relative">
      {mobileDrawerOpen && (
        <div
          className="fixed inset-0 z-30 bg-black/50 lg:hidden"
          onClick={() => {
            setMobileDrawerOpen(false);
          }}
        />
      )}

      <aside
        className={`bg-base-100 border-r border-base-300 flex flex-col justify-between shrink-0 transition-all duration-200 fixed inset-y-0 left-0 z-40 lg:static ${
          mobileDrawerOpen
            ? "translate-x-0"
            : "-translate-x-full lg:translate-x-0"
        } ${sidebarCollapsed ? "lg:w-16 w-56" : "w-56"}`}
      >
        <div>
          <nav className="p-2.5 space-y-1" aria-label="Primary">
            {!sidebarCollapsed && (
              <div className="px-2.5 pt-1 pb-1 text-xs font-semibold uppercase tracking-wider text-base-content/70">
                General
              </div>
            )}
            <a
              href="#/"
              onClick={(event) => {
                handleSidebarRouteClick(event, "/");
              }}
              className={`flex items-center gap-3 px-2.5 py-2 rounded-lg text-sm font-medium transition-colors ${
                route.name === "home"
                  ? "bg-primary/15 text-primary border border-primary/30"
                  : "hover:bg-base-200"
              }`}
              title="Home"
            >
              <HomeIcon />
              {!sidebarCollapsed && <span>Home</span>}
            </a>
            <a
              href="#/create"
              onClick={(event) => {
                handleSidebarRouteClick(event, "/create");
              }}
              className={`flex items-center gap-3 px-2.5 py-2 rounded-lg text-sm font-medium transition-colors ${
                route.name === "create"
                  ? "bg-primary/15 text-primary border border-primary/30"
                  : "hover:bg-base-200"
              }`}
              title="Create"
            >
              <PlusCircleIcon />
              {!sidebarCollapsed && <span>Create</span>}
            </a>

            {route.name === "room" && (
              <>
                {!sidebarCollapsed && (
                  <div className="px-2.5 pt-3 pb-1 text-xs font-semibold uppercase tracking-wider text-base-content/70">
                    Room
                  </div>
                )}
                <button
                  type="button"
                  onClick={() => {
                    navigateRoomSection("dashboard");
                  }}
                  className={`w-full flex items-center gap-3 px-2.5 py-2 rounded-lg text-sm font-medium transition-colors ${
                    activeRoomSection === "dashboard"
                      ? "bg-primary/15 text-primary border border-primary/30"
                      : "hover:bg-base-200"
                  }`}
                  title="Dashboard"
                >
                  <ListIcon />
                  {!sidebarCollapsed && <span>Dashboard</span>}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    navigateRoomSection("diff");
                  }}
                  className={`w-full flex items-center gap-3 px-2.5 py-2 rounded-lg text-sm font-medium transition-colors ${
                    activeRoomSection === "diff"
                      ? "bg-primary/15 text-primary border border-primary/30"
                      : "hover:bg-base-200"
                  }`}
                  title="Diff"
                >
                  <DiffIcon />
                  {!sidebarCollapsed && <span>Diff</span>}
                </button>
                {showManageNav && (
                  <button
                    type="button"
                    onClick={() => {
                      navigateRoomSection("manage");
                    }}
                    className={`w-full flex items-center gap-3 px-2.5 py-2 rounded-lg text-sm font-medium transition-colors ${
                      activeRoomSection === "manage"
                        ? "bg-primary/15 text-primary border border-primary/30"
                        : "hover:bg-base-200"
                    }`}
                    title="Manage"
                  >
                    <ManageIcon />
                    {!sidebarCollapsed && <span>Manage</span>}
                  </button>
                )}
              </>
            )}
          </nav>
        </div>

        <div className="p-2.5 border-t border-base-300 space-y-2">
          {serverAvailable && !sidebarCollapsed && (
            <div className="bg-base-200 border border-base-300 rounded-lg p-2.5 text-xs space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-base-content/75">Mode</span>
                <span className="font-semibold text-primary">
                  {transportMode === "http" ? "Server" : "P2P"}
                </span>
              </div>
              <button
                type="button"
                className="btn btn-xs btn-outline w-full"
                onClick={() => {
                  const nextMode: TransportMode =
                    transportMode === "http" ? "p2p" : "http";
                  setPendingModeSwitch(nextMode);
                }}
              >
                {transportMode === "http"
                  ? "Switch to P2P"
                  : "Switch to Server"}
              </button>
            </div>
          )}

          <button
            type="button"
            className="hidden lg:flex w-full items-center justify-center gap-2 py-2 rounded-lg border border-base-300 text-xs opacity-75 hover:opacity-100 hover:bg-base-200"
            onClick={() => {
              setSidebarCollapsed((prev) => !prev);
            }}
            title={sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
          >
            <ChevronLeftIcon
              className={`w-4 h-4 shrink-0 transition-transform ${
                sidebarCollapsed ? "rotate-180" : ""
              }`}
            />
            {!sidebarCollapsed && <span>Collapse</span>}
          </button>
        </div>
      </aside>

      <div className="flex-1 flex flex-col min-w-0">
        <header className="bg-base-100 border-b border-base-300 h-14 px-4 sm:px-5 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              className="lg:hidden w-9 h-9 rounded-lg border border-base-300 flex items-center justify-center shrink-0 hover:bg-base-200"
              aria-label="Open navigation menu"
              onClick={() => {
                setMobileDrawerOpen(true);
              }}
            >
              <MenuIcon />
            </button>
            <h1 className="text-sm font-semibold truncate">{pageTitle}</h1>
            {route.name === "room" && (
              <>
                <span className="hidden sm:inline-flex text-xs font-mono px-2 py-0.5 rounded-full bg-base-200 border border-base-300 opacity-80 shrink-0">
                  {route.roomId}
                </span>
                <span
                  className={`badge badge-sm shrink-0 ${
                    isHost ? "badge-primary" : "badge-outline"
                  }`}
                >
                  {isHost ? "Host" : "Judge"}
                </span>
              </>
            )}
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <span className="hidden sm:inline-flex h-9 items-center text-xs px-3 rounded-md border border-base-300 bg-base-200 font-medium">
              {transportMode === "http" ? "Server" : "P2P"}
            </span>

            <button
              type="button"
              className="w-9 h-9 rounded-lg border border-base-300 flex items-center justify-center hover:bg-base-200 shrink-0"
              aria-label={
                colorScheme === "dark"
                  ? "Switch to light theme"
                  : "Switch to dark theme"
              }
              title={
                colorScheme === "dark"
                  ? "Switch to light theme"
                  : "Switch to dark theme"
              }
              onClick={() => {
                setColorScheme(toggleColorScheme());
              }}
            >
              {colorScheme === "dark" ? <SunIcon /> : <MoonIcon />}
            </button>

            <button
              type="button"
              title={judgeName || "Set display name"}
              onClick={openJudgeDialog}
              className="h-9 max-w-40 sm:max-w-56 px-4 rounded-full border border-base-300 flex items-center text-xs font-medium hover:bg-base-200"
            >
              <span className="truncate">
                {judgeName.trim().length > 0 ? judgeName : "Set Name"}
              </span>
            </button>
          </div>
        </header>

        <main
          className={`flex-1 min-w-0 ${
            isGradingActive
              ? "p-3 sm:p-4 w-full"
              : "p-4 sm:p-6 container mx-auto max-w-7xl"
          }`}
        >
          {controller === null && (
            <div className="flex items-center justify-center py-16 gap-3">
              <span className="loading loading-spinner loading-md" />
              <span className="text-sm">Detecting transport mode...</span>
            </div>
          )}

          {controller !== null && route.name === "home" && (
            <HomePage
              controller={controller}
              judgeName={judgeName}
              judgeId={judgeId}
              onJudgeNameChange={setJudgeName}
              onRoomJoined={(hostFlag) => {
                setIsHost(hostFlag);
              }}
            />
          )}

          {controller !== null && route.name === "create" && (
            <HostSetupWizard
              controller={controller}
              initialJudgeName={judgeName}
              judgeId={judgeId}
              onJudgeNameChange={setJudgeName}
              onRoomReady={(hostFlag) => {
                setIsHost(hostFlag);
              }}
            />
          )}

          {controller !== null && route.name === "room" && (
            <RoomWorkspacePage
              controller={controller}
              roomId={route.roomId}
              routeSection={route.section}
              judgeName={judgeName}
              judgeId={judgeId}
              networkConfig={route.networkConfig}
              isHost={isHost}
              onJudgeNameChange={setJudgeName}
              onSessionStateChange={(hostFlag) => {
                setIsHost(hostFlag);
              }}
              onActiveSectionChange={setActiveRoomSection}
            />
          )}
        </main>
      </div>

      <dialog
        ref={judgeDialogRef}
        className="modal"
        onCancel={(event) => {
          if (isNameRequired) {
            event.preventDefault();
          }
        }}
      >
        <div className="modal-box bg-base-100 border border-base-300 max-w-sm">
          <form onSubmit={saveJudgeDialog} className="space-y-4">
            <div>
              <h2 className="text-base font-bold">Judge Name</h2>
              {isNameRequired && (
                <p className="text-xs text-base-content/75 mt-1">
                  Enter your display name to continue.
                </p>
              )}
            </div>
            <div className="form-control">
              <label htmlFor="dialog-judge-name" className="label py-1">
                <span className="label-text text-xs font-medium">
                  Display Name{" "}
                  <span className="text-error" aria-hidden="true">
                    *
                  </span>
                </span>
              </label>
              <input
                id="dialog-judge-name"
                type="text"
                maxLength={MAX_JUDGE_NAME_LENGTH}
                className="input input-bordered w-full"
                placeholder="Enter your name"
                required
                value={draftJudgeName}
                onChange={(event) => {
                  setDraftJudgeName(event.target.value);
                }}
              />
            </div>
            <div className="flex justify-end gap-2">
              {!isNameRequired && (
                <button
                  type="button"
                  className="btn btn-sm btn-outline"
                  onClick={() => {
                    judgeDialogRef.current?.close();
                  }}
                >
                  Cancel
                </button>
              )}
              <button type="submit" className="btn btn-sm btn-primary">
                Save
              </button>
            </div>
          </form>
        </div>
        {!isNameRequired && (
          <form method="dialog" className="modal-backdrop">
            <button type="submit" aria-label="Close">
              close
            </button>
          </form>
        )}
      </dialog>

      <ConfirmDialog
        open={pendingModeSwitch !== null}
        title="Switch Mode"
        message={`Switch to ${pendingModeSwitch === "http" ? "Server" : "P2P"} mode? Any active room connection will be closed.`}
        confirmLabel="Switch"
        onConfirm={() => {
          const target = pendingModeSwitch;
          setPendingModeSwitch(null);
          if (target !== null) {
            void handleModeSwitch(target);
          }
        }}
        onCancel={() => {
          setPendingModeSwitch(null);
        }}
      />

      <ConfirmDialog
        open={pendingLeaveTarget !== null}
        title="Leave Room"
        message="Leave the current room? Any active grading lock will be released."
        confirmLabel="Leave"
        destructive
        onConfirm={() => {
          const targetHash = pendingLeaveTarget;
          setPendingLeaveTarget(null);
          if (targetHash !== null && controller !== null) {
            void controller.leaveRoom().then(() => {
              navigateToHash(targetHash);
            });
          }
        }}
        onCancel={() => {
          setPendingLeaveTarget(null);
        }}
      />
    </div>
  );
}

function resolvePageTitle(
  route: AppRoute,
  roomSection: "dashboard" | "grading" | "diff" | "manage",
): string {
  if (route.name === "home") {
    return "Home";
  }
  if (route.name === "create") {
    return "Create";
  }
  if (roomSection === "grading") {
    return "Grade";
  }
  if (roomSection === "diff") {
    return "Diff";
  }
  if (roomSection === "manage") {
    return "Manage";
  }
  return "Dashboard";
}
