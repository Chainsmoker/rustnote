import {
  ApiContractError,
  type AccountDto,
  type AccountRole,
  type ApiErrorPayload,
  type ApiKeyInfoDto,
  type ApiKeyScope,
  type AuthSessionResponse,
  type BoardColumnDto,
  type CreateApiKeyResponse,
  type CreatedAccountResponse,
  type DeleteColumnOutcomeDto,
  type DeleteFileFolderOutcomeDto,
  type DeleteFolderOutcomeDto,
  type FieldValidationError,
  type FileAssetDto,
  type FileAttachedNoteDto,
  type FileFolderDto,
  type FileKindDto,
  type FileNoteFormatDto,
  type FilesSnapshotDto,
  type FolderDto,
  type FolderShareDto,
  type HealthResponse,
  type ImportMode,
  type ImportSourceFormat,
  type ImportWorkspaceReportDto,
  type MeResponse,
  type MoveTaskOutcomeDto,
  type NoteDto,
  type ChangePasswordResponse,
  type SessionListResponse,
  type NoteListDto,
  type NoteSearchHitDto,
  type NoteSearchResultsDto,
  type NotesSnapshotDto,
  type PriorityDto,
  type ProjectDetailsDto,
  type ProjectDto,
  type ProjectMilestoneDto,
  type ProjectsSnapshotDto,
  type ProjectStatusDto,
  type PublicSharedFileDto,
  type PublicShareResponseDto,
  type SessionInfoDto,
  type StatusCategoryDto,
  type TaskDto,
  type TaskSubtaskDto,
  type TextErrorCode,
  type WorkspaceDto,
  type WorkspaceStorageStatsDto,
} from "./types";

function asRecord(value: unknown, context: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new ApiContractError(`${context}: expected an object`);
  }
  return value as Record<string, unknown>;
}

function expectString(obj: Record<string, unknown>, field: string, context: string): string {
  const value = obj[field];
  if (typeof value !== "string") {
    throw new ApiContractError(`${context}: invalid string field "${field}"`);
  }
  return value;
}

function expectNullableString(
  obj: Record<string, unknown>,
  field: string,
  context: string,
): string | null {
  const value = obj[field];
  if (value === null) return null;
  if (typeof value !== "string") {
    throw new ApiContractError(`${context}: invalid nullable string field "${field}"`);
  }
  return value;
}

function expectSafeInteger(obj: Record<string, unknown>, field: string, context: string): number {
  const value = obj[field];
  if (typeof value !== "number" || !Number.isSafeInteger(value)) {
    throw new ApiContractError(`${context}: invalid integer field "${field}"`);
  }
  return value;
}

function expectPositiveRevision(
  obj: Record<string, unknown>,
  field: string,
  context: string,
): number {
  const value = expectSafeInteger(obj, field, context);
  if (value < 1) {
    throw new ApiContractError(`${context}: "${field}" must be >= 1`);
  }
  return value;
}

function expectBoolean(obj: Record<string, unknown>, field: string, context: string): boolean {
  const value = obj[field];
  if (typeof value !== "boolean") {
    throw new ApiContractError(`${context}: invalid boolean field "${field}"`);
  }
  return value;
}

function expectStringArray(obj: Record<string, unknown>, field: string, context: string): string[] {
  const value = obj[field];
  if (!Array.isArray(value) || !value.every((entry) => typeof entry === "string")) {
    throw new ApiContractError(`${context}: invalid string array "${field}"`);
  }
  return value;
}

export function parseHealthResponse(value: unknown): HealthResponse {
  const obj = asRecord(value, "health");
  return {
    status: expectString(obj, "status", "health"),
    contract_version: expectString(obj, "contract_version", "health"),
  };
}

function expectAccountRole(
  obj: Record<string, unknown>,
  field: string,
  context: string,
): AccountRole {
  const value = obj[field];
  if (value === "admin" || value === "member") return value;
  throw new ApiContractError(`${context}: invalid account role "${String(value)}"`);
}

export function parseAccountDto(value: unknown, context = "account"): AccountDto {
  const obj = asRecord(value, context);
  return {
    id: expectString(obj, "id", context),
    email: expectString(obj, "email", context),
    display_name: expectString(obj, "display_name", context),
    role: expectAccountRole(obj, "role", context),
    created_at: expectString(obj, "created_at", context),
    updated_at: expectString(obj, "updated_at", context),
  };
}

export function parseAdminAccountsResponse(value: unknown): AccountDto[] {
  const obj = asRecord(value, "admin_accounts");
  if (!Array.isArray(obj.accounts)) {
    throw new ApiContractError("admin_accounts: expected accounts array");
  }
  return obj.accounts.map((entry, idx) => parseAccountDto(entry, `admin_accounts[${idx}]`));
}

