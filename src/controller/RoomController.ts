import type {
  ConnectionStatus,
  GradeDraft,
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
import type {
  ConnectionStatusListener,
  CreateRoomRequest,
  IRoomTransport,
  JoinRoomRequest,
  LockActionResponse,
  MediaFetchResult,
  MediaProgressCallback,
  SubmitGradeRequest,
  TransportListener,
} from "../repository/IRoomTransport";
import { clearDraft, loadDraft, saveDraft } from "../util/DraftStorage";
import {
  buildResultsCsvZipBytes,
  buildResultsWorkbookBytes,
} from "./ExcelExporter";
import { selectNextRandomItem } from "./LockManager";

/**
 * Coordinates transport operations, draft persistence, random assignment, and Excel export for the UI layer.
 */
export class RoomController {
  private readonly transport: IRoomTransport;

  public constructor(transport: IRoomTransport) {
    this.transport = transport;
  }

  public getMode(): TransportMode {
    return this.transport.mode;
  }

  public createRoom(request: CreateRoomRequest): Promise<RoomSnapshot> {
    return this.transport.createRoom(request);
  }

  public restoreHostRoom(
    roomId: string,
    password: string,
    judgeId?: string,
  ): Promise<RoomSnapshot> {
    return this.transport.restoreHostRoom(roomId, password, judgeId);
  }

  public joinRoom(request: JoinRoomRequest): Promise<RoomSnapshot> {
    return this.transport.joinRoom(request);
  }

  public authenticateHost(hostPassword: string): Promise<RoomSnapshot> {
    return this.transport.authenticateHost(hostPassword);
  }

  public leaveRoom(): Promise<void> {
    return this.transport.leaveRoom();
  }

  public getSnapshot(): Promise<RoomSnapshot> {
    return this.transport.getSnapshot();
  }

  public listStoredRooms(): Promise<RoomSummary[]> {
    return this.transport.listStoredRooms();
  }

  public deleteStoredRoom(
    roomId: string,
    hostPassword?: string,
  ): Promise<void> {
    return this.transport.deleteStoredRoom(roomId, hostPassword);
  }

  public updateRules(rules: RoomRules): Promise<RoomSnapshot> {
    return this.transport.updateRules(rules);
  }

  public updateRubric(
    rubric: Rubric,
    rescaleMode?: RubricRescaleMode,
  ): Promise<RoomSnapshot> {
    return this.transport.updateRubric(rubric, rescaleMode);
  }

  public updateItems(
    items: SubmissionItem[],
    mediaEntries: MediaUploadEntry[],
  ): Promise<RoomSnapshot> {
    return this.transport.updateItems(items, mediaEntries);
  }

  public deleteItem(itemId: string): Promise<RoomSnapshot> {
    return this.transport.deleteItem(itemId);
  }

  public setItemDisqualification(
    itemId: string,
    disqualified: boolean,
    reason?: string,
  ): Promise<RoomSnapshot> {
    return this.transport.setItemDisqualification(itemId, disqualified, reason);
  }

  public acquireLock(
    itemId: string,
    judgeName: string,
    judgeId?: string,
  ): Promise<LockActionResponse> {
    return this.transport.acquireLock(itemId, judgeName, judgeId);
  }

  public heartbeatLock(
    itemId: string,
    judgeName: string,
    judgeId?: string,
  ): Promise<LockActionResponse> {
    return this.transport.heartbeatLock(itemId, judgeName, judgeId);
  }

  public releaseLock(
    itemId: string,
    judgeName: string,
    forceHost = false,
    judgeId?: string,
  ): Promise<RoomSnapshot> {
    return this.transport.releaseLock(itemId, judgeName, forceHost, judgeId);
  }

  public releaseLockBeacon(
    itemId: string,
    judgeName: string,
    judgeId?: string,
  ): void {
    this.transport.releaseLockBeacon(itemId, judgeName, judgeId);
  }

  public releaseAllLocks(): Promise<RoomSnapshot> {
    return this.transport.releaseAllLocks();
  }

  public async submitGradeWithDraftCleanup(
    roomId: string,
    request: SubmitGradeRequest,
  ): Promise<RoomSnapshot> {
    const updated = await this.transport.submitGrade(request);
    clearDraft(
      roomId,
      request.itemId,
      request.judgeName,
      undefined,
      request.judgeId,
    );
    return updated;
  }

  public deleteGrade(itemId: string, gradeId: string): Promise<RoomSnapshot> {
    return this.transport.deleteGrade(itemId, gradeId);
  }

  public deleteJudge(judgeKey: string): Promise<RoomSnapshot> {
    return this.transport.deleteJudge(judgeKey);
  }

  public fetchMedia(
    itemId: string,
    onProgress?: MediaProgressCallback,
  ): Promise<MediaFetchResult> {
    return this.transport.fetchMedia(itemId, onProgress);
  }

  public exportBackup(): Promise<RoomBackup> {
    return this.transport.exportBackup();
  }

  public exportExcel(snapshot: RoomSnapshot): Promise<Uint8Array> {
    return buildResultsWorkbookBytes(snapshot);
  }

  public exportCsvZip(snapshot: RoomSnapshot): Promise<Uint8Array> {
    return buildResultsCsvZipBytes(snapshot);
  }

  public pickRandomItem(
    snapshot: RoomSnapshot,
    judgeName: string,
    judgeId?: string,
  ): SubmissionItem | null {
    return selectNextRandomItem(
      snapshot.items,
      snapshot.grades,
      snapshot.locks,
      judgeName,
      snapshot.config.rules,
      Date.now(),
      Math.random,
      judgeId,
    );
  }

  public saveLocalDraft(draft: GradeDraft): void {
    saveDraft(draft);
  }

  public loadLocalDraft(
    roomId: string,
    itemId: string,
    judgeName: string,
    judgeId?: string,
  ): GradeDraft | null {
    return loadDraft(roomId, itemId, judgeName, undefined, judgeId);
  }

  public clearLocalDraft(
    roomId: string,
    itemId: string,
    judgeName: string,
    judgeId?: string,
  ): void {
    clearDraft(roomId, itemId, judgeName, undefined, judgeId);
  }

  public subscribe(listener: TransportListener): () => void {
    return this.transport.subscribe(listener);
  }

  public getConnectionStatus(): ConnectionStatus {
    return this.transport.getConnectionStatus();
  }

  public subscribeConnectionStatus(
    listener: ConnectionStatusListener,
  ): () => void {
    return this.transport.subscribeConnectionStatus(listener);
  }
}
