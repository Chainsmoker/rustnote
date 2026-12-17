import type { PlatformAdapter } from "@workspace-app/platform";
import type { WorkspaceApiClient } from "@workspace-app/sdk";
import { useState } from "react";
import { createBrowserRouter, RouterProvider } from "react-router";
import { AuthProvider } from "./auth/AuthProvider";
import { PlatformProvider } from "./platform/PlatformProvider";
import { routes } from "./routes";
import { ThemeProvider } from "./theme/ThemeProvider";

if (import.meta.hot) {
  // Fast Refresh preserves the initialized router and its route elements.
  import.meta.hot.accept("./routes", (updated) => {
    if (updated) window.location.reload();
  });
}

export function App({
  platform,
  api,
}: {
  platform: PlatformAdapter;
  api?: WorkspaceApiClient | undefined;
}) {
  const [router] = useState(() => createBrowserRouter(routes));
  return (
    <ThemeProvider>
      <PlatformProvider adapter={platform}>
        <AuthProvider api={api}>
          <RouterProvider router={router} />
        </AuthProvider>
      </PlatformProvider>
    </ThemeProvider>
  );
}
