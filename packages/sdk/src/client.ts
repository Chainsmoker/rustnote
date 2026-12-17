import {
  parseAdminAccountsResponse,
  parseApiErrorPayload,
  parseApiKeysListResponse,
  parseAuthSessionResponse,
  parseBoardColumnDto,
  parseCreateApiKeyResponse,
  parseCreatedAccountResponse,
  parseDeleteColumnOutcomeDto,
  parseDeleteFileFolderOutcomeDto,
  parseDeleteFolderOutcomeDto,
  parseFileAssetDto,
  parseFileAttachedNoteDto,
  parseFileFolderDto,
  parseFilesSnapshotDto,
  parseFolderDto,
  parseFolderShareDto,
  parseFolderSharesResponse,
  parseHealthResponse,
  parseImportWorkspaceReportDto,
  parseMeResponse,
  parseMoveTaskOutcomeDto,
  parseNoteDto,
  parseChangePasswordResponse,
  parseSessionListResponse,
  parseFolderListDto,
  parseNoteListDto,
  parseNoteSearchResultsDto,
  parseNotesSnapshotDto,
  parseProjectDetailsDto,
  parseProjectDto,
  parseProjectMilestoneDto,
  parseProjectsListResponse,
  parseProjectsSnapshotDto,
  parsePublicShareResponseDto,
  parseReorderColumnsResponse,
  parseTaskDto,
  parseTaskSubtaskDto,
  parseWorkspaceStorageStatsDto,
} from "./contract";
import { ApiContractError, WorkspaceApiError, type WorkspaceApiClient } from "./types";

export interface ApiClientOptions {
  /** Base origin of the `/api/v1` backend (e.g. `http://127.0.0.1:8787` or `""` for same-origin). */
  baseUrl: string;
  /** Supplies the current bearer session token, if authenticated (native apps, scripts). */
  getToken: () => string | null;
  /**
   * Browser mode: the session lives in an `HttpOnly` cookie that scripts cannot read.
   * Requests are sent with credentials and state-changing ones carry `getCsrfToken()`.
   */
  useCookies?: boolean;
  /** Supplies the CSRF token returned by login / `me` in cookie mode. */
  getCsrfToken?: () => string | null;
  /** Optional custom `fetch` implementation for tests or alternative runtimes. */
  fetch?: typeof globalThis.fetch;
}

function normalizeBaseUrl(baseUrl: string): string {
  return baseUrl.replace(/\/+$/, "");
}

function encodeSegment(value: string): string {
  return encodeURIComponent(value);
}

/**
 * Shared TypeScript REST SDK over `/api/v1`.
 *
 * Used identically by web (`apps/web`), desktop (Tauri 2) and future mobile
 * clients. Never accesses Cloudflare D1 or R2 directly.
 */
