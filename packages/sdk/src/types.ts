export interface HealthResponse {
  status: string;
  contract_version: string;
}

export type AccountRole = "admin" | "member";

export interface AccountDto {
  id: string;
  email: string;
  display_name: string;
  role: AccountRole;
  created_at: string;
  updated_at: string;
}

export interface SessionInfoDto {
  id: string;
  account_id: string;
  device_name: string;
  created_at: string;
  expires_at: string;
  revoked_at: string | null;
}

/** One active session of the signed-in account (never includes its token). */
export interface SessionListEntryDto {
  id: string;
  device_name: string;
  created_at: string;
  expires_at: string;
  /** The session that made the request. */
  current: boolean;
}

export interface SessionListResponse {
  sessions: SessionListEntryDto[];
}

export type ApiKeyScope = "read" | "read_write";

export interface ApiKeyInfoDto {
  id: string;
  account_id: string;
  workspace_id: string;
  name: string;
  key_prefix: string;
  scope: ApiKeyScope;
  last_used_at: string | null;
  expires_at: string | null;
  revoked_at: string | null;
  created_at: string;
}

export interface CreateApiKeyInput {
  name: string;
  scope?: ApiKeyScope;
}

export interface CreateApiKeyResponse {
  api_key: ApiKeyInfoDto;
  token: string;
}

export interface WorkspaceStorageStatsDto {
  notes_count: number;
  trashed_notes_count: number;
  folders_count: number;
  projects_count: number;
  trashed_projects_count: number;
  files_count: number;
  trashed_files_count: number;
  files_bytes: number;
  max_upload_bytes: number;
  /** Total file bytes the workspace may keep, trashed files included. */
  max_files_bytes: number;
}

export type ImportMode = "preview" | "apply";
export type ImportSourceFormat = "workspace_export" | "markdown_bundle";

export interface ImportWorkspaceReportDto {
  mode: ImportMode;
  source_format: ImportSourceFormat;
  folders_imported: number;
  notes_imported: number;
  projects_imported: number;
  files_imported: number;
  skipped_entries: number;
  warnings: string[];
}

export interface WorkspaceDto {
  id: string;
  name: string;
  created_at: string;
  updated_at: string;
  revision: number;
}

export interface AuthSessionResponse {
  account: AccountDto;
  session: SessionInfoDto;
  workspaces: WorkspaceDto[];
  /** Bearer token; `null` when the session was delivered in an `HttpOnly` cookie. */
  token: string | null;
  /** CSRF token for cookie sessions (`X-CSRF-Token`); `null` for bearer sessions. */
  csrf_token: string | null;
}

export interface MeResponse {
  account: AccountDto;
  session: SessionInfoDto;
  workspaces: WorkspaceDto[];
  /** CSRF token when the request was authenticated by the session cookie. */
  csrf_token: string | null;
}

/** How a new session token is delivered: in the response body or an `HttpOnly` cookie. */
export type SessionTransport = "token" | "cookie";

export interface FolderDto {
  id: string;
  workspace_id: string;
  parent_id: string | null;
  project_id: string | null;
  name: string;
  rank: number;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
  revision: number;
}

export interface NoteDto {
  id: string;
  workspace_id: string;
  folder_id: string | null;
  project_id: string | null;
  title: string;
  body_md: string;
  favorite: boolean;
  archived_at: string | null;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
  revision: number;
}

/** One note returned by search. Bodies are not included; read the note for the full text. */
export interface NoteSearchHitDto {
  id: string;
  title: string;
  /** First body line containing the query, when the body matched. */
  snippet: string | null;
  folder_id: string | null;
  project_id: string | null;
  archived: boolean;
  updated_at: string;
}

export interface NoteSearchResultsDto {
  notes: NoteSearchHitDto[];
  /** More notes matched than the requested limit. */
  has_more: boolean;
}

export interface NoteSearchOptions {
  /** 1..=50, default 20. */
  limit?: number;
  includeArchived?: boolean;
}

export interface NotesSnapshotDto {
  folders: FolderDto[];
  notes: NoteDto[];
  archived_notes: NoteDto[];
  trashed_notes: NoteDto[];
}

export interface DeleteFolderOutcomeDto {
  deleted_folder_ids: string[];
  trashed_note_ids: string[];
}

export interface BootstrapAdminInput {
  email: string;
  password: string;
  display_name: string;
  device_name?: string;
  session_transport?: SessionTransport;
}