export function parseCreatedAccountResponse(value: unknown): CreatedAccountResponse {
  const obj = asRecord(value, "admin_create_account");
  return {
    account: parseAccountDto(obj.account, "admin_create_account.account"),
    workspace: parseWorkspaceDto(obj.workspace, "admin_create_account.workspace"),
  };
}

export function parseSessionInfoDto(value: unknown, context = "session"): SessionInfoDto {
  const obj = asRecord(value, context);
  return {
    id: expectString(obj, "id", context),
    account_id: expectString(obj, "account_id", context),
    device_name: expectString(obj, "device_name", context),
    created_at: expectString(obj, "created_at", context),
    expires_at: expectString(obj, "expires_at", context),
    revoked_at: expectNullableString(obj, "revoked_at", context),
  };
}

export function parseWorkspaceDto(value: unknown, context = "workspace"): WorkspaceDto {
  const obj = asRecord(value, context);
  return {
    id: expectString(obj, "id", context),
    name: expectString(obj, "name", context),
    created_at: expectString(obj, "created_at", context),
    updated_at: expectString(obj, "updated_at", context),
    revision: expectPositiveRevision(obj, "revision", context),
  };
}

export function parseAuthSessionResponse(value: unknown): AuthSessionResponse {
  const obj = asRecord(value, "auth_session");
  if (!Array.isArray(obj.workspaces)) {
    throw new ApiContractError("auth_session: expected workspaces array");
  }
  return {
    account: parseAccountDto(obj.account, "auth_session.account"),
    session: parseSessionInfoDto(obj.session, "auth_session.session"),
    workspaces: obj.workspaces.map((w, i) => parseWorkspaceDto(w, `auth_session.workspaces[${i}]`)),
    token: expectNullableString(obj, "token", "auth_session"),
    csrf_token: expectNullableString(obj, "csrf_token", "auth_session"),
  };
}

export function parseChangePasswordResponse(value: unknown): ChangePasswordResponse {
  const obj = asRecord(value, "change_password");
  return { revoked_sessions: expectSafeInteger(obj, "revoked_sessions", "change_password") };
}

export function parseSessionListResponse(value: unknown): SessionListResponse {
  const obj = asRecord(value, "sessions");
  if (!Array.isArray(obj.sessions)) {
    throw new ApiContractError("sessions: expected sessions array");
  }
  return {
    sessions: obj.sessions.map((entry, index) => {
      const context = `sessions[${index}]`;
      const item = asRecord(entry, context);
      return {
        id: expectString(item, "id", context),
        device_name: expectString(item, "device_name", context),
        created_at: expectString(item, "created_at", context),
        expires_at: expectString(item, "expires_at", context),
        current: expectBoolean(item, "current", context),
      };
    }),
  };
}

export function parseMeResponse(value: unknown): MeResponse {
  const obj = asRecord(value, "me");
  if (!Array.isArray(obj.workspaces)) {
    throw new ApiContractError("me: expected workspaces array");
  }
  return {
    account: parseAccountDto(obj.account, "me.account"),
    session: parseSessionInfoDto(obj.session, "me.session"),
    workspaces: obj.workspaces.map((w, i) => parseWorkspaceDto(w, `me.workspaces[${i}]`)),
    csrf_token: expectNullableString(obj, "csrf_token", "me"),
  };
}

export function parseFolderDto(value: unknown, context = "folder"): FolderDto {
  const obj = asRecord(value, context);
  return {
    id: expectString(obj, "id", context),
    workspace_id: expectString(obj, "workspace_id", context),
    parent_id: expectNullableString(obj, "parent_id", context),
    project_id: expectNullableString(obj, "project_id", context),
    name: expectString(obj, "name", context),
    rank: expectSafeInteger(obj, "rank", context),
    deleted_at: expectNullableString(obj, "deleted_at", context),
    created_at: expectString(obj, "created_at", context),
    updated_at: expectString(obj, "updated_at", context),
    revision: expectPositiveRevision(obj, "revision", context),
  };
}

function expectOptionalNullableString(
  obj: Record<string, unknown>,
  field: string,
  context: string,
): string | null {
  const value = obj[field];
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") {
    throw new ApiContractError(`${context}: invalid nullable string field "${field}"`);
  }
  return value;
}

export function parseNoteDto(value: unknown, context = "note"): NoteDto {
  const obj = asRecord(value, context);
  return {
    id: expectString(obj, "id", context),
    workspace_id: expectString(obj, "workspace_id", context),
    folder_id: expectNullableString(obj, "folder_id", context),
    project_id: expectNullableString(obj, "project_id", context),
    title: expectString(obj, "title", context),
    body_md: expectString(obj, "body_md", context),
    favorite: expectBoolean(obj, "favorite", context),
    archived_at: expectOptionalNullableString(obj, "archived_at", context),
    deleted_at: expectNullableString(obj, "deleted_at", context),
    created_at: expectString(obj, "created_at", context),
    updated_at: expectString(obj, "updated_at", context),
    revision: expectPositiveRevision(obj, "revision", context),
  };
}

