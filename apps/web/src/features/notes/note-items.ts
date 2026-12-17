import type { FolderDto, NoteDto } from "@workspace-app/sdk";

type NoteEntry = { id: string; parentId: string | null; name: string };

export type NoteItem = NoteEntry &
  ({ kind: "folder" } | { kind: "note"; body: string; favorite?: boolean; updatedAt?: string });

export type NotesAction =
  "new-note" | "new-folder" | "rename" | "move" | "favorite" | "archive" | "delete";

export type NotesRequest =
  | { action: "new-note" | "new-folder"; parentId: string | null }
  | { action: "rename" | "move" | "favorite" | "archive" | "delete"; item: NoteItem };

export function fromFolderDto(dto: FolderDto): Extract<NoteItem, { kind: "folder" }> {
  return {
    id: dto.id,
    parentId: dto.parent_id,
    name: dto.name,
    kind: "folder",
  };
}

export function fromNoteDto(dto: NoteDto): Extract<NoteItem, { kind: "note" }> {
  return {
    id: dto.id,
    parentId: dto.folder_id,
    name: dto.title,
    kind: "note",
    body: dto.body_md,
    favorite: dto.favorite,
    updatedAt: dto.updated_at,
  };
}

export function folderPath(items: NoteItem[], id: string | null): string[] {
  const folder = items.find((item) => item.id === id);
  return folder ? [...folderPath(items, folder.parentId), folder.name] : [];
}

export function branchIds(items: NoteItem[], rootId: string): Set<string> {
  const ids = new Set([rootId]);
  for (const id of ids) {
    for (const item of items) {
      if (item.parentId === id) ids.add(item.id);
    }
  }
  return ids;
}
