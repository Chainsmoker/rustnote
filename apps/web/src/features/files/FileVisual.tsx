import { FileArchive, FileImage, FileText, Folder, Table2 } from "lucide-react";
import type { ExplorerFile, FileEntry } from "./file-types";

const icons = {
  folder: Folder,
  image: FileImage,
  document: FileText,
  markdown: FileText,
  spreadsheet: Table2,
  archive: FileArchive,
};

export function FileIcon({ kind, size = 18 }: { kind: FileEntry["kind"]; size?: number }) {
  const Icon = icons[kind];
  return (
    <Icon aria-hidden className="files-kind-icon" data-kind={kind} size={size} strokeWidth={1.65} />
  );
}

export function FileVisual({
  file,
  thumbnail = false,
}: {
  file: ExplorerFile;
  thumbnail?: boolean;
}) {
  const preview = file.preview;
  if (!preview) {
    return (
      <div className="files-preview-unavailable">
        <FileIcon kind={file.kind} size={32} />
        {!thumbnail && <p>Preview is unavailable for this file type.</p>}
      </div>
    );
  }
  if (preview.kind === "image") {
    return (
      <img className="files-preview-image" src={preview.src} alt={thumbnail ? "" : preview.alt} />
    );
  }
  if (preview.kind === "table") {
    return (
      <div className="files-preview-sheet">
        <table aria-label={`${file.name} preview`}>
          <thead>
            <tr>
              {preview.columns.map((column) => (
                <th key={column} scope="col">
                  {column}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {preview.rows.map((row, rowIdx) => (
              <tr key={`${row[0] ?? "row"}-${rowIdx}`}>
                {row.map((value, index) => (
                  <td key={preview.columns[index] ?? index}>{value}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }
  return (
    <div className="files-preview-paper">
      {file.kind === "document" && <strong>{preview.title}</strong>}
      <pre>{preview.body}</pre>
    </div>
  );
}