export function parseNoteListDto(value: unknown, context = "note_list"): NoteListDto {
  const obj = asRecord(value, context);
  if (!Array.isArray(obj.notes)) {
    throw new ApiContractError(`${context}: expected notes array`);
  }
  return {
    notes: obj.notes.map((entry, idx) => {
      const itemContext = `${context}.notes[${idx}]`;
      const note = asRecord(entry, itemContext);
      return {
        id: expectString(note, "id", itemContext),
        title: expectString(note, "title", itemContext),
        folder_id: expectNullableString(note, "folder_id", itemContext),
        project_id: expectNullableString(note, "project_id", itemContext),
        favorite: expectBoolean(note, "favorite", itemContext),
        archived: expectBoolean(note, "archived", itemContext),
        revision: expectPositiveRevision(note, "revision", itemContext),
        updated_at: expectString(note, "updated_at", itemContext),
      };
    }),
    has_more: expectBoolean(obj, "has_more", context),
  };
}

export function parseFolderListDto(value: unknown, context = "folders"): FolderDto[] {
  const obj = asRecord(value, context);
  if (!Array.isArray(obj.folders)) {
    throw new ApiContractError(`${context}: expected folders array`);
  }
  return obj.folders.map((entry, idx) => parseFolderDto(entry, `${context}.folders[${idx}]`));
}

export function parseNoteSearchResultsDto(
  value: unknown,
  context = "note_search",
): NoteSearchResultsDto {
  const obj = asRecord(value, context);
  if (!Array.isArray(obj.notes)) {
    throw new ApiContractError(`${context}: expected notes array`);
  }
  const notes = obj.notes.map((entry, idx): NoteSearchHitDto => {
    const itemContext = `${context}.notes[${idx}]`;
    const hit = asRecord(entry, itemContext);
    return {
      id: expectString(hit, "id", itemContext),
      title: expectString(hit, "title", itemContext),
      snippet: expectNullableString(hit, "snippet", itemContext),
      folder_id: expectNullableString(hit, "folder_id", itemContext),
      project_id: expectNullableString(hit, "project_id", itemContext),
      archived: expectBoolean(hit, "archived", itemContext),
      updated_at: expectString(hit, "updated_at", itemContext),
    };
  });
  return { notes, has_more: expectBoolean(obj, "has_more", context) };
}

export function parseNotesSnapshotDto(
  value: unknown,
  context = "notes_snapshot",
): NotesSnapshotDto {
  const obj = asRecord(value, context);
  if (
    !Array.isArray(obj.folders) ||
    !Array.isArray(obj.notes) ||
    !Array.isArray(obj.trashed_notes)
  ) {
    throw new ApiContractError(`${context}: expected folders, notes and trashed_notes arrays`);
  }
  const archivedRaw = obj.archived_notes;
  let archived_notes: NoteDto[] = [];
  if (archivedRaw !== undefined) {
    if (!Array.isArray(archivedRaw)) {
      throw new ApiContractError(`${context}: invalid archived_notes array`);
    }
    archived_notes = archivedRaw.map((entry, idx) =>
      parseNoteDto(entry, `${context}.archived_notes[${idx}]`),
    );
  }
  return {
    folders: obj.folders.map((entry, idx) => parseFolderDto(entry, `${context}.folders[${idx}]`)),
    notes: obj.notes.map((entry, idx) => parseNoteDto(entry, `${context}.notes[${idx}]`)),
    archived_notes,
    trashed_notes: obj.trashed_notes.map((entry, idx) =>
      parseNoteDto(entry, `${context}.trashed_notes[${idx}]`),
    ),
  };
}

export function parseDeleteFolderOutcomeDto(
  value: unknown,
  context = "delete_folder",
): DeleteFolderOutcomeDto {
  const obj = asRecord(value, context);
  return {
    deleted_folder_ids: expectStringArray(obj, "deleted_folder_ids", context),
    trashed_note_ids: expectStringArray(obj, "trashed_note_ids", context),
  };
}

function expectFileKind(obj: Record<string, unknown>, field: string, context: string): FileKindDto {
  const value = obj[field];
  if (
    value === "image" ||
    value === "document" ||
    value === "markdown" ||
    value === "spreadsheet" ||
    value === "archive"
  ) {
    return value;
  }
  throw new ApiContractError(`${context}: invalid file kind "${String(value)}"`);
}

function expectFileNoteFormat(
  obj: Record<string, unknown>,
  field: string,
  context: string,
): FileNoteFormatDto {
  const value = obj[field];
  if (value === "md" || value === "txt") return value;
  throw new ApiContractError(`${context}: invalid file note format "${String(value)}"`);
}

