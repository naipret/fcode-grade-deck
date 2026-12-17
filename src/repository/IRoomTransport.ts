import type {
  ConnectionStatus,
  MediaUploadEntry,
  RoomBackup,
  RoomRules,
  RoomSnapshot,
  RoomSummary,
  Rubric,
  RubricRescaleMode,
  SubmissionItem,
  TransportMode,
} from "../model/DomainTypes";

/**
 * Parameters required to initialize and host a new grading room.
 */
export interface CreateRoomRequest {
  roomId: string;
  title: string;
  hostName: string;
  hostId?: string;
  password: string;
  hostPassword: string;
  rules: RoomRules;
  rubric: Rubric;
  items: SubmissionItem[];
  mediaEntries: MediaUploadEntry[];
}

/**
 * Parameters required for a judge to authenticate and join an existing room.
 */
export interface JoinRoomRequest {
  roomId: string;
  judgeName: string;
  password: string;
  judgeId?: string;
  p2pRelays?: string[];
  iceServers?: RoomSnapshot["config"]["rules"]["iceServers"];
}

/**
 * Outcome returned from lock acquisition or heartbeat operations.
 */
export interface LockActionResponse {
  acquired: boolean;
  holder?: string;
  snapshot?: RoomSnapshot;
}

/**
 * Payload submitted when saving or updating a judge's item grade.
 */
export interface SubmitGradeRequest {
  itemId: string;
  judgeName: string;
  judgeId?: string;
  scores: Record<string, number>;
  comment: string;
  criterionComments?: Record<string, string>;
}

/**
 * Binary media payload downloaded from the host or server.
 */
export interface MediaFetchResult {
  fileName: string;
  mimeType: string;
  bytes: Uint8Array;
}

/**
 * Callback invoked while chunked or streamed media bytes arrive.
 */
export type MediaProgressCallback = (
  receivedBytes: number,
  totalBytes: number,
) => void;

/**
 * Observer notified whenever synchronized room state changes.
 */
export type TransportListener = (snapshot: RoomSnapshot) => void;

/**
 * Observer notified whenever transport connection status changes.
 */
export type ConnectionStatusListener = (status: ConnectionStatus) => void;

/**
 * Unified transport contract implemented by both P2P WebRTC and HTTP server backends.
 */
export interface IRoomTransport {
  readonly mode: TransportMode;

  createRoom(request: CreateRoomRequest): Promise<RoomSnapshot>;

  restoreHostRoom(
    roomId: string,
    password: string,
    judgeId?: string,
  ): Promise<RoomSnapshot>;

  joinRoom(request: JoinRoomRequest): Promise<RoomSnapshot>;

  authenticateHost(hostPassword: string): Promise<RoomSnapshot>;

  leaveRoom(): Promise<void>;

  getSnapshot(): Promise<RoomSnapshot>;

  listStoredRooms(): Promise<RoomSummary[]>;

  deleteStoredRoom(roomId: string, hostPassword?: string): Promise<void>;

  updateRules(rules: RoomRules): Promise<RoomSnapshot>;

  updateRubric(
    rubric: Rubric,
    rescaleMode?: RubricRescaleMode,
  ): Promise<RoomSnapshot>;

  updateItems(
    items: SubmissionItem[],
    mediaEntries: MediaUploadEntry[],
  ): Promise<RoomSnapshot>;

  deleteItem(itemId: string): Promise<RoomSnapshot>;

  setItemDisqualification(
    itemId: string,
    disqualified: boolean,
    reason?: string,
  ): Promise<RoomSnapshot>;

  acquireLock(
    itemId: string,
    judgeName: string,
    judgeId?: string,
  ): Promise<LockActionResponse>;

  heartbeatLock(
    itemId: string,
    judgeName: string,
    judgeId?: string,
  ): Promise<LockActionResponse>;

  releaseLock(
    itemId: string,
    judgeName: string,
    forceHost?: boolean,
    judgeId?: string,
  ): Promise<RoomSnapshot>;

  releaseLockBeacon(itemId: string, judgeName: string, judgeId?: string): void;

  releaseAllLocks(): Promise<RoomSnapshot>;

  submitGrade(request: SubmitGradeRequest): Promise<RoomSnapshot>;

  deleteGrade(itemId: string, gradeId: string): Promise<RoomSnapshot>;

  deleteJudge(judgeKey: string): Promise<RoomSnapshot>;

  fetchMedia(
    itemId: string,
    onProgress?: MediaProgressCallback,
  ): Promise<MediaFetchResult>;

  exportBackup(): Promise<RoomBackup>;

  subscribe(listener: TransportListener): () => void;

  getConnectionStatus(): ConnectionStatus;

  subscribeConnectionStatus(listener: ConnectionStatusListener): () => void;
}
