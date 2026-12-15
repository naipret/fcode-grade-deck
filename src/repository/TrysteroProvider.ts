import { joinRoom as joinTrysteroNostrRoom } from "trystero";
import {
  P2P_APP_ID,
  type IP2PNetworkProvider,
  type IP2PRoomConnection,
  type P2PDataPayload,
  type P2PJoinOptions,
  type P2PJsonValue,
} from "./P2PProtocol";

/**
 * Real Trystero WebRTC room provider using Nostr public relays and E2E password encryption.
 */
export class TrysteroNetworkProvider implements IP2PNetworkProvider {
  public connect(options: P2PJoinOptions): IP2PRoomConnection {
    const room = joinTrysteroNostrRoom(
      {
        appId: P2P_APP_ID,
        password: options.password,
        ...(options.relayUrls.length > 0
          ? { relayConfig: { urls: [...options.relayUrls] } }
          : {}),
        rtcConfig: {
          iceServers: options.iceServers.map((server) => ({
            urls: server.urls,
            ...(server.username !== undefined
              ? { username: server.username }
              : {}),
            ...(server.credential !== undefined
              ? { credential: server.credential }
              : {}),
          })),
        },
      },
      options.roomId,
    );

    return {
      makeAction<T extends P2PDataPayload>(
        namespace: string,
      ): [
        (
          data: T,
          targetPeers?: string | string[] | null,
          metadata?: P2PJsonValue,
        ) => Promise<unknown[]>,
        (
          receiver: (data: T, peerId: string, metadata?: P2PJsonValue) => void,
        ) => void,
      ] {
        const action = room.makeAction(namespace);
        return [
          async (data, targetPeers, metadata): Promise<unknown[]> => {
            await action.send(data, {
              ...(targetPeers !== undefined ? { target: targetPeers } : {}),
              ...(metadata !== undefined ? { metadata } : {}),
            });
            return [];
          },
          (handler): void => {
            action.onMessage((data, context) => {
              handler(data as T, context.peerId, context.metadata);
            });
          },
        ];
      },
      onPeerJoin(listener): void {
        room.onPeerJoin((context) => {
          listener(context.peerId);
        });
      },
      onPeerLeave(listener): void {
        room.onPeerLeave((context) => {
          listener(context.peerId);
        });
      },
      getPeers(): Record<string, unknown> {
        return room.getPeers();
      },
      leave(): Promise<void> {
        return room.leave();
      },
    };
  }
}
