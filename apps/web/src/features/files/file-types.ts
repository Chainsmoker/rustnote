import type {
  FileAssetDto,
  FileAttachedNoteDto,
  FileFolderDto,
  FileKindDto,
  PublicSharedFileDto,
} from "@workspace-app/sdk";

export type FileKind = FileKindDto;

export type FileAttachedNote = FileAttachedNoteDto;

export interface ExplorerFolder {
  id: string;
  kind: "folder";
  parentId: string | null;
  name: string;
  modified: string;
  createdAt: string;
  updatedAt: string;
  revision: number;
}

export type FilePreview =
  | { kind: "image"; src: string; alt: string }
  | { kind: "text"; title: string; body: string }
  | { kind: "table"; columns: string[]; rows: string[][] };

export interface ExplorerFile {
  id: string;
  parentId: string | null;
  name: string;
  mimeType: string;
  kind: FileKind;
  size: number;
  modified: string;
  createdAt: string;
  updatedAt: string;
  sha256?: string;
  favorite?: boolean;
  linkedNoteIds: string[];
  attachedNotes: FileAttachedNote[];
  preview?: FilePreview;
}

export type FileEntry = ExplorerFolder | ExplorerFile;
export type SortOrder = "name" | "newest" | "size";
export type FileView = "grid" | "list";

export const fileTypeLabels: Record<FileKind, string> = {
  image: "Image",
  document: "Document",
  markdown: "Markdown",
  spreadsheet: "Spreadsheet",
  archive: "Archive",
};

const nameOrder = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

const modifiedFormatter = new Intl.DateTimeFormat("en", {
  year: "numeric",
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});

export function formatModified(value: string): string {
  const datePart = value.slice(0, 10);
  const parsed = new Date(`${datePart}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return value;
  return modifiedFormatter.format(parsed);
}

export function formatFileSize(bytes: number): string {
  if (bytes >= 1_000_000_000) return `${Math.round(bytes / 100_000_000) / 10} GB`;
  if (bytes >= 1_000_000) return `${Math.round(bytes / 100_000) / 10} MB`;
  if (bytes >= 1_000) return `${Math.round(bytes / 100) / 10} KB`;
  return `${bytes} B`;
}

export function fileExtensionLabel(name: string): string {
  const idx = name.lastIndexOf(".");
  if (idx === -1 || idx === name.length - 1) return "FILE";
  return name
    .slice(idx + 1)
    .toUpperCase()
    .slice(0, 5);
}

export function mapFolderDto(dto: FileFolderDto): ExplorerFolder {
  return {
    id: dto.id,
    kind: "folder",
    parentId: dto.parent_id,
    name: dto.name,
    modified: dto.updated_at.slice(0, 10),
    createdAt: dto.created_at,
    updatedAt: dto.updated_at,
    revision: dto.revision,
  };
}

export function mapFileDto(dto: FileAssetDto): ExplorerFile {
  return {
    id: dto.id,
    parentId: dto.folder_id,
    name: dto.name,
    mimeType: dto.mime_type,
    kind: dto.kind,
    size: dto.size_bytes,
    modified: dto.updated_at.slice(0, 10),
    createdAt: dto.created_at,
    updatedAt: dto.updated_at,
    sha256: dto.sha256,
    favorite: dto.favorite,
    linkedNoteIds: dto.linked_note_ids,
    attachedNotes: dto.attached_notes,
  };
}

export function mapPublicFileDto(dto: PublicSharedFileDto): ExplorerFile {
  return {
    id: dto.id,
    parentId: dto.folder_id,
    name: dto.name,
    mimeType: dto.mime_type,
    kind: dto.kind,
    size: dto.size_bytes,
    modified: dto.updated_at.slice(0, 10),
    createdAt: dto.created_at,
    updatedAt: dto.updated_at,
    linkedNoteIds: [],
    attachedNotes: [],
  };
}

export function sortEntries(a: FileEntry, b: FileEntry, order: SortOrder): number {
  if (order === "newest" && a.updatedAt !== b.updatedAt) {
    return b.updatedAt.localeCompare(a.updatedAt);
  }
  if (order === "size" && a.kind !== "folder" && b.kind !== "folder" && a.size !== b.size) {
    return b.size - a.size;
  }
  return nameOrder.compare(a.name, b.name);
}

export function folderTrail(
  folders: ExplorerFolder[],
  id: string | null,
  stopAtId: string | null = null,
): ExplorerFolder[] {
  const trail: ExplorerFolder[] = [];
  let folder = folders.find((item) => item.id === id);
  while (folder) {
    trail.unshift(folder);
    if (stopAtId !== null && folder.id === stopAtId) break;
    const parentId = folder.parentId;
    folder = folders.find((item) => item.id === parentId);
  }
  return trail;
}

export function isFolderDescendantOrSelf(
  folders: ExplorerFolder[],
  candidateTargetId: string,
  movingFolderId: string,
): boolean {
  let cursor: string | null = candidateTargetId;
  const visited = new Set<string>();
  while (cursor) {
    if (cursor === movingFolderId) return true;
    if (visited.has(cursor)) return true;
    visited.add(cursor);
    cursor = folders.find((f) => f.id === cursor)?.parentId ?? null;
  }
  return false;
}

export function parseSimpleCsv(raw: string): { columns: string[]; rows: string[][] } | null {
  const lines = raw
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length < 2) return null;
  const splitRow = (line: string) => line.split(",").map((cell) => cell.trim());
  const columns = splitRow(lines[0] ?? "");
  if (columns.length < 2) return null;
  const rows = lines.slice(1, 200).map((line) => {
    const cells = splitRow(line);
    return columns.map((_, idx) => cells[idx] ?? "");
  });
  return { columns, rows };
}

export async function buildPreviewFromBlob(
  file: ExplorerFile,
  blob: Blob,
): Promise<{ preview?: FilePreview; objectUrl?: string }> {
  const lower = file.name.toLowerCase();
  if (file.kind === "image") {
    const src = URL.createObjectURL(blob);
    return {
      objectUrl: src,
      preview: { kind: "image", src, alt: file.name },
    };
  }

  if (
    file.kind === "markdown" ||
    lower.endsWith(".txt") ||
    file.mimeType.startsWith("text/plain")
  ) {
    const text = await blob.text();
    if (file.kind === "spreadsheet") {
      const parsed = parseSimpleCsv(text);
      if (parsed) return { preview: { kind: "table", ...parsed } };
    }
    return {
      preview: { kind: "text", title: file.name, body: text },
    };
  }

  if (file.kind === "spreadsheet") {
    const text = await blob.text();
    const parsed = parseSimpleCsv(text);
    if (parsed) return { preview: { kind: "table", ...parsed } };
  }

  return {};
}