export function parseFileFolderDto(value: unknown, context = "file_folder"): FileFolderDto {
  const obj = asRecord(value, context);
  return {
    id: expectString(obj, "id", context),
    workspace_id: expectString(obj, "workspace_id", context),
    parent_id: expectNullableString(obj, "parent_id", context),
    name: expectString(obj, "name", context),
    created_at: expectString(obj, "created_at", context),
    updated_at: expectString(obj, "updated_at", context),
    revision: expectPositiveRevision(obj, "revision", context),
  };
}

export function parseFileAttachedNoteDto(
  value: unknown,
  context = "file_note",
): FileAttachedNoteDto {
  const obj = asRecord(value, context);
  return {
    id: expectString(obj, "id", context),
    file_id: expectString(obj, "file_id", context),
    workspace_id: expectString(obj, "workspace_id", context),
    title: expectString(obj, "title", context),
    format: expectFileNoteFormat(obj, "format", context),
    body: expectString(obj, "body", context),
    created_at: expectString(obj, "created_at", context),
  };
}

export function parseFileAssetDto(value: unknown, context = "file"): FileAssetDto {
  const obj = asRecord(value, context);
  const linkedNoteIds =
    obj.linked_note_ids === undefined ? [] : expectStringArray(obj, "linked_note_ids", context);
  const attachedNotesRaw = obj.attached_notes;
  let attachedNotes: FileAttachedNoteDto[] = [];
  if (attachedNotesRaw !== undefined) {
    if (!Array.isArray(attachedNotesRaw)) {
      throw new ApiContractError(`${context}: invalid attached_notes array`);
    }
    attachedNotes = attachedNotesRaw.map((entry, idx) =>
      parseFileAttachedNoteDto(entry, `${context}.attached_notes[${idx}]`),
    );
  }
  return {
    id: expectString(obj, "id", context),
    workspace_id: expectString(obj, "workspace_id", context),
    folder_id: expectNullableString(obj, "folder_id", context),
    name: expectString(obj, "name", context),
    mime_type: expectString(obj, "mime_type", context),
    kind: expectFileKind(obj, "kind", context),
    size_bytes: expectSafeInteger(obj, "size_bytes", context),
    sha256: expectString(obj, "sha256", context),
    favorite: expectBoolean(obj, "favorite", context),
    archived_at: expectOptionalNullableString(obj, "archived_at", context),
    deleted_at: expectOptionalNullableString(obj, "deleted_at", context),
    created_at: expectString(obj, "created_at", context),
    updated_at: expectString(obj, "updated_at", context),
    revision: expectPositiveRevision(obj, "revision", context),
    linked_note_ids: linkedNoteIds,
    attached_notes: attachedNotes,
  };
}

export function parseFolderShareDto(value: unknown, context = "folder_share"): FolderShareDto {
  const obj = asRecord(value, context);
  return {
    id: expectString(obj, "id", context),
    workspace_id: expectString(obj, "workspace_id", context),
    folder_id: expectString(obj, "folder_id", context),
    token: expectString(obj, "token", context),
    has_password: expectBoolean(obj, "has_password", context),
    expires_at: expectNullableString(obj, "expires_at", context),
    revoked_at: expectNullableString(obj, "revoked_at", context),
    created_at: expectString(obj, "created_at", context),
    updated_at: expectString(obj, "updated_at", context),
  };
}

export function parseFolderSharesResponse(value: unknown): FolderShareDto[] {
  const obj = asRecord(value, "folder_shares");
  if (!Array.isArray(obj.shares)) {
    throw new ApiContractError("folder_shares: expected shares array");
  }
  return obj.shares.map((entry, idx) => parseFolderShareDto(entry, `folder_shares[${idx}]`));
}

export function parseFilesSnapshotDto(
  value: unknown,
  context = "files_snapshot",
): FilesSnapshotDto {
  const obj = asRecord(value, context);
  if (!Array.isArray(obj.folders) || !Array.isArray(obj.files) || !Array.isArray(obj.shares)) {
    throw new ApiContractError(`${context}: expected folders, files and shares arrays`);
  }
  const archivedRaw = obj.archived_files;
  let archived_files: FileAssetDto[] = [];
  if (archivedRaw !== undefined) {
    if (!Array.isArray(archivedRaw)) {
      throw new ApiContractError(`${context}: invalid archived_files array`);
    }
    archived_files = archivedRaw.map((entry, idx) =>
      parseFileAssetDto(entry, `${context}.archived_files[${idx}]`),
    );
  }
  const trashedRaw = obj.trashed_files;
  let trashed_files: FileAssetDto[] = [];
  if (trashedRaw !== undefined) {
    if (!Array.isArray(trashedRaw)) {
      throw new ApiContractError(`${context}: invalid trashed_files array`);
    }
    trashed_files = trashedRaw.map((entry, idx) =>
      parseFileAssetDto(entry, `${context}.trashed_files[${idx}]`),
    );
  }
  return {
    folders: obj.folders.map((entry, idx) =>
      parseFileFolderDto(entry, `${context}.folders[${idx}]`),
    ),
    files: obj.files.map((entry, idx) => parseFileAssetDto(entry, `${context}.files[${idx}]`)),
    archived_files,
    trashed_files,
    shares: obj.shares.map((entry, idx) => parseFolderShareDto(entry, `${context}.shares[${idx}]`)),
    total_bytes: expectSafeInteger(obj, "total_bytes", context),
  };
}

