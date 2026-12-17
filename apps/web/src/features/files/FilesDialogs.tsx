import type {
  CreateFolderShareInput,
  FolderShareDto,
  UpdateFolderShareInput,
} from "@workspace-app/sdk";
import { Badge, Button, IconButton } from "@workspace-app/ui";
import { Check, Copy, Eye, EyeOff, Globe, Link2, Lock, Trash2, X } from "lucide-react";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { formatModified, isFolderDescendantOrSelf, type ExplorerFolder } from "./file-types";

function FilesDialog({
  title,
  kind = "folder",
  onClose,
  children,
}: {
  title: string;
  kind?: "folder" | "share";
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog || dialog.open) return;
    dialog.showModal();
    dialog.querySelector<HTMLElement>("[data-initial-focus]")?.focus();
  }, []);

  const close = () => ref.current?.close();

  return (
    <dialog
      ref={ref}
      className="files-dialog"
      data-kind={kind}
      aria-labelledby={id}
      onClose={onClose}
    >
      <header className="files-dialog-heading">
        <h2 id={id} tabIndex={-1} data-initial-focus="">
          {title}
        </h2>
        <IconButton label="Close" onClick={close}>
          <X aria-hidden size={17} />
        </IconButton>
      </header>
      {children}
    </dialog>
  );
}

export function RenameEntryDialog({
  kind,
  initialName,
  onRename,
  onClose,
}: {
  kind: "folder" | "file";
  initialName: string;
  onRename: (name: string) => Promise<string | undefined>;
  onClose: () => void;
}) {
  const [name, setName] = useState(initialName);
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const inputId = useId();
  const errorId = useId();

  return (
    <FilesDialog title={kind === "folder" ? "Rename folder" : "Rename file"} onClose={onClose}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (submitting) return;
          const dialog = event.currentTarget.closest("dialog");
          const value = name.trim();
          if (!value) {
            setError("Enter a name.");
            return;
          }
          setSubmitting(true);
          void onRename(value)
            .then((message) => {
              if (message) setError(message);
              else dialog?.close();
            })
            .finally(() => setSubmitting(false));
        }}
      >
        <div className="files-folder-field">
          <label htmlFor={inputId}>{kind === "folder" ? "Folder name" : "File name"}</label>
          <input
            data-initial-focus
            id={inputId}
            maxLength={120}
            value={name}
            aria-invalid={Boolean(error)}
            aria-describedby={error ? errorId : undefined}
            onChange={(event) => {
              setName(event.target.value);
              setError("");
            }}
          />
          {error && (
            <p className="text-danger text-sm" id={errorId} role="alert">
              {error}
            </p>
          )}
        </div>
        <footer className="files-dialog-footer">
          <Button onClick={(event) => event.currentTarget.closest("dialog")?.close()}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" disabled={submitting}>
            {submitting ? "Saving…" : "Save name"}
          </Button>
        </footer>
      </form>
    </FilesDialog>
  );
}

export function MoveEntryDialog({
  entryKind,
  entryId,
  entryName,
  currentParentId,
  folders,
  onMove,
  onClose,
}: {
  entryKind: "folder" | "file";
  entryId: string;
  entryName: string;
  currentParentId: string | null;
  folders: ExplorerFolder[];
  onMove: (targetFolderId: string | null) => Promise<string | undefined>;
  onClose: () => void;
}) {
  const [destination, setDestination] = useState(currentParentId ?? "__root__");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const selectId = useId();

  const validDestinations = folders.filter((folder) => {
    if (entryKind === "folder") {
      return !isFolderDescendantOrSelf(folders, folder.id, entryId);
    }
    return true;
  });

  return (
    <FilesDialog title={`Move "${entryName}"`} onClose={onClose}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (submitting) return;
          const dialog = event.currentTarget.closest("dialog");
          const targetId = destination === "__root__" ? null : destination;
          setSubmitting(true);
          void onMove(targetId)
            .then((message) => {
              if (message) setError(message);
              else dialog?.close();
            })
            .finally(() => setSubmitting(false));
        }}
      >
        <div className="files-folder-field">
          <label htmlFor={selectId}>Destination</label>
          <select
            data-initial-focus
            id={selectId}
            className="files-dialog-select"
            value={destination}
            onChange={(event) => {
              setDestination(event.target.value);
              setError("");
            }}
          >
            <option value="__root__">All files</option>
            {validDestinations.map((folder) => (
              <option key={folder.id} value={folder.id}>
                {folder.name}
              </option>
            ))}
          </select>
          {error && (
            <p className="text-danger text-sm" role="alert">
              {error}
            </p>
          )}
        </div>
        <footer className="files-dialog-footer">
          <Button onClick={(event) => event.currentTarget.closest("dialog")?.close()}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" disabled={submitting}>
            {submitting ? "Moving…" : "Move"}
          </Button>
        </footer>
      </form>
    </FilesDialog>
  );
}

