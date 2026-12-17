import { Badge, Button, IconButton } from "@workspace-app/ui";
import {
  Archive,
  ArchiveRestore,
  Clock,
  FileText,
  FolderKanban,
  RotateCcw,
  Star,
  Trash2,
} from "lucide-react";
import { Link } from "react-router";
import { EmptyState, Page, PageHeader, Section } from "../../components/Page";
import {
  fileTypeLabels,
  folderTrail,
  formatFileSize,
  type ExplorerFile,
  type ExplorerFolder,
} from "../files/file-types";
import { useFilesWorkspace } from "../files/FilesWorkspace";
import { FileIcon } from "../files/FileVisual";
import { computeNoteStats } from "../notes/markdown-blocks";
import { folderPath, type NoteItem } from "../notes/note-items";
import { useNotesWorkspace } from "../notes/NotesWorkspace";
import { useProjectsWorkspace } from "../projects/ProjectsWorkspace";
import { projectStatusMeta, projectTaskStats } from "../projects/project-types";
import "./WorkspaceViews.css";

type NoteEntry = Extract<NoteItem, { kind: "note" }>;

const timeFormatter = new Intl.DateTimeFormat("en", {
  month: "short",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

function formatTimestamp(iso?: string): string {
  if (!iso) return "Recently";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "Recently";
  return timeFormatter.format(date);
}

function filePathLabel(folders: ExplorerFolder[], parentId: string | null): string {
  const trail = folderTrail(folders, parentId).map((folder) => folder.name);
  return ["Files", ...trail].join(" / ");
}

function filePreviewHref(file: ExplorerFile): string {
  const params = new URLSearchParams();
  if (file.parentId) params.set("folder", file.parentId);
  params.set("preview", file.id);
  return `/files?${params.toString()}`;
}

export function FavoritesPage() {
  const { projects, toggleFavoriteProject } = useProjectsWorkspace();
  const { items, selectNote, toggleFavoriteNote } = useNotesWorkspace();
  const { files, folders, toggleFavoriteFile } = useFilesWorkspace();

  const favoriteProjects = projects.filter((p) => p.favorite && !p.archived);
  const favoriteNotes = items.filter(
    (item): item is NoteEntry => item.kind === "note" && Boolean(item.favorite),
  );
  const favoriteFiles = files.filter((file) => Boolean(file.favorite));
  const totalFavorites = favoriteProjects.length + favoriteNotes.length + favoriteFiles.length;
  const hasAny = totalFavorites > 0;

  return (
    <Page>
      <PageHeader
        title="Favorites"
        description="Starred projects, notes, and files kept close for quick access."
        badge={<Badge>{totalFavorites} pinned</Badge>}
      />

      {!hasAny ? (
        <EmptyState icon={<Star className="size-5" strokeWidth={1.75} />} title="No favorites yet">
          Star a project, note, or file to pin it here.
        </EmptyState>
      ) : (
        <>
          {favoriteProjects.length > 0 && (
            <Section title="Starred projects">
              <ul className="ws-list">
                {favoriteProjects.map((project) => {
                  const stats = projectTaskStats(project);
                  const meta = projectStatusMeta[project.status];
                  return (
                    <li key={project.id} className="ws-list-row">
                      <FolderKanban size={16} aria-hidden className="ws-row-icon" />
                      <div className="ws-row-main">
                        <div className="ws-row-title-line">
                          <Badge className="font-mono">{project.key}</Badge>
                          <Link to={`/projects/${project.id}`} className="ws-row-link">
                            {project.name}
                          </Link>
                          <Badge tone={meta.tone}>{meta.label}</Badge>
                        </div>
                        <p className="ws-row-sub">
                          {stats.done}/{stats.total} tasks ({stats.percent}%) · {project.summary}
                        </p>
                      </div>
                      <IconButton
                        label={`Remove ${project.name} from favorites`}
                        onClick={() => toggleFavoriteProject(project.id)}
                      >
                        <Star size={15} aria-hidden className="fill-current text-warning" />
                      </IconButton>
                    </li>
                  );
                })}
              </ul>
            </Section>
          )}

          {favoriteNotes.length > 0 && (
            <Section title="Starred notes">
              <ul className="ws-list">
                {favoriteNotes.map((note) => {
                  const path = ["Notes", ...folderPath(items, note.parentId)].join(" / ");
                  const stats = computeNoteStats(note.body);
                  return (
                    <li key={note.id} className="ws-list-row">
                      <FileText size={16} aria-hidden className="ws-row-icon" />
                      <div className="ws-row-main">
                        <div className="ws-row-title-line">
                          <button
                            type="button"
                            className="ws-row-link"
                            onClick={() => selectNote(note.id)}
                          >
                            {note.name}
                          </button>
                        </div>
                        <p className="ws-row-sub">
                          {path} · {stats.words} words
                        </p>
                      </div>
                      <IconButton
                        label={`Remove ${note.name} from favorites`}
                        onClick={() => toggleFavoriteNote(note.id)}
                      >
                        <Star size={15} aria-hidden className="fill-current text-warning" />
                      </IconButton>
                    </li>
                  );
                })}
              </ul>
            </Section>
          )}

          {favoriteFiles.length > 0 && (
            <Section title="Starred files">
              <ul className="ws-list">
                {favoriteFiles.map((file) => (
                  <li key={file.id} className="ws-list-row">
                    <FileIcon kind={file.kind} size={16} />
                    <div className="ws-row-main">
                      <div className="ws-row-title-line">
                        <Link to={filePreviewHref(file)} className="ws-row-link">
                          {file.name}
                        </Link>
                        <Badge>{fileTypeLabels[file.kind]}</Badge>
                      </div>
                      <p className="ws-row-sub">
                        {filePathLabel(folders, file.parentId)} · {formatFileSize(file.size)}
                      </p>
                    </div>
                    <IconButton
                      label={`Remove ${file.name} from favorites`}
                      onClick={() => void toggleFavoriteFile(file.id)}
                    >
                      <Star size={15} aria-hidden className="fill-current text-warning" />
                    </IconButton>
                  </li>
                ))}
              </ul>
            </Section>
          )}
        </>
      )}
    </Page>
  );
}

export function RecentPage() {
  const { projects } = useProjectsWorkspace();
  const { items, selectNote } = useNotesWorkspace();
  const { files, folders } = useFilesWorkspace();

  const recentEntries = [
    ...projects
      .filter((p) => !p.archived)
      .map((project) => ({
        kind: "project" as const,
        id: project.id,
        title: project.name,
        meta: `${project.key} · ${projectStatusMeta[project.status].label}`,
        updatedAt: project.updatedAt,
      })),
    ...items
      .filter((item): item is NoteEntry => item.kind === "note")
      .map((note) => ({
        kind: "note" as const,
        id: note.id,
        title: note.name,
        meta: ["Notes", ...folderPath(items, note.parentId)].join(" / "),
        updatedAt: note.updatedAt ?? "2026-12-01T00:00:00Z",
      })),
    ...files.map((file) => ({
      kind: "file" as const,
      id: file.id,
      file,
      title: file.name,
      meta: `${filePathLabel(folders, file.parentId)} · ${formatFileSize(file.size)}`,
      updatedAt: file.updatedAt,
    })),
  ].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

  return (
    <Page>
      <PageHeader
        title="Recently edited"
        description="Latest updated projects, notes, and files in your workspace."
        badge={<Badge>{recentEntries.length} items</Badge>}
      />

      {recentEntries.length === 0 ? (
        <EmptyState icon={<Clock className="size-5" strokeWidth={1.75} />} title="No recent edits">
          Open a note, upload a file, or update a project to see activity here.
        </EmptyState>
      ) : (
        <ul className="ws-list">
          {recentEntries.map((entry) => (
            <li key={`${entry.kind}-${entry.id}`} className="ws-list-row">
              {entry.kind === "project" ? (
                <FolderKanban size={16} aria-hidden className="ws-row-icon" />
              ) : entry.kind === "note" ? (
                <FileText size={16} aria-hidden className="ws-row-icon" />
              ) : (
                <FileIcon kind={entry.file.kind} size={16} />
              )}
              <div className="ws-row-main">
                <div className="ws-row-title-line">
                  {entry.kind === "project" ? (
                    <Link to={`/projects/${entry.id}`} className="ws-row-link">
                      {entry.title}
                    </Link>
                  ) : entry.kind === "note" ? (
                    <button
                      type="button"
                      className="ws-row-link"
                      onClick={() => selectNote(entry.id)}
                    >
                      {entry.title}
                    </button>
                  ) : (
                    <Link to={filePreviewHref(entry.file)} className="ws-row-link">
                      {entry.title}
                    </Link>
                  )}
                  <Badge>
                    {entry.kind === "project" ? "Project" : entry.kind === "note" ? "Note" : "File"}
                  </Badge>
                </div>
                <p className="ws-row-sub">{entry.meta}</p>
              </div>
              <span className="ws-row-time">{formatTimestamp(entry.updatedAt)}</span>
            </li>
          ))}
        </ul>
      )}
    </Page>
  );
}

export function ArchivePage() {
  const { projects, archiveProject } = useProjectsWorkspace();
  const { archivedItems: archivedNotes, unarchiveNote } = useNotesWorkspace();
  const { archivedFiles, unarchiveFile } = useFilesWorkspace();
  const archivedProjects = projects.filter((p) => p.archived);
  const totalArchived = archivedProjects.length + archivedNotes.length + archivedFiles.length;

  return (
    <Page>
      <PageHeader
        title="Archive"
        description="Archived projects, notes, and files stay out of active views until you restore them."
        badge={<Badge>{totalArchived} archived</Badge>}
      />

      {totalArchived === 0 ? (
        <EmptyState
          icon={<Archive className="size-5" strokeWidth={1.75} />}
          title="Nothing archived"
        >
          Archive finished projects, reference notes, or inactive files to keep active views focused
          without losing history.
        </EmptyState>
      ) : (
        <ul className="ws-list">
          {archivedProjects.map((project) => {
            const stats = projectTaskStats(project);
            return (
              <li key={`p-${project.id}`} className="ws-list-row">
                <FolderKanban size={16} aria-hidden className="ws-row-icon" />
                <div className="ws-row-main">
                  <div className="ws-row-title-line">
                    <Badge className="font-mono">{project.key}</Badge>
                    <Link to={`/projects/${project.id}`} className="ws-row-link">
                      {project.name}
                    </Link>
                    <Badge>Project</Badge>
                  </div>
                  <p className="ws-row-sub">
                    {stats.done}/{stats.total} tasks completed · {project.summary}
                  </p>
                </div>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => archiveProject(project.id, false)}
                >
                  <ArchiveRestore size={14} aria-hidden /> Restore
                </Button>
              </li>
            );
          })}

          {archivedNotes.map(({ item, archivedAt }) => (
            <li key={`n-${item.id}`} className="ws-list-row">
              <FileText size={16} aria-hidden className="ws-row-icon" />
              <div className="ws-row-main">
                <div className="ws-row-title-line">
                  <span className="ws-row-static-title">{item.name}</span>
                  <Badge>Note</Badge>
                </div>
                <p className="ws-row-sub">Archived {formatTimestamp(archivedAt)}</p>
              </div>
              <Button size="sm" variant="secondary" onClick={() => unarchiveNote(item.id)}>
                <ArchiveRestore size={14} aria-hidden /> Restore
              </Button>
            </li>
          ))}

          {archivedFiles.map(({ item, archivedAt }) => (
            <li key={`f-${item.id}`} className="ws-list-row">
              <FileIcon kind={item.kind} size={16} />
              <div className="ws-row-main">
                <div className="ws-row-title-line">
                  <span className="ws-row-static-title">{item.name}</span>
                  <Badge>File</Badge>
                  <Badge>{fileTypeLabels[item.kind]}</Badge>
                </div>
                <p className="ws-row-sub">
                  {formatFileSize(item.size)} · Archived {formatTimestamp(archivedAt)}
                </p>
              </div>
              <Button size="sm" variant="secondary" onClick={() => void unarchiveFile(item.id)}>
                <ArchiveRestore size={14} aria-hidden /> Restore
              </Button>
            </li>
          ))}
        </ul>
      )}
    </Page>
  );
}

export function TrashPage() {
  const { trashedProjects, restoreProject, permanentlyDeleteProject, emptyTrashedProjects } =
    useProjectsWorkspace();
  const { trashedItems, restoreTrashedNote, permanentlyDeleteNote, emptyTrashedNotes } =
    useNotesWorkspace();
  const { trashedFiles, restoreFile, permanentlyDeleteFile, emptyTrashedFiles } =
    useFilesWorkspace();

  const totalCount = trashedProjects.length + trashedItems.length + trashedFiles.length;

  return (
    <Page>
      <PageHeader
        title="Trash"
        description="Deleted projects, notes, and files can be restored or permanently removed."
        badge={<Badge>{totalCount} items</Badge>}
        actions={
          totalCount > 0 ? (
            <Button
              variant="secondary"
              className="text-danger"
              onClick={() => {
                void emptyTrashedProjects();
                emptyTrashedNotes();
                void emptyTrashedFiles();
              }}
            >
              <Trash2 size={14} aria-hidden /> Empty trash
            </Button>
          ) : undefined
        }
      />

      {totalCount === 0 ? (
        <EmptyState icon={<Trash2 className="size-5" strokeWidth={1.75} />} title="Trash is empty">
          Deleted projects, notes, and files will appear here before permanent removal.
        </EmptyState>
      ) : (
        <ul className="ws-list">
          {trashedProjects.map(({ project, deletedAt }) => (
            <li key={`p-${project.id}`} className="ws-list-row">
              <FolderKanban size={16} aria-hidden className="ws-row-icon" />
              <div className="ws-row-main">
                <div className="ws-row-title-line">
                  <Badge className="font-mono">{project.key}</Badge>
                  <span className="ws-row-static-title">{project.name}</span>
                  <Badge>Project</Badge>
                </div>
                <p className="ws-row-sub">Deleted {formatTimestamp(deletedAt)}</p>
              </div>
              <div className="ws-row-actions">
                <Button size="sm" variant="secondary" onClick={() => restoreProject(project.id)}>
                  <RotateCcw size={13} aria-hidden /> Restore
                </Button>
                <IconButton
                  label={`Delete ${project.name} permanently`}
                  onClick={() => permanentlyDeleteProject(project.id)}
                >
                  <Trash2 size={14} aria-hidden />
                </IconButton>
              </div>
            </li>
          ))}

          {trashedItems.map(({ item, deletedAt }) => (
            <li key={`n-${item.id}`} className="ws-list-row">
              <FileText size={16} aria-hidden className="ws-row-icon" />
              <div className="ws-row-main">
                <div className="ws-row-title-line">
                  <span className="ws-row-static-title">{item.name}</span>
                  <Badge>Note</Badge>
                </div>
                <p className="ws-row-sub">Deleted {formatTimestamp(deletedAt)}</p>
              </div>
              <div className="ws-row-actions">
                <Button size="sm" variant="secondary" onClick={() => restoreTrashedNote(item.id)}>
                  <RotateCcw size={13} aria-hidden /> Restore
                </Button>
                <IconButton
                  label={`Delete ${item.name} permanently`}
                  onClick={() => permanentlyDeleteNote(item.id)}
                >
                  <Trash2 size={14} aria-hidden />
                </IconButton>
              </div>
            </li>
          ))}

          {trashedFiles.map(({ item, trashedAt }) => (
            <li key={`f-${item.id}`} className="ws-list-row">
              <FileIcon kind={item.kind} size={16} />
              <div className="ws-row-main">
                <div className="ws-row-title-line">
                  <span className="ws-row-static-title">{item.name}</span>
                  <Badge>File</Badge>
                  <Badge>{fileTypeLabels[item.kind]}</Badge>
                </div>
                <p className="ws-row-sub">
                  {formatFileSize(item.size)} · Deleted {formatTimestamp(trashedAt)}
                </p>
              </div>
              <div className="ws-row-actions">
                <Button size="sm" variant="secondary" onClick={() => void restoreFile(item.id)}>
                  <RotateCcw size={13} aria-hidden /> Restore
                </Button>
                <IconButton
                  label={`Delete ${item.name} permanently`}
                  onClick={() => void permanentlyDeleteFile(item.id)}
                >
                  <Trash2 size={14} aria-hidden />
                </IconButton>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Page>
  );
}