export function parseDeleteFileFolderOutcomeDto(
  value: unknown,
  context = "delete_file_folder",
): DeleteFileFolderOutcomeDto {
  const obj = asRecord(value, context);
  return {
    deleted_folder_ids: expectStringArray(obj, "deleted_folder_ids", context),
    trashed_file_ids: expectStringArray(obj, "trashed_file_ids", context),
  };
}

export function parsePublicSharedFileDto(
  value: unknown,
  context = "public_shared_file",
): PublicSharedFileDto {
  const obj = asRecord(value, context);
  return {
    id: expectString(obj, "id", context),
    folder_id: expectNullableString(obj, "folder_id", context),
    name: expectString(obj, "name", context),
    mime_type: expectString(obj, "mime_type", context),
    kind: expectFileKind(obj, "kind", context),
    size_bytes: expectSafeInteger(obj, "size_bytes", context),
    created_at: expectString(obj, "created_at", context),
    updated_at: expectString(obj, "updated_at", context),
  };
}

export function parsePublicShareResponseDto(
  value: unknown,
  context = "public_share",
): PublicShareResponseDto {
  const obj = asRecord(value, context);
  if (obj.status === "password_required") {
    return {
      status: "password_required",
      folder_name: expectString(obj, "folder_name", context),
      expires_at: expectNullableString(obj, "expires_at", context),
    };
  }
  if (obj.status === "unlocked") {
    if (!Array.isArray(obj.folders) || !Array.isArray(obj.files)) {
      throw new ApiContractError(`${context}: expected folders and files arrays`);
    }
    const grantToken =
      obj.grant_token === undefined ? undefined : expectString(obj, "grant_token", context);
    return {
      status: "unlocked",
      root_folder: parseFileFolderDto(obj.root_folder, `${context}.root_folder`),
      folders: obj.folders.map((entry, idx) =>
        parseFileFolderDto(entry, `${context}.folders[${idx}]`),
      ),
      files: obj.files.map((entry, idx) =>
        parsePublicSharedFileDto(entry, `${context}.files[${idx}]`),
      ),
      expires_at: expectNullableString(obj, "expires_at", context),
      ...(grantToken !== undefined ? { grant_token: grantToken } : {}),
    };
  }
  throw new ApiContractError(`${context}: unknown share status`);
}

function parseTextErrorCode(value: unknown): TextErrorCode | null {
  if (typeof value !== "object" || value === null) return null;
  const obj = value as Record<string, unknown>;
  if (obj.code === "empty") return { code: "empty" };
  if (obj.code === "control_characters") return { code: "control_characters" };
  if (obj.code === "too_long" && typeof obj.max === "number" && Number.isSafeInteger(obj.max)) {
    return { code: "too_long", max: obj.max };
  }
  return null;
}

function parseFieldValidationError(value: unknown): FieldValidationError | null {
  if (typeof value !== "object" || value === null) return null;
  const obj = value as Record<string, unknown>;
  if (typeof obj.field !== "string") return null;
  const error = parseTextErrorCode(obj.error);
  if (!error) return null;
  return { field: obj.field, error };
}

