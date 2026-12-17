import { Button, buttonClassName } from "@workspace-app/ui";
import { CircleAlert, Compass } from "lucide-react";
import { isRouteErrorResponse, Link, useRouteError } from "react-router";
import { EmptyState, Page } from "../components/Page";

export function NotFoundPage() {
  return (
    <Page>
      <EmptyState
        icon={<Compass className="size-5" strokeWidth={1.75} />}
        title="Page not found"
        action={
          <Link to="/" className={buttonClassName()}>
            Go to Home
          </Link>
        }
      >
        This address does not match any page in the workspace.
      </EmptyState>
    </Page>
  );
}

/** Last-resort error boundary for route rendering failures. */
export function RouteError() {
  const error = useRouteError();
  const detail = isRouteErrorResponse(error)
    ? `${error.status} ${error.statusText}`
    : error instanceof Error
      ? error.message
      : "Unknown error";
  return (
    <div role="alert" className="grid h-dvh place-items-center bg-bg p-6 text-fg">
      <EmptyState
        icon={<CircleAlert className="size-5 text-danger" strokeWidth={1.75} />}
        title="Something went wrong"
        action={
          <Button variant="primary" onClick={() => window.location.reload()}>
            Reload
          </Button>
        }
      >
        <span className="font-mono text-[12px]">{detail}</span>
      </EmptyState>
    </div>
  );
}
