import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import {
  ApiContractError,
  createApiClient,
  parseAuthSessionResponse,
  parseFolderDto,
  parseMeResponse,
  parseNoteDto,
  parseNoteListDto,
  parseNoteSearchResultsDto,
  parseProjectDto,
  parseWorkspaceDto,
  WorkspaceApiError,
} from "./index";

function readFixture(relativePath: string): unknown {
  return JSON.parse(readFileSync(new URL(relativePath, import.meta.url), "utf8"));
}

const workspaceFixture = readFixture("../../../tests/fixtures/domain/workspace.v1.json");
const folderFixture = readFixture("../../../tests/fixtures/domain/folder.v1.json");
const noteFixture = readFixture("../../../tests/fixtures/domain/note.v1.json");
const projectFixture = readFixture("../../../tests/fixtures/domain/project.v1.json");
const authFixture = {
  account: {
    id: "0193b6a2-0000-7000-8000-0000000000a1",
    email: "ada@example.com",
    display_name: "Ada",
    role: "admin",
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
  },
  session: {
    id: "0193b6a2-0000-7000-8000-0000000000b1",
    account_id: "0193b6a2-0000-7000-8000-0000000000a1",
    device_name: "Web client",
    created_at: "2026-01-01T00:00:00Z",
    expires_at: "2026-01-31T00:00:00Z",
    revoked_at: null,
  },
  workspaces: [workspaceFixture],
};
const noteListFixture = readFixture("../../../tests/fixtures/contract/note-list.v1.json");
const noteSearchFixture = readFixture("../../../tests/fixtures/contract/note-search.v1.json");

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(status === 204 ? null : JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("@workspace-app/sdk", () => {
  it("parses shared domain v1 fixtures identically to Rust core", () => {
    expect(parseWorkspaceDto(workspaceFixture)).toEqual(workspaceFixture);
    expect(parseFolderDto(folderFixture)).toEqual(folderFixture);
    expect(parseNoteDto(noteFixture)).toEqual(noteFixture);
    expect(parseProjectDto(projectFixture)).toEqual(projectFixture);
  });

  it("calls auth, snapshot, folder and note endpoints with Bearer header", async () => {
    const ws = workspaceFixture as { id: string };
    const folder = folderFixture as { id: string };
    const note = noteFixture as { id: string };

    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({ status: "ok", contract_version: "0.1.0" }))
      .mockResolvedValueOnce(
        jsonResponse({ folders: [folderFixture], notes: [noteFixture], trashed_notes: [] }),
      )
      .mockResolvedValueOnce(jsonResponse(folderFixture, 201))
      .mockResolvedValueOnce(jsonResponse(noteFixture))
      .mockResolvedValueOnce(jsonResponse({ deleted: 2 }));

    const api = createApiClient({
      baseUrl: "http://127.0.0.1:8787/",
      getToken: () => "secret-session-token",
      fetch: fetchMock,
    });

    expect(await api.health()).toEqual({ status: "ok", contract_version: "0.1.0" });
    expect(await api.getNotesSnapshot(ws.id)).toEqual({
      folders: [folderFixture],
      notes: [noteFixture],
      archived_notes: [],
      trashed_notes: [],
    });
    expect(await api.createFolder(ws.id, { name: "Engineering" })).toEqual(folderFixture);
    expect(await api.updateNote(ws.id, note.id, { folder_id: null, favorite: true })).toEqual(
      noteFixture,
    );
    expect(await api.emptyTrash(ws.id)).toBe(2);

    // Health does not attach Authorization.
    expect(fetchMock.mock.calls[0]?.[0]).toBe("http://127.0.0.1:8787/api/v1/health");
    expect(
      (fetchMock.mock.calls[0]?.[1]?.headers as Record<string, string>).Authorization,
    ).toBeUndefined();

    // Workspace endpoints attach Bearer token.
    expect(fetchMock.mock.calls[1]?.[0]).toBe(
      `http://127.0.0.1:8787/api/v1/workspaces/${ws.id}/notes/snapshot`,
    );
    expect((fetchMock.mock.calls[1]?.[1]?.headers as Record<string, string>).Authorization).toBe(
      "Bearer secret-session-token",
    );

    // Null folder_id is preserved verbatim in JSON body so backend clears folder.
    expect(fetchMock.mock.calls[3]?.[1]?.body).toBe(
      JSON.stringify({ folder_id: null, favorite: true }),
    );
    expect(folder.id).toBeTruthy();
  });

  it("uses credentials and the CSRF header (never a bearer token) in cookie mode", async () => {
    const ws = workspaceFixture as { id: string };
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockImplementation(() => Promise.resolve(jsonResponse({ notes: [], has_more: false })));
    const api = createApiClient({
      baseUrl: "http://localhost:8787",
      getToken: () => null,
      useCookies: true,
      getCsrfToken: () => "csrf-abc",
      fetch: fetchMock,
    });
    await api.listNotes(ws.id);
    await api.updateNote(ws.id, "n1", { title: "x" }).catch(() => undefined);

    const [, get] = fetchMock.mock.calls[0] ?? [];
    expect(get?.credentials).toBe("include");
    expect((get?.headers as Record<string, string>).Authorization).toBeUndefined();
    expect((get?.headers as Record<string, string>)["X-CSRF-Token"]).toBeUndefined();
    const [, patch] = fetchMock.mock.calls[1] ?? [];
    expect(patch?.credentials).toBe("include");
    expect((patch?.headers as Record<string, string>)["X-CSRF-Token"]).toBe("csrf-abc");
    expect((patch?.headers as Record<string, string>).Authorization).toBeUndefined();
  });

  it("changes the password with the CSRF header in cookie mode", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockImplementation(() => Promise.resolve(jsonResponse({ revoked_sessions: 2 })));
    const api = createApiClient({
      baseUrl: "http://localhost:8787",
      getToken: () => null,
      useCookies: true,
      getCsrfToken: () => "csrf-abc",
      fetch: fetchMock,
    });
    const result = await api.changePassword({
      current_password: "old-password-123",
      new_password: "new-password-456",
    });
    expect(result).toEqual({ revoked_sessions: 2 });
    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(url).toBe("http://localhost:8787/api/v1/auth/password");
    expect(init?.method).toBe("POST");
    expect((init?.headers as Record<string, string>)["X-CSRF-Token"]).toBe("csrf-abc");
    expect(JSON.parse(init?.body as string)).toEqual({
      current_password: "old-password-123",
      new_password: "new-password-456",
    });
  });

  it("lists sessions and revokes one with the CSRF header in cookie mode", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockImplementationOnce(() =>
        Promise.resolve(
          jsonResponse({
            sessions: [
              {
                id: "s1",
                device_name: "Firefox on Linux",
                created_at: "2026-01-01T00:00:00Z",
                expires_at: "2026-02-01T00:00:00Z",
                current: true,
              },
            ],
          }),
        ),
      )
      .mockImplementationOnce(() => Promise.resolve(jsonResponse({}, 204)));
    const api = createApiClient({
      baseUrl: "",
      getToken: () => null,
      useCookies: true,
      getCsrfToken: () => "csrf-1",
      fetch: fetchMock,
    });
    const { sessions } = await api.listSessions();
    expect(sessions).toEqual([expect.objectContaining({ id: "s1", current: true })]);
    await api.revokeSession("s/2");
    const [url, init] = fetchMock.mock.calls[1] ?? [];
    expect(String(url)).toBe("/api/v1/auth/sessions/s%2F2");
    expect(init?.method).toBe("DELETE");
    expect(new Headers(init?.headers).get("X-CSRF-Token")).toBe("csrf-1");
  });

  it("turns rate-limit and quota errors into readable messages", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockImplementationOnce(() =>
        Promise.resolve(
          jsonResponse(
            { kind: "rate_limited", message: "too many requests", retry_after_secs: 125 },
            429,
          ),
        ),
      )
      .mockImplementationOnce(() =>
        Promise.resolve(
          jsonResponse(
            { kind: "quota_exceeded", message: "full", used_bytes: 10, max_bytes: 10 },
            413,
          ),
        ),
      );
    const api = createApiClient({ baseUrl: "", getToken: () => "t", fetch: fetchMock });
    const throttled = await api.listFolders("ws").catch((error: unknown) => error);
    expect(throttled).toBeInstanceOf(WorkspaceApiError);
    expect((throttled as WorkspaceApiError).status).toBe(429);
    expect((throttled as WorkspaceApiError).message).toBe(
      "Too many attempts. Try again in 3 minutes.",
    );
    const full = await api.listFolders("ws").catch((error: unknown) => error);
    expect((full as WorkspaceApiError).payload.kind).toBe("quota_exceeded");
    expect((full as WorkspaceApiError).message).toMatch(/storage is full/);
  });

  it("does not send credentials or CSRF headers in bearer mode", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockImplementation(() => Promise.resolve(jsonResponse({ folders: [] })));
    const api = createApiClient({
      baseUrl: "http://127.0.0.1:8787",
      getToken: () => "tok",
      getCsrfToken: () => "ignored",
      fetch: fetchMock,
    });
    await api.listFolders("ws");
    const [, init] = fetchMock.mock.calls[0] ?? [];
    expect(init?.credentials).toBeUndefined();
    expect((init?.headers as Record<string, string>).Authorization).toBe("Bearer tok");
    expect((init?.headers as Record<string, string>)["X-CSRF-Token"]).toBeUndefined();
  });

  it("parses cookie-mode auth responses without a token", () => {
    const me = parseMeResponse({
      account: (authFixture as { account: unknown }).account,
      session: (authFixture as { session: unknown }).session,
      workspaces: (authFixture as { workspaces: unknown }).workspaces,
      csrf_token: "csrf-abc",
    });
    expect(me.csrf_token).toBe("csrf-abc");
    const login = parseAuthSessionResponse({
      ...(authFixture as object),
      token: null,
      csrf_token: "c",
    });
    expect(login.token).toBeNull();
    expect(login.csrf_token).toBe("c");
  });

  it("lists note metadata and folders with filters", async () => {
    const ws = workspaceFixture as { id: string };
    expect(parseNoteListDto(noteListFixture)).toEqual(noteListFixture);
    expect(() => parseNoteListDto({ notes: [{ id: "x" }], has_more: false })).toThrow(
      ApiContractError,
    );

    const fetchMock = vi
      .fn<typeof fetch>()
      .mockImplementationOnce(() => Promise.resolve(jsonResponse(noteListFixture)))
      .mockImplementationOnce(() => Promise.resolve(jsonResponse(noteListFixture)))
      .mockImplementationOnce(() => Promise.resolve(jsonResponse({ folders: [folderFixture] })));
    const api = createApiClient({
      baseUrl: "http://127.0.0.1:8787",
      getToken: () => "t",
      fetch: fetchMock,
    });

    await api.listNotes(ws.id);
    await api.listNotes(ws.id, { folderId: "f1", favoritesOnly: true, limit: 10 });
    expect(await api.listFolders(ws.id)).toEqual([folderFixture]);
    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      `http://127.0.0.1:8787/api/v1/workspaces/${ws.id}/notes`,
    );
    expect(fetchMock.mock.calls[1]?.[0]).toBe(
      `http://127.0.0.1:8787/api/v1/workspaces/${ws.id}/notes?folder_id=f1&favorites_only=true&limit=10`,
    );
    expect(fetchMock.mock.calls[2]?.[0]).toBe(
      `http://127.0.0.1:8787/api/v1/workspaces/${ws.id}/folders`,
    );
  });

  it("searches notes with an encoded query and validates the shared search contract", async () => {
    const ws = workspaceFixture as { id: string };
    expect(parseNoteSearchResultsDto(noteSearchFixture)).toEqual(noteSearchFixture);
    expect(() => parseNoteSearchResultsDto({ notes: [{ id: "x" }], has_more: false })).toThrow(
      ApiContractError,
    );
    expect(() => parseNoteSearchResultsDto({ notes: [] })).toThrow(ApiContractError);

    const fetchMock = vi
      .fn<typeof fetch>()
      .mockImplementation(() => Promise.resolve(jsonResponse(noteSearchFixture)));
    const api = createApiClient({
      baseUrl: "http://127.0.0.1:8787",
      getToken: () => "wsk_example",
      fetch: fetchMock,
    });

    expect(await api.searchNotes(ws.id, "50% & más", { limit: 5, includeArchived: true })).toEqual(
      noteSearchFixture,
    );
    await api.searchNotes(ws.id, "plain");

    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      `http://127.0.0.1:8787/api/v1/workspaces/${ws.id}/notes/search?q=50%25+%26+m%C3%A1s&limit=5&include_archived=true`,
    );
    expect(fetchMock.mock.calls[1]?.[0]).toBe(
      `http://127.0.0.1:8787/api/v1/workspaces/${ws.id}/notes/search?q=plain`,
    );
  });

  it("maps structured backend errors into WorkspaceApiError and rejects bad payloads", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        jsonResponse(
          { kind: "validation", errors: [{ field: "title", error: { code: "empty" } }] },
          422,
        ),
      )
      .mockResolvedValueOnce(jsonResponse({ invalid: true }, 200));

    const api = createApiClient({
      baseUrl: "http://127.0.0.1:8787",
      getToken: () => "tok",
      fetch: fetchMock,
    });

    await expect(api.createNote("ws-1", { title: "" })).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof WorkspaceApiError &&
        err.status === 422 &&
        err.payload.kind === "validation" &&
        err.payload.errors[0]?.field === "title",
    );

    await expect(api.getNote("ws-1", "n-1")).rejects.toThrow(ApiContractError);
  });

  it("uploads files, updates folder/file metadata, and unlocks magic-link folder shares", async () => {
    const folder = {
      id: "0193b6a2-0000-7000-8000-000000000101",
      workspace_id: "0193b6a2-0000-7000-8000-000000000001",
      parent_id: null,
      name: "Shared Assets",
      created_at: "2026-12-16T00:00:00.000Z",
      updated_at: "2026-12-16T00:00:00.000Z",
      revision: 1,
    };
    const fileDto = {
      id: "0193b6a2-0000-7000-8000-000000000201",
      workspace_id: folder.workspace_id,
      folder_id: folder.id,
      name: "notes.md",
      mime_type: "text/markdown",
      kind: "markdown",
      size_bytes: 12,
      sha256: "abc123",
      favorite: false,
      archived_at: null,
      deleted_at: null,
      created_at: "2026-12-16T00:00:00.000Z",
      updated_at: "2026-12-16T00:00:00.000Z",
      revision: 1,
      linked_note_ids: [],
      attached_notes: [],
    };
    const shareDto = {
      id: "0193b6a2-0000-7000-8000-000000000301",
      workspace_id: folder.workspace_id,
      folder_id: folder.id,
      token: "magic-tok-123",
      has_password: true,
      expires_at: null,
      revoked_at: null,
      created_at: "2026-12-16T00:00:00.000Z",
      updated_at: "2026-12-16T00:00:00.000Z",
    };

    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse(fileDto, 201))
      .mockResolvedValueOnce(jsonResponse(shareDto, 201))
      .mockResolvedValueOnce(
        jsonResponse({
          status: "password_required",
          folder_name: "Shared Assets",
          expires_at: null,
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          status: "unlocked",
          root_folder: folder,
          folders: [folder],
          files: [
            {
              id: fileDto.id,
              folder_id: fileDto.folder_id,
              name: fileDto.name,
              mime_type: fileDto.mime_type,
              kind: fileDto.kind,
              size_bytes: fileDto.size_bytes,
              created_at: fileDto.created_at,
              updated_at: fileDto.updated_at,
            },
          ],
          expires_at: null,
          grant_token: "grant-xyz",
        }),
      )
      .mockResolvedValueOnce(new Response("hello world", { status: 200 }));

    const api = createApiClient({
      baseUrl: "http://127.0.0.1:8787",
      getToken: () => "tok",
      fetch: fetchMock,
    });

    const upload = new File(["hello world\n"], "notes.md", { type: "text/markdown" });
    expect(await api.uploadFile(folder.workspace_id, upload, folder.id)).toEqual(fileDto);
    expect(fetchMock.mock.calls[0]?.[1]?.body).toBeInstanceOf(FormData);

    expect(
      await api.createFolderShare(folder.workspace_id, folder.id, { password: "pass" }),
    ).toEqual(shareDto);
    expect(await api.getPublicShare("magic-tok-123")).toEqual({
      status: "password_required",
      folder_name: "Shared Assets",
      expires_at: null,
    });
    const unlocked = await api.unlockPublicShare("magic-tok-123", "pass");
    expect(unlocked.status).toBe("unlocked");
    if (unlocked.status === "unlocked") {
      expect(unlocked.grant_token).toBe("grant-xyz");
    }

    const blob = await api.fetchSharedFileContent("magic-tok-123", fileDto.id, "grant-xyz");
    expect(await blob.text()).toBe("hello world");
    expect((fetchMock.mock.calls[4]?.[1]?.headers as Record<string, string>)["X-Share-Grant"]).toBe(
      "grant-xyz",
    );
  });

  it("handles projects snapshot, columns, tasks, subtasks, milestones and links", async () => {
    const project = projectFixture as { id: string; workspace_id: string };
    const col = {
      id: "0193b6a2-0000-7000-8000-000000000201",
      project_id: project.id,
      name: "To do",
      category: "todo",
      rank: 1000,
      created_at: "2026-12-17T00:00:00.000Z",
      updated_at: "2026-12-17T00:00:00.000Z",
      revision: 1,
    };
    const subtask = {
      id: "0193b6a2-0000-7000-8000-000000000401",
      task_id: "0193b6a2-0000-7000-8000-000000000301",
      title: "Write unit tests",
      done: false,
      rank: 1000,
      created_at: "2026-12-17T00:00:00.000Z",
      updated_at: "2026-12-17T00:00:00.000Z",
      revision: 1,
    };
    const task = {
      id: subtask.task_id,
      workspace_id: project.workspace_id,
      project_id: project.id,
      column_id: col.id,
      identifier: "EXP-1",
      title: "Ship API",
      description_md: "",
      priority: "high",
      due_date: "2026-12-20",
      rank: 1000,
      tags: ["backend"],
      subtasks: [subtask],
      created_at: "2026-12-17T00:00:00.000Z",
      updated_at: "2026-12-17T00:00:00.000Z",
      revision: 1,
    };
    const milestone = {
      id: "0193b6a2-0000-7000-8000-000000000501",
      project_id: project.id,
      title: "Beta release",
      due_date: "2026-12-31",
      done: false,
      rank: 1000,
      created_at: "2026-12-17T00:00:00.000Z",
      updated_at: "2026-12-17T00:00:00.000Z",
      revision: 1,
    };
    const details = {
      project,
      columns: [col],
      tasks: [task],
      milestones: [milestone],
      linked_note_ids: [],
      linked_file_ids: [],
    };

    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({ projects: [details], trashed_projects: [] }))
      .mockResolvedValueOnce(jsonResponse(details, 201))
      .mockResolvedValueOnce(jsonResponse({ task, rebalanced_tasks: null }))
      .mockResolvedValueOnce(jsonResponse({ linked_note_ids: ["n-1"] }))
      .mockResolvedValueOnce(jsonResponse({ kind: "column_not_empty" }, 409));

    const api = createApiClient({
      baseUrl: "http://127.0.0.1:8787",
      getToken: () => "tok",
      fetch: fetchMock,
    });

    const snap = await api.getProjectsSnapshot(project.workspace_id);
    expect(snap.projects).toHaveLength(1);
    expect(await api.createProject(project.workspace_id, { name: "Example project" })).toEqual(
      details,
    );
    expect(
      await api.moveTask(project.workspace_id, project.id, task.id, {
        column_id: col.id,
        before_task_id: null,
      }),
    ).toEqual({ task, rebalanced_tasks: null });
    expect(await api.toggleProjectNoteLink(project.workspace_id, project.id, "n-1")).toEqual([
      "n-1",
    ]);

    await expect(api.deleteBoardColumn(project.workspace_id, project.id, col.id)).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof WorkspaceApiError &&
        err.status === 409 &&
        err.payload.kind === "column_not_empty",
    );
  });

  it("lists, creates, and revokes workspace API keys", async () => {
    const apiKey = {
      id: "0193b6a2-0000-7000-8000-000000000601",
      account_id: "0193b6a2-0000-7000-8000-000000000001",
      workspace_id: "0193b6a2-0000-7000-8000-000000000002",
      name: "MCP local",
      key_prefix: "wsk_1a2b3c4d",
      scope: "read",
      last_used_at: null,
      expires_at: null,
      revoked_at: null,
      created_at: "2026-12-17T00:00:00.000Z",
    };
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({ api_keys: [apiKey] }))
      .mockResolvedValueOnce(jsonResponse({ api_key: apiKey, token: "wsk_1a2b3c4d_secret" }, 201))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));

    const api = createApiClient({
      baseUrl: "http://127.0.0.1:8787",
      getToken: () => "tok",
      fetch: fetchMock,
    });

    expect(await api.listApiKeys(apiKey.workspace_id)).toEqual([apiKey]);
    expect(
      await api.createApiKey(apiKey.workspace_id, { name: "MCP local", scope: "read" }),
    ).toEqual({
      api_key: apiKey,
      token: "wsk_1a2b3c4d_secret",
    });
    await api.revokeApiKey(apiKey.workspace_id, apiKey.id);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("reads storage stats, exports ZIP, and previews/applies imports", async () => {
    const wsId = "0193b6a2-0000-7000-8000-000000000002";
    const stats = {
      notes_count: 3,
      trashed_notes_count: 1,
      folders_count: 2,
      projects_count: 1,
      trashed_projects_count: 0,
      files_count: 4,
      trashed_files_count: 0,
      files_bytes: 2048,
      max_upload_bytes: 26_214_400,
      max_files_bytes: 1_073_741_824,
    };
    const report = {
      mode: "preview",
      source_format: "workspace_export",
      folders_imported: 2,
      notes_imported: 3,
      projects_imported: 1,
      files_imported: 4,
      skipped_entries: 0,
      warnings: [],
    };
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse(stats))
      .mockResolvedValueOnce(
        new Response(new Uint8Array([0x50, 0x4b, 0x05, 0x06]), {
          status: 200,
          headers: { "content-type": "application/zip" },
        }),
      )
      .mockResolvedValueOnce(jsonResponse(report));

    const api = createApiClient({
      baseUrl: "http://127.0.0.1:8787",
      getToken: () => "tok",
      fetch: fetchMock,
    });

    expect(await api.getStorageStats(wsId)).toEqual(stats);
    const blob = await api.exportWorkspace(wsId);
    expect(blob.size).toBe(4);
    const file = new File([new Uint8Array([1, 2, 3])], "backup.zip", { type: "application/zip" });
    expect(await api.importWorkspace(wsId, file, "preview")).toEqual(report);
  });
});
