import {
  WorkspaceApiError,
  type AccountDto,
  type AccountRole,
  type ApiKeyInfoDto,
  type ApiKeyScope,
  type ImportWorkspaceReportDto,
  type WorkspaceStorageStatsDto,
} from "@workspace-app/sdk";
import { Badge, Button, Kbd, cn } from "@workspace-app/ui";
import {
  Check,
  ChevronRight,
  Copy,
  Download,
  HardDrive,
  Keyboard,
  KeyRound,
  LogIn,
  LogOut,
  Monitor,
  Plug,
  ShieldCheck,
  Upload,
  UserPlus,
  UserRound,
  X,
} from "lucide-react";
import { useEffect, useId, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router";
import { useAuth } from "../../app/auth/AuthProvider";
import { Page, PageHeader } from "../../components/Page";
import { formatFileSize } from "../files/file-types";
import { useFilesWorkspace } from "../files/FilesWorkspace";
import { useNotesWorkspace } from "../notes/NotesWorkspace";
import { useProjectsWorkspace } from "../projects/ProjectsWorkspace";
import { ChangePasswordCard } from "./ChangePasswordCard";
import { SessionsCard } from "./SessionsCard";
import { McpSetupSection } from "./McpSetupSection";
import { ThemeSelector, shortcuts } from "./ThemeSelector";
import "./Settings.css";

const sections = [
  { id: "appearance", title: "Appearance", icon: Monitor },
  { id: "account", title: "Account", icon: UserRound },
  { id: "storage", title: "Data & storage", icon: HardDrive },
  { id: "shortcuts", title: "Shortcuts", icon: Keyboard },
  { id: "mcp", title: "MCP", icon: Plug },
  { id: "api", title: "API keys", icon: KeyRound },
] as const;

const keyTimestampFormatter = new Intl.DateTimeFormat("en", {
  month: "short",
  day: "numeric",
  year: "numeric",
});

function formatKeyDate(iso: string): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  return keyTimestampFormatter.format(parsed);
}

function CreateApiKeyDialog({
  workspaceId,
  onCreated,
  onClose,
}: {
  workspaceId: string;
  onCreated: (apiKey: ApiKeyInfoDto, token: string) => void;
  onClose: () => void;
}) {
  const { api } = useAuth();
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [name, setName] = useState("");
  const [scope, setScope] = useState<ApiKeyScope>("read");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const close = () => ref.current?.close();

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog || dialog.open) return;
    dialog.showModal();
    dialog.querySelector<HTMLElement>("[data-initial-focus]")?.focus();
  }, []);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;
    const trimmed = name.trim();
    if (!trimmed) {
      setError("Enter a name.");
      return;
    }
    setError("");
    setSubmitting(true);
    try {
      const created = await api.createApiKey(workspaceId, { name: trimmed, scope });
      onCreated(created.api_key, created.token);
      close();
    } catch (err) {
      setError(
        err instanceof WorkspaceApiError || err instanceof Error
          ? err.message
          : "Could not create API key.",
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <dialog ref={ref} className="settings-dialog" aria-labelledby={titleId} onClose={onClose}>
      <form onSubmit={(e) => void handleSubmit(e)}>
        <header>
          <h2 id={titleId}>Create API key</h2>
          <p>Generate a scoped bearer credential for this workspace.</p>
        </header>
        <div className="settings-dialog-fields">
          <label>
            Key name
            <input
              data-initial-focus
              required
              maxLength={120}
              value={name}
              placeholder="e.g. Claude Desktop"
              onChange={(e) => {
                setName(e.target.value);
                setError("");
              }}
            />
          </label>
          <label>
            Permissions
            <select
              value={scope}
              onChange={(e) => setScope(e.target.value === "read_write" ? "read_write" : "read")}
            >
              <option value="read">Read only</option>
              <option value="read_write">Read and write</option>
            </select>
          </label>
          {error && (
            <p role="alert" className="text-danger">
              {error}
            </p>
          )}
        </div>
        <footer>
          <Button onClick={close}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={submitting}>
            {submitting ? "Creating…" : "Create API key"}
          </Button>
        </footer>
      </form>
    </dialog>
  );
}

