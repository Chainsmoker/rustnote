import { CheckSquare, FileText, FolderKanban, Tag, type LucideIcon } from "lucide-react";
import { useMemo } from "react";
import { Link, useParams } from "react-router";
import { useAuth } from "../../app/auth/AuthProvider";
import { EmptyState, Page, PageHeader, Section } from "../../components/Page";
import { useNotesWorkspace } from "../notes/NotesWorkspace";
import { useProjectsWorkspace } from "../projects/ProjectsWorkspace";
import "../workspace/WorkspaceViews.css";
import { collectTags, normalizeTag, type TagEntry, type TagEntryKind } from "./tags";

const kindMeta: Record<TagEntryKind, { title: string; icon: LucideIcon }> = {
  project: { title: "Projects", icon: FolderKanban },
  task: { title: "Tasks", icon: CheckSquare },
  note: { title: "Notes", icon: FileText },
};
const kindOrder: TagEntryKind[] = ["project", "task", "note"];

function EntryList({ kind, entries }: { kind: TagEntryKind; entries: TagEntry[] }) {
  if (entries.length === 0) return null;
  const { title, icon: Icon } = kindMeta[kind];
  return (
    <Section title={`${title} (${entries.length})`}>
      <ul className="ws-list" aria-label={title}>
        {entries.map((entry) => (
          <li key={entry.key} className="ws-list-row">
            <Icon size={16} aria-hidden className="ws-row-icon" />
            <div className="ws-row-main">
              <div className="ws-row-title-line">
                <Link to={entry.to} className="ws-row-link">
                  {entry.title}
                </Link>
              </div>
              <p className="ws-row-sub">{entry.detail}</p>
            </div>
          </li>
        ))}
      </ul>
    </Section>
  );
}

export function TagsPage() {
  const { status: authStatus } = useAuth();
  const { tag: tagParam } = useParams();
  const { projects } = useProjectsWorkspace();
  const { items } = useNotesWorkspace();
  const summaries = useMemo(
    () =>
      collectTags(
        projects,
        items.flatMap((item) =>
          item.kind === "note" ? [{ id: item.id, name: item.name, body: item.body }] : [],
        ),
      ),
    [projects, items],
  );

  if (authStatus !== "authenticated") {
    return (
      <Page>
        <PageHeader title="Tags" />
        <EmptyState
          icon={<Tag className="size-5" strokeWidth={1.75} />}
          title="Sign in to see tags"
        >
          Tags come from your projects, tasks and notes.
        </EmptyState>
      </Page>
    );
  }

  if (tagParam !== undefined) {
    const tag = normalizeTag(tagParam);
    const summary = summaries.find((entry) => entry.tag === tag);
    return (
      <Page>
        <PageHeader
          title={`#${tag}`}
          description="Everything tagged with this tag."
          actions={
            <Link to="/tags" className="ws-row-link">
              All tags
            </Link>
          }
        />
        {summary ? (
          kindOrder.map((kind) => (
            <EntryList
              key={kind}
              kind={kind}
              entries={summary.entries.filter((entry) => entry.kind === kind)}
            />
          ))
        ) : (
          <EmptyState
            icon={<Tag className="size-5" strokeWidth={1.75} />}
            title="Nothing has this tag"
          >
            No project, task or note uses #{tag} right now.
          </EmptyState>
        )}
      </Page>
    );
  }

  return (
    <Page>
      <PageHeader
        title="Tags"
        description="Tags from projects and tasks, plus #tags written in notes."
      />
      {summaries.length === 0 ? (
        <EmptyState icon={<Tag className="size-5" strokeWidth={1.75} />} title="No tags yet">
          Add tags to a project or task, or write <code>#idea</code> in a note.
        </EmptyState>
      ) : (
        <ul className="ws-list" aria-label="All tags">
          {summaries.map((summary) => (
            <li key={summary.tag} className="ws-list-row">
              <Tag size={16} aria-hidden className="ws-row-icon" />
              <div className="ws-row-main">
                <div className="ws-row-title-line">
                  <Link to={`/tags/${encodeURIComponent(summary.tag)}`} className="ws-row-link">
                    #{summary.tag}
                  </Link>
                </div>
                <p className="ws-row-sub">
                  {kindOrder
                    .map(
                      (kind) =>
                        [kind, summary.entries.filter((e) => e.kind === kind).length] as const,
                    )
                    .filter(([, count]) => count > 0)
                    .map(([kind, count]) => `${count} ${kindMeta[kind].title.toLowerCase()}`)
                    .join(" · ")}
                </p>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Page>
  );
}