export interface CreateAccountInput {
  email: string;
  password: string;
  display_name: string;
  role?: AccountRole;
}

export interface CreatedAccountResponse {
  account: AccountDto;
  workspace: WorkspaceDto;
}

export interface ChangePasswordInput {
  current_password: string;
  /** 12–128 characters; must differ from the current password. */
  new_password: string;
}

export interface ChangePasswordResponse {
  /** Other sessions of the account that were signed out; the current one stays valid. */
  revoked_sessions: number;
}

export interface LoginInput {
  email: string;
  password: string;
  device_name?: string;
  session_transport?: SessionTransport;
}

export interface FolderDraftInput {
  name: string;
  parent_id?: string | null;
  project_id?: string | null;
}

export interface NoteDraftInput {
  title: string;
  body_md?: string;
  folder_id?: string | null;
  project_id?: string | null;
  favorite?: boolean;
}

export interface NoteUpdateInput {
  title?: string;
  body_md?: string;
  folder_id?: string | null;
  project_id?: string | null;
  favorite?: boolean;
  /** Reject the update with a 409 conflict unless the note is still at this revision. */
  expected_revision?: number;
}

/** Note metadata without the Markdown body. */
export interface NoteSummaryDto {
  id: string;
  title: string;
  folder_id: string | null;
  project_id: string | null;
  favorite: boolean;
  archived: boolean;
  revision: number;
  updated_at: string;
}

export interface NoteListDto {
  notes: NoteSummaryDto[];
  /** More notes matched than the requested limit. */
  has_more: boolean;
}

export interface NoteListOptions {
  folderId?: string;
  projectId?: string;
  favoritesOnly?: boolean;
  includeArchived?: boolean;
  /** 1..=100, default 50. */
  limit?: number;
}

export type FileKindDto = "image" | "document" | "markdown" | "spreadsheet" | "archive";
export type FileNoteFormatDto = "md" | "txt";

export interface FileFolderDto {
  id: string;
  workspace_id: string;
  parent_id: string | null;
  name: string;
  created_at: string;
  updated_at: string;
  revision: number;
}

export interface FileAttachedNoteDto {
  id: string;
  file_id: string;
  workspace_id: string;
  title: string;
  format: FileNoteFormatDto;
  body: string;
  created_at: string;
}

export interface FileAssetDto {
  id: string;
  workspace_id: string;
  folder_id: string | null;
  name: string;
  mime_type: string;
  kind: FileKindDto;
  size_bytes: number;
  sha256: string;
  favorite: boolean;
  archived_at: string | null;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
  revision: number;
  linked_note_ids: string[];
  attached_notes: FileAttachedNoteDto[];
}