function RevokeApiKeyDialog({
  workspaceId,
  apiKey,
  onRevoked,
  onClose,
}: {
  workspaceId: string;
  apiKey: ApiKeyInfoDto;
  onRevoked: (keyId: string) => void;
  onClose: () => void;
}) {
  const { api } = useAuth();
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const close = () => ref.current?.close();

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog || dialog.open) return;
    dialog.showModal();
    dialog.querySelector<HTMLElement>("[data-initial-focus]")?.focus();
  }, []);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;
    setError("");
    setSubmitting(true);
    try {
      await api.revokeApiKey(workspaceId, apiKey.id);
      onRevoked(apiKey.id);
      close();
    } catch (err) {
      setError(
        err instanceof WorkspaceApiError || err instanceof Error
          ? err.message
          : "Could not revoke API key.",
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <dialog ref={ref} className="settings-dialog" aria-labelledby={titleId} onClose={onClose}>
      <form onSubmit={(e) => void handleSubmit(e)}>
        <header>
          <h2 id={titleId}>Revoke API key</h2>
          <p>
            Revoke “{apiKey.name}” ({apiKey.key_prefix}…)? Any client using this key will lose
            access immediately.
          </p>
        </header>
        {error && (
          <div className="settings-dialog-fields">
            <p role="alert" className="text-danger">
              {error}
            </p>
          </div>
        )}
        <footer>
          <Button data-initial-focus onClick={close}>
            Cancel
          </Button>
          <Button type="submit" variant="secondary" disabled={submitting}>
            {submitting ? "Revoking…" : "Revoke key"}
          </Button>
        </footer>
      </form>
    </dialog>
  );
}

