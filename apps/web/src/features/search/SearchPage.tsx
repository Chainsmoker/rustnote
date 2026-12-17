import { Button } from "@workspace-app/ui";
import {
  CheckSquare,
  FileText,
  FolderKanban,
  Paperclip,
  Search,
  type LucideIcon,
} from "lucide-react";
import { useState } from "react";
import { Link, useSearchParams } from "react-router";
import { useAuth } from "../../app/auth/AuthProvider";
import { EmptyState, Page, PageHeader, Section } from "../../components/Page";
import "../workspace/WorkspaceViews.css";
import { SEARCH_MAX_QUERY_CHARS, searchTerms, type SearchHit, type SearchKind } from "./search";
import { useWorkspaceSearch } from "./useWorkspaceSearch";

const NOTE_LIMIT_DEFAULT = 20;
const NOTE_LIMIT_MAX = 50;

const kindIcon: Record<SearchKind, LucideIcon> = {
  note: FileText,
  project: FolderKanban,
  task: CheckSquare,
  file: Paperclip,
};

function ResultList({ title, hits }: { title: string; hits: SearchHit[] }) {
  if (hits.length === 0) return null;
  return (
    <Section title={`${title} (${hits.length})`}>
      <ul className="ws-list" aria-label={title}>
        {hits.map((hit) => {
          const Icon = kindIcon[hit.kind];
          return (
            <li key={hit.key} className="ws-list-row">
              <Icon size={16} aria-hidden className="ws-row-icon" />
              <div className="ws-row-main">
                <div className="ws-row-title-line">
                  <Link to={hit.to} className="ws-row-link">
                    {hit.title}
                  </Link>
                </div>
                {hit.detail && <p className="ws-row-sub">{hit.detail}</p>}
              </div>
            </li>
          );
        })}
      </ul>
    </Section>
  );
}

export function SearchPage() {
  const { status: authStatus } = useAuth();
  const [params, setParams] = useSearchParams();
  const urlQuery = params.get("q") ?? "";
  const [draft, setDraft] = useState(urlQuery);
  const [noteLimit, setNoteLimit] = useState(NOTE_LIMIT_DEFAULT);
  const search = useWorkspaceSearch(urlQuery, noteLimit);

  // Keep the field in step when the URL changes from outside (palette, back/forward).
  const [syncedQuery, setSyncedQuery] = useState(urlQuery);
  if (syncedQuery !== urlQuery) {
    setSyncedQuery(urlQuery);
    setDraft(urlQuery);
    setNoteLimit(NOTE_LIMIT_DEFAULT);
  }

  const hasQuery = searchTerms(urlQuery).length > 0;
  const total =
    search.notes.length + search.projects.length + search.tasks.length + search.files.length;

  return (
    <Page>
      <PageHeader
        title="Search"
        description="Find notes, projects, tasks and files in this workspace."
      />
      <form
        role="search"
        className="mb-6 flex gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          setParams(draft.trim() ? { q: draft.trim() } : {}, { replace: true });
        }}
      >
        <input
          type="search"
          aria-label="Search workspace"
          placeholder="Search notes, projects, tasks and files"
          maxLength={SEARCH_MAX_QUERY_CHARS}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          className="h-9 min-w-0 flex-1 rounded-md border border-border bg-surface px-3 text-[13px] text-fg placeholder:text-muted"
        />
        <Button type="submit" variant="primary">
          <Search size={15} aria-hidden /> Search
        </Button>
      </form>

      {authStatus !== "authenticated" ? (
        <EmptyState
          icon={<Search className="size-5" strokeWidth={1.75} />}
          title="Sign in to search"
        >
          Search covers the notes, projects, tasks and files of your workspace.
        </EmptyState>
      ) : !hasQuery ? (
        <EmptyState
          icon={<Search className="size-5" strokeWidth={1.75} />}
          title="Search your workspace"
        >
          Type a word or two. Every word must match. Notes match in titles and bodies.
        </EmptyState>
      ) : (
        <div aria-live="polite">
          {search.noteError && (
            <p role="alert" className="mb-4 text-[13px] text-danger">
              Note search failed: {search.noteError}
            </p>
          )}
          {search.loadingNotes && <p className="mb-4 text-[13px] text-muted">Searching notes…</p>}
          <ResultList title="Notes" hits={search.notes} />
          {search.moreNotes && noteLimit < NOTE_LIMIT_MAX && (
            <div className="mb-8">
              <Button variant="ghost" onClick={() => setNoteLimit(NOTE_LIMIT_MAX)}>
                Show more notes
              </Button>
            </div>
          )}
          <ResultList title="Projects" hits={search.projects} />
          <ResultList title="Tasks" hits={search.tasks} />
          <ResultList title="Files" hits={search.files} />
          {!search.loadingNotes && !search.noteError && total === 0 && (
            <EmptyState icon={<Search className="size-5" strokeWidth={1.75} />} title="No results">
              Nothing matched “{urlQuery.trim()}”. Try fewer or different words.
            </EmptyState>
          )}
        </div>
      )}
    </Page>
  );
}
