import { Badge } from "@workspace-app/ui";
import type { LucideIcon } from "lucide-react";
import { EmptyState, Page, PageHeader } from "../../components/Page";

export function PlannedPage({
  title,
  icon: Icon,
  summary,
}: {
  title: string;
  icon: LucideIcon;
  summary: string;
}) {
  return (
    <Page>
      <PageHeader title={title} badge={<Badge>Planned</Badge>} />
      <EmptyState
        icon={<Icon className="size-5" strokeWidth={1.75} />}
        title={`${title} is not available yet`}
      >
        {summary}
      </EmptyState>
    </Page>
  );
}
