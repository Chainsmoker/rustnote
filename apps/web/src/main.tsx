import { createPlatformAdapter } from "@workspace-app/platform";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./app/App";
import "./styles/index.css";

async function bootstrap() {
  const container = document.getElementById("root");
  if (!container) throw new Error("Missing #root element");
  // The platform adapter is selected exactly once, before rendering.
  const platform = await createPlatformAdapter({ appVersion: __APP_VERSION__ });
  createRoot(container).render(
    <StrictMode>
      <App platform={platform} />
    </StrictMode>,
  );
}

bootstrap().catch((error: unknown) => {
  console.error("Failed to start Workspace", error);
  const container = document.getElementById("root");
  if (container) {
    container.textContent = "Workspace failed to start. Reload the page or check the console.";
  }
});