export function DeleteEntryDialog({
  kind,
  name,
  itemCount,
  onConfirm,
  onClose,
}: {
  kind: "folder" | "file";
  name: string;
  itemCount?: number | undefined;
  onConfirm: () => Promise<string | undefined>;
  onClose: () => void;
}) {
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  return (
    <FilesDialog title={kind === "folder" ? "Delete folder?" : "Delete file?"} onClose={onClose}>
      <div className="files-folder-field">
        <p className="files-delete-copy">
          {kind === "folder" ? (
            <>
              Delete <strong>{name}</strong>
              {itemCount && itemCount > 0
                ? ` and move its ${itemCount} contained ${itemCount === 1 ? "item" : "items"} to Trash`
                : ""}
              ? Any active magic links for this folder will stop working.
            </>
          ) : (
            <>
              Move <strong>{name}</strong> to Trash? You can restore it later from Trash.
            </>
          )}
        </p>
        {error && (
          <p className="text-danger text-sm" role="alert">
            {error}
          </p>
        )}
      </div>
      <footer className="files-dialog-footer">
        <Button data-initial-focus onClick={(e) => e.currentTarget.closest("dialog")?.close()}>
          Cancel
        </Button>
        <Button
          variant="primary"
          className="files-btn-danger"
          disabled={submitting}
          onClick={(event) => {
            if (submitting) return;
            const dialog = event.currentTarget.closest("dialog");
            setSubmitting(true);
            void onConfirm()
              .then((message) => {
                if (message) setError(message);
                else dialog?.close();
              })
              .finally(() => setSubmitting(false));
          }}
        >
          {submitting ? "Deleting…" : "Delete"}
        </Button>
      </footer>
    </FilesDialog>
  );
}

type ExpiryOption = "never" | "24h" | "7d" | "30d";

function expiryIsoFromOption(option: ExpiryOption): string | null {
  if (option === "never") return null;
  const hours = option === "24h" ? 24 : option === "7d" ? 24 * 7 : 24 * 30;
  return new Date(Date.now() + hours * 3_600_000).toISOString();
}

