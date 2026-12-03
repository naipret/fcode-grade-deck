import { useEffect, useState } from "react";
import type { ReactElement } from "react";
import { RoomController } from "../controller/RoomController";
import type { TransportMode } from "../model/DomainTypes";
import { createTransport } from "../repository/TransportFactory";
import { loadJudgeName, saveJudgeName } from "../util/DraftStorage";
import { HomePage } from "./HomePage";
import { HostSetupWizard } from "./HostSetupWizard";
import { RoomWorkspacePage } from "./RoomWorkspacePage";
import { navigateToHash, parseAppHash, type AppRoute } from "./RouterHelper";

/**
 * Root application component providing transport auto-detection, header navigation, and hash routing.
 *
 * @returns root React application layout
 */
export function App(): ReactElement {
  const [route, setRoute] = useState<AppRoute>(() =>
    parseAppHash(window.location.hash),
  );
  const [controller, setController] = useState<RoomController | null>(null);
  const [transportMode, setTransportMode] = useState<TransportMode>("p2p");
  const [judgeName, setJudgeName] = useState<string>(() => loadJudgeName());
  const [isHost, setIsHost] = useState<boolean>(false);

  useEffect(() => {
    const onHashChange = (): void => {
      setRoute(parseAppHash(window.location.hash));
    };
    window.addEventListener("hashchange", onHashChange);
    return (): void => {
      window.removeEventListener("hashchange", onHashChange);
    };
  }, []);

  useEffect(() => {
    let active = true;
    void createTransport().then(({ mode, transport }) => {
      if (!active) {
        void transport.leaveRoom();
        return;
      }
      setTransportMode(mode);
      setController(new RoomController(transport));
    });
    return (): void => {
      active = false;
    };
  }, []);

  const handleModeSwitch = async (nextMode: TransportMode): Promise<void> => {
    if (controller !== null) {
      await controller.leaveRoom();
    }
    const { mode, transport } = await createTransport(nextMode);
    setTransportMode(mode);
    setController(new RoomController(transport));
    navigateToHash("/");
  };

  return (
    <div className="min-h-screen flex flex-col">
      <header className="navbar bg-base-100 border-b border-base-300 px-4">
        <div className="flex-1 gap-3">
          <a
            href="#/"
            className="text-lg font-bold tracking-tight hover:opacity-80"
          >
            F-Code Rubric Grader
          </a>
          <span className="badge badge-outline badge-sm">
            {transportMode === "http" ? "Localhost Server" : "Browser P2P"}
          </span>
        </div>

        <nav aria-label="Primary" className="flex flex-wrap items-center gap-2">
          <label htmlFor="header-judge-name" className="sr-only">
            Judge display name
          </label>
          <input
            id="header-judge-name"
            type="text"
            className="input input-bordered input-xs w-36"
            placeholder="Judge name"
            value={judgeName}
            onChange={(event) => {
              setJudgeName(event.target.value);
              saveJudgeName(event.target.value);
            }}
          />
          <button
            type="button"
            className="btn btn-xs btn-ghost"
            onClick={() => {
              const nextMode: TransportMode =
                transportMode === "http" ? "p2p" : "http";
              void handleModeSwitch(nextMode);
            }}
          >
            Switch to{" "}
            {transportMode === "http" ? "Browser P2P" : "Local Server"}
          </button>
          <a href="#/" className="btn btn-xs btn-ghost">
            Home
          </a>
          <a href="#/host" className="btn btn-xs btn-primary">
            Host Room
          </a>
        </nav>
      </header>

      <main className="flex-1 container mx-auto px-4 py-6 max-w-7xl">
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
            onJudgeNameChange={setJudgeName}
            onRoomJoined={(hostFlag) => {
              setIsHost(hostFlag);
            }}
          />
        )}

        {controller !== null && route.name === "host" && (
          <HostSetupWizard
            controller={controller}
            initialJudgeName={judgeName}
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
            judgeName={judgeName}
            isHost={isHost}
            onJudgeNameChange={setJudgeName}
            onSessionStateChange={(hostFlag) => {
              setIsHost(hostFlag);
            }}
          />
        )}
      </main>
    </div>
  );
}