export interface FolderShareDto {
  id: string;
  workspace_id: string;
  folder_id: string;
  token: string;
  has_password: boolean;
  expires_at: string | null;
  revoked_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface FilesSnapshotDto {
  folders: FileFolderDto[];
  files: FileAssetDto[];
  archived_files: FileAssetDto[];
  trashed_files: FileAssetDto[];
  shares: FolderShareDto[];
  total_bytes: number;
}

export interface DeleteFileFolderOutcomeDto {
  deleted_folder_ids: string[];
  trashed_file_ids: string[];
}

export interface FileFolderDraftInput {
  name: string;
  parent_id?: string | null;
}

export interface FileUpdateInput {
  name?: string;
  folder_id?: string | null;
  favorite?: boolean;
}

export interface FileAttachedNoteDraftInput {
  title: string;
  format: FileNoteFormatDto;
  body: string;
}

export interface CreateFolderShareInput {
  password?: string | null;
  expires_at?: string | null;
}

export interface UpdateFolderShareInput {
  password?: string | null;
  expires_at?: string | null;
}

export interface PublicSharedFileDto {
  id: string;
  folder_id: string | null;
  name: string;
  mime_type: string;
  kind: FileKindDto;
  size_bytes: number;
  created_at: string;
  updated_at: string;
}

export type PublicShareResponseDto =
  | {
      status: "password_required";
      folder_name: string;
      expires_at: string | null;
    }
  | {
      status: "unlocked";
      root_folder: FileFolderDto;
      folders: FileFolderDto[];
      files: PublicSharedFileDto[];
      expires_at: string | null;
      grant_token?: string;
    };

export type ProjectStatusDto = "active" | "planned" | "paused" | "completed";
export type PriorityDto = "urgent" | "high" | "medium" | "low";
export type StatusCategoryDto = "todo" | "in_progress" | "done";

export interface ProjectDto {
  id: string;
  workspace_id: string;
  key: string;
  name: string;
  summary: string;
  description_md: string;
  status: ProjectStatusDto;
  priority: PriorityDto;
  target_date: string | null;
  favorite: boolean;
  tags: string[];
  next_task_seq: number;
  archived_at: string | null;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
  revision: number;
}

export interface BoardColumnDto {
  id: string;
  project_id: string;
  name: string;
  category: StatusCategoryDto;
  rank: number;
  created_at: string;
  updated_at: string;
  revision: number;
}

export interface TaskSubtaskDto {
  id: string;
  task_id: string;
  title: string;
  done: boolean;
  rank: number;
  created_at: string;
  updated_at: string;
  revision: number;
}

export interface TaskDto {
  id: string;
  workspace_id: string;
  project_id: string;
  column_id: string;
  identifier: string;
  title: string;
  description_md: string;
  priority: PriorityDto;
  due_date: string | null;
  rank: number;
  tags: string[];
  subtasks: TaskSubtaskDto[];
  created_at: string;
  updated_at: string;
  revision: number;
}

export interface ProjectMilestoneDto {
  id: string;
  project_id: string;
  title: string;
  due_date: string | null;
  done: boolean;
  rank: number;
  created_at: string;
  updated_at: string;
  revision: number;
}

export interface ProjectDetailsDto {
  project: ProjectDto;
  columns: BoardColumnDto[];
  tasks: TaskDto[];
  milestones: ProjectMilestoneDto[];
  linked_note_ids: string[];
  linked_file_ids: string[];
}

export interface ProjectsSnapshotDto {
  projects: ProjectDetailsDto[];
  trashed_projects: ProjectDto[];
}

export interface ProjectListFilterInput {
  status?: ProjectStatusDto;
  include_archived?: boolean;
  q?: string;
}

export interface ProjectDraftInput {
  name: string;
  key?: string | null;
  summary?: string;
  description_md?: string;
  status?: ProjectStatusDto;
  priority?: PriorityDto;
  target_date?: string | null;
  favorite?: boolean;
  tags?: string[];
}

export interface ProjectUpdateInput {
  name?: string;
  key?: string;
  summary?: string;
  description_md?: string;
  status?: ProjectStatusDto;
  priority?: PriorityDto;
  target_date?: string | null;
  favorite?: boolean;
  tags?: string[];
}

export interface BoardColumnDraftInput {
  name: string;
  category?: StatusCategoryDto;
}

export interface BoardColumnUpdateInput {
  name?: string;
  category?: StatusCategoryDto;
}

export interface DeleteColumnOutcomeDto {
  deleted_column_id: string;
  moved_to_column_id: string | null;
  moved_task_ids: string[];
}

export interface TaskDraftInput {
  title: string;
  description_md?: string;
  column_id?: string | null;
  priority?: PriorityDto;
  due_date?: string | null;
  tags?: string[];
}

export interface TaskUpdateInput {
  title?: string;
  description_md?: string;
  column_id?: string;
  priority?: PriorityDto;
  due_date?: string | null;
  tags?: string[];
}

export interface MoveTaskInput {
  column_id: string;
  before_task_id?: string | null;
}

export interface MoveTaskOutcomeDto {
  task: TaskDto;
  rebalanced_tasks: TaskDto[] | null;
}

export interface SubtaskDraftInput {
  title: string;
  done?: boolean;
}

export interface SubtaskUpdateInput {
  title?: string;
  done?: boolean;
}

export interface MilestoneDraftInput {
  title: string;
  due_date?: string | null;
  done?: boolean;
}

export interface MilestoneUpdateInput {
  title?: string;
  due_date?: string | null;
  done?: boolean;
}

export type TextErrorCode =
  { code: "empty" } | { code: "too_long"; max: number } | { code: "control_characters" };

export interface FieldValidationError {
  field: string;
  error: TextErrorCode;
}

export type ApiErrorPayload =
  | { kind: "validation"; errors: FieldValidationError[] }
  | { kind: "auth_validation"; message: string; error?: unknown }
  | { kind: "folder_cycle" }
  | { kind: "folder_deleted" }
  | { kind: "note_trashed" }
  | { kind: "note_not_trashed" }
  | { kind: "note_archived" }
  | { kind: "note_not_archived" }
  | { kind: "file_archived" }
  | { kind: "file_not_archived" }
  | { kind: "file_trashed" }
  | { kind: "file_not_trashed" }
  | { kind: "project_archived" }
  | { kind: "project_not_archived" }
  | { kind: "project_trashed" }
  | { kind: "project_not_trashed" }
  | { kind: "last_board_column" }
  | { kind: "column_not_empty" }
  | { kind: "cannot_move_column_tasks_to_self" }
  | { kind: "revision_overflow" }
  | { kind: "unauthorized"; message: string }
  | { kind: "forbidden"; message: string }
  | { kind: "not_found"; entity: string }
  | { kind: "conflict"; field: string; message: string }
  | { kind: "invalid_reference"; field: string }
  | { kind: "invalid_input"; field: string; message: string }
  | { kind: "malformed_input"; message: string }
  | { kind: "rate_limited"; message: string; retry_after_secs: number }
  | { kind: "quota_exceeded"; message: string; used_bytes: number; max_bytes: number }
  | { kind: "storage"; message: string };

export class ApiContractError extends Error {
  override readonly name = "ApiContractError";
}

export class WorkspaceApiError extends Error {
  override readonly name = "WorkspaceApiError";
  readonly status: number;
  readonly payload: ApiErrorPayload;

