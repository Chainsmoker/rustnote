import { screen, waitFor, within } from "@testing-library/react";
import { createNativeAdapter, type PlatformAdapter } from "@workspace-app/platform";
import { describe, expect, it, vi } from "vitest";
import { renderApp } from "../../test/renderApp";
import { setPrefersDark } from "../../test/setup";

describe("application shell", () => {
  it("renders landmarks, navigation and the home view", async () => {
    renderApp("/");
    expect(screen.getByRole("navigation", { name: "Workspace" })).toBeInTheDocument();
    expect(screen.getByRole("main")).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1, name: "Home" })).toBeInTheDocument();
    expect(await screen.findByText("Web browser")).toBeInTheDocument();
    expect(screen.getByText("9.9.9-test")).toBeInTheDocument();
  });

  it("has no Boards entry: boards live inside each project", async () => {
    renderApp("/");
    const nav = screen.getByRole("navigation", { name: "Workspace" });
    expect(within(nav).queryByRole("link", { name: /Boards/ })).not.toBeInTheDocument();

    renderApp("/boards");
    expect(await screen.findByRole("heading", { level: 1, name: "Projects" })).toBeInTheDocument();
  });

  it("navigates with the sidebar and updates breadcrumbs and aria-current", async () => {
    const { user } = renderApp("/");
    const nav = screen.getByRole("navigation", { name: "Workspace" });
    await user.click(within(nav).getByRole("link", { name: "Projects" }));
    expect(screen.getByRole("heading", { level: 1, name: "Projects" })).toBeInTheDocument();
    expect(within(nav).getByRole("link", { name: "Projects" })).toHaveAttribute(
      "aria-current",
      "page",
    );

    await user.click(screen.getByRole("link", { name: "Preview the board layout" }));
    const crumbs = screen.getByRole("navigation", { name: "Breadcrumb" });
    expect(within(crumbs).getByRole("link", { name: "Projects" })).toBeInTheDocument();
    expect(within(crumbs).getByText("Board preview")).toHaveAttribute("aria-current", "page");
  });

  it("labels the board preview as sample data", () => {
    renderApp("/projects/board-preview");
    expect(screen.getByText("Sample data")).toBeInTheDocument();
    expect(screen.getByRole("note")).toHaveTextContent("not saved");
    expect(screen.getAllByRole("article").length).toBeGreaterThan(0);
  });

  it("shows a not-found page for unknown routes", () => {
    renderApp("/does-not-exist");
    expect(screen.getByText("Page not found")).toBeInTheDocument();
  });

  it("hides and restores the desktop sidebar, persisting the choice", async () => {
    window.matchMedia = ((query: string) => ({
      matches: query.includes("min-width"),
      media: query,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    })) as unknown as typeof window.matchMedia;
    const { user } = renderApp("/");
    await user.click(screen.getByRole("button", { name: "Hide sidebar" }));
    expect(screen.queryByRole("navigation", { name: "Workspace" })).not.toBeInTheDocument();
    expect(window.localStorage.getItem("workspace.sidebar.open")).toBe("false");
    await user.click(screen.getByRole("button", { name: "Show sidebar" }));
    expect(screen.getByRole("navigation", { name: "Workspace" })).toBeInTheDocument();
  });
});

describe("environment panel", () => {
  it("shows native runtime details from the IPC contract", async () => {
    const invoke = vi.fn().mockResolvedValue({
      app_version: "0.0.0",
      os: "linux",
      arch: "x86_64",
      core_contract_version: "0.1.0",
    });
    renderApp("/", createNativeAdapter(invoke));
    expect(await screen.findByText("Desktop app (Tauri)")).toBeInTheDocument();
    expect(screen.getByText("linux · x86_64")).toBeInTheDocument();
    expect(screen.getByText("Connected · contract 0.1.0")).toBeInTheDocument();
  });

  it("reports failures and recovers on retry", async () => {
    const getRuntimeInfo = vi
      .fn<PlatformAdapter["getRuntimeInfo"]>()
      .mockRejectedValueOnce(new Error("ipc unavailable"))
      .mockResolvedValue({
        kind: "browser",
        appVersion: "1.0.0",
        os: null,
        arch: null,
        coreContractVersion: null,
      });
    const { user } = renderApp("/", { kind: "browser", getRuntimeInfo });
    expect(await screen.findByRole("alert")).toHaveTextContent("ipc unavailable");
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("Web browser")).toBeInTheDocument();
  });
});

describe("theme", () => {
  it("follows the system preference by default", () => {
    setPrefersDark(true);
    renderApp("/settings");
    expect(document.documentElement).toHaveAttribute("data-theme", "dark");
    expect(screen.getByRole("radio", { name: /System/ })).toBeChecked();
  });

  it("persists an explicit choice from Settings", async () => {
    setPrefersDark(true);
    const { user } = renderApp("/settings");
    await user.click(screen.getByRole("radio", { name: /Light/ }));
    expect(document.documentElement).toHaveAttribute("data-theme", "light");
    expect(window.localStorage.getItem("workspace.theme")).toBe("light");
    expect(screen.getByText(/Currently showing the light theme/)).toBeInTheDocument();
  });

  it("toggles from the top bar", async () => {
    const { user } = renderApp("/");
    expect(document.documentElement).toHaveAttribute("data-theme", "light");
    await user.click(screen.getByRole("button", { name: "Switch to dark theme" }));
    expect(document.documentElement).toHaveAttribute("data-theme", "dark");
    expect(window.localStorage.getItem("workspace.theme")).toBe("dark");
  });
});

describe("command palette", () => {
  it("opens with Ctrl+K, filters and navigates with the keyboard", async () => {
    const { user } = renderApp("/");
    await user.keyboard("{Control>}k{/Control}");
    const input = await screen.findByRole("combobox", { name: "Command" });
    await waitFor(() => expect(input).toHaveFocus());

    await user.type(input, "sett");
    const options = screen.getAllByRole("option");
    expect(options).toHaveLength(1);
    expect(options[0]).toHaveTextContent("Settings");
    expect(options[0]).toHaveAttribute("aria-selected", "true");

    await user.keyboard("{Enter}");
    expect(screen.getByRole("heading", { level: 1, name: "Settings" })).toBeInTheDocument();
  });

  it("runs theme commands and reports empty results", async () => {
    const { user } = renderApp("/");
    await user.click(screen.getByRole("button", { name: "Search or jump to…" }));
    const input = screen.getByRole("combobox", { name: "Command" });
    await user.type(input, "zzzz");
    expect(screen.getByText("No matching commands")).toBeInTheDocument();
    await user.clear(input);
    await user.type(input, "dark theme");
    await user.keyboard("{Enter}");
    expect(document.documentElement).toHaveAttribute("data-theme", "dark");
  });
});