export function parseApiErrorPayload(value: unknown): ApiErrorPayload | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const obj = value as Record<string, unknown>;
  switch (obj.kind) {
    case "validation": {
      if (!Array.isArray(obj.errors)) return null;
      const errors: FieldValidationError[] = [];
      for (const entry of obj.errors) {
        const parsed = parseFieldValidationError(entry);
        if (!parsed) return null;
        errors.push(parsed);
      }
      return { kind: "validation", errors };
    }
    case "auth_validation":
      return typeof obj.message === "string"
        ? { kind: "auth_validation", message: obj.message, error: obj.error }
        : null;
    case "folder_cycle":
    case "folder_deleted":
    case "note_trashed":
    case "note_not_trashed":
    case "note_archived":
    case "note_not_archived":
    case "file_archived":
    case "file_not_archived":
    case "file_trashed":
    case "file_not_trashed":
    case "project_archived":
    case "project_not_archived":
    case "project_trashed":
    case "project_not_trashed":
    case "last_board_column":
    case "column_not_empty":
    case "cannot_move_column_tasks_to_self":
    case "revision_overflow":
      return { kind: obj.kind };
    case "unauthorized":
    case "forbidden":
    case "malformed_input":
    case "storage":
      return typeof obj.message === "string" ? { kind: obj.kind, message: obj.message } : null;
    case "not_found":
      return typeof obj.entity === "string" ? { kind: "not_found", entity: obj.entity } : null;
    case "conflict":
      return typeof obj.field === "string" && typeof obj.message === "string"
        ? { kind: "conflict", field: obj.field, message: obj.message }
        : null;
    case "invalid_reference":
      return typeof obj.field === "string" ? { kind: "invalid_reference", field: obj.field } : null;
    case "invalid_input":
      return typeof obj.field === "string" && typeof obj.message === "string"
        ? { kind: "invalid_input", field: obj.field, message: obj.message }
        : null;
    case "rate_limited":
      return typeof obj.message === "string" && typeof obj.retry_after_secs === "number"
        ? { kind: "rate_limited", message: obj.message, retry_after_secs: obj.retry_after_secs }
        : null;
    case "quota_exceeded":
      return typeof obj.message === "string" &&
        typeof obj.used_bytes === "number" &&
        typeof obj.max_bytes === "number"
        ? {
            kind: "quota_exceeded",
            message: obj.message,
            used_bytes: obj.used_bytes,
            max_bytes: obj.max_bytes,
          }
        : null;
    default:
      return null;
  }
}

function expectProjectStatus(
  obj: Record<string, unknown>,
  field: string,
  context: string,
): ProjectStatusDto {
  const value = obj[field];
  if (value === "active" || value === "planned" || value === "paused" || value === "completed") {
    return value;
  }
  throw new ApiContractError(`${context}: invalid project status "${String(value)}"`);
}

function expectPriority(obj: Record<string, unknown>, field: string, context: string): PriorityDto {
  const value = obj[field];
  if (value === "urgent" || value === "high" || value === "medium" || value === "low") {
    return value;
  }
  throw new ApiContractError(`${context}: invalid priority "${String(value)}"`);
}

function expectStatusCategory(
  obj: Record<string, unknown>,
  field: string,
  context: string,
): StatusCategoryDto {
  const value = obj[field];
  if (value === "todo" || value === "in_progress" || value === "done") {
    return value;
  }
  throw new ApiContractError(`${context}: invalid status category "${String(value)}"`);
}

export function parseProjectDto(value: unknown, context = "project"): ProjectDto {
  const obj = asRecord(value, context);
  const nextTaskSeq = expectSafeInteger(obj, "next_task_seq", context);
  if (nextTaskSeq < 1) {
    throw new ApiContractError(`${context}: "next_task_seq" must be >= 1`);
  }
  return {
    id: expectString(obj, "id", context),
    workspace_id: expectString(obj, "workspace_id", context),
    key: expectString(obj, "key", context),
    name: expectString(obj, "name", context),
    summary: expectString(obj, "summary", context),
    description_md: expectString(obj, "description_md", context),
    status: expectProjectStatus(obj, "status", context),
    priority: expectPriority(obj, "priority", context),
    target_date: expectNullableString(obj, "target_date", context),
    favorite: expectBoolean(obj, "favorite", context),
    tags: expectStringArray(obj, "tags", context),
    next_task_seq: nextTaskSeq,
    archived_at: expectNullableString(obj, "archived_at", context),
    deleted_at: expectNullableString(obj, "deleted_at", context),
    created_at: expectString(obj, "created_at", context),
    updated_at: expectString(obj, "updated_at", context),
    revision: expectPositiveRevision(obj, "revision", context),
  };
}

export function parseBoardColumnDto(value: unknown, context = "board_column"): BoardColumnDto {
  const obj = asRecord(value, context);
  return {
    id: expectString(obj, "id", context),
    project_id: expectString(obj, "project_id", context),
    name: expectString(obj, "name", context),
    category: expectStatusCategory(obj, "category", context),
    rank: expectSafeInteger(obj, "rank", context),
    created_at: expectString(obj, "created_at", context),
    updated_at: expectString(obj, "updated_at", context),
    revision: expectPositiveRevision(obj, "revision", context),
  };
}

export function parseTaskSubtaskDto(value: unknown, context = "subtask"): TaskSubtaskDto {
  const obj = asRecord(value, context);
  return {
    id: expectString(obj, "id", context),
    task_id: expectString(obj, "task_id", context),
    title: expectString(obj, "title", context),
    done: expectBoolean(obj, "done", context),
    rank: expectSafeInteger(obj, "rank", context),
    created_at: expectString(obj, "created_at", context),
    updated_at: expectString(obj, "updated_at", context),
    revision: expectPositiveRevision(obj, "revision", context),
  };
}

