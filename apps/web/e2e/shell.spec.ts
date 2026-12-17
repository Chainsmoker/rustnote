import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

const isMobile = (page: Page) => (page.viewportSize()?.width ?? 1024) < 768;

async function openNav(page: Page) {
  if (isMobile(page)) await page.getByRole("button", { name: "Open navigation" }).click();
  return page.getByRole("navigation", { name: "Workspace" });
}

test.describe("theme", () => {
  test("applies the OS dark preference before the app renders", async ({ page }) => {
    await page.emulateMedia({ colorScheme: "dark" });
    // Record data-theme as soon as the DOM is parsed, before React mounts.
    await page.addInitScript(() => {
      document.addEventListener("DOMContentLoaded", () => {
        (window as unknown as { __initialTheme?: string | null }).__initialTheme =
          document.documentElement.getAttribute("data-theme");
      });
    });
    await page.goto("/");
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    const initial = await page.evaluate(
      () => (window as unknown as { __initialTheme?: string | null }).__initialTheme,
    );
    expect(initial).toBe("dark");
  });

  test("persists an explicit choice across reloads", async ({ page }) => {
    await page.emulateMedia({ colorScheme: "light" });
    await page.goto("/settings");
    await page.getByText("Dark", { exact: true }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await expect(page.getByRole("radio", { name: /Dark/ })).toBeChecked();
  });
});

test.describe("navigation", () => {
  test("resizes the desktop sidebar and remembers its width", async ({ page }) => {
    test.skip(isMobile(page), "desktop splitter");
    await page.goto("/");
    const sidebar = page.getByRole("complementary");
    const edge = page.getByRole("separator", { name: "Resize sidebar" });
    await expect(edge).toHaveAttribute("aria-valuenow", "240");
    const handle = await edge.boundingBox();
    if (!handle) throw new Error("Missing sidebar resize handle");
    const x = handle.x + 2;
    const y = handle.y + handle.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 144, y, { steps: 5 });
    await expect(edge).toHaveAttribute("aria-valuenow", "384");
    await page.mouse.up();
    await expect(sidebar).toHaveCSS("width", "384px");

    await edge.press("ArrowRight");
    await expect(sidebar).toHaveCSS("width", "400px");
    await page.reload();
    await expect(sidebar).toHaveCSS("width", "400px");

    await page.getByRole("button", { name: "Hide sidebar" }).click();
    await expect(edge).toBeHidden();
    await page.getByRole("button", { name: "Show sidebar" }).click();
    await expect(sidebar).toHaveCSS("width", "400px");

    await page.setViewportSize({ width: 768, height: 800 });
    await expect(sidebar).toHaveCSS("width", "328px");
    await expect(edge).toHaveAttribute("aria-valuemax", "328");
    await page.setViewportSize({ width: 1280, height: 800 });
    await expect(sidebar).toHaveCSS("width", "400px");

    await edge.press("End");
    await expect(sidebar).toHaveCSS("width", "480px");
    await edge.press("Home");
    await edge.press("ArrowLeft");
    await expect(sidebar).toHaveCSS("width", "240px");
  });

  test("reaches every section through the sidebar and profile menu", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1, name: "Home" })).toBeVisible();
    for (const name of ["Favorites", "Recently edited", "Projects", "Archive", "Trash"]) {
      const nav = await openNav(page);
      await nav.getByRole("link", { name, exact: true }).click();
      await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
    }
    if (isMobile(page)) await page.getByRole("button", { name: "Open navigation" }).click();
    await page.getByRole("button", { name: /Workspace account/ }).click();
    await page.getByRole("menuitem", { name: "Settings" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Settings" })).toBeVisible();
  });

  test("serves deep links (SPA fallback)", async ({ page }) => {
    await page.goto("/projects/board-preview");
    await expect(
      page.getByRole("heading", { level: 1, name: "Board layout preview" }),
    ).toBeVisible();
    await expect(page.getByText("Sample data")).toBeVisible();
  });

  test("command palette navigates with the keyboard", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1, name: "Home" })).toBeVisible();
    await page.keyboard.press("ControlOrMeta+k");
    const input = page.getByRole("combobox", { name: "Command" });
    await expect(input).toBeFocused();
    await input.fill("projects");
    await page.keyboard.press("Enter");
    await expect(page.getByRole("heading", { level: 1, name: "Projects" })).toBeVisible();
    await expect(input).toBeHidden();
  });

  test("mobile drawer closes after navigating and with Escape", async ({ page }) => {
    test.skip(!isMobile(page), "mobile-only behaviour");
    await page.goto("/");
    const nav = await openNav(page);
    await nav.getByRole("link", { name: "Favorites", exact: true }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Favorites" })).toBeVisible();
    await expect(nav).toBeHidden();
    await openNav(page);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("navigation", { name: "Workspace" })).toBeHidden();
  });
});

test.describe("accessibility (axe, WCAG 2.2 AA)", () => {
  for (const scheme of ["light", "dark"] as const) {
    for (const path of [
      "/login",
      "/",
      "/favorites",
      "/recent",
      "/projects",
      "/projects/workspace-roadmap",
      "/projects/board-preview",
      "/tasks",
      "/search",
      "/tags",
      "/notes",
      "/calendar",
      "/files",
      "/archive",
      "/trash",
      "/settings",
    ]) {
      test(`${path} in ${scheme} theme has no violations`, async ({ page }) => {
        await page.emulateMedia({ colorScheme: scheme });
        await page.goto(path);
        await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
        const results = await new AxeBuilder({ page })
          .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
          .analyze();
        expect(results.violations).toEqual([]);
      });
    }
  }
});
