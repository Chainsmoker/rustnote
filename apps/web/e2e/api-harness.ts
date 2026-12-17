import type {
  AccountDto,
  AccountRole,
  ApiKeyInfoDto,
  ApiKeyScope,
  BoardColumnDto,
  FileAssetDto,
  FileAttachedNoteDto,
  FileFolderDto,
  FileKindDto,
  FolderDto,
  FolderShareDto,
  NoteDto,
  PriorityDto,
  ProjectDetailsDto,
  ProjectDraftInput,
  ProjectMilestoneDto,
  ProjectStatusDto,
  ProjectUpdateInput,
  PublicSharedFileDto,
  SessionInfoDto,
  TaskDto,
  TaskSubtaskDto,
  WorkspaceDto,
} from "@workspace-app/sdk";
import { expect, type BrowserContext, type Page } from "@playwright/test";
import { inflateRawSync } from "node:zlib";

interface StoredAccount {
  account: AccountDto;
  password: string;
}

interface StoredSession {
  session: SessionInfoDto;
  token: string;
}

interface StoredFile {
  asset: FileAssetDto;
  bytes: Buffer;
}

interface StoredShare {
  share: FolderShareDto;
  password: string | null;
  grants: Set<string>;
}

interface StoredApiKey {
  info: ApiKeyInfoDto;
  token: string;
}