export function ShareFolderDialog({
  folder,
  shares,
  onCreateShare,
  onUpdateShare,
  onRevokeShare,
  onClose,
}: {
  folder: ExplorerFolder;
  shares: FolderShareDto[];
  onCreateShare: (input: CreateFolderShareInput) => Promise<FolderShareDto | string>;
  onUpdateShare: (shareId: string, input: UpdateFolderShareInput) => Promise<string | undefined>;
  onRevokeShare: (shareId: string) => Promise<string | undefined>;
  onClose: () => void;
}) {
  const [mode, setMode] = useState<"public" | "password">("public");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [expiry, setExpiry] = useState<ExpiryOption>("never");
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState("");
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [editingShareId, setEditingShareId] = useState<string | null>(null);
  const [editPassword, setEditPassword] = useState("");
  const passwordInputId = useId();
  const expirySelectId = useId();

  function buildShareUrl(token: string): string {
    return `${window.location.origin}/share/${token}`;
  }

  async function copyShareLink(share: FolderShareDto) {
    try {
      await navigator.clipboard.writeText(buildShareUrl(share.token));
      setCopiedId(share.id);
      window.setTimeout(() => {
        setCopiedId((cur) => (cur === share.id ? null : cur));
      }, 1800);
    } catch {
      // Clipboard may be unavailable in restricted contexts.
    }
  }

  async function handleCreate(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (creating) return;
    setError("");
    if (mode === "password" && password.length < 4) {
      setError("Password must be at least 4 characters.");
      return;
    }
    setCreating(true);
    try {
      const result = await onCreateShare({
        password: mode === "password" ? password : null,
        expires_at: expiryIsoFromOption(expiry),
      });
      if (typeof result === "string") {
        setError(result);
      } else {
        setPassword("");
        setMode("public");
        setExpiry("never");
        await copyShareLink(result);
      }
    } finally {
      setCreating(false);
    }
  }

  async function handleSaveSharePassword(shareId: string, nextPassword: string | null) {
    setError("");
    if (nextPassword !== null && nextPassword.length < 4) {
      setError("Password must be at least 4 characters.");
      return;
    }
    const err = await onUpdateShare(shareId, { password: nextPassword });
    if (err) {
      setError(err);
    } else {
      setEditingShareId(null);
      setEditPassword("");
    }
  }

  return (
    <FilesDialog title={`Share "${folder.name}"`} kind="share" onClose={onClose}>
      <div className="files-share-body">
        <form className="files-share-form" onSubmit={(e) => void handleCreate(e)}>
          <div className="files-share-modes" role="radiogroup" aria-label="Magic link access">
            <button
              type="button"
              role="radio"
              aria-checked={mode === "public"}
              className="files-share-mode-btn"
              data-active={mode === "public"}
              onClick={() => {
                setMode("public");
                setError("");
              }}
            >
              <Globe size={15} aria-hidden />
              <span>
                <strong>Public link</strong>
                <small>Anyone with the link can view &amp; download</small>
              </span>
            </button>

            <button
              type="button"
              role="radio"
              aria-checked={mode === "password"}
              className="files-share-mode-btn"
              data-active={mode === "password"}
              onClick={() => {
                setMode("password");
                setError("");
              }}
            >
              <Lock size={15} aria-hidden />
              <span>
                <strong>Password protected</strong>
                <small>Requires password before listing or downloading</small>
              </span>
            </button>
          </div>

          {mode === "password" && (
            <div className="files-share-field">
              <label htmlFor={passwordInputId}>Link password</label>
              <div className="files-share-password-row">
                <input
                  id={passwordInputId}
                  type={showPassword ? "text" : "password"}
                  minLength={4}
                  maxLength={128}
                  required
                  value={password}
                  placeholder="At least 4 characters"
                  onChange={(e) => {
                    setPassword(e.target.value);
                    setError("");
                  }}
                />
                <IconButton
                  label={showPassword ? "Hide password" : "Show password"}
                  onClick={() => setShowPassword((v) => !v)}
                >
                  {showPassword ? <EyeOff size={15} aria-hidden /> : <Eye size={15} aria-hidden />}
                </IconButton>
              </div>
            </div>
          )}

          <div className="files-share-inline-row">
            <div className="files-share-field flex-1">
              <label htmlFor={expirySelectId}>Expiration</label>
              <select
                id={expirySelectId}
                className="files-dialog-select"
                value={expiry}
                onChange={(e) => setExpiry(e.target.value as ExpiryOption)}
              >
                <option value="never">Never expires</option>
                <option value="24h">24 hours</option>
                <option value="7d">7 days</option>
                <option value="30d">30 days</option>
              </select>
            </div>
            <Button type="submit" variant="primary" disabled={creating} className="self-end">
              <Link2 size={15} aria-hidden />
              {creating ? "Creating…" : "Create magic link"}
            </Button>
          </div>

          {error && (
            <p className="text-danger text-sm" role="alert">
              {error}
            </p>
          )}
        </form>

        <section className="files-share-list-section" aria-label="Active magic links">
          <div className="files-share-list-head">
            <h3>Active magic links</h3>
            <Badge>{shares.length}</Badge>
          </div>

          {shares.length === 0 ? (
            <p className="files-share-empty">
              No active magic links for this folder yet. Create a link above to share this folder
              and its subfolders.
            </p>
          ) : (
            <ul className="files-share-list">
              {shares.map((share) => {
                const url = buildShareUrl(share.token);
                const isEditing = editingShareId === share.id;
                return (
                  <li key={share.id} className="files-share-item">
                    <div className="files-share-item-top">
                      <div className="files-share-badges">
                        <Badge tone={share.has_password ? "warning" : "accent"}>
                          {share.has_password ? (
                            <>
                              <Lock size={11} aria-hidden /> Password
                            </>
                          ) : (
                            <>
                              <Globe size={11} aria-hidden /> Public
                            </>
                          )}
                        </Badge>
                        {share.expires_at ? (
                          <span className="files-share-expiry">
                            Expires {formatModified(share.expires_at)}
                          </span>
                        ) : (
                          <span className="files-share-expiry">No expiration</span>
                        )}
                      </div>

                      <div className="files-share-item-actions">
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => void copyShareLink(share)}
                        >
                          {copiedId === share.id ? (
                            <>
                              <Check size={13} aria-hidden /> Copied
                            </>
                          ) : (
                            <>
                              <Copy size={13} aria-hidden /> Copy link
                            </>
                          )}
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => {
                            setEditingShareId(isEditing ? null : share.id);
                            setEditPassword("");
                            setError("");
                          }}
                        >
                          {share.has_password ? "Access" : "Add password"}
                        </Button>
                        <IconButton
                          label="Revoke magic link"
                          onClick={() => {
                            void onRevokeShare(share.id).then((msg) => {
                              if (msg) setError(msg);
                            });
                          }}
                        >
                          <Trash2 size={14} aria-hidden />
                        </IconButton>
                      </div>
                    </div>

                    <input
                      readOnly
                      aria-label="Magic link URL"
                      className="files-share-url-input"
                      value={url}
                      onFocus={(e) => e.currentTarget.select()}
                    />

                    {isEditing && (
                      <div className="files-share-edit-row">
                        <input
                          type="password"
                          aria-label="New link password"
                          placeholder={
                            share.has_password
                              ? "Enter new password (min 4 chars)"
                              : "Set password (min 4 chars)"
                          }
                          value={editPassword}
                          onChange={(e) => setEditPassword(e.target.value)}
                        />
                        <Button
                          size="sm"
                          variant="primary"
                          onClick={() => void handleSaveSharePassword(share.id, editPassword)}
                        >
                          Save
                        </Button>
                        {share.has_password && (
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => void handleSaveSharePassword(share.id, null)}
                          >
                            Make public
                          </Button>
                        )}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>

      <footer className="files-dialog-footer">
        <Button onClick={(e) => e.currentTarget.closest("dialog")?.close()}>Done</Button>
      </footer>
    </FilesDialog>
  );
}