function ApiKeysSection() {
  const { api, status: authStatus, workspace } = useAuth();
  const [keys, setKeys] = useState<ApiKeyInfoDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [createOpen, setCreateOpen] = useState(false);
  const [revoking, setRevoking] = useState<ApiKeyInfoDto | null>(null);
  const [revealed, setRevealed] = useState<{ id: string; name: string; token: string } | null>(
    null,
  );
  const [copied, setCopied] = useState(false);

  const workspaceId = authStatus === "authenticated" ? (workspace?.id ?? null) : null;

  useEffect(() => {
    if (!workspaceId) return;
    let cancelled = false;
    void api
      .listApiKeys(workspaceId)
      .then((list) => {
        if (cancelled) return;
        setKeys(list);
        setLoadError("");
        setLoading(false);
      })
      .catch((err) => {
        if (cancelled) return;
        setLoadError(
          err instanceof WorkspaceApiError || err instanceof Error
            ? err.message
            : "Could not load API keys.",
        );
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [api, workspaceId]);

  if (!workspaceId) {
    return (
      <div className="settings-card">
        <header className="settings-card-header">
          <div>
            <h3>Workspace API keys</h3>
            <p>Sign in to manage scoped API keys for this workspace.</p>
          </div>
          <Link
            to="/login?from=%2Fsettings%3Fsection%3Dapi"
            className="inline-flex h-8 items-center gap-1.5 rounded-md bg-primary px-3 text-sm font-medium text-on-primary hover:bg-primary-hover"
          >
            <LogIn size={15} aria-hidden /> Sign in
          </Link>
        </header>
      </div>
    );
  }

  async function handleCopyToken(token: string) {
    try {
      await navigator.clipboard.writeText(token);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // Clipboard may be unavailable in non-secure contexts.
    }
  }

  return (
    <div className="settings-card">
      <header className="settings-card-header">
        <div>
          <h3>Workspace API keys</h3>
          <p>
            Create workspace-scoped bearer credentials for CLI tools, automation, and MCP servers.
            Secrets are shown only once at creation.
          </p>
        </div>
        <Button variant="primary" onClick={() => setCreateOpen(true)}>
          Create API key
        </Button>
      </header>

      {revealed && (
        <div className="settings-token-banner" role="status">
          <div className="flex items-center justify-between gap-2">
            <p>Copy your new key for “{revealed.name}” now — it will not be shown again.</p>
            <Button
              size="sm"
              variant="ghost"
              aria-label="Dismiss new API key banner"
              onClick={() => {
                setRevealed(null);
                setCopied(false);
              }}
            >
              <X size={14} aria-hidden />
            </Button>
          </div>
          <div className="settings-token-row">
            <input
              readOnly
              aria-label="New API key token"
              value={revealed.token}
              onFocus={(e) => e.currentTarget.select()}
            />
            <Button
              size="sm"
              variant="secondary"
              onClick={() => void handleCopyToken(revealed.token)}
            >
              {copied ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />}
              {copied ? "Copied" : "Copy"}
            </Button>
          </div>
        </div>
      )}

      {loadError && (
        <p role="alert" className="text-danger">
          {loadError}
        </p>
      )}

      {loading ? (
        <p>Loading API keys…</p>
      ) : keys.length === 0 ? (
        <div className="settings-empty">
          <KeyRound aria-hidden size={22} />
          <span>No API keys yet</span>
        </div>
      ) : (
        <ul className="settings-integrations" aria-label="Workspace API keys">
          {keys.map((key) => (
            <li key={key.id}>
              <div className="min-w-0">
                <strong>{key.name}</strong>
                <p>
                  <code className="font-mono">{key.key_prefix}…</code> · Created{" "}
                  {formatKeyDate(key.created_at)}
                  {key.last_used_at
                    ? ` · Last used ${formatKeyDate(key.last_used_at)}`
                    : " · Never used"}
                </p>
              </div>
              <Badge tone={key.scope === "read_write" ? "accent" : "neutral"}>
                {key.scope === "read_write" ? "Read & write" : "Read only"}
              </Badge>
              <Button
                size="sm"
                variant="ghost"
                aria-label={`Revoke API key: ${key.name}`}
                onClick={() => setRevoking(key)}
              >
                Revoke
              </Button>
            </li>
          ))}
        </ul>
      )}

      {createOpen && (
        <CreateApiKeyDialog
          workspaceId={workspaceId}
          onCreated={(apiKey, token) => {
            setKeys((prev) => [apiKey, ...prev]);
            setRevealed({ id: apiKey.id, name: apiKey.name, token });
            setCopied(false);
          }}
          onClose={() => setCreateOpen(false)}
        />
      )}

      {revoking && (
        <RevokeApiKeyDialog
          workspaceId={workspaceId}
          apiKey={revoking}
          onRevoked={(keyId) => {
            setKeys((prev) => prev.filter((item) => item.id !== keyId));
            if (revealed?.id === keyId) {
              setRevealed(null);
            }
          }}
          onClose={() => setRevoking(null)}
        />
      )}
    </div>
  );
}

function DataStorageSection() {
  const { api, status: authStatus, workspace } = useAuth();
  const { retryLoad: reloadNotes } = useNotesWorkspace();
  const { retryLoad: reloadProjects } = useProjectsWorkspace();
  const { refreshSnapshot: reloadFiles } = useFilesWorkspace();

  const workspaceId = authStatus === "authenticated" ? (workspace?.id ?? null) : null;
  const [stats, setStats] = useState<WorkspaceStorageStatsDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [refreshNonce, setRefreshNonce] = useState(0);

  const [exporting, setExporting] = useState(false);
  const [importing, setImporting] = useState(false);
  const [applyingImport, setApplyingImport] = useState(false);
  const [actionError, setActionError] = useState("");
  const [previewImport, setPreviewImport] = useState<{
    file: File;
    report: ImportWorkspaceReportDto;
  } | null>(null);
  const [appliedReport, setAppliedReport] = useState<ImportWorkspaceReportDto | null>(null);

  const importInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!workspaceId) return;
    let cancelled = false;
    void api
      .getStorageStats(workspaceId)
      .then((nextStats) => {
        if (cancelled) return;
        setStats(nextStats);
        setLoadError("");
        setLoading(false);
      })
      .catch((err) => {
        if (cancelled) return;
        setLoadError(
          err instanceof WorkspaceApiError || err instanceof Error
            ? err.message
            : "Could not load storage stats.",
        );
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [api, refreshNonce, workspaceId]);

  if (!workspaceId) {
    return (
      <div className="settings-card">
        <header className="settings-card-header">
          <div>
            <h3>Workspace storage</h3>
            <p>Sign in to view workspace usage and export or import portable backups.</p>
          </div>
          <Link
            to="/login?from=%2Fsettings%3Fsection%3Dstorage"
            className="inline-flex h-8 items-center gap-1.5 rounded-md bg-primary px-3 text-sm font-medium text-on-primary hover:bg-primary-hover"
          >
            <LogIn size={15} aria-hidden /> Sign in
          </Link>
        </header>
        <dl className="settings-storage">
          <div>
            <dt>Theme preference</dt>
            <dd>Saved on this device</dd>
          </div>
          <div>
            <dt>Workspace sync</dt>
            <dd>Not signed in</dd>
          </div>
        </dl>
      </div>
    );
  }

  async function handleExport() {
    if (!workspaceId || exporting) return;
    setActionError("");
    setExporting(true);
    try {
      const blob = await api.exportWorkspace(workspaceId);
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      const dateStr = new Date().toISOString().slice(0, 10);
      anchor.href = url;
      anchor.download = `workspace-export-${dateStr}.zip`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
      setActionError(
        err instanceof WorkspaceApiError || err instanceof Error ? err.message : "Export failed.",
      );
    } finally {
      setExporting(false);
    }
  }

  async function handlePickImport(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || !workspaceId) return;
    setActionError("");
    setAppliedReport(null);
    setImporting(true);
    try {
      const report = await api.importWorkspace(workspaceId, file, "preview");
      setPreviewImport({ file, report });
    } catch (err) {
      setPreviewImport(null);
      setActionError(
        err instanceof WorkspaceApiError || err instanceof Error
          ? err.message
          : "Could not inspect ZIP archive.",
      );
    } finally {
      setImporting(false);
    }
  }

  async function handleConfirmImport() {
    if (!workspaceId || !previewImport || applyingImport) return;
    setActionError("");
    setApplyingImport(true);
    try {
      const report = await api.importWorkspace(workspaceId, previewImport.file, "apply");
      setPreviewImport(null);
      setAppliedReport(report);
      setRefreshNonce((n) => n + 1);
      reloadNotes();
      reloadProjects();
      await reloadFiles();
    } catch (err) {
      setActionError(
        err instanceof WorkspaceApiError || err instanceof Error ? err.message : "Import failed.",
      );
    } finally {
      setApplyingImport(false);
    }
  }

  return (
    <div className="settings-stack">
      <div className="settings-card">
        <h3>Workspace storage</h3>
        {loadError && (
          <p role="alert" className="text-danger">
            {loadError}
          </p>
        )}
        <dl className="settings-storage">
          <div>
            <dt>Sync & backend</dt>
            <dd>Connected · Cloudflare D1 + R2</dd>
          </div>
          <div>
            <dt>Theme preference</dt>
            <dd>Saved on this device</dd>
          </div>
          <div>
            <dt>Notes & folders</dt>
            <dd>
              {loading || !stats
                ? "Loading…"
                : `${stats.notes_count} notes (${stats.trashed_notes_count} in trash) · ${stats.folders_count} folders`}
            </dd>
          </div>
          <div>
            <dt>Projects</dt>
            <dd>
              {loading || !stats
                ? "Loading…"
                : `${stats.projects_count} projects (${stats.trashed_projects_count} in trash)`}
            </dd>
          </div>
          <div>
            <dt>Files (R2)</dt>
            <dd>
              {loading || !stats
                ? "Loading…"
                : `${stats.files_count} active (${stats.trashed_files_count} in trash) · ${formatFileSize(stats.files_bytes)} of ${formatFileSize(stats.max_files_bytes)}`}
            </dd>
          </div>
        </dl>
      </div>

      <div className="settings-card">
        <header className="settings-card-header">
          <div>
            <h3>Portable backup & export</h3>
            <p>
              Export a ZIP archive with Markdown notes, YAML frontmatter, structured project JSON,
              and original file attachments.
            </p>
          </div>
          <Button variant="secondary" disabled={exporting} onClick={() => void handleExport()}>
            <Download size={15} aria-hidden />
            {exporting ? "Exporting…" : "Export workspace (.zip)"}
          </Button>
        </header>
      </div>

      <div className="settings-card">
        <header className="settings-card-header">
          <div>
            <h3>Import from ZIP</h3>
            <p>
              Preview and import a workspace backup ZIP or a folder of Markdown notes into this
              workspace without overwriting existing items.
            </p>
          </div>
          <div>
            <input
              ref={importInputRef}
              type="file"
              accept=".zip,application/zip"
              className="sr-only"
              aria-label="Choose ZIP archive to import"
              onChange={(e) => void handlePickImport(e)}
            />
            <Button
              variant="secondary"
              disabled={importing || applyingImport}
              onClick={() => importInputRef.current?.click()}
            >
              <Upload size={15} aria-hidden />
              {importing ? "Inspecting…" : "Choose ZIP archive…"}
            </Button>
          </div>
        </header>

        {actionError && (
          <p role="alert" className="text-danger">
            {actionError}
          </p>
        )}

        {previewImport && (
          <div className="settings-token-banner" role="region" aria-label="Import preview">
            <p>
              Ready to import from{" "}
              <strong>
                {previewImport.report.source_format === "workspace_export"
                  ? "Workspace export"
                  : "Markdown bundle"}
              </strong>{" "}
              ({previewImport.file.name}): {previewImport.report.folders_imported} folders,{" "}
              {previewImport.report.notes_imported} notes, {previewImport.report.projects_imported}{" "}
              projects, {previewImport.report.files_imported} files.
            </p>
            {previewImport.report.warnings.length > 0 && (
              <ul className="list-disc pl-5 text-xs text-muted">
                {previewImport.report.warnings.map((w, idx) => (
                  <li key={idx}>{w}</li>
                ))}
              </ul>
            )}
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                variant="primary"
                disabled={applyingImport}
                onClick={() => void handleConfirmImport()}
              >
                {applyingImport ? "Importing…" : "Confirm import"}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                disabled={applyingImport}
                onClick={() => setPreviewImport(null)}
              >
                Cancel
              </Button>
            </div>
          </div>
        )}

        {appliedReport && (
          <p role="status" className="text-sm text-accent">
            Import complete: {appliedReport.folders_imported} folders,{" "}
            {appliedReport.notes_imported} notes, {appliedReport.projects_imported} projects,{" "}
            {appliedReport.files_imported} files added.
          </p>
        )}
      </div>
    </div>
  );
}

function CreateAccountDialog({
  onCreated,
  onClose,
}: {
  onCreated: (account: AccountDto) => void;
  onClose: () => void;
}) {
  const { api } = useAuth();
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<AccountRole>("member");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const close = () => ref.current?.close();

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog || dialog.open) return;
    dialog.showModal();
    dialog.querySelector<HTMLElement>("[data-initial-focus]")?.focus();
  }, []);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;
    setError("");
    setSubmitting(true);
    try {
      const created = await api.createAccount({
        display_name: displayName,
        email,
        password,
        role,
      });
      onCreated(created.account);
      close();
    } catch (err) {
      if (err instanceof WorkspaceApiError) {
        setError(err.message);
      } else if (err instanceof Error && err.message) {
        setError(err.message);
      } else {
        setError("Could not create account.");
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <dialog ref={ref} className="settings-dialog" aria-labelledby={titleId} onClose={onClose}>
      <form onSubmit={(e) => void handleSubmit(e)}>
        <header>
          <h2 id={titleId}>Create account</h2>
          <p>Provision a new user account and default workspace.</p>
        </header>
        <div className="settings-dialog-fields">
          <label>
            Display name
            <input
              data-initial-focus
              required
              maxLength={80}
              value={displayName}
              placeholder="Grace Hopper"
              onChange={(e) => {
                setDisplayName(e.target.value);
                setError("");
              }}
            />
          </label>
          <label>
            Email
            <input
              type="email"
              required
              value={email}
              placeholder="user@example.com"
              onChange={(e) => {
                setEmail(e.target.value);
                setError("");
              }}
            />
          </label>
          <label>
            Temporary password
            <input
              type="password"
              required
              minLength={12}
              value={password}
              placeholder="At least 12 characters"
              onChange={(e) => {
                setPassword(e.target.value);
                setError("");
              }}
            />
          </label>
          <label>
            Role
            <select
              value={role}
              onChange={(e) => setRole(e.target.value === "admin" ? "admin" : "member")}
            >
              <option value="member">Member</option>
              <option value="admin">Superuser (Admin)</option>
            </select>
          </label>
          {error && <p role="alert">{error}</p>}
        </div>
        <footer>
          <Button onClick={close}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={submitting}>
            {submitting ? "Creating…" : "Create account"}
          </Button>
        </footer>
      </form>
    </dialog>
  );
}