function detectFileKind(name: string, mime: string): FileKindDto {
  const lower = name.toLowerCase();
  if (mime.startsWith("image/") || /\.(png|jpe?g|webp|gif|svg|avif)$/.test(lower)) return "image";
  if (mime === "text/markdown" || /\.(md|markdown)$/.test(lower)) return "markdown";
  if (mime === "text/csv" || /\.(csv|tsv)$/.test(lower)) return "spreadsheet";
  if (/\.(zip|tar|gz|7z|rar)$/.test(lower)) return "archive";
  return "document";
}

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) {
      crc = (crc & 1) !== 0 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function makeStoredZip(entries: Array<{ name: string; data: Uint8Array }>): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;
  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, "utf8");
    const dataBuf = Buffer.from(entry.data);
    const crc = crc32(dataBuf);
    const local = Buffer.alloc(30 + nameBuf.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(0, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(dataBuf.length, 18);
    local.writeUInt32LE(dataBuf.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    nameBuf.copy(local, 30);
    localParts.push(local, dataBuf);

    const central = Buffer.alloc(46 + nameBuf.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(dataBuf.length, 20);
    central.writeUInt32LE(dataBuf.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    nameBuf.copy(central, 46);
    centralParts.push(central);
    offset += local.length + dataBuf.length;
  }
  const centralBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...localParts, centralBuf, eocd]);
}

function readZipEntries(buf: Buffer): Map<string, Buffer> {
  const out = new Map<string, Buffer>();
  let pos = 0;
  while (pos + 30 <= buf.length && buf.readUInt32LE(pos) === 0x04034b50) {
    const flags = buf.readUInt16LE(pos + 6);
    const method = buf.readUInt16LE(pos + 8);
    const compSize = buf.readUInt32LE(pos + 18);
    const nameLen = buf.readUInt16LE(pos + 26);
    const extraLen = buf.readUInt16LE(pos + 28);
    const name = buf.subarray(pos + 30, pos + 30 + nameLen).toString("utf8");
    const dataStart = pos + 30 + nameLen + extraLen;
    if ((flags & 0x08) !== 0) throw new Error("data descriptors unsupported in harness");
    const raw = buf.subarray(dataStart, dataStart + compSize);
    const data = method === 8 ? inflateRawSync(raw) : raw;
    if (!name.endsWith("/")) out.set(name, Buffer.from(data));
    pos = dataStart + compSize;
  }
  if (out.size === 0) throw new Error("empty or invalid ZIP archive");
  return out;
}

export const TEST_ADMIN_EMAIL = "admin@example.com";
export const TEST_ADMIN_PASSWORD = "correct-horse-battery-staple";

/**
 * Stateful in-memory `/api/v1` HTTP test harness for Playwright E2E tests.
 *
 * Pre-seeds one superuser account (`admin@example.com`) just like a private
 * bootstrapped instance with closed public registration.
 */
export async function installApiHarness(target: Page | BrowserContext) {
  let seq = 0;
  const nextUuid = () => `0193b6a2-0000-7000-8000-${String(++seq).padStart(12, "0")}`;
  const nowIso = () => new Date().toISOString();

  const accounts = new Map<string, StoredAccount>();
  const sessions = new Map<string, StoredSession>();
  const workspaces = new Map<string, { workspace: WorkspaceDto; ownerId: string }>();
  const folders = new Map<string, FolderDto>();
  const notes = new Map<string, NoteDto>();
  const fileFolders = new Map<string, FileFolderDto>();
  const files = new Map<string, StoredFile>();
  const folderShares = new Map<string, StoredShare>();
  const projects = new Map<string, ProjectDetailsDto>();
  const apiKeys = new Map<string, StoredApiKey>();

  function suggestKey(name: string): string {
    const words = name
      .trim()
      .replace(/[^a-zA-Z0-9\s]/g, " ")
      .split(/\s+/)
      .filter(Boolean);
    if (words.length === 0) return "PRJ";
    if (words.length === 1) return (words[0] ?? "PRJ").slice(0, 3).toUpperCase();
    return words
      .slice(0, 3)
      .map((w) => w[0] ?? "")
      .join("")
      .toUpperCase();
  }

  function collectFileSubtree(rootId: string): Set<string> {
    const included = new Set<string>([rootId]);
    let added = true;
    while (added) {
      added = false;
      for (const f of fileFolders.values()) {
        if (f.parent_id && included.has(f.parent_id) && !included.has(f.id)) {
          included.add(f.id);
          added = true;
        }
      }
    }
    return included;
  }

  function toPublicSharedFile(asset: FileAssetDto): PublicSharedFileDto {
    return {
      id: asset.id,
      folder_id: asset.folder_id,
      name: asset.name,
      mime_type: asset.mime_type,
      kind: asset.kind,
      size_bytes: asset.size_bytes,
      created_at: asset.created_at,
      updated_at: asset.updated_at,
    };
  }

  function seedAccount(
    email: string,
    password: string,
    displayName: string,
    role: AccountRole,
  ): { account: AccountDto; workspace: WorkspaceDto } {
    const now = nowIso();
    const account: AccountDto = {
      id: nextUuid(),
      email: email.trim().toLowerCase(),
      display_name: displayName.trim(),
      role,
      created_at: now,
      updated_at: now,
    };
    accounts.set(account.email, { account, password });
    const workspace: WorkspaceDto = {
      id: nextUuid(),
      name: "My workspace",
      created_at: now,
      updated_at: now,
      revision: 1,
    };
    workspaces.set(workspace.id, { workspace, ownerId: account.id });
    return { account, workspace };
  }

  seedAccount(TEST_ADMIN_EMAIL, TEST_ADMIN_PASSWORD, "Ada Lovelace", "admin");

  // Stands in for the browser's HttpOnly session cookie (scripts and the harness
  // below never read it from the page; the request simply "carries" it).
  let cookieSessionToken: string | null = null;
  const csrfFor = (token: string) => `csrf-${token}`;

  function startSession(
    account: AccountDto,
    deviceName: string | undefined,
    transport: "token" | "cookie" | undefined,
  ) {
    const token = `tok-${nextUuid()}`;
    const session: SessionInfoDto = {
      id: nextUuid(),
      account_id: account.id,
      device_name: deviceName ?? "Web client",
      created_at: nowIso(),
      expires_at: new Date(Date.now() + 86_400_000).toISOString(),
      revoked_at: null,
    };
    sessions.set(token, { session, token });
    if (transport === "cookie") {
      cookieSessionToken = token;
      return { session, token: null, csrf_token: csrfFor(token) };
    }
    return { session, token, csrf_token: null };
  }

  function findAuth(
    authHeader: string | undefined,
    method: string,
    csrfHeader: string | undefined,
  ): {
    account: AccountDto;
    session: SessionInfoDto | null;
    apiKey: ApiKeyInfoDto | null;
    viaCookie: boolean;
    csrfRejected: boolean;
  } | null {
    let token: string;
    let viaCookie = false;
    if (authHeader) {
      if (!authHeader.startsWith("Bearer ")) return null;
      token = authHeader.slice("Bearer ".length).trim();
    } else if (cookieSessionToken) {
      token = cookieSessionToken;
      viaCookie = true;
    } else {
      return null;
    }
    // Like the Worker: state-changing cookie requests need the CSRF header.
    const csrfRejected =
      viaCookie && !["GET", "HEAD", "OPTIONS"].includes(method) && csrfHeader !== csrfFor(token);
    if (token.startsWith("wsk_")) {
      for (const stored of apiKeys.values()) {
        if (stored.token === token && stored.info.revoked_at === null) {
          for (const acc of accounts.values()) {
            if (acc.account.id === stored.info.account_id) {
              return {
                account: acc.account,
                session: null,
                apiKey: stored.info,
                viaCookie: false,
                csrfRejected: false,
              };
            }
          }
        }
      }
      return null;
    }
    const found = sessions.get(token);
    if (!found || found.session.revoked_at !== null) return null;
    for (const stored of accounts.values()) {
      if (stored.account.id === found.session.account_id) {
        return {
          account: stored.account,
          session: found.session,
          apiKey: null,
          viaCookie,
          csrfRejected,
        };
      }
    }
    return null;
  }

  // The SPA targets the local Worker on the page's own loopback host (see AuthProvider).
  await target.route(/^http:\/\/(localhost|127\.0\.0\.1):8787\/api\/v1\//, async (route) => {
    const req = route.request();
    const method = req.method();
    const url = new URL(req.url());
    const path = url.pathname;
    const json = (body: unknown, status = 200) =>
      route.fulfill({
        status,
        contentType: "application/json",
        body: status === 204 ? "" : JSON.stringify(body),
      });

    if (method === "GET" && path === "/api/v1/health") {
      return json({ status: "ok", contract_version: "0.1.0" });
    }

    if (method === "POST" && path === "/api/v1/auth/bootstrap") {
      if (accounts.size > 0) {
        return json({ kind: "forbidden", message: "registration is closed" }, 403);
      }
      const body = req.postDataJSON() as {
        email: string;
        password: string;
        display_name: string;
        device_name?: string;
        session_transport?: "token" | "cookie";
      };
      const { account, workspace } = seedAccount(
        body.email,
        body.password,
        body.display_name,
        "admin",
      );
      const started = startSession(account, body.device_name, body.session_transport);
      return json({ account, workspaces: [workspace], ...started }, 201);
    }

    if (method === "POST" && path === "/api/v1/auth/login") {
      const body = req.postDataJSON() as {
        email: string;
        password: string;
        device_name?: string;
        session_transport?: "token" | "cookie";
      };
      const stored = accounts.get(body.email.trim().toLowerCase());
      if (!stored || stored.password !== body.password) {
        return json({ kind: "unauthorized", message: "invalid email or password" }, 401);
      }
      const started = startSession(stored.account, body.device_name, body.session_transport);
      const owned = [...workspaces.values()]
        .filter((w) => w.ownerId === stored.account.id)
        .map((w) => w.workspace);
      return json({ account: stored.account, workspaces: owned, ...started });
    }

    // Public / password-protected magic-link share routes (unauthenticated)
    const publicShareFileMatch = /^\/api\/v1\/shares\/([^/]+)\/files\/([^/]+)\/content$/.exec(path);
    if (publicShareFileMatch && method === "GET") {
      const token = decodeURIComponent(publicShareFileMatch[1] ?? "");
      const fileId = decodeURIComponent(publicShareFileMatch[2] ?? "");
      const storedShare = folderShares.get(token);
      if (!storedShare || storedShare.share.revoked_at !== null) {
        return json({ kind: "not_found", entity: "share" }, 404);
      }
      if (storedShare.share.has_password) {
        const grant = req.headers()["x-share-grant"] ?? url.searchParams.get("grant") ?? "";
        if (!storedShare.grants.has(grant)) {
          return json({ kind: "unauthorized", message: "share password required" }, 401);
        }
      }
      const subtree = collectFileSubtree(storedShare.share.folder_id);
      const storedFile = files.get(fileId);
      if (
        !storedFile ||
        storedFile.asset.workspace_id !== storedShare.share.workspace_id ||
        (storedFile.asset.archived_at ?? null) !== null ||
        (storedFile.asset.deleted_at ?? null) !== null ||
        !storedFile.asset.folder_id ||
        !subtree.has(storedFile.asset.folder_id)
      ) {
        return json({ kind: "not_found", entity: "file" }, 404);
      }
      return route.fulfill({
        status: 200,
        contentType: storedFile.asset.mime_type,
        body: storedFile.bytes,
      });
    }

    const publicShareUnlockMatch = /^\/api\/v1\/shares\/([^/]+)\/unlock$/.exec(path);
    if (publicShareUnlockMatch && method === "POST") {
      const token = decodeURIComponent(publicShareUnlockMatch[1] ?? "");
      const storedShare = folderShares.get(token);
      if (!storedShare || storedShare.share.revoked_at !== null) {
        return json({ kind: "not_found", entity: "share" }, 404);
      }
      const body = req.postDataJSON() as { password: string };
      if (storedShare.share.has_password && storedShare.password !== body.password) {
        return json({ kind: "unauthorized", message: "incorrect share password" }, 401);
      }
      const rootFolder = fileFolders.get(storedShare.share.folder_id);
      if (!rootFolder) return json({ kind: "not_found", entity: "file_folder" }, 404);
      let grantToken: string | undefined;
      if (storedShare.share.has_password) {
        grantToken = `grant-${nextUuid()}`;
        storedShare.grants.add(grantToken);
      }
      const subtree = collectFileSubtree(rootFolder.id);
      const subtreeFolders = [...fileFolders.values()].filter((f) => subtree.has(f.id));
      const subtreeFiles = [...files.values()]
        .filter(
          (f) =>
            f.asset.folder_id &&
            subtree.has(f.asset.folder_id) &&
            (f.asset.archived_at ?? null) === null &&
            (f.asset.deleted_at ?? null) === null,
        )
        .map((f) => toPublicSharedFile(f.asset));
      return json({
        status: "unlocked",
        root_folder: rootFolder,
        folders: subtreeFolders,
        files: subtreeFiles,
        expires_at: storedShare.share.expires_at,
        ...(grantToken ? { grant_token: grantToken } : {}),
      });
    }

    const publicShareMatch = /^\/api\/v1\/shares\/([^/]+)$/.exec(path);
    if (publicShareMatch && method === "GET") {
      const token = decodeURIComponent(publicShareMatch[1] ?? "");
      const storedShare = folderShares.get(token);
      if (!storedShare || storedShare.share.revoked_at !== null) {
        return json({ kind: "not_found", entity: "share" }, 404);
      }
      const rootFolder = fileFolders.get(storedShare.share.folder_id);
      if (!rootFolder) return json({ kind: "not_found", entity: "file_folder" }, 404);
      const grant = req.headers()["x-share-grant"] ?? "";
      if (storedShare.share.has_password && !storedShare.grants.has(grant)) {
        return json({
          status: "password_required",
          folder_name: rootFolder.name,
          expires_at: storedShare.share.expires_at,
        });
      }
      const subtree = collectFileSubtree(rootFolder.id);
      const subtreeFolders = [...fileFolders.values()].filter((f) => subtree.has(f.id));
      const subtreeFiles = [...files.values()]
        .filter(
          (f) =>
            f.asset.folder_id &&
            subtree.has(f.asset.folder_id) &&
            (f.asset.archived_at ?? null) === null &&
            (f.asset.deleted_at ?? null) === null,
        )
        .map((f) => toPublicSharedFile(f.asset));
      return json({
        status: "unlocked",
        root_folder: rootFolder,
        folders: subtreeFolders,
        files: subtreeFiles,
        expires_at: storedShare.share.expires_at,
      });
    }

    const auth = findAuth(req.headers()["authorization"], method, req.headers()["x-csrf-token"]);
    if (!auth) {
      return json({ kind: "unauthorized", message: "unauthorized" }, 401);
    }
    if (auth.csrfRejected) {
      return json({ kind: "forbidden", message: "missing or invalid CSRF token" }, 403);
    }

    if (method === "POST" && path === "/api/v1/auth/logout") {
      if (!auth.session)
        return json({ kind: "unauthorized", message: "session token required" }, 401);
      auth.session.revoked_at = nowIso();
      if (auth.viaCookie) cookieSessionToken = null;
      return json(undefined, 204);
    }

    if (method === "GET" && path === "/api/v1/auth/me") {
      if (!auth.session)
        return json({ kind: "unauthorized", message: "session token required" }, 401);
      const owned = [...workspaces.values()]
        .filter((w) => w.ownerId === auth.account.id)
        .map((w) => w.workspace);
      return json({
        account: auth.account,
        session: auth.session,
        workspaces: owned,
        csrf_token: auth.viaCookie && cookieSessionToken ? csrfFor(cookieSessionToken) : null,
      });
    }

    if (method === "GET" && path === "/api/v1/auth/sessions") {
      if (!auth.session)
        return json({ kind: "unauthorized", message: "session token required" }, 401);
      const mine = [...sessions.values()]
        .map((entry) => entry.session)
        .filter((entry) => entry.account_id === auth.account.id && entry.revoked_at === null)
        .sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
      return json({
        sessions: mine.map((entry) => ({
          id: entry.id,
          device_name: entry.device_name,
          created_at: entry.created_at,
          expires_at: entry.expires_at,
          current: entry.id === auth.session?.id,
        })),
      });
    }

    const sessionRevokeMatch = /^\/api\/v1\/auth\/sessions\/([^/]+)$/.exec(path);
    if (method === "DELETE" && sessionRevokeMatch) {
      if (!auth.session)
        return json({ kind: "unauthorized", message: "session token required" }, 401);
      const target = [...sessions.values()].find(
        (entry) =>
          entry.session.id === decodeURIComponent(sessionRevokeMatch[1] ?? "") &&
          entry.session.account_id === auth.account.id &&
          entry.session.revoked_at === null,
      );
      if (!target) return json({ kind: "not_found", entity: "session" }, 404);
      target.session.revoked_at = nowIso();
      return json({}, 204);
    }

    if (method === "POST" && path === "/api/v1/auth/password") {
      if (!auth.session)
        return json({ kind: "unauthorized", message: "session token required" }, 401);
      const body = req.postDataJSON() as { current_password: string; new_password: string };
      const stored = accounts.get(auth.account.email);
      if (!stored) return json({ kind: "unauthorized", message: "invalid session" }, 401);
      if ([...body.new_password].length < 12) {
        return json(
          {
            kind: "auth_validation",
            message: "password must be at least 12 characters",
            error: { code: "password_too_short", min: 12 },
          },
          422,
        );
      }
      if (stored.password !== body.current_password) {
        return json({ kind: "forbidden", message: "current password is incorrect" }, 403);
      }
      stored.password = body.new_password;
      let revoked = 0;
      for (const other of sessions.values()) {
        if (
          other.session.account_id === auth.account.id &&
          other.session.id !== auth.session.id &&
          other.session.revoked_at === null
        ) {
          other.session.revoked_at = nowIso();
          revoked += 1;
        }
      }
      return json({ revoked_sessions: revoked });
    }

    if (path === "/api/v1/admin/accounts") {
      if (!auth.session)
        return json({ kind: "unauthorized", message: "session token required" }, 401);
      if (auth.account.role !== "admin") {
        return json({ kind: "forbidden", message: "administrator access required" }, 403);
      }
      if (method === "GET") {
        return json({ accounts: [...accounts.values()].map((s) => s.account) });
      }
      if (method === "POST") {
        const body = req.postDataJSON() as {
          email: string;
          password: string;
          display_name: string;
          role?: AccountRole;
        };
        const normalized = body.email.trim().toLowerCase();
        if (accounts.has(normalized)) {
          return json({ kind: "conflict", field: "email", message: "already in use" }, 409);
        }
        const created = seedAccount(
          normalized,
          body.password,
          body.display_name,
          body.role ?? "member",
        );
        return json(created, 201);
      }
    }

    const wsMatch = /^\/api\/v1\/workspaces\/([^/]+)\/(.+)$/.exec(path);
    if (!wsMatch) {
      return json({ kind: "not_found", entity: "route" }, 404);
    }
    const workspaceId = decodeURIComponent(wsMatch[1] ?? "");
    const rest = wsMatch[2] ?? "";
    const wsRecord = workspaces.get(workspaceId);
    if (!wsRecord || wsRecord.ownerId !== auth.account.id) {
      return json({ kind: "forbidden", message: "workspace access denied" }, 403);
    }

    if (auth.apiKey) {
      if (auth.apiKey.workspace_id !== workspaceId) {
        return json(
          { kind: "forbidden", message: "API key does not have access to this workspace" },
          403,
        );
      }
      if (method !== "GET" && method !== "HEAD" && auth.apiKey.scope === "read") {
        return json(
          { kind: "forbidden", message: "read-only API key cannot perform write operations" },
          403,
        );
      }
      auth.apiKey.last_used_at = nowIso();
    }

    if (rest === "api-keys") {
      if (!auth.session) {
        return json({ kind: "unauthorized", message: "session token required" }, 401);
      }
      if (method === "GET") {
        const list = [...apiKeys.values()]
          .filter(
            (entry) =>
              entry.info.workspace_id === workspaceId &&
              entry.info.account_id === auth.account.id &&
              entry.info.revoked_at === null,
          )
          .map((entry) => entry.info)
          .sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
        return json({ api_keys: list });
      }
      if (method === "POST") {
        const draft = req.postDataJSON() as { name: string; scope?: ApiKeyScope };
        const trimmed = draft.name.trim();
        if (!trimmed) {
          return json({ kind: "invalid_input", field: "name", message: "name required" }, 400);
        }
        const id = nextUuid();
        const secret = `wsk_${id.replace(/-/g, "")}abcdef0123456789`;
        const info: ApiKeyInfoDto = {
          id,
          account_id: auth.account.id,
          workspace_id: workspaceId,
          name: trimmed,
          key_prefix: secret.slice(0, 12),
          scope: draft.scope === "read_write" ? "read_write" : "read",
          last_used_at: null,
          expires_at: null,
          revoked_at: null,
          created_at: nowIso(),
        };
        apiKeys.set(id, { info, token: secret });
        return json({ api_key: info, token: secret }, 201);
      }
    }

    const apiKeyMatch = /^api-keys\/([^/]+)$/.exec(rest);
    if (apiKeyMatch && method === "DELETE") {
      if (!auth.session) {
        return json({ kind: "unauthorized", message: "session token required" }, 401);
      }
      const keyId = decodeURIComponent(apiKeyMatch[1] ?? "");
      const stored = apiKeys.get(keyId);
      if (
        !stored ||
        stored.info.workspace_id !== workspaceId ||
        stored.info.account_id !== auth.account.id ||
        stored.info.revoked_at !== null
      ) {
        return json({ kind: "not_found", entity: "api_key" }, 404);
      }
      stored.info.revoked_at = nowIso();
      return json(undefined, 204);
    }

    if (method === "GET" && rest === "storage/stats") {
      const wsNotes = [...notes.values()].filter((n) => n.workspace_id === workspaceId);
      const wsFolders = [...folders.values()].filter(
        (f) => f.workspace_id === workspaceId && f.deleted_at === null,
      );
      const wsProjects = [...projects.values()].filter(
        (p) => p.project.workspace_id === workspaceId,
      );
      const wsFiles = [...files.values()].filter((f) => f.asset.workspace_id === workspaceId);
      return json({
        notes_count: wsNotes.filter((n) => n.deleted_at === null).length,
        trashed_notes_count: wsNotes.filter((n) => n.deleted_at !== null).length,
        folders_count: wsFolders.length,
        projects_count: wsProjects.filter((p) => p.project.deleted_at === null).length,
        trashed_projects_count: wsProjects.filter((p) => p.project.deleted_at !== null).length,
        files_count: wsFiles.filter((f) => (f.asset.deleted_at ?? null) === null).length,
        trashed_files_count: wsFiles.filter((f) => (f.asset.deleted_at ?? null) !== null).length,
        files_bytes: wsFiles.reduce((sum, f) => sum + f.asset.size_bytes, 0),
        max_upload_bytes: 26_214_400,
        max_files_bytes: 1_000_000_000,
      });
    }

    if (method === "GET" && rest === "export") {
      const wsFolders = [...folders.values()].filter(
        (f) => f.workspace_id === workspaceId && f.deleted_at === null,
      );
      const wsNotes = [...notes.values()].filter(
        (n) => n.workspace_id === workspaceId && n.deleted_at === null,
      );
      const wsProjects = [...projects.values()].filter(
        (p) => p.project.workspace_id === workspaceId && p.project.deleted_at === null,
      );
      const wsFileFolders = [...fileFolders.values()].filter((f) => f.workspace_id === workspaceId);
      const wsFiles = [...files.values()].filter(
        (f) => f.asset.workspace_id === workspaceId && (f.asset.deleted_at ?? null) === null,
      );
      const exportedFiles = wsFiles.map((entry) => ({
        asset: entry.asset,
        archive_path: `files/${entry.asset.id.slice(-8)}-${entry.asset.name}`,
      }));
      const zipEntries: Array<{ name: string; data: Uint8Array }> = [
        {
          name: "manifest.json",
          data: Buffer.from(
            JSON.stringify({
              format: "workspace-export",
              version: 1,
              contract_version: "0.1.0",
              exported_at: nowIso(),
              workspace: wsRecord.workspace,
              counts: {
                folders: wsFolders.length,
                notes: wsNotes.length,
                projects: wsProjects.length,
                file_folders: wsFileFolders.length,
                files: exportedFiles.length,
              },
            }),
            "utf8",
          ),
        },
        {
          name: "data/workspace.json",
          data: Buffer.from(
            JSON.stringify({
              folders: wsFolders,
              notes: wsNotes,
              projects: wsProjects,
              file_folders: wsFileFolders,
              files: exportedFiles,
            }),
            "utf8",
          ),
        },
        ...wsNotes.map((n) => ({
          name: `notes/${n.title}--${n.id.slice(-8)}.md`,
          data: Buffer.from(`---\ntitle: "${n.title}"\n---\n\n${n.body_md}`, "utf8"),
        })),
        ...wsFiles.map((f, idx) => ({
          name: exportedFiles[idx]?.archive_path ?? `files/${f.asset.name}`,
          data: f.bytes,
        })),
      ];
      return route.fulfill({
        status: 200,
        contentType: "application/zip",
        headers: { "Content-Disposition": 'attachment; filename="workspace-export.zip"' },
        body: makeStoredZip(zipEntries),
      });
    }

    if (method === "POST" && rest === "import") {
      const mode = url.searchParams.get("mode") === "preview" ? "preview" : "apply";
      const rawBuf = req.postDataBuffer();
      if (!rawBuf) return json({ kind: "invalid_input", field: "file", message: "missing" }, 400);
      const webReq = new Request(req.url(), {
        method: "POST",
        headers: req.headers(),
        body: new Uint8Array(rawBuf),
      });
      const form = await webReq.formData();
      const uploaded = form.get("file");
      if (!(uploaded instanceof File)) {
        return json({ kind: "invalid_input", field: "file", message: "missing ZIP archive" }, 400);
      }
      const zipBuf = Buffer.from(await uploaded.arrayBuffer());
      let parsedEntries: Map<string, Buffer>;
      try {
        parsedEntries = readZipEntries(zipBuf);
      } catch (err) {
        const detail = err instanceof Error ? err.message : String(err);
        return json(
          {
            kind: "invalid_input",
            field: "file",
            message: `${detail} (len=${zipBuf.length}, head=${zipBuf.subarray(0, 8).toString("hex")})`,
          },
          400,
        );
      }
      const manifestRaw = parsedEntries.get("manifest.json");
      const bundleRaw = parsedEntries.get("data/workspace.json");
      if (!manifestRaw || !bundleRaw) {
        return json(
          { kind: "invalid_input", field: "file", message: "missing manifest or bundle" },
          400,
        );
      }
      const bundle = JSON.parse(bundleRaw.toString("utf8")) as {
        folders: FolderDto[];
        notes: NoteDto[];
        projects: ProjectDetailsDto[];
        file_folders: FileFolderDto[];
        files: Array<{ asset: FileAssetDto; archive_path: string }>;
      };

      if (mode === "apply") {
        const now = nowIso();
        for (const f of bundle.folders) {
          const id = nextUuid();
          folders.set(id, {
            ...f,
            id,
            workspace_id: workspaceId,
            created_at: now,
            updated_at: now,
          });
        }
        for (const n of bundle.notes) {
          const id = nextUuid();
          notes.set(id, {
            ...n,
            id,
            workspace_id: workspaceId,
            folder_id: null,
            created_at: now,
            updated_at: now,
          });
        }
        for (const p of bundle.projects) {
          const id = nextUuid();
          const key = `${p.project.key}2`.slice(0, 10);
          projects.set(id, {
            ...p,
            project: {
              ...p.project,
              id,
              workspace_id: workspaceId,
              key,
              created_at: now,
              updated_at: now,
            },
          });
        }
      }

      return json({
        mode,
        source_format: "workspace_export",
        folders_imported: bundle.folders.length + bundle.file_folders.length,
        notes_imported: bundle.notes.length,
        projects_imported: bundle.projects.length,
        files_imported: bundle.files.length,
        skipped_entries: 0,
        warnings: [],
      });
    }

    if (method === "GET" && rest === "notes/search") {
      const needle = (url.searchParams.get("q") ?? "").trim().toLowerCase();
      const limit = Number(url.searchParams.get("limit") ?? "20");
      const hits = [...notes.values()]
        .filter(
          (n) =>
            n.workspace_id === workspaceId &&
            n.deleted_at === null &&
            (n.archived_at ?? null) === null &&
            needle !== "" &&
            (n.title.toLowerCase().includes(needle) || n.body_md.toLowerCase().includes(needle)),
        )
        .sort((x, y) => (x.updated_at < y.updated_at ? 1 : -1));
      return json({
        notes: hits.slice(0, limit).map((n) => ({
          id: n.id,
          title: n.title,
          snippet:
            n.body_md.split("\n").find((line) => line.toLowerCase().includes(needle)) ?? null,
          folder_id: n.folder_id,
          project_id: n.project_id,
          archived: false,
          updated_at: n.updated_at,
        })),
        has_more: hits.length > limit,
      });
    }

    if (method === "GET" && rest === "notes/snapshot") {
      const wsFolders = [...folders.values()]
        .filter((f) => f.workspace_id === workspaceId && f.deleted_at === null)
        .sort((a, b) => a.rank - b.rank || a.name.localeCompare(b.name));
      const wsNotes = [...notes.values()].filter((n) => n.workspace_id === workspaceId);
      return json({
        folders: wsFolders,
        notes: wsNotes
          .filter((n) => n.deleted_at === null && (n.archived_at ?? null) === null)
          .sort((a, b) => (a.updated_at < b.updated_at ? 1 : -1)),
        archived_notes: wsNotes
          .filter((n) => n.deleted_at === null && (n.archived_at ?? null) !== null)
          .sort((a, b) => ((a.archived_at ?? "") < (b.archived_at ?? "") ? 1 : -1)),
        trashed_notes: wsNotes
          .filter((n) => n.deleted_at !== null)
          .sort((a, b) => ((a.deleted_at ?? "") < (b.deleted_at ?? "") ? 1 : -1)),
      });
    }

    if (method === "POST" && rest === "folders") {
      const draft = req.postDataJSON() as { name: string; parent_id?: string | null };
      const now = nowIso();
      const folder: FolderDto = {
        id: nextUuid(),
        workspace_id: workspaceId,
        parent_id: draft.parent_id ?? null,
        project_id: null,
        name: draft.name.trim(),
        rank: (folders.size + 1) * 1000,
        deleted_at: null,
        created_at: now,
        updated_at: now,
        revision: 1,
      };
      folders.set(folder.id, folder);
      return json(folder, 201);
    }

    const folderMatch = /^folders\/([^/]+)$/.exec(rest);
    if (folderMatch) {
      const folderId = decodeURIComponent(folderMatch[1] ?? "");
      const existing = folders.get(folderId);
      if (!existing || existing.workspace_id !== workspaceId || existing.deleted_at !== null) {
        return json({ kind: "not_found", entity: "folder" }, 404);
      }
      if (method === "PATCH") {
        const patch = req.postDataJSON() as { name?: string; parent_id?: string | null };
        if (patch.name !== undefined) existing.name = patch.name.trim();
        if ("parent_id" in patch) existing.parent_id = patch.parent_id ?? null;
        existing.updated_at = nowIso();
        existing.revision += 1;
        return json(existing);
      }
      if (method === "DELETE") {
        const now = nowIso();
        const branch = new Set<string>([folderId]);
        let added = true;
        while (added) {
          added = false;
          for (const f of folders.values()) {
            if (
              f.workspace_id === workspaceId &&
              f.deleted_at === null &&
              f.parent_id &&
              branch.has(f.parent_id) &&
              !branch.has(f.id)
            ) {
              branch.add(f.id);
              added = true;
            }
          }
        }
        const trashedNoteIds: string[] = [];
        for (const n of notes.values()) {
          if (n.workspace_id === workspaceId && n.folder_id && branch.has(n.folder_id)) {
            n.folder_id = null;
            if (n.deleted_at === null) {
              n.deleted_at = now;
              n.updated_at = now;
              n.revision += 1;
              trashedNoteIds.push(n.id);
            }
          }
        }
        for (const id of branch) {
          const f = folders.get(id);
          if (f) {
            f.deleted_at = now;
            f.updated_at = now;
            f.revision += 1;
          }
        }
        return json({ deleted_folder_ids: [...branch], trashed_note_ids: trashedNoteIds });
      }
    }

    if (method === "DELETE" && rest === "notes/trash") {
      let deleted = 0;
      for (const [id, n] of [...notes.entries()]) {
        if (n.workspace_id === workspaceId && n.deleted_at !== null) {
          notes.delete(id);
          deleted += 1;
        }
      }
      return json({ deleted });
    }

    if (method === "POST" && rest === "notes") {
      const draft = req.postDataJSON() as {
        title: string;
        body_md?: string;
        folder_id?: string | null;
        favorite?: boolean;
      };
      const now = nowIso();
      const note: NoteDto = {
        id: nextUuid(),
        workspace_id: workspaceId,
        folder_id: draft.folder_id ?? null,
        project_id: null,
        title: draft.title.trim(),
        body_md: draft.body_md ?? "",
        favorite: draft.favorite ?? false,
        archived_at: null,
        deleted_at: null,
        created_at: now,
        updated_at: now,
        revision: 1,
      };
      notes.set(note.id, note);
      return json(note, 201);
    }

    const noteActionMatch = /^notes\/([^/]+)\/(trash|restore|archive|unarchive)$/.exec(rest);
    if (noteActionMatch && method === "POST") {
      const noteId = decodeURIComponent(noteActionMatch[1] ?? "");
      const action = noteActionMatch[2];
      const existing = notes.get(noteId);
      if (!existing || existing.workspace_id !== workspaceId) {
        return json({ kind: "not_found", entity: "note" }, 404);
      }
      const now = nowIso();
      if (action === "archive") {
        if (existing.deleted_at !== null) {
          return json({ kind: "note_trashed", message: "cannot archive trashed note" }, 409);
        }
        if ((existing.archived_at ?? null) !== null) {
          return json({ kind: "note_archived", message: "note already archived" }, 409);
        }
        existing.archived_at = now;
      } else if (action === "unarchive") {
        if (existing.deleted_at !== null) {
          return json({ kind: "note_trashed", message: "cannot unarchive trashed note" }, 409);
        }
        if ((existing.archived_at ?? null) === null) {
          return json({ kind: "note_not_archived", message: "note is not archived" }, 409);
        }
        existing.archived_at = null;
        if (existing.folder_id) {
          const folder = folders.get(existing.folder_id);
          if (!folder || folder.deleted_at !== null) existing.folder_id = null;
        }
      } else if (action === "trash") {
        if (existing.deleted_at !== null) {
          return json({ kind: "note_trashed", message: "note already in trash" }, 409);
        }
        existing.deleted_at = now;
      } else {
        if (existing.deleted_at === null) {
          return json({ kind: "note_not_trashed", message: "note is not in trash" }, 409);
        }
        existing.deleted_at = null;
        existing.archived_at = null;
        if (existing.folder_id) {
          const folder = folders.get(existing.folder_id);
          if (!folder || folder.deleted_at !== null) existing.folder_id = null;
        }
      }
      existing.updated_at = now;
      existing.revision += 1;
      return json(existing);
    }

    const noteMatch = /^notes\/([^/]+)$/.exec(rest);
    if (noteMatch) {
      const noteId = decodeURIComponent(noteMatch[1] ?? "");
      const existing = notes.get(noteId);
      if (!existing || existing.workspace_id !== workspaceId) {
        return json({ kind: "not_found", entity: "note" }, 404);
      }
      if (method === "GET") return json(existing);
      if (method === "PATCH") {
        if (existing.deleted_at !== null) {
          return json({ kind: "note_trashed", message: "note is in trash" }, 409);
        }
        if ((existing.archived_at ?? null) !== null) {
          return json({ kind: "note_archived", message: "note is archived" }, 409);
        }
        const patch = req.postDataJSON() as {
          title?: string;
          body_md?: string;
          folder_id?: string | null;
          favorite?: boolean;
        };
        if (patch.title !== undefined) existing.title = patch.title.trim();
        if (patch.body_md !== undefined) existing.body_md = patch.body_md;
        if ("folder_id" in patch) existing.folder_id = patch.folder_id ?? null;
        if (patch.favorite !== undefined) existing.favorite = patch.favorite;
        existing.updated_at = nowIso();
        existing.revision += 1;
        return json(existing);
      }
      if (method === "DELETE") {
        notes.delete(noteId);
        return json(undefined, 204);
      }
    }

    // Files & folders + magic-link shares
    if (method === "GET" && rest === "files/snapshot") {
      const wsFolders = [...fileFolders.values()].filter((f) => f.workspace_id === workspaceId);
      const wsFiles = [...files.values()]
        .filter((f) => f.asset.workspace_id === workspaceId)
        .map((f) => f.asset);
      const activeFiles = wsFiles.filter(
        (f) => (f.deleted_at ?? null) === null && (f.archived_at ?? null) === null,
      );
      const archivedFiles = wsFiles
        .filter((f) => (f.deleted_at ?? null) === null && (f.archived_at ?? null) !== null)
        .sort((a, b) => ((a.archived_at ?? "") < (b.archived_at ?? "") ? 1 : -1));
      const trashedFiles = wsFiles
        .filter((f) => (f.deleted_at ?? null) !== null)
        .sort((a, b) => ((a.deleted_at ?? "") < (b.deleted_at ?? "") ? 1 : -1));
      const wsShares = [...folderShares.values()]
        .filter((s) => s.share.workspace_id === workspaceId && s.share.revoked_at === null)
        .map((s) => s.share);
      const totalBytes = activeFiles.reduce((sum, f) => sum + f.size_bytes, 0);
      return json({
        folders: wsFolders,
        files: activeFiles,
        archived_files: archivedFiles,
        trashed_files: trashedFiles,
        shares: wsShares,
        total_bytes: totalBytes,
      });
    }

    if (method === "POST" && rest === "file-folders") {
      const draft = req.postDataJSON() as { name: string; parent_id?: string | null };
      const trimmed = draft.name.trim();
      const parentId = draft.parent_id ?? null;
      const dup = [...fileFolders.values()].some(
        (f) =>
          f.workspace_id === workspaceId &&
          f.parent_id === parentId &&
          f.name.toLowerCase() === trimmed.toLowerCase(),
      );
      if (dup) {
        return json({ kind: "conflict", field: "name", message: "is already in use" }, 409);
      }
      const now = nowIso();
      const created: FileFolderDto = {
        id: nextUuid(),
        workspace_id: workspaceId,
        parent_id: parentId,
        name: trimmed,
        created_at: now,
        updated_at: now,
        revision: 1,
      };
      fileFolders.set(created.id, created);
      return json(created, 201);
    }

    const ffSharesMatch = /^file-folders\/([^/]+)\/shares$/.exec(rest);
    if (ffSharesMatch) {
      const folderId = decodeURIComponent(ffSharesMatch[1] ?? "");
      const folder = fileFolders.get(folderId);
      if (!folder || folder.workspace_id !== workspaceId) {
        return json({ kind: "not_found", entity: "file_folder" }, 404);
      }
      if (method === "GET") {
        const list = [...folderShares.values()]
          .filter((s) => s.share.folder_id === folderId && s.share.revoked_at === null)
          .map((s) => s.share);
        return json({ shares: list });
      }
      if (method === "POST") {
        const body = req.postDataJSON() as { password?: string | null; expires_at?: string | null };
        const now = nowIso();
        const shareToken = `share-${nextUuid()}`;
        const pwd = body.password && body.password.length > 0 ? body.password : null;
        const created: FolderShareDto = {
          id: nextUuid(),
          workspace_id: workspaceId,
          folder_id: folderId,
          token: shareToken,
          has_password: Boolean(pwd),
          expires_at: body.expires_at ?? null,
          revoked_at: null,
          created_at: now,
          updated_at: now,
        };
        folderShares.set(shareToken, { share: created, password: pwd, grants: new Set() });
        return json(created, 201);
      }
    }

    const shareItemMatch = /^file-shares\/([^/]+)$/.exec(rest);
    if (shareItemMatch) {
      const shareId = decodeURIComponent(shareItemMatch[1] ?? "");
      const stored = [...folderShares.values()].find(
        (s) => s.share.id === shareId && s.share.workspace_id === workspaceId,
      );
      if (!stored || stored.share.revoked_at !== null) {
        return json({ kind: "not_found", entity: "share" }, 404);
      }
      if (method === "PATCH") {
        const body = req.postDataJSON() as { password?: string | null; expires_at?: string | null };
        if ("password" in body) {
          stored.password = body.password && body.password.length > 0 ? body.password : null;
          stored.share.has_password = Boolean(stored.password);
          stored.grants.clear();
        }
        if ("expires_at" in body) {
          stored.share.expires_at = body.expires_at ?? null;
        }
        stored.share.updated_at = nowIso();
        return json(stored.share);
      }
      if (method === "DELETE") {
        stored.share.revoked_at = nowIso();
        stored.grants.clear();
        return json(undefined, 204);
      }
    }

    const ffMatch = /^file-folders\/([^/]+)$/.exec(rest);
    if (ffMatch) {
      const folderId = decodeURIComponent(ffMatch[1] ?? "");
      const existing = fileFolders.get(folderId);
      if (!existing || existing.workspace_id !== workspaceId) {
        return json({ kind: "not_found", entity: "file_folder" }, 404);
      }
      if (method === "PATCH") {
        const patch = req.postDataJSON() as { name?: string; parent_id?: string | null };
        if (patch.name !== undefined) existing.name = patch.name.trim();
        if ("parent_id" in patch) existing.parent_id = patch.parent_id ?? null;
        existing.updated_at = nowIso();
        existing.revision += 1;
        return json(existing);
      }
      if (method === "DELETE") {
        const now = nowIso();
        const subtree = collectFileSubtree(folderId);
        const trashedFileIds: string[] = [];
        for (const [fid, f] of files.entries()) {
          if (f.asset.folder_id && subtree.has(f.asset.folder_id)) {
            f.asset.folder_id = null;
            if ((f.asset.deleted_at ?? null) === null) {
              f.asset.deleted_at = now;
              f.asset.updated_at = now;
              f.asset.revision += 1;
              trashedFileIds.push(fid);
            }
          }
        }
        for (const id of subtree) fileFolders.delete(id);
        return json({ deleted_folder_ids: [...subtree], trashed_file_ids: trashedFileIds });
      }
    }

    if (method === "DELETE" && rest === "files/trash") {
      let deleted = 0;
      for (const [id, f] of [...files.entries()]) {
        if (f.asset.workspace_id === workspaceId && (f.asset.deleted_at ?? null) !== null) {
          files.delete(id);
          deleted += 1;
        }
      }
      return json({ deleted });
    }

    if (method === "POST" && rest === "files") {
      const rawBuf = req.postDataBuffer();
      if (!rawBuf) return json({ kind: "invalid_input", field: "file", message: "missing" }, 400);
      const webReq = new Request(req.url(), {
        method: "POST",
        headers: req.headers(),
        body: new Uint8Array(rawBuf),
      });
      const form = await webReq.formData();
      const uploaded = form.get("file");
      if (!(uploaded instanceof File)) {
        return json(
          { kind: "invalid_input", field: "file", message: "missing uploaded file" },
          400,
        );
      }
      const folderField = form.get("folder_id");
      const targetFolderId =
        typeof folderField === "string" && folderField.trim().length > 0
          ? folderField.trim()
          : null;
      const bytes = Buffer.from(await uploaded.arrayBuffer());
      const now = nowIso();
      const mime = uploaded.type || "application/octet-stream";
      const asset: FileAssetDto = {
        id: nextUuid(),
        workspace_id: workspaceId,
        folder_id: targetFolderId,
        name: uploaded.name,
        mime_type: mime,
        kind: detectFileKind(uploaded.name, mime),
        size_bytes: bytes.length,
        sha256: "0".repeat(64),
        favorite: false,
        archived_at: null,
        deleted_at: null,
        created_at: now,
        updated_at: now,
        revision: 1,
        linked_note_ids: [],
        attached_notes: [],
      };
      files.set(asset.id, { asset, bytes });
      return json(asset, 201);
    }

    const fileContentMatch = /^files\/([^/]+)\/content$/.exec(rest);
    if (fileContentMatch && method === "GET") {
      const fileId = decodeURIComponent(fileContentMatch[1] ?? "");
      const stored = files.get(fileId);
      if (!stored || stored.asset.workspace_id !== workspaceId) {
        return json({ kind: "not_found", entity: "file" }, 404);
      }
      return route.fulfill({
        status: 200,
        contentType: stored.asset.mime_type,
        body: stored.bytes,
      });
    }

    const fileNoteLinkMatch = /^files\/([^/]+)\/notes\/link$/.exec(rest);
    if (fileNoteLinkMatch && method === "POST") {
      const fileId = decodeURIComponent(fileNoteLinkMatch[1] ?? "");
      const stored = files.get(fileId);
      if (!stored || stored.asset.workspace_id !== workspaceId) {
        return json({ kind: "not_found", entity: "file" }, 404);
      }
      const { note_id } = req.postDataJSON() as { note_id: string };
      const idx = stored.asset.linked_note_ids.indexOf(note_id);
      if (idx >= 0) stored.asset.linked_note_ids.splice(idx, 1);
      else stored.asset.linked_note_ids.unshift(note_id);
      return json({ linked_note_ids: stored.asset.linked_note_ids });
    }

    const fileNotesCreateMatch = /^files\/([^/]+)\/notes$/.exec(rest);
    if (fileNotesCreateMatch && method === "POST") {
      const fileId = decodeURIComponent(fileNotesCreateMatch[1] ?? "");
      const stored = files.get(fileId);
      if (!stored || stored.asset.workspace_id !== workspaceId) {
        return json({ kind: "not_found", entity: "file" }, 404);
      }
      const body = req.postDataJSON() as { title: string; format: "md" | "txt"; body: string };
      const created: FileAttachedNoteDto = {
        id: nextUuid(),
        file_id: fileId,
        workspace_id: workspaceId,
        title: body.title.trim(),
        format: body.format,
        body: body.body.trim(),
        created_at: nowIso(),
      };
      stored.asset.attached_notes.unshift(created);
      return json(created, 201);
    }

    const fileNoteDeleteMatch = /^files\/([^/]+)\/notes\/([^/]+)$/.exec(rest);
    if (fileNoteDeleteMatch && method === "DELETE") {
      const fileId = decodeURIComponent(fileNoteDeleteMatch[1] ?? "");
      const noteId = decodeURIComponent(fileNoteDeleteMatch[2] ?? "");
      const stored = files.get(fileId);
      if (!stored || stored.asset.workspace_id !== workspaceId) {
        return json({ kind: "not_found", entity: "file" }, 404);
      }
      stored.asset.attached_notes = stored.asset.attached_notes.filter((n) => n.id !== noteId);
      return json(undefined, 204);
    }

    const fileActionMatch = /^files\/([^/]+)\/(archive|unarchive|trash|restore)$/.exec(rest);
    if (fileActionMatch && method === "POST") {
      const fileId = decodeURIComponent(fileActionMatch[1] ?? "");
      const action = fileActionMatch[2];
      const stored = files.get(fileId);
      if (!stored || stored.asset.workspace_id !== workspaceId) {
        return json({ kind: "not_found", entity: "file" }, 404);
      }
      const now = nowIso();
      if (action === "archive") {
        if ((stored.asset.deleted_at ?? null) !== null) {
          return json({ kind: "file_trashed", message: "cannot archive trashed file" }, 409);
        }
        if ((stored.asset.archived_at ?? null) !== null) {
          return json({ kind: "file_archived", message: "file already archived" }, 409);
        }
        stored.asset.archived_at = now;
      } else if (action === "unarchive") {
        if ((stored.asset.deleted_at ?? null) !== null) {
          return json({ kind: "file_trashed", message: "cannot unarchive trashed file" }, 409);
        }
        if ((stored.asset.archived_at ?? null) === null) {
          return json({ kind: "file_not_archived", message: "file is not archived" }, 409);
        }
        stored.asset.archived_at = null;
        if (stored.asset.folder_id && !fileFolders.has(stored.asset.folder_id)) {
          stored.asset.folder_id = null;
        }
      } else if (action === "trash") {
        if ((stored.asset.deleted_at ?? null) !== null) {
          return json({ kind: "file_trashed", message: "file already in trash" }, 409);
        }
        stored.asset.deleted_at = now;
      } else {
        if ((stored.asset.deleted_at ?? null) === null) {
          return json({ kind: "file_not_trashed", message: "file is not in trash" }, 409);
        }
        stored.asset.deleted_at = null;
        stored.asset.archived_at = null;
        if (stored.asset.folder_id && !fileFolders.has(stored.asset.folder_id)) {
          stored.asset.folder_id = null;
        }
      }
      stored.asset.updated_at = now;
      stored.asset.revision += 1;
      return json(stored.asset);
    }

    const fileMatch = /^files\/([^/]+)$/.exec(rest);
    if (fileMatch) {
      const fileId = decodeURIComponent(fileMatch[1] ?? "");
      const stored = files.get(fileId);
      if (!stored || stored.asset.workspace_id !== workspaceId) {
        return json({ kind: "not_found", entity: "file" }, 404);
      }
      if (method === "PATCH") {
        if ((stored.asset.deleted_at ?? null) !== null) {
          return json({ kind: "file_trashed", message: "file is in trash" }, 409);
        }
        if ((stored.asset.archived_at ?? null) !== null) {
          return json({ kind: "file_archived", message: "file is archived" }, 409);
        }
        const patch = req.postDataJSON() as {
          name?: string;
          folder_id?: string | null;
          favorite?: boolean;
        };
        if (patch.name !== undefined) {
          stored.asset.name = patch.name.trim();
          stored.asset.kind = detectFileKind(stored.asset.name, stored.asset.mime_type);
        }
        if ("folder_id" in patch) stored.asset.folder_id = patch.folder_id ?? null;
        if (patch.favorite !== undefined) stored.asset.favorite = patch.favorite;
        stored.asset.updated_at = nowIso();
        stored.asset.revision += 1;
        return json(stored.asset);
      }
      if (method === "DELETE") {
        if ((stored.asset.deleted_at ?? null) === null) {
          return json({ kind: "file_not_trashed", message: "file must be in trash first" }, 409);
        }
        files.delete(fileId);
        return json(undefined, 204);
      }
    }

    if (method === "GET" && rest === "projects/snapshot") {
      const wsProjects = [...projects.values()].filter(
        (d) => d.project.workspace_id === workspaceId,
      );
      return json({
        projects: wsProjects.filter((d) => d.project.deleted_at === null),
        trashed_projects: wsProjects
          .filter((d) => d.project.deleted_at !== null)
          .map((d) => d.project),
      });
    }

    if (method === "DELETE" && rest === "projects/trash") {
      let deleted = 0;
      for (const [id, d] of [...projects.entries()]) {
        if (d.project.workspace_id === workspaceId && d.project.deleted_at !== null) {
          projects.delete(id);
          deleted += 1;
        }
      }
      return json({ deleted });
    }

    if (rest === "projects" && method === "POST") {
      const draft = req.postDataJSON() as ProjectDraftInput;
      const now = nowIso();
      const projectId = nextUuid();
      const cols: BoardColumnDto[] = [
        {
          id: nextUuid(),
          project_id: projectId,
          name: "To do",
          category: "todo",
          rank: 1000,
          created_at: now,
          updated_at: now,
          revision: 1,
        },
        {
          id: nextUuid(),
          project_id: projectId,
          name: "In progress",
          category: "in_progress",
          rank: 2000,
          created_at: now,
          updated_at: now,
          revision: 1,
        },
        {
          id: nextUuid(),
          project_id: projectId,
          name: "Done",
          category: "done",
          rank: 3000,
          created_at: now,
          updated_at: now,
          revision: 1,
        },
      ];
      const details: ProjectDetailsDto = {
        project: {
          id: projectId,
          workspace_id: workspaceId,
          key: (draft.key?.trim() || suggestKey(draft.name)).toUpperCase(),
          name: draft.name.trim(),
          summary: draft.summary?.trim() ?? "",
          description_md: draft.description_md ?? "",
          status: (draft.status ?? "active") as ProjectStatusDto,
          priority: (draft.priority ?? "medium") as PriorityDto,
          target_date: draft.target_date ?? null,
          favorite: Boolean(draft.favorite),
          tags: draft.tags ?? [],
          next_task_seq: 1,
          archived_at: null,
          deleted_at: null,
          created_at: now,
          updated_at: now,
          revision: 1,
        },
        columns: cols,
        tasks: [],
        milestones: [],
        linked_note_ids: [],
        linked_file_ids: [],
      };
      projects.set(projectId, details);
      return json(details, 201);
    }

    const projMatch = /^projects\/([^/]+)(?:\/(.*))?$/.exec(rest);
    if (projMatch) {
      const projectId = decodeURIComponent(projMatch[1] ?? "");
      const subPath = projMatch[2] ?? "";
      const details = projects.get(projectId);
      if (!details || details.project.workspace_id !== workspaceId) {
        return json({ kind: "not_found", entity: "project" }, 404);
      }

      if (subPath === "" && method === "GET") {
        if (details.project.deleted_at !== null) {
          return json({ kind: "not_found", entity: "project" }, 404);
        }
        return json(details);
      }

      if (subPath === "" && method === "PATCH") {
        const patch = req.postDataJSON() as ProjectUpdateInput;
        const p = details.project;
        if (patch.name !== undefined) p.name = patch.name.trim();
        if (patch.key !== undefined) p.key = patch.key.trim().toUpperCase();
        if (patch.summary !== undefined) p.summary = patch.summary.trim();
        if (patch.description_md !== undefined) p.description_md = patch.description_md;
        if (patch.status !== undefined) p.status = patch.status;
        if (patch.priority !== undefined) p.priority = patch.priority;
        if ("target_date" in patch) p.target_date = patch.target_date ?? null;
        if (patch.favorite !== undefined) p.favorite = patch.favorite;
        if (patch.tags !== undefined) p.tags = patch.tags;
        p.updated_at = nowIso();
        p.revision += 1;
        return json(p);
      }

      if (subPath === "archive" && method === "POST") {
        const now = nowIso();
        details.project.archived_at = now;
        details.project.updated_at = now;
        details.project.revision += 1;
        return json(details.project);
      }

      if (subPath === "unarchive" && method === "POST") {
        details.project.archived_at = null;
        details.project.updated_at = nowIso();
        details.project.revision += 1;
        return json(details.project);
      }

      if (subPath === "trash" && method === "POST") {
        const now = nowIso();
        details.project.deleted_at = now;
        details.project.updated_at = now;
        details.project.revision += 1;
        return json(details.project);
      }

      if (subPath === "restore" && method === "POST") {
        details.project.deleted_at = null;
        details.project.updated_at = nowIso();
        details.project.revision += 1;
        return json(details);
      }

      if (subPath === "" && method === "DELETE") {
        projects.delete(projectId);
        return json(undefined, 204);
      }

      if (subPath === "tasks" && method === "POST") {
        const draft = req.postDataJSON() as {
          title: string;
          description_md?: string;
          column_id?: string | null;
          priority?: PriorityDto;
          due_date?: string | null;
          tags?: string[];
        };
        const now = nowIso();
        const colId = draft.column_id ?? details.columns[0]?.id ?? "";
        const seqNum = details.project.next_task_seq;
        details.project.next_task_seq += 1;
        const maxRank = details.tasks
          .filter((t) => t.column_id === colId)
          .reduce((m, t) => Math.max(m, t.rank), 0);
        const task: TaskDto = {
          id: nextUuid(),
          workspace_id: workspaceId,
          project_id: projectId,
          column_id: colId,
          identifier: `${details.project.key}-${seqNum}`,
          title: draft.title.trim(),
          description_md: draft.description_md ?? "",
          priority: draft.priority ?? "medium",
          due_date: draft.due_date ?? null,
          rank: maxRank + 1000,
          tags: draft.tags ?? [],
          subtasks: [],
          created_at: now,
          updated_at: now,
          revision: 1,
        };
        details.tasks.push(task);
        return json(task, 201);
      }

      const taskMatch = /^tasks\/([^/]+)(?:\/(.*))?$/.exec(subPath);
      if (taskMatch) {
        const taskId = decodeURIComponent(taskMatch[1] ?? "");
        const taskSub = taskMatch[2] ?? "";
        const task = details.tasks.find((t) => t.id === taskId);
        if (!task) return json({ kind: "not_found", entity: "task" }, 404);

        if (taskSub === "" && method === "PATCH") {
          const patch = req.postDataJSON() as {
            title?: string;
            description_md?: string;
            column_id?: string;
            priority?: PriorityDto;
            due_date?: string | null;
            tags?: string[];
          };
          if (patch.title !== undefined) task.title = patch.title.trim();
          if (patch.description_md !== undefined) task.description_md = patch.description_md;
          if (patch.column_id !== undefined) task.column_id = patch.column_id;
          if (patch.priority !== undefined) task.priority = patch.priority;
          if ("due_date" in patch) task.due_date = patch.due_date ?? null;
          if (patch.tags !== undefined) task.tags = patch.tags;
          task.updated_at = nowIso();
          task.revision += 1;
          return json(task);
        }

        if (taskSub === "move" && method === "POST") {
          const body = req.postDataJSON() as {
            column_id: string;
            before_task_id?: string | null;
          };
          const colTasks = details.tasks
            .filter((t) => t.column_id === body.column_id && t.id !== task.id)
            .sort((a, b) => a.rank - b.rank);
          const idx = body.before_task_id
            ? colTasks.findIndex((t) => t.id === body.before_task_id)
            : -1;
          const insertAt = idx < 0 ? colTasks.length : idx;
          const prev = colTasks[insertAt - 1]?.rank;
          const next = colTasks[insertAt]?.rank;
          task.column_id = body.column_id;
          if (prev !== undefined && next !== undefined) task.rank = Math.floor((prev + next) / 2);
          else if (prev !== undefined) task.rank = prev + 1000;
          else if (next !== undefined) task.rank = next - 1000;
          else task.rank = 1000;
          task.updated_at = nowIso();
          task.revision += 1;
          return json({ task, rebalanced_tasks: null });
        }

        if (taskSub === "" && method === "DELETE") {
          details.tasks = details.tasks.filter((t) => t.id !== taskId);
          return json(undefined, 204);
        }

        if (taskSub === "subtasks" && method === "POST") {
          const body = req.postDataJSON() as { title: string; done?: boolean };
          const now = nowIso();
          const sub: TaskSubtaskDto = {
            id: nextUuid(),
            task_id: task.id,
            title: body.title.trim(),
            done: Boolean(body.done),
            rank: (task.subtasks[task.subtasks.length - 1]?.rank ?? 0) + 1000,
            created_at: now,
            updated_at: now,
            revision: 1,
          };
          task.subtasks.push(sub);
          return json(sub, 201);
        }

        const subMatch = /^subtasks\/([^/]+)$/.exec(taskSub);
        if (subMatch) {
          const subId = decodeURIComponent(subMatch[1] ?? "");
          const sub = task.subtasks.find((s) => s.id === subId);
          if (!sub) return json({ kind: "not_found", entity: "subtask" }, 404);
          if (method === "PATCH") {
            const patch = req.postDataJSON() as { title?: string; done?: boolean };
            if (patch.title !== undefined) sub.title = patch.title.trim();
            if (patch.done !== undefined) sub.done = patch.done;
            sub.updated_at = nowIso();
            sub.revision += 1;
            return json(sub);
          }
          if (method === "DELETE") {
            task.subtasks = task.subtasks.filter((s) => s.id !== subId);
            return json(undefined, 204);
          }
        }
      }

      if (subPath === "milestones" && method === "POST") {
        const body = req.postDataJSON() as {
          title: string;
          due_date?: string | null;
          done?: boolean;
        };
        const now = nowIso();
        const ms: ProjectMilestoneDto = {
          id: nextUuid(),
          project_id: projectId,
          title: body.title.trim(),
          due_date: body.due_date ?? null,
          done: Boolean(body.done),
          rank: (details.milestones[details.milestones.length - 1]?.rank ?? 0) + 1000,
          created_at: now,
          updated_at: now,
          revision: 1,
        };
        details.milestones.push(ms);
        return json(ms, 201);
      }

      const msMatch = /^milestones\/([^/]+)$/.exec(subPath);
      if (msMatch) {
        const msId = decodeURIComponent(msMatch[1] ?? "");
        const ms = details.milestones.find((m) => m.id === msId);
        if (!ms) return json({ kind: "not_found", entity: "milestone" }, 404);
        if (method === "PATCH") {
          const patch = req.postDataJSON() as {
            title?: string;
            due_date?: string | null;
            done?: boolean;
          };
          if (patch.title !== undefined) ms.title = patch.title.trim();
          if ("due_date" in patch) ms.due_date = patch.due_date ?? null;
          if (patch.done !== undefined) ms.done = patch.done;
          ms.updated_at = nowIso();
          ms.revision += 1;
          return json(ms);
        }
        if (method === "DELETE") {
          details.milestones = details.milestones.filter((m) => m.id !== msId);
          return json(undefined, 204);
        }
      }

      if (subPath === "notes/link" && method === "POST") {
        const { note_id } = req.postDataJSON() as { note_id: string };
        const idx = details.linked_note_ids.indexOf(note_id);
        if (idx >= 0) details.linked_note_ids.splice(idx, 1);
        else details.linked_note_ids.unshift(note_id);
        return json({ linked_note_ids: details.linked_note_ids });
      }

      if (subPath === "files/link" && method === "POST") {
        const { file_id } = req.postDataJSON() as { file_id: string };
        const idx = details.linked_file_ids.indexOf(file_id);
        if (idx >= 0) details.linked_file_ids.splice(idx, 1);
        else details.linked_file_ids.unshift(file_id);
        return json({ linked_file_ids: details.linked_file_ids });
      }
    }

    return json({ kind: "not_found", entity: "route" }, 404);
  });
}

export async function signInOnLoginPage(
  page: Page,
  email = TEST_ADMIN_EMAIL,
  password = TEST_ADMIN_PASSWORD,
) {
  await page.goto("/notes");
  await expect(page).toHaveURL(/\/login/);
  // Standalone login page renders outside the dashboard (no sidebar) and has no public registration.
  await expect(page.getByRole("navigation", { name: "Workspace" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Create account/i })).toHaveCount(0);

  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL(/\/notes$/);
  await page.getByRole("heading", { name: "No note open" }).waitFor();
}
