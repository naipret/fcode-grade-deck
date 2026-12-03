import type {
  GradeDraft,
  MediaUploadEntry,
  RoomBackup,
  RoomRules,
  RoomSnapshot,
  RoomSummary,
  SubmissionItem,
  TransportMode,
} from "../model/DomainTypes";
import type {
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
import { buildResultsWorkbookBytes } from "./ExcelExporter";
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
  ): Promise<RoomSnapshot> {
    return this.transport.restoreHostRoom(roomId, password);
  }

  public joinRoom(request: JoinRoomRequest): Promise<RoomSnapshot> {
    return this.transport.joinRoom(request);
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

  public deleteStoredRoom(roomId: string): Promise<void> {
    return this.transport.deleteStoredRoom(roomId);
  }

  public updateRules(rules: RoomRules): Promise<RoomSnapshot> {
    return this.transport.updateRules(rules);
  }

  public updateItems(
    items: SubmissionItem[],
    mediaEntries: MediaUploadEntry[],
  ): Promise<RoomSnapshot> {
    return this.transport.updateItems(items, mediaEntries);
  }

  public acquireLock(
    itemId: string,
    judgeName: string,
  ): Promise<LockActionResponse> {
    return this.transport.acquireLock(itemId, judgeName);
  }

  public heartbeatLock(
    itemId: string,
    judgeName: string,
  ): Promise<LockActionResponse> {
    return this.transport.heartbeatLock(itemId, judgeName);
  }

  public releaseLock(
    itemId: string,
    judgeName: string,
    forceHost = false,
  ): Promise<RoomSnapshot> {
    return this.transport.releaseLock(itemId, judgeName, forceHost);
  }

  public releaseLockBeacon(itemId: string, judgeName: string): void {
    this.transport.releaseLockBeacon(itemId, judgeName);
  }

  public async submitGradeWithDraftCleanup(
    roomId: string,
    request: SubmitGradeRequest,
  ): Promise<RoomSnapshot> {
    const updated = await this.transport.submitGrade(request);
    clearDraft(roomId, request.itemId, request.judgeName);
    return updated;
  }

  public deleteGrade(itemId: string, gradeId: string): Promise<RoomSnapshot> {
    return this.transport.deleteGrade(itemId, gradeId);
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

  public pickRandomItem(
    snapshot: RoomSnapshot,
    judgeName: string,
  ): SubmissionItem | null {
    return selectNextRandomItem(
      snapshot.items,
      snapshot.grades,
      snapshot.locks,
      judgeName,
      snapshot.config.rules,
    );
  }

  public saveLocalDraft(draft: GradeDraft): void {
    saveDraft(draft);
  }

  public loadLocalDraft(
    roomId: string,
    itemId: string,
    judgeName: string,
  ): GradeDraft | null {
    return loadDraft(roomId, itemId, judgeName);
  }

  public clearLocalDraft(
    roomId: string,
    itemId: string,
    judgeName: string,
  ): void {
    clearDraft(roomId, itemId, judgeName);
  }

  public subscribe(listener: TransportListener): () => void {
    return this.transport.subscribe(listener);
  }
}