  constructor(status: number, payload: ApiErrorPayload, message?: string) {
    super(message ?? describeApiError(payload));
    this.status = status;
    this.payload = payload;
  }
}

export function describeApiError(payload: ApiErrorPayload): string {
  switch (payload.kind) {
    case "validation":
      return payload.errors
        .map((e) =>
          e.error.code === "too_long"
            ? `${e.field}: too long (max ${e.error.max})`
            : `${e.field}: ${e.error.code}`,
        )
        .join("; ");
    case "auth_validation":
    case "unauthorized":
    case "forbidden":
    case "malformed_input":
    case "storage":
      return payload.message;
    case "conflict":
      return `${payload.field}: ${payload.message}`;
    case "rate_limited": {
      const minutes = Math.max(1, Math.ceil(payload.retry_after_secs / 60));
      return `Too many attempts. Try again in ${minutes} minute${minutes === 1 ? "" : "s"}.`;
    }
    case "quota_exceeded":
      return "Workspace file storage is full. Delete or purge files to free space.";
    case "folder_cycle":
      return "Folder cannot be moved into itself or one of its descendants.";
    case "folder_deleted":
      return "Folder has been deleted and cannot be modified.";
    case "note_trashed":
      return "Note is in the trash and cannot be modified.";
    case "note_not_trashed":
      return "Note is not in the trash.";
    case "note_archived":
      return "Note is archived and cannot be modified.";
    case "note_not_archived":
      return "Note is not archived.";
    case "file_archived":
      return "File is archived and cannot be modified.";
    case "file_not_archived":
      return "File is not archived.";
    case "file_trashed":
      return "File is in the trash and cannot be modified.";
    case "file_not_trashed":
      return "File is not in the trash.";
    case "project_archived":
      return "Project is archived and cannot be modified.";
    case "project_not_archived":
      return "Project is not archived.";
    case "project_trashed":
      return "Project is in the trash and cannot be modified.";
    case "project_not_trashed":
      return "Project is not in the trash.";
    case "last_board_column":
      return "Project must keep at least one board column.";
    case "column_not_empty":
      return "Board column still contains tasks.";
    case "cannot_move_column_tasks_to_self":
      return "Destination column must differ from deleted column.";
    case "revision_overflow":
      return "Revision counter overflowed.";
    case "not_found":
      return `${payload.entity} not found.`;
    case "invalid_reference":
      return `Referenced ${payload.field} does not exist in this workspace.`;
    case "invalid_input":
      return `${payload.field}: ${payload.message}`;
  }
}

export interface WorkspaceApiClient {
  health(): Promise<HealthResponse>;

  // Auth & sessions (public registration is closed)
  bootstrapAdmin(input: BootstrapAdminInput): Promise<AuthSessionResponse>;
  login(input: LoginInput): Promise<AuthSessionResponse>;
  logout(): Promise<void>;
  me(): Promise<MeResponse>;
  /** Re-checks the current password, stores the new one and signs out other sessions. */
  changePassword(input: ChangePasswordInput): Promise<ChangePasswordResponse>;
  /** Active sessions of the signed-in account, newest first. Needs a session, not an API key. */
  listSessions(): Promise<SessionListResponse>;
  /** Signs one session out (404 when it is not one of this account's active sessions). */
  revokeSession(sessionId: string): Promise<void>;