function AdminAccountsCard() {
  const { api } = useAuth();
  const [accounts, setAccounts] = useState<AccountDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [createOpen, setCreateOpen] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const list = await api.listAccounts();
        if (!cancelled) {
          setAccounts(list);
          setLoading(false);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Could not load accounts.");
          setLoading(false);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [api]);

  return (
    <div className="settings-card">
      <header className="settings-card-header">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h3>Manage accounts</h3>
            <Badge>Superuser</Badge>
          </div>
          <p>
            Public registration is closed. Only superusers can create new accounts for this
            instance.
          </p>
        </div>
        <Button variant="primary" onClick={() => setCreateOpen(true)}>
          <UserPlus size={15} aria-hidden /> Create account
        </Button>
      </header>

      {error && (
        <p role="alert" className="text-danger">
          {error}
        </p>
      )}

      {loading ? (
        <p>Loading accounts…</p>
      ) : (
        <ul className="settings-integrations" aria-label="Provisioned accounts">
          {accounts.map((item) => (
            <li key={item.id}>
              <div className="min-w-0">
                <strong>{item.display_name}</strong>
                <p>{item.email}</p>
              </div>
              <Badge>{item.role === "admin" ? "Superuser" : "Member"}</Badge>
            </li>
          ))}
        </ul>
      )}

      {createOpen && (
        <CreateAccountDialog
          onCreated={(created) => setAccounts((current) => [...current, created])}
          onClose={() => setCreateOpen(false)}
        />
      )}
    </div>
  );
}