export function createApiClient(options: ApiClientOptions): WorkspaceApiClient {
  const baseUrl = normalizeBaseUrl(options.baseUrl);
  const fetchFn = options.fetch ?? globalThis.fetch.bind(globalThis);

  async function parseErrorResponse(response: Response): Promise<WorkspaceApiError> {
    let parsed: unknown = null;
    const text = await response.text().catch(() => "");
    if (text.length > 0) {
      try {
        parsed = JSON.parse(text);
      } catch {
        // Non-JSON error response falls through to generic storage error.
      }
    }
    const payload = parseApiErrorPayload(parsed) ?? {
      kind: "storage" as const,
      message: `Request failed with status ${response.status}`,
    };
    return new WorkspaceApiError(response.status, payload);
  }

  const credentials: { credentials?: RequestCredentials } = options.useCookies
    ? { credentials: "include" }
    : {};

  /** Adds the bearer token, or the CSRF token for state-changing cookie requests. */
  function applyAuth(headers: Record<string, string>, method: string): void {
    const token = options.getToken();
    if (token) {
      headers.Authorization = `Bearer ${token}`;
      return;
    }
    const csrf = options.useCookies ? options.getCsrfToken?.() : null;
    if (csrf && method !== "GET" && method !== "HEAD") {
      headers["X-CSRF-Token"] = csrf;
    }
  }

  async function requestJson(
    method: "GET" | "POST" | "PATCH" | "DELETE",
    path: string,
    body?: unknown,
    requireAuth = true,
    extraHeaders?: Record<string, string>,
  ): Promise<unknown> {
    const headers: Record<string, string> = {
      Accept: "application/json",
      ...extraHeaders,
    };
    if (body !== undefined) {
      headers["Content-Type"] = "application/json";
    }
    if (requireAuth) {
      applyAuth(headers, method);
    }

    const response = await fetchFn(`${baseUrl}${path}`, {
      method,
      headers,
      ...credentials,
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });

    if (response.status === 204) {
      return undefined;
    }

    if (!response.ok) {
      throw await parseErrorResponse(response);
    }

    const text = await response.text();
    if (text.length === 0) {
      return null;
    }
    try {
      return JSON.parse(text);
    } catch {
      throw new ApiContractError(`${method} ${path}: server returned non-JSON payload`);
    }
  }

  async function requestBlob(
    path: string,
    requireAuth: boolean,
    extraHeaders?: Record<string, string>,
  ): Promise<Blob> {
    const headers: Record<string, string> = { ...extraHeaders };
    if (requireAuth) {
      applyAuth(headers, "GET");
    }
    const response = await fetchFn(`${baseUrl}${path}`, {
      method: "GET",
      headers,
      ...credentials,
    });
    if (!response.ok) {
      throw await parseErrorResponse(response);
    }
    return response.blob();
  }

  return {
    async health() {
      return parseHealthResponse(await requestJson("GET", "/api/v1/health", undefined, false));
    },

    async bootstrapAdmin(input) {
      return parseAuthSessionResponse(
        await requestJson("POST", "/api/v1/auth/bootstrap", input, false),
      );
    },

    async login(input) {
      return parseAuthSessionResponse(
        await requestJson("POST", "/api/v1/auth/login", input, false),
      );
    },

    async logout() {
      await requestJson("POST", "/api/v1/auth/logout");
    },

    async me() {
      return parseMeResponse(await requestJson("GET", "/api/v1/auth/me"));
    },

    async changePassword(input) {
      return parseChangePasswordResponse(await requestJson("POST", "/api/v1/auth/password", input));
    },

    async listSessions() {
      return parseSessionListResponse(await requestJson("GET", "/api/v1/auth/sessions"));
    },

    async revokeSession(sessionId) {
      await requestJson("DELETE", `/api/v1/auth/sessions/${encodeSegment(sessionId)}`);
    },

    async listAccounts() {
      return parseAdminAccountsResponse(await requestJson("GET", "/api/v1/admin/accounts"));
    },

    async createAccount(input) {
      return parseCreatedAccountResponse(
        await requestJson("POST", "/api/v1/admin/accounts", input),
      );
    },

    async listApiKeys(workspaceId) {
      return parseApiKeysListResponse(
        await requestJson("GET", `/api/v1/workspaces/${encodeSegment(workspaceId)}/api-keys`),
      );
    },

    async createApiKey(workspaceId, input) {
      return parseCreateApiKeyResponse(
        await requestJson(
          "POST",
          `/api/v1/workspaces/${encodeSegment(workspaceId)}/api-keys`,
          input,
        ),
      );
    },

    async revokeApiKey(workspaceId, keyId) {
      await requestJson(
        "DELETE",
        `/api/v1/workspaces/${encodeSegment(workspaceId)}/api-keys/${encodeSegment(keyId)}`,
      );
    },

    async getStorageStats(workspaceId) {
      return parseWorkspaceStorageStatsDto(
        await requestJson("GET", `/api/v1/workspaces/${encodeSegment(workspaceId)}/storage/stats`),
      );
    },

    async exportWorkspace(workspaceId) {
      return requestBlob(`/api/v1/workspaces/${encodeSegment(workspaceId)}/export`, true);
    },

    async importWorkspace(workspaceId, archive, mode = "apply") {
      const form = new FormData();
      form.append("file", archive, archive.name);
      const headers: Record<string, string> = { Accept: "application/json" };
      applyAuth(headers, "POST");
      const response = await fetchFn(
        `${baseUrl}/api/v1/workspaces/${encodeSegment(workspaceId)}/import?mode=${encodeURIComponent(mode)}`,
        {
          method: "POST",
          headers,
          ...credentials,
          body: form,
        },
      );
      if (!response.ok) {
        throw await parseErrorResponse(response);
      }
      const text = await response.text();
      let parsed: unknown;
      try {
        parsed = JSON.parse(text);
      } catch {
        throw new ApiContractError("POST import: server returned non-JSON payload");
      }
      return parseImportWorkspaceReportDto(parsed);
    },

    async getNotesSnapshot(workspaceId) {
      return parseNotesSnapshotDto(
        await requestJson("GET", `/api/v1/workspaces/${encodeSegment(workspaceId)}/notes/snapshot`),
      );
    },

    async listNotes(workspaceId, options = {}) {
      const params = new URLSearchParams();
      if (options.folderId) params.set("folder_id", options.folderId);
      if (options.projectId) params.set("project_id", options.projectId);
      if (options.favoritesOnly) params.set("favorites_only", "true");
      if (options.includeArchived) params.set("include_archived", "true");
      if (options.limit !== undefined) params.set("limit", String(options.limit));
      const suffix = params.size > 0 ? `?${params.toString()}` : "";
      return parseNoteListDto(
        await requestJson("GET", `/api/v1/workspaces/${encodeSegment(workspaceId)}/notes${suffix}`),
      );
    },

    async listFolders(workspaceId) {
      return parseFolderListDto(
        await requestJson("GET", `/api/v1/workspaces/${encodeSegment(workspaceId)}/folders`),
      );
    },

    async searchNotes(workspaceId, query, options = {}) {
      const params = new URLSearchParams({ q: query });
      if (options.limit !== undefined) params.set("limit", String(options.limit));
      if (options.includeArchived) params.set("include_archived", "true");
      return parseNoteSearchResultsDto(
        await requestJson(
          "GET",
          `/api/v1/workspaces/${encodeSegment(workspaceId)}/notes/search?${params.toString()}`,
        ),
      );
    },

    async createFolder(workspaceId, draft) {
      return parseFolderDto(
        await requestJson(
          "POST",
          `/api/v1/workspaces/${encodeSegment(workspaceId)}/folders`,
          draft,
        ),
      );
    },

    async renameFolder(workspaceId, folderId, name) {
      return parseFolderDto(
        await requestJson(
          "PATCH",
          `/api/v1/workspaces/${encodeSegment(workspaceId)}/folders/${encodeSegment(folderId)}`,
          { name },
        ),
      );
    },

    async moveFolder(workspaceId, folderId, parentId) {
      return parseFolderDto(
        await requestJson(
          "PATCH",
          `/api/v1/workspaces/${encodeSegment(workspaceId)}/folders/${encodeSegment(folderId)}`,
          { parent_id: parentId },
        ),
      );
    },

    async deleteFolder(workspaceId, folderId) {
      return parseDeleteFolderOutcomeDto(
        await requestJson(
          "DELETE",
          `/api/v1/workspaces/${encodeSegment(workspaceId)}/folders/${encodeSegment(folderId)}`,
        ),
      );
    },

    async createNote(workspaceId, draft) {
      return parseNoteDto(
        await requestJson("POST", `/api/v1/workspaces/${encodeSegment(workspaceId)}/notes`, draft),
      );
    },

    async getNote(workspaceId, noteId) {
      return parseNoteDto(
        await requestJson(
          "GET",
          `/api/v1/workspaces/${encodeSegment(workspaceId)}/notes/${encodeSegment(noteId)}`,
        ),
      );
    },

    async updateNote(workspaceId, noteId, patch) {
      return parseNoteDto(
        await requestJson(
          "PATCH",
          `/api/v1/workspaces/${encodeSegment(workspaceId)}/notes/${encodeSegment(noteId)}`,
          patch,
        ),
      );
    },

    async archiveNote(workspaceId, noteId) {
      return parseNoteDto(
        await requestJson(
          "POST",
          `/api/v1/workspaces/${encodeSegment(workspaceId)}/notes/${encodeSegment(noteId)}/archive`,
        ),
      );
    },

    async unarchiveNote(workspaceId, noteId) {
      return parseNoteDto(
        await requestJson(
          "POST",
          `/api/v1/workspaces/${encodeSegment(workspaceId)}/notes/${encodeSegment(noteId)}/unarchive`,
        ),
      );
    },

    async trashNote(workspaceId, noteId) {
      return parseNoteDto(
        await requestJson(
          "POST",
          `/api/v1/workspaces/${encodeSegment(workspaceId)}/notes/${encodeSegment(noteId)}/trash`,
        ),
      );
    },

    async restoreNote(workspaceId, noteId) {
      return parseNoteDto(
        await requestJson(
          "POST",
          `/api/v1/workspaces/${encodeSegment(workspaceId)}/notes/${encodeSegment(noteId)}/restore`,
        ),
      );
    },

    async permanentlyDeleteNote(workspaceId, noteId) {
      await requestJson(
        "DELETE",
        `/api/v1/workspaces/${encodeSegment(workspaceId)}/notes/${encodeSegment(noteId)}`,
      );
    },

    async emptyTrash(workspaceId) {
      const data = await requestJson(
        "DELETE",
        `/api/v1/workspaces/${encodeSegment(workspaceId)}/notes/trash`,
      );
      if (
        typeof data !== "object" ||
        data === null ||
        typeof (data as { deleted?: unknown }).deleted !== "number"
      ) {
        throw new ApiContractError("empty_trash: expected { deleted: number }");
      }
      return (data as { deleted: number }).deleted;
    },

    async getFilesSnapshot(workspaceId) {
      return parseFilesSnapshotDto(
        await requestJson("GET", `/api/v1/workspaces/${encodeSegment(workspaceId)}/files/snapshot`),
      );
    },

    async createFileFolder(workspaceId, draft) {
      return parseFileFolderDto(
        await requestJson(
          "POST",
          `/api/v1/workspaces/${encodeSegment(workspaceId)}/file-folders`,
          draft,
        ),
      );
    },

    async renameFileFolder(workspaceId, folderId, name) {
      return parseFileFolderDto(
        await requestJson(
          "PATCH",
          `/api/v1/workspaces/${encodeSegment(workspaceId)}/file-folders/${encodeSegment(folderId)}`,
          { name },
        ),
      );
    },

    async moveFileFolder(workspaceId, folderId, parentId) {
      return parseFileFolderDto(
        await requestJson(
          "PATCH",
          `/api/v1/workspaces/${encodeSegment(workspaceId)}/file-folders/${encodeSegment(folderId)}`,
          { parent_id: parentId },
        ),
      );
    },

    async deleteFileFolder(workspaceId, folderId) {
      return parseDeleteFileFolderOutcomeDto(
        await requestJson(
          "DELETE",
          `/api/v1/workspaces/${encodeSegment(workspaceId)}/file-folders/${encodeSegment(folderId)}`,
        ),
      );
    },

    async uploadFile(workspaceId, file, folderId) {
      const form = new FormData();
      form.append("file", file, file.name);
      if (folderId) {
        form.append("folder_id", folderId);
      }
      const headers: Record<string, string> = { Accept: "application/json" };
      applyAuth(headers, "POST");
      const response = await fetchFn(
        `${baseUrl}/api/v1/workspaces/${encodeSegment(workspaceId)}/files`,
        {
          method: "POST",
          headers,
          ...credentials,
          body: form,
        },
      );
      if (!response.ok) {
        throw await parseErrorResponse(response);
      }
      const text = await response.text();
      let parsed: unknown;
      try {
        parsed = JSON.parse(text);
      } catch {
        throw new ApiContractError("POST files: server returned non-JSON payload");
      }
      return parseFileAssetDto(parsed);
    },

    async updateFile(workspaceId, fileId, patch) {
      return parseFileAssetDto(
        await requestJson(
          "PATCH",
          `/api/v1/workspaces/${encodeSegment(workspaceId)}/files/${encodeSegment(fileId)}`,
          patch,
        ),
      );
    },

    async archiveFile(workspaceId, fileId) {
      return parseFileAssetDto(
        await requestJson(
          "POST",
          `/api/v1/workspaces/${encodeSegment(workspaceId)}/files/${encodeSegment(fileId)}/archive`,
        ),
      );
    },

    async unarchiveFile(workspaceId, fileId) {
      return parseFileAssetDto(
        await requestJson(
          "POST",
          `/api/v1/workspaces/${encodeSegment(workspaceId)}/files/${encodeSegment(fileId)}/unarchive`,
        ),
      );
    },

    async trashFile(workspaceId, fileId) {
      return parseFileAssetDto(
        await requestJson(
          "POST",
          `/api/v1/workspaces/${encodeSegment(workspaceId)}/files/${encodeSegment(fileId)}/trash`,
        ),
      );
    },

    async restoreFile(workspaceId, fileId) {
      return parseFileAssetDto(
        await requestJson(
          "POST",
          `/api/v1/workspaces/${encodeSegment(workspaceId)}/files/${encodeSegment(fileId)}/restore`,
        ),
      );
    },

    async deleteFile(workspaceId, fileId) {
      await requestJson(
        "DELETE",
        `/api/v1/workspaces/${encodeSegment(workspaceId)}/files/${encodeSegment(fileId)}`,
      );
    },

    async emptyFileTrash(workspaceId) {
      const data = await requestJson(
        "DELETE",
        `/api/v1/workspaces/${encodeSegment(workspaceId)}/files/trash`,
      );
      if (
        typeof data !== "object" ||
        data === null ||
        typeof (data as { deleted?: unknown }).deleted !== "number"
      ) {
        throw new ApiContractError("empty_file_trash: expected { deleted: number }");
      }
      return (data as { deleted: number }).deleted;
    },

    async fetchFileContent(workspaceId, fileId, download = false) {
      const suffix = download ? "?download=1" : "";
      return requestBlob(
        `/api/v1/workspaces/${encodeSegment(workspaceId)}/files/${encodeSegment(fileId)}/content${suffix}`,
        true,
      );
    },

    async toggleFileNoteLink(workspaceId, fileId, noteId) {
      const data = await requestJson(
        "POST",
        `/api/v1/workspaces/${encodeSegment(workspaceId)}/files/${encodeSegment(fileId)}/notes/link`,
        { note_id: noteId },
      );
      if (
        typeof data !== "object" ||
        data === null ||
        !Array.isArray((data as { linked_note_ids?: unknown }).linked_note_ids)
      ) {
        throw new ApiContractError("toggle_file_note_link: expected { linked_note_ids }");
      }
      return (data as { linked_note_ids: string[] }).linked_note_ids;
    },

    async addFileAttachedNote(workspaceId, fileId, draft) {
      return parseFileAttachedNoteDto(
        await requestJson(
          "POST",
          `/api/v1/workspaces/${encodeSegment(workspaceId)}/files/${encodeSegment(fileId)}/notes`,
          draft,
        ),
      );
    },

    async deleteFileAttachedNote(workspaceId, fileId, noteId) {
      await requestJson(
        "DELETE",
        `/api/v1/workspaces/${encodeSegment(workspaceId)}/files/${encodeSegment(fileId)}/notes/${encodeSegment(noteId)}`,
      );
    },

    async listFolderShares(workspaceId, folderId) {
      return parseFolderSharesResponse(
        await requestJson(
          "GET",
          `/api/v1/workspaces/${encodeSegment(workspaceId)}/file-folders/${encodeSegment(folderId)}/shares`,
        ),
      );
    },

    async createFolderShare(workspaceId, folderId, input) {
      return parseFolderShareDto(
        await requestJson(
          "POST",
          `/api/v1/workspaces/${encodeSegment(workspaceId)}/file-folders/${encodeSegment(folderId)}/shares`,
          input,
        ),
      );
    },

    async updateFolderShare(workspaceId, shareId, input) {
      return parseFolderShareDto(
        await requestJson(
          "PATCH",
          `/api/v1/workspaces/${encodeSegment(workspaceId)}/file-shares/${encodeSegment(shareId)}`,
          input,
        ),
      );
    },

    async revokeFolderShare(workspaceId, shareId) {
      await requestJson(
        "DELETE",
        `/api/v1/workspaces/${encodeSegment(workspaceId)}/file-shares/${encodeSegment(shareId)}`,
      );
    },

    async getPublicShare(token, grantToken) {
      const headers = grantToken ? { "X-Share-Grant": grantToken } : undefined;
      return parsePublicShareResponseDto(
        await requestJson(
          "GET",
          `/api/v1/shares/${encodeSegment(token)}`,
          undefined,
          false,
          headers,
        ),
      );
    },

    async unlockPublicShare(token, password) {
      return parsePublicShareResponseDto(
        await requestJson(
          "POST",
          `/api/v1/shares/${encodeSegment(token)}/unlock`,
          { password },
          false,
        ),
      );
    },

    async fetchSharedFileContent(token, fileId, grantToken, download = false) {
      const suffix = download ? "?download=1" : "";
      const headers = grantToken ? { "X-Share-Grant": grantToken } : undefined;
      return requestBlob(
        `/api/v1/shares/${encodeSegment(token)}/files/${encodeSegment(fileId)}/content${suffix}`,
        false,
        headers,
      );
    },

    async getProjectsSnapshot(workspaceId) {
      return parseProjectsSnapshotDto(
        await requestJson(
          "GET",
          `/api/v1/workspaces/${encodeSegment(workspaceId)}/projects/snapshot`,
        ),
      );
    },

    async listProjects(workspaceId, filter) {
      const params = new URLSearchParams();
      if (filter?.status) params.set("status", filter.status);
      if (filter?.include_archived) params.set("include_archived", "1");
      if (filter?.q) params.set("q", filter.q);
      const qs = params.toString();
      const suffix = qs.length > 0 ? `?${qs}` : "";
      return parseProjectsListResponse(
        await requestJson(
          "GET",
          `/api/v1/workspaces/${encodeSegment(workspaceId)}/projects${suffix}`,
        ),
      );
    },

    async createProject(workspaceId, draft) {
      return parseProjectDetailsDto(
        await requestJson(
          "POST",
          `/api/v1/workspaces/${encodeSegment(workspaceId)}/projects`,
          draft,
        ),
      );
    },

    async getProject(workspaceId, projectId) {
      return parseProjectDetailsDto(
        await requestJson(
          "GET",
          `/api/v1/workspaces/${encodeSegment(workspaceId)}/projects/${encodeSegment(projectId)}`,
        ),
      );
    },

    async updateProject(workspaceId, projectId, patch) {
      return parseProjectDto(
        await requestJson(
          "PATCH",
          `/api/v1/workspaces/${encodeSegment(workspaceId)}/projects/${encodeSegment(projectId)}`,
          patch,
        ),
      );
    },

    async archiveProject(workspaceId, projectId) {
      return parseProjectDto(
        await requestJson(
          "POST",
          `/api/v1/workspaces/${encodeSegment(workspaceId)}/projects/${encodeSegment(projectId)}/archive`,
        ),
      );
    },

    async unarchiveProject(workspaceId, projectId) {
      return parseProjectDto(
        await requestJson(
          "POST",
          `/api/v1/workspaces/${encodeSegment(workspaceId)}/projects/${encodeSegment(projectId)}/unarchive`,
        ),
      );
    },

    async trashProject(workspaceId, projectId) {
      return parseProjectDto(
        await requestJson(
          "POST",
          `/api/v1/workspaces/${encodeSegment(workspaceId)}/projects/${encodeSegment(projectId)}/trash`,
        ),
      );
    },

    async restoreProject(workspaceId, projectId) {
      return parseProjectDetailsDto(
        await requestJson(
          "POST",
          `/api/v1/workspaces/${encodeSegment(workspaceId)}/projects/${encodeSegment(projectId)}/restore`,
        ),
      );
    },

    async permanentlyDeleteProject(workspaceId, projectId) {
      await requestJson(
        "DELETE",
        `/api/v1/workspaces/${encodeSegment(workspaceId)}/projects/${encodeSegment(projectId)}`,
      );
    },

    async emptyProjectTrash(workspaceId) {
      const data = await requestJson(
        "DELETE",
        `/api/v1/workspaces/${encodeSegment(workspaceId)}/projects/trash`,
      );
      if (
        typeof data !== "object" ||
        data === null ||
        typeof (data as { deleted?: unknown }).deleted !== "number"
      ) {
        throw new ApiContractError("empty_project_trash: expected { deleted: number }");
      }
      return (data as { deleted: number }).deleted;
    },

    async createBoardColumn(workspaceId, projectId, draft) {
      return parseBoardColumnDto(
        await requestJson(
          "POST",
          `/api/v1/workspaces/${encodeSegment(workspaceId)}/projects/${encodeSegment(projectId)}/columns`,
          draft,
        ),
      );
    },

    async updateBoardColumn(workspaceId, projectId, columnId, patch) {
      return parseBoardColumnDto(
        await requestJson(
          "PATCH",
          `/api/v1/workspaces/${encodeSegment(workspaceId)}/projects/${encodeSegment(projectId)}/columns/${encodeSegment(columnId)}`,
          patch,
        ),
      );
    },

    async reorderBoardColumns(workspaceId, projectId, columnIds) {
      return parseReorderColumnsResponse(
        await requestJson(
          "POST",
          `/api/v1/workspaces/${encodeSegment(workspaceId)}/projects/${encodeSegment(projectId)}/columns/reorder`,
          { column_ids: columnIds },
        ),
      );
    },

    async deleteBoardColumn(workspaceId, projectId, columnId, moveToColumnId) {
      const suffix = moveToColumnId ? `?move_to_column_id=${encodeSegment(moveToColumnId)}` : "";
      return parseDeleteColumnOutcomeDto(
        await requestJson(
          "DELETE",
          `/api/v1/workspaces/${encodeSegment(workspaceId)}/projects/${encodeSegment(projectId)}/columns/${encodeSegment(columnId)}${suffix}`,
        ),
      );
    },

    async createTask(workspaceId, projectId, draft) {
      return parseTaskDto(
        await requestJson(
          "POST",
          `/api/v1/workspaces/${encodeSegment(workspaceId)}/projects/${encodeSegment(projectId)}/tasks`,
          draft,
        ),
      );
    },

    async getTask(workspaceId, projectId, taskId) {
      return parseTaskDto(
        await requestJson(
          "GET",
          `/api/v1/workspaces/${encodeSegment(workspaceId)}/projects/${encodeSegment(projectId)}/tasks/${encodeSegment(taskId)}`,
        ),
      );
    },

    async updateTask(workspaceId, projectId, taskId, patch) {
      return parseTaskDto(
        await requestJson(
          "PATCH",
          `/api/v1/workspaces/${encodeSegment(workspaceId)}/projects/${encodeSegment(projectId)}/tasks/${encodeSegment(taskId)}`,
          patch,
        ),
      );
    },

    async moveTask(workspaceId, projectId, taskId, input) {
      return parseMoveTaskOutcomeDto(
        await requestJson(
          "POST",
          `/api/v1/workspaces/${encodeSegment(workspaceId)}/projects/${encodeSegment(projectId)}/tasks/${encodeSegment(taskId)}/move`,
          input,
        ),
      );
    },

    async deleteTask(workspaceId, projectId, taskId) {
      await requestJson(
        "DELETE",
        `/api/v1/workspaces/${encodeSegment(workspaceId)}/projects/${encodeSegment(projectId)}/tasks/${encodeSegment(taskId)}`,
      );
    },

    async createSubtask(workspaceId, projectId, taskId, draft) {
      return parseTaskSubtaskDto(
        await requestJson(
          "POST",
          `/api/v1/workspaces/${encodeSegment(workspaceId)}/projects/${encodeSegment(projectId)}/tasks/${encodeSegment(taskId)}/subtasks`,
          draft,
        ),
      );
    },

    async updateSubtask(workspaceId, projectId, taskId, subtaskId, patch) {
      return parseTaskSubtaskDto(
        await requestJson(
          "PATCH",
          `/api/v1/workspaces/${encodeSegment(workspaceId)}/projects/${encodeSegment(projectId)}/tasks/${encodeSegment(taskId)}/subtasks/${encodeSegment(subtaskId)}`,
          patch,
        ),
      );
    },

    async deleteSubtask(workspaceId, projectId, taskId, subtaskId) {
      await requestJson(
        "DELETE",
        `/api/v1/workspaces/${encodeSegment(workspaceId)}/projects/${encodeSegment(projectId)}/tasks/${encodeSegment(taskId)}/subtasks/${encodeSegment(subtaskId)}`,
      );
    },

    async createMilestone(workspaceId, projectId, draft) {
      return parseProjectMilestoneDto(
        await requestJson(
          "POST",
          `/api/v1/workspaces/${encodeSegment(workspaceId)}/projects/${encodeSegment(projectId)}/milestones`,
          draft,
        ),
      );
    },

    async updateMilestone(workspaceId, projectId, milestoneId, patch) {
      return parseProjectMilestoneDto(
        await requestJson(
          "PATCH",
          `/api/v1/workspaces/${encodeSegment(workspaceId)}/projects/${encodeSegment(projectId)}/milestones/${encodeSegment(milestoneId)}`,
          patch,
        ),
      );
    },

    async deleteMilestone(workspaceId, projectId, milestoneId) {
      await requestJson(
        "DELETE",
        `/api/v1/workspaces/${encodeSegment(workspaceId)}/projects/${encodeSegment(projectId)}/milestones/${encodeSegment(milestoneId)}`,
      );
    },

    async toggleProjectNoteLink(workspaceId, projectId, noteId) {
      const data = await requestJson(
        "POST",
        `/api/v1/workspaces/${encodeSegment(workspaceId)}/projects/${encodeSegment(projectId)}/notes/link`,
        { note_id: noteId },
      );
      if (
        typeof data !== "object" ||
        data === null ||
        !Array.isArray((data as { linked_note_ids?: unknown }).linked_note_ids)
      ) {
        throw new ApiContractError("toggle_project_note_link: expected { linked_note_ids }");
      }
      return (data as { linked_note_ids: string[] }).linked_note_ids;
    },

    async toggleProjectFileLink(workspaceId, projectId, fileId) {
      const data = await requestJson(
        "POST",
        `/api/v1/workspaces/${encodeSegment(workspaceId)}/projects/${encodeSegment(projectId)}/files/link`,
        { file_id: fileId },
      );
      if (
        typeof data !== "object" ||
        data === null ||
        !Array.isArray((data as { linked_file_ids?: unknown }).linked_file_ids)
      ) {
        throw new ApiContractError("toggle_project_file_link: expected { linked_file_ids }");
      }
      return (data as { linked_file_ids: string[] }).linked_file_ids;
    },
  };
}