  // Superuser account management
  listAccounts(): Promise<AccountDto[]>;
  createAccount(input: CreateAccountInput): Promise<CreatedAccountResponse>;

  // Workspace API keys
  listApiKeys(workspaceId: string): Promise<ApiKeyInfoDto[]>;
  createApiKey(workspaceId: string, input: CreateApiKeyInput): Promise<CreateApiKeyResponse>;
  revokeApiKey(workspaceId: string, keyId: string): Promise<void>;

  // Workspace storage stats & portable ZIP export/import
  getStorageStats(workspaceId: string): Promise<WorkspaceStorageStatsDto>;
  exportWorkspace(workspaceId: string): Promise<Blob>;
  importWorkspace(
    workspaceId: string,
    archive: File,
    mode?: ImportMode,
  ): Promise<ImportWorkspaceReportDto>;

  // Notes & folders
  getNotesSnapshot(workspaceId: string): Promise<NotesSnapshotDto>;
  /** Metadata-only listing (no bodies), newest first. */
  listNotes(workspaceId: string, options?: NoteListOptions): Promise<NoteListDto>;
  listFolders(workspaceId: string): Promise<FolderDto[]>;
  /** Case-insensitive (ASCII) match in note titles and bodies; trashed notes are excluded. */
  searchNotes(
    workspaceId: string,
    query: string,
    options?: NoteSearchOptions,
  ): Promise<NoteSearchResultsDto>;
  createFolder(workspaceId: string, draft: FolderDraftInput): Promise<FolderDto>;
  renameFolder(workspaceId: string, folderId: string, name: string): Promise<FolderDto>;
  moveFolder(workspaceId: string, folderId: string, parentId: string | null): Promise<FolderDto>;
  deleteFolder(workspaceId: string, folderId: string): Promise<DeleteFolderOutcomeDto>;
  createNote(workspaceId: string, draft: NoteDraftInput): Promise<NoteDto>;
  getNote(workspaceId: string, noteId: string): Promise<NoteDto>;
  updateNote(workspaceId: string, noteId: string, patch: NoteUpdateInput): Promise<NoteDto>;
  archiveNote(workspaceId: string, noteId: string): Promise<NoteDto>;
  unarchiveNote(workspaceId: string, noteId: string): Promise<NoteDto>;
  trashNote(workspaceId: string, noteId: string): Promise<NoteDto>;
  restoreNote(workspaceId: string, noteId: string): Promise<NoteDto>;
  permanentlyDeleteNote(workspaceId: string, noteId: string): Promise<void>;
  emptyTrash(workspaceId: string): Promise<number>;

  // Files, folders, attached notes and folder magic-link shares
  getFilesSnapshot(workspaceId: string): Promise<FilesSnapshotDto>;
  createFileFolder(workspaceId: string, draft: FileFolderDraftInput): Promise<FileFolderDto>;
  renameFileFolder(workspaceId: string, folderId: string, name: string): Promise<FileFolderDto>;
  moveFileFolder(
    workspaceId: string,
    folderId: string,
    parentId: string | null,
  ): Promise<FileFolderDto>;
  deleteFileFolder(workspaceId: string, folderId: string): Promise<DeleteFileFolderOutcomeDto>;
  uploadFile(workspaceId: string, file: File, folderId?: string | null): Promise<FileAssetDto>;
  updateFile(workspaceId: string, fileId: string, patch: FileUpdateInput): Promise<FileAssetDto>;
  archiveFile(workspaceId: string, fileId: string): Promise<FileAssetDto>;
  unarchiveFile(workspaceId: string, fileId: string): Promise<FileAssetDto>;
  trashFile(workspaceId: string, fileId: string): Promise<FileAssetDto>;
  restoreFile(workspaceId: string, fileId: string): Promise<FileAssetDto>;
  deleteFile(workspaceId: string, fileId: string): Promise<void>;
  emptyFileTrash(workspaceId: string): Promise<number>;
  fetchFileContent(workspaceId: string, fileId: string, download?: boolean): Promise<Blob>;
  toggleFileNoteLink(workspaceId: string, fileId: string, noteId: string): Promise<string[]>;
  addFileAttachedNote(
    workspaceId: string,
    fileId: string,
    draft: FileAttachedNoteDraftInput,
  ): Promise<FileAttachedNoteDto>;
  deleteFileAttachedNote(workspaceId: string, fileId: string, noteId: string): Promise<void>;

