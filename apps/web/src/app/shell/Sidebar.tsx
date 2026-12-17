import { Badge, IconButton } from "@workspace-app/ui";
import {
  ChevronDown,
  ChevronRight,
  ChevronsUpDown,
  FileText,
  FolderPlus,
  LogIn,
  LogOut,
  Moon,
  Settings,
  Sun,
  UserRound,
} from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { NavLink, useMatch, useNavigate } from "react-router";
import { useAuth } from "../auth/AuthProvider";
import { useFilesWorkspace } from "../../features/files/FilesWorkspace";
import { NotesExplorer } from "../../features/notes/NotesExplorer";
import { useNotesWorkspace } from "../../features/notes/NotesWorkspace";
import { useProjectsWorkspace } from "../../features/projects/ProjectsWorkspace";
import { focusNav, lifecycleNav, primaryNav, type NavItem } from "../navigation";
import { useTheme } from "../theme/ThemeProvider";
import "./Sidebar.css";

function SidebarLink({
  item,
  badge,
  onNavigate,
}: {
  item: NavItem;
  badge?: number | undefined;
  onNavigate?: (() => void) | undefined;
}) {
  const Icon = item.icon;
  return (
    <NavLink to={item.path} end={item.path === "/"} onClick={onNavigate} className="sidebar-link">
      <Icon aria-hidden className="sidebar-link-icon" strokeWidth={1.75} />
      <span className="truncate">{item.label}</span>
      {badge !== undefined && badge > 0 && <span className="sidebar-link-count">{badge}</span>}
      {item.status === "planned" && (
        <Badge className="sidebar-planned" aria-label="planned, not available yet">
          Planned
        </Badge>
      )}
    </NavLink>
  );
}

function SidebarNotes({ onNavigate }: { onNavigate: (() => void) | undefined }) {
  const {
    items,
    note,
    expanded,
    treeOpen,
    menu,
    draftFolder,
    toggleTree,
    toggleFolder,
    selectNote,
    openMenu,
    beginAction,
    submitDraftFolder,
    cancelDraftFolder,
  } = useNotesWorkspace();
  const active = Boolean(useMatch("/notes/*"));
  const treeId = useId();
  const Chevron = treeOpen ? ChevronDown : ChevronRight;

  return (
    <div>
      <div className="sidebar-notes-row" data-current={active}>
        <button
          type="button"
          className="sidebar-link sidebar-notes-toggle"
          aria-expanded={treeOpen}
          aria-controls={treeId}
          onClick={toggleTree}
        >
          <Chevron aria-hidden className="sidebar-notes-chevron" size={12} />
          <FileText aria-hidden className="sidebar-link-icon" strokeWidth={1.75} />
          Notes
        </button>
        <IconButton
          label="New folder"
          className="sidebar-notes-create"
          onClick={() => beginAction({ action: "new-folder", parentId: null })}
        >
          <FolderPlus aria-hidden size={16} strokeWidth={1.75} />
        </IconButton>
      </div>
      <div
        id={treeId}
        hidden={!treeOpen}
        role="region"
        aria-label="Note folders"
        className="sidebar-note-folders"
      >
        {treeOpen && (
          <NotesExplorer
            items={items}
            expanded={expanded}
            selectedId={active ? (note?.id ?? null) : null}
            menuItemId={menu?.fromEditor ? undefined : menu?.item.id}
            draftFolder={draftFolder}
            onSubmitDraftFolder={submitDraftFolder}
            onCancelDraftFolder={cancelDraftFolder}
            onToggle={toggleFolder}
            onSelect={(id) => {
              selectNote(id);
              onNavigate?.();
            }}
            onMenu={(target) => openMenu({ ...target, onOpenNote: onNavigate })}
          />
        )}
      </div>
    </div>
  );
}

