import { Badge, Button, buttonClassName } from "@workspace-app/ui";
import { FolderKanban } from "lucide-react";
import { Link } from "react-router";
import { useAuth } from "../../app/auth/AuthProvider";
import { useRuntimeInfo } from "../../app/platform/PlatformProvider";
import { modKeyLabel } from "../../app/shell/useGlobalShortcut";
import { EmptyState, Page, PageHeader, Section } from "../../components/Page";
import { useOnlineStatus } from "../../hooks/useOnlineStatus";
import { projectStatusMeta, projectTaskStats } from "../projects/project-types";
import { useProjectsWorkspace } from "../projects/ProjectsWorkspace";

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-baseline gap-x-4 gap-y-0.5 px-4 py-2.5">
      <dt className="w-40 shrink-0 text-[13px] text-muted">{label}</dt>
      <dd className="min-w-0 text-[13px]">{children}</dd>
    </div>
  );
}

function EnvironmentPanel() {
  const { state, retry } = useRuntimeInfo();
  const online = useOnlineStatus();

  return (
    <div className="rounded-lg border border-border bg-surface">
      {state.status === "loading" && (
        <p role="status" className="px-4 py-3 text-[13px] text-muted">
          Reading runtime information…
        </p>
      )}
      {state.status === "error" && (
        <div role="alert" className="flex flex-wrap items-center gap-3 px-4 py-3 text-[13px]">
          <span className="text-danger">Could not read runtime information: {state.message}</span>
          <Button size="sm" onClick={retry}>
            Retry
          </Button>
        </div>
      )}
      {state.status === "ready" && (
        <dl className="divide-y divide-border">
          <Row label="Runtime">
            {state.info.kind === "native" ? "Desktop app (Tauri)" : "Web browser"}
          </Row>
          <Row label="App version">{state.info.appVersion}</Row>
          {state.info.os && (
            <Row label="System">
              {state.info.os} · {state.info.arch}
            </Row>
          )}
          <Row label="Rust domain core">
            {state.info.coreContractVersion
              ? `Connected · contract ${state.info.coreContractVersion}`
              : "Not loaded in the browser yet (WebAssembly integration is planned)"}
          </Row>
          <Row label="Connectivity">
            {online ? "Online" : "Offline"}
            <span className="text-muted"> · no network access is required</span>
          </Row>
          <Row label="Data storage">Not persisted yet · local storage is the next milestone</Row>
        </dl>
      )}
    </div>
  );
}

export function HomePage() {
  const { status: authStatus } = useAuth();
  const { projects } = useProjectsWorkspace();
  const activeProjects = projects.filter((p) => !p.archived).slice(0, 6);

  return (
    <Page>
      <PageHeader title="Home" description="Your workspace for projects, notes and tasks." />
      <Section title="Projects">
        {authStatus === "authenticated" && activeProjects.length > 0 ? (
          <ul className="divide-y divide-border rounded-lg border border-border bg-surface">
            {activeProjects.map((project) => {
              const stats = projectTaskStats(project);
              const meta = projectStatusMeta[project.status];
              return (
                <li
                  key={project.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5"
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <Badge className="font-mono">{project.key}</Badge>
                    <Link
                      to={`/projects/${project.id}`}
                      className="truncate text-[13.5px] font-medium hover:underline"
                    >
                      {project.name}
                    </Link>
                    <Badge tone={meta.tone}>{meta.label}</Badge>
                  </div>
                  <span className="text-[12px] text-muted">
                    {stats.done}/{stats.total} tasks ({stats.percent}%)
                  </span>
                </li>
              );
            })}
          </ul>
        ) : (
          <EmptyState
            icon={<FolderKanban className="size-5" strokeWidth={1.75} />}
            title="No projects yet"
            action={
              <Link to="/projects" className={buttonClassName()}>
                Open Projects
              </Link>
            }
          >
            Create a project to organize boards, tasks, milestones, and linked notes. Press{" "}
            <kbd className="font-sans">{modKeyLabel}+K</kbd> to jump anywhere.
          </EmptyState>
        )}
      </Section>
      <Section title="Environment">
        <EnvironmentPanel />
      </Section>
    </Page>
  );
}