  // Folder magic-link management (owner) & public access
  listFolderShares(workspaceId: string, folderId: string): Promise<FolderShareDto[]>;
  createFolderShare(
    workspaceId: string,
    folderId: string,
    input: CreateFolderShareInput,
  ): Promise<FolderShareDto>;
  updateFolderShare(
    workspaceId: string,
    shareId: string,
    input: UpdateFolderShareInput,
  ): Promise<FolderShareDto>;
  revokeFolderShare(workspaceId: string, shareId: string): Promise<void>;
  getPublicShare(token: string, grantToken?: string | null): Promise<PublicShareResponseDto>;
  unlockPublicShare(token: string, password: string): Promise<PublicShareResponseDto>;
  fetchSharedFileContent(
    token: string,
    fileId: string,
    grantToken?: string | null,
    download?: boolean,
  ): Promise<Blob>;

  // Projects, Kanban columns, tasks, subtasks, milestones and links
  getProjectsSnapshot(workspaceId: string): Promise<ProjectsSnapshotDto>;
  listProjects(workspaceId: string, filter?: ProjectListFilterInput): Promise<ProjectDetailsDto[]>;
  createProject(workspaceId: string, draft: ProjectDraftInput): Promise<ProjectDetailsDto>;
  getProject(workspaceId: string, projectId: string): Promise<ProjectDetailsDto>;
  updateProject(
    workspaceId: string,
    projectId: string,
    patch: ProjectUpdateInput,
  ): Promise<ProjectDto>;
  archiveProject(workspaceId: string, projectId: string): Promise<ProjectDto>;
  unarchiveProject(workspaceId: string, projectId: string): Promise<ProjectDto>;
  trashProject(workspaceId: string, projectId: string): Promise<ProjectDto>;
  restoreProject(workspaceId: string, projectId: string): Promise<ProjectDetailsDto>;
  permanentlyDeleteProject(workspaceId: string, projectId: string): Promise<void>;
  emptyProjectTrash(workspaceId: string): Promise<number>;

  createBoardColumn(
    workspaceId: string,
    projectId: string,
    draft: BoardColumnDraftInput,
  ): Promise<BoardColumnDto>;
  updateBoardColumn(
    workspaceId: string,
    projectId: string,
    columnId: string,
    patch: BoardColumnUpdateInput,
  ): Promise<BoardColumnDto>;
  reorderBoardColumns(
    workspaceId: string,
    projectId: string,
    columnIds: string[],
  ): Promise<BoardColumnDto[]>;
  deleteBoardColumn(
    workspaceId: string,
    projectId: string,
    columnId: string,
    moveToColumnId?: string | null,
  ): Promise<DeleteColumnOutcomeDto>;

  createTask(workspaceId: string, projectId: string, draft: TaskDraftInput): Promise<TaskDto>;
  getTask(workspaceId: string, projectId: string, taskId: string): Promise<TaskDto>;
  updateTask(
    workspaceId: string,
    projectId: string,
    taskId: string,
    patch: TaskUpdateInput,
  ): Promise<TaskDto>;
  moveTask(
    workspaceId: string,
    projectId: string,
    taskId: string,
    input: MoveTaskInput,
  ): Promise<MoveTaskOutcomeDto>;
  deleteTask(workspaceId: string, projectId: string, taskId: string): Promise<void>;

  createSubtask(
    workspaceId: string,
    projectId: string,
    taskId: string,
    draft: SubtaskDraftInput,
  ): Promise<TaskSubtaskDto>;
  updateSubtask(
    workspaceId: string,
    projectId: string,
    taskId: string,
    subtaskId: string,
    patch: SubtaskUpdateInput,
  ): Promise<TaskSubtaskDto>;
  deleteSubtask(
    workspaceId: string,
    projectId: string,
    taskId: string,
    subtaskId: string,
  ): Promise<void>;

  createMilestone(
    workspaceId: string,
    projectId: string,
    draft: MilestoneDraftInput,
  ): Promise<ProjectMilestoneDto>;
  updateMilestone(
    workspaceId: string,
    projectId: string,
    milestoneId: string,
    patch: MilestoneUpdateInput,
  ): Promise<ProjectMilestoneDto>;
  deleteMilestone(workspaceId: string, projectId: string, milestoneId: string): Promise<void>;

  toggleProjectNoteLink(workspaceId: string, projectId: string, noteId: string): Promise<string[]>;
  toggleProjectFileLink(workspaceId: string, projectId: string, fileId: string): Promise<string[]>;
}