function SidebarProfileMenu({ onNavigate }: { onNavigate?: (() => void) | undefined }) {
  const [open, setOpen] = useState(false);
  const footerRef = useRef<HTMLDivElement>(null);
  const navigate = useNavigate();
  const { resolved, setPreference } = useTheme();
  const { account, isAdmin, status, logout } = useAuth();
  const isSignedIn = status === "authenticated" && account !== null;
  const profileTitle = isSignedIn ? account.display_name : "Workspace account";
  const profileDetail = isSignedIn
    ? isAdmin
      ? `${account.email} · Admin`
      : account.email
    : "Sign in to sync";

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && !footerRef.current?.contains(event.target)) {
        setOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  return (
    <div className="sidebar-footer" ref={footerRef}>
      {open && (
        <div role="menu" aria-label="Workspace account menu" className="sidebar-profile-popover">
          <div className="sidebar-popover-head">
            <strong>{profileTitle}</strong>
            <span>{isSignedIn ? account.email : "Cloud API · sign in required"}</span>
          </div>
          <div className="sidebar-popover-sep" role="separator" />
          <button
            type="button"
            role="menuitem"
            className="sidebar-popover-item"
            onClick={() => {
              setOpen(false);
              void navigate("/settings");
              onNavigate?.();
            }}
          >
            <Settings size={15} aria-hidden />
            <span>Settings</span>
          </button>
          <button
            type="button"
            role="menuitem"
            className="sidebar-popover-item"
            onClick={() => {
              setPreference(resolved === "dark" ? "light" : "dark");
              setOpen(false);
            }}
          >
            {resolved === "dark" ? <Sun size={15} aria-hidden /> : <Moon size={15} aria-hidden />}
            <span>{resolved === "dark" ? "Light theme" : "Dark theme"}</span>
          </button>
          <div className="sidebar-popover-sep" role="separator" />
          {isSignedIn ? (
            <button
              type="button"
              role="menuitem"
              className="sidebar-popover-item"
              onClick={() => {
                setOpen(false);
                void logout();
              }}
            >
              <LogOut size={15} aria-hidden />
              <span>Sign out</span>
            </button>
          ) : (
            <button
              type="button"
              role="menuitem"
              className="sidebar-popover-item"
              onClick={() => {
                setOpen(false);
                void navigate("/login");
                onNavigate?.();
              }}
            >
              <LogIn size={15} aria-hidden />
              <span>Sign in</span>
            </button>
          )}
        </div>
      )}

      <button
        type="button"
        className="sidebar-profile"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
      >
        <span className="sidebar-avatar">
          <UserRound aria-hidden size={18} strokeWidth={1.75} />
        </span>
        <span className="min-w-0 text-start">
          <span className="sidebar-profile-title truncate">{profileTitle}</span>
          <span className="sidebar-profile-detail truncate">{profileDetail}</span>
        </span>
        <ChevronsUpDown aria-hidden className="sidebar-profile-chevron" size={14} />
      </button>
    </div>
  );
}

/** Workspace navigation. Rendered inline on desktop and inside a drawer on mobile. */
export function Sidebar({ onNavigate }: { onNavigate?: () => void }) {
  const { projects, trashedProjects } = useProjectsWorkspace();
  const { items, archivedItems, trashedItems } = useNotesWorkspace();
  const { files, archivedFiles, trashedFiles } = useFilesWorkspace();

  const favoriteCount =
    projects.filter((p) => p.favorite && !p.archived).length +
    items.filter((i) => i.kind === "note" && Boolean(i.favorite)).length +
    files.filter((f) => Boolean(f.favorite)).length;
  const archivedCount =
    projects.filter((p) => p.archived).length + archivedItems.length + archivedFiles.length;
  const trashCount = trashedProjects.length + trashedItems.length + trashedFiles.length;

  return (
    <div className="workspace-sidebar">
      <div className="sidebar-brand">
        <span aria-hidden className="sidebar-mark" />
        {/* Single local workspace for now; the switcher arrives with persistence. */}
        <span className="truncate">Workspace</span>
      </div>

      <nav aria-label="Workspace" className="sidebar-navigation">
        {focusNav.map((item) => (
          <SidebarLink
            key={item.id}
            item={item}
            badge={item.id === "favorites" ? favoriteCount : undefined}
            onNavigate={onNavigate}
          />
        ))}

        <hr className="sidebar-divider" />

        {primaryNav.map((item) =>
          item.id === "notes" ? (
            <SidebarNotes key={item.id} onNavigate={onNavigate} />
          ) : (
            <SidebarLink key={item.id} item={item} onNavigate={onNavigate} />
          ),
        )}

        <hr className="sidebar-divider" />

        {lifecycleNav.map((item) => (
          <SidebarLink
            key={item.id}
            item={item}
            badge={
              item.id === "archive" ? archivedCount : item.id === "trash" ? trashCount : undefined
            }
            onNavigate={onNavigate}
          />
        ))}
      </nav>

      <div className="sidebar-bottom">
        <SidebarProfileMenu onNavigate={onNavigate} />
      </div>
    </div>
  );
}