export function parseTaskDto(value: unknown, context = "task"): TaskDto {
  const obj = asRecord(value, context);
  const rawSubtasks = obj.subtasks;
  if (!Array.isArray(rawSubtasks)) {
    throw new ApiContractError(`${context}: expected "subtasks" array`);
  }
  return {
    id: expectString(obj, "id", context),
    workspace_id: expectString(obj, "workspace_id", context),
    project_id: expectString(obj, "project_id", context),
    column_id: expectString(obj, "column_id", context),
    identifier: expectString(obj, "identifier", context),
    title: expectString(obj, "title", context),
    description_md: expectString(obj, "description_md", context),
    priority: expectPriority(obj, "priority", context),
    due_date: expectNullableString(obj, "due_date", context),
    rank: expectSafeInteger(obj, "rank", context),
    tags: expectStringArray(obj, "tags", context),
    subtasks: rawSubtasks.map((entry, idx) =>
      parseTaskSubtaskDto(entry, `${context}.subtasks[${idx}]`),
    ),
    created_at: expectString(obj, "created_at", context),
    updated_at: expectString(obj, "updated_at", context),
    revision: expectPositiveRevision(obj, "revision", context),
  };
}

export function parseProjectMilestoneDto(
  value: unknown,
  context = "milestone",
): ProjectMilestoneDto {
  const obj = asRecord(value, context);
  return {
    id: expectString(obj, "id", context),
    project_id: expectString(obj, "project_id", context),
    title: expectString(obj, "title", context),
    due_date: expectNullableString(obj, "due_date", context),
    done: expectBoolean(obj, "done", context),
    rank: expectSafeInteger(obj, "rank", context),
    created_at: expectString(obj, "created_at", context),
    updated_at: expectString(obj, "updated_at", context),
    revision: expectPositiveRevision(obj, "revision", context),
  };
}

export function parseProjectDetailsDto(
  value: unknown,
  context = "project_details",
): ProjectDetailsDto {
  const obj = asRecord(value, context);
  if (!Array.isArray(obj.columns) || !Array.isArray(obj.tasks) || !Array.isArray(obj.milestones)) {
    throw new ApiContractError(`${context}: expected columns, tasks and milestones arrays`);
  }
  return {
    project: parseProjectDto(obj.project, `${context}.project`),
    columns: obj.columns.map((entry, idx) =>
      parseBoardColumnDto(entry, `${context}.columns[${idx}]`),
    ),
    tasks: obj.tasks.map((entry, idx) => parseTaskDto(entry, `${context}.tasks[${idx}]`)),
    milestones: obj.milestones.map((entry, idx) =>
      parseProjectMilestoneDto(entry, `${context}.milestones[${idx}]`),
    ),
    linked_note_ids: expectStringArray(obj, "linked_note_ids", context),
    linked_file_ids: expectStringArray(obj, "linked_file_ids", context),
  };
}

export function parseProjectsSnapshotDto(
  value: unknown,
  context = "projects_snapshot",
): ProjectsSnapshotDto {
  const obj = asRecord(value, context);
  if (!Array.isArray(obj.projects) || !Array.isArray(obj.trashed_projects)) {
    throw new ApiContractError(`${context}: expected projects and trashed_projects arrays`);
  }
  return {
    projects: obj.projects.map((entry, idx) =>
      parseProjectDetailsDto(entry, `${context}.projects[${idx}]`),
    ),
    trashed_projects: obj.trashed_projects.map((entry, idx) =>
      parseProjectDto(entry, `${context}.trashed_projects[${idx}]`),
    ),
  };
}

export function parseProjectsListResponse(
  value: unknown,
  context = "projects_list",
): ProjectDetailsDto[] {
  const obj = asRecord(value, context);
  if (!Array.isArray(obj.projects)) {
    throw new ApiContractError(`${context}: expected "projects" array`);
  }
  return obj.projects.map((entry, idx) =>
    parseProjectDetailsDto(entry, `${context}.projects[${idx}]`),
  );
}

export function parseReorderColumnsResponse(
  value: unknown,
  context = "reorder_columns",
): BoardColumnDto[] {
  const obj = asRecord(value, context);
  if (!Array.isArray(obj.columns)) {
    throw new ApiContractError(`${context}: expected "columns" array`);
  }
  return obj.columns.map((entry, idx) => parseBoardColumnDto(entry, `${context}.columns[${idx}]`));
}

