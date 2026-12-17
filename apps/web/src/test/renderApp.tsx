import { render } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createBrowserAdapter, type PlatformAdapter } from "@workspace-app/platform";
import type { WorkspaceApiClient } from "@workspace-app/sdk";
import { createMemoryRouter, RouterProvider } from "react-router";
import { AuthProvider } from "../app/auth/AuthProvider";
import { PlatformProvider } from "../app/platform/PlatformProvider";
import { routes } from "../app/routes";
import { ThemeProvider } from "../app/theme/ThemeProvider";

export function renderApp(
  path = "/",
  platform: PlatformAdapter = createBrowserAdapter({ appVersion: "9.9.9-test" }),
  api?: WorkspaceApiClient,
) {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  const user = userEvent.setup();
  const utils = render(
    <ThemeProvider>
      <PlatformProvider adapter={platform}>
        <AuthProvider api={api} mode="token">
          <RouterProvider router={router} />
        </AuthProvider>
      </PlatformProvider>
    </ThemeProvider>,
  );
  return { ...utils, user, router };
}