export function SettingsPage() {
  const [params] = useSearchParams();
  const { account, isAdmin, status: authStatus, logout } = useAuth();
  const section = sections.find((entry) => entry.id === params.get("section")) ?? sections[0];
  const sectionId = useId();
  const [sessionsVersion, setSessionsVersion] = useState(0);

  return (
    <Page className="settings-page max-w-6xl">
      <PageHeader title="Settings" />
      <div className="settings-layout">
        <nav className="settings-navigation" aria-label="Settings sections">
          {sections.map(({ id, title, icon: Icon }) => (
            <Link
              key={id}
              to={id === "appearance" ? "/settings" : `/settings?section=${id}`}
              aria-current={id === section.id ? "page" : undefined}
              className={cn(id === section.id && "bg-accent-subtle font-semibold")}
            >
              <Icon size={16} aria-hidden />
              <span>{title}</span>
              <ChevronRight className="settings-nav-chevron" size={14} aria-hidden />
            </Link>
          ))}
        </nav>

        <section className="settings-content" aria-labelledby={sectionId}>
          <h2 id={sectionId}>{section.title}</h2>
          {section.id === "appearance" && (
            <div className="settings-card">
              <h3>Color theme</h3>
              <ThemeSelector />
            </div>
          )}
          {section.id === "account" && (
            <div className="settings-stack">
              <div className="settings-card">
                {authStatus === "authenticated" && account ? (
                  <>
                    <div className="settings-profile">
                      <span className="settings-profile-icon">
                        {isAdmin ? (
                          <ShieldCheck aria-hidden size={22} />
                        ) : (
                          <UserRound aria-hidden size={22} />
                        )}
                      </span>
                      <div className="min-w-0 flex-1">
                        <h3>{account.display_name}</h3>
                        <p>{account.email}</p>
                      </div>
                      <Badge>{isAdmin ? "Superuser" : "Member"}</Badge>
                      <Button variant="secondary" onClick={() => void logout()}>
                        <LogOut size={15} aria-hidden /> Sign out
                      </Button>
                    </div>
                    <p>
                      Signed in against the centralized Workspace API. Your notes stay synced across
                      web and desktop.
                    </p>
                  </>
                ) : (
                  <>
                    <div className="settings-profile">
                      <span className="settings-profile-icon">
                        <UserRound aria-hidden size={22} />
                      </span>
                      <div className="min-w-0 flex-1">
                        <h3>Not signed in</h3>
                        <p>Sign in with an account created by your instance administrator.</p>
                      </div>
                      <Link
                        to="/login?from=%2Fsettings%3Fsection%3Daccount"
                        className="inline-flex h-8 items-center gap-1.5 rounded-md bg-primary px-3 text-sm font-medium text-on-primary hover:bg-primary-hover"
                      >
                        <LogIn size={15} aria-hidden /> Sign in
                      </Link>
                    </div>
                  </>
                )}
              </div>

              {authStatus === "authenticated" && (
                <ChangePasswordCard onChanged={() => setSessionsVersion((value) => value + 1)} />
              )}
              {authStatus === "authenticated" && <SessionsCard version={sessionsVersion} />}
              {authStatus === "authenticated" && isAdmin && <AdminAccountsCard />}
            </div>
          )}
          {section.id === "storage" && <DataStorageSection />}
          {section.id === "shortcuts" && (
            <ul className="settings-card settings-shortcuts">
              {shortcuts.map((shortcut) => (
                <li key={shortcut.action}>
                  <span>{shortcut.action}</span>
                  <span className="flex gap-1">
                    {shortcut.keys.map((key) => (
                      <Kbd key={key}>{key}</Kbd>
                    ))}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {section.id === "mcp" && <McpSetupSection />}
          {section.id === "api" && <ApiKeysSection />}
        </section>
      </div>
    </Page>
  );
}