export function parseApiKeyInfoDto(value: unknown, context = "api_key"): ApiKeyInfoDto {
  const obj = asRecord(value, context);
  const rawScope = obj.scope;
  if (rawScope !== "read" && rawScope !== "read_write") {
    throw new ApiContractError(`${context}: invalid "scope"`);
  }
  const scope: ApiKeyScope = rawScope;
  return {
    id: expectString(obj, "id", context),
    account_id: expectString(obj, "account_id", context),
    workspace_id: expectString(obj, "workspace_id", context),
    name: expectString(obj, "name", context),
    key_prefix: expectString(obj, "key_prefix", context),
    scope,
    last_used_at: expectOptionalNullableString(obj, "last_used_at", context),
    expires_at: expectOptionalNullableString(obj, "expires_at", context),
    revoked_at: expectOptionalNullableString(obj, "revoked_at", context),
    created_at: expectString(obj, "created_at", context),
  };
}

export function parseApiKeysListResponse(value: unknown): ApiKeyInfoDto[] {
  const obj = asRecord(value, "api_keys_list");
  if (!Array.isArray(obj.api_keys)) {
    throw new ApiContractError("api_keys_list: expected api_keys array");
  }
  return obj.api_keys.map((entry, idx) => parseApiKeyInfoDto(entry, `api_keys[${idx}]`));
}

export function parseCreateApiKeyResponse(value: unknown): CreateApiKeyResponse {
  const obj = asRecord(value, "create_api_key");
  return {
    api_key: parseApiKeyInfoDto(obj.api_key, "create_api_key.api_key"),
    token: expectString(obj, "token", "create_api_key"),
  };
}

export function parseWorkspaceStorageStatsDto(
  value: unknown,
  context = "storage_stats",
): WorkspaceStorageStatsDto {
  const obj = asRecord(value, context);
  return {
    notes_count: expectSafeInteger(obj, "notes_count", context),
    trashed_notes_count: expectSafeInteger(obj, "trashed_notes_count", context),
    folders_count: expectSafeInteger(obj, "folders_count", context),
    projects_count: expectSafeInteger(obj, "projects_count", context),
    trashed_projects_count: expectSafeInteger(obj, "trashed_projects_count", context),
    files_count: expectSafeInteger(obj, "files_count", context),
    trashed_files_count: expectSafeInteger(obj, "trashed_files_count", context),
    files_bytes: expectSafeInteger(obj, "files_bytes", context),
    max_upload_bytes: expectSafeInteger(obj, "max_upload_bytes", context),
    max_files_bytes: expectSafeInteger(obj, "max_files_bytes", context),
  };
}

export function parseImportWorkspaceReportDto(
  value: unknown,
  context = "import_report",
): ImportWorkspaceReportDto {
  const obj = asRecord(value, context);
  const modeRaw = obj.mode;
  if (modeRaw !== "preview" && modeRaw !== "apply") {
    throw new ApiContractError(`${context}: invalid "mode"`);
  }
  const formatRaw = obj.source_format;
  if (formatRaw !== "workspace_export" && formatRaw !== "markdown_bundle") {
    throw new ApiContractError(`${context}: invalid "source_format"`);
  }
  const mode: ImportMode = modeRaw;
  const source_format: ImportSourceFormat = formatRaw;
  return {
    mode,
    source_format,
    folders_imported: expectSafeInteger(obj, "folders_imported", context),
    notes_imported: expectSafeInteger(obj, "notes_imported", context),
    projects_imported: expectSafeInteger(obj, "projects_imported", context),
    files_imported: expectSafeInteger(obj, "files_imported", context),
    skipped_entries: expectSafeInteger(obj, "skipped_entries", context),
    warnings: expectStringArray(obj, "warnings", context),
  };
}

export function parseDeleteColumnOutcomeDto(
  value: unknown,
  context = "delete_column_outcome",
): DeleteColumnOutcomeDto {
  const obj = asRecord(value, context);
  return {
    deleted_column_id: expectString(obj, "deleted_column_id", context),
    moved_to_column_id: expectNullableString(obj, "moved_to_column_id", context),
    moved_task_ids: expectStringArray(obj, "moved_task_ids", context),
  };
}

export function parseMoveTaskOutcomeDto(
  value: unknown,
  context = "move_task_outcome",
): MoveTaskOutcomeDto {
  const obj = asRecord(value, context);
  const rawRebalanced = obj.rebalanced_tasks;
  let rebalanced_tasks: TaskDto[] | null = null;
  if (rawRebalanced !== null) {
    if (!Array.isArray(rawRebalanced)) {
      throw new ApiContractError(`${context}: invalid "rebalanced_tasks"`);
    }
    rebalanced_tasks = rawRebalanced.map((entry, idx) =>
      parseTaskDto(entry, `${context}.rebalanced_tasks[${idx}]`),
    );
  }
  return {
    task: parseTaskDto(obj.task, `${context}.task`),
    rebalanced_tasks,
  };
}
