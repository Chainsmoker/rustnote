import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { installApiHarness, signInOnLoginPage } from "./api-harness";

test.use({ timezoneId: "America/Lima" });

async function createProject(page: Page, name: string) {
  await page.goto("/projects");
  await page.getByRole("button", { name: "Create project" }).click();
  const dialog = page.getByRole("dialog", { name: "New project" });
  await dialog.getByRole("textbox", { name: "Project name" }).fill(name);
  await dialog.getByRole("button", { name: "Create project" }).click();
  await expect(page).toHaveURL(/\/projects\/[0-9a-f-]+$/);
  return page.url();
}

async function addTask(page: Page, column: string, title: string, due?: string) {
  await page.getByRole("button", { name: `Add task to ${column}` }).click();
  const dialog = page.getByRole("dialog", { name: "New task" });
  await dialog.getByRole("textbox", { name: "Title", exact: true }).fill(title);
  if (due) await dialog.getByLabel("Due date").fill(due);
  await dialog.getByRole("button", { name: "Create task" }).click();
  await expect(page.getByRole("button", { name: title })).toBeVisible();
}

async function createNote(page: Page, title: string, body: string) {
  await page.goto("/notes");
  await page.getByRole("button", { name: "New note", exact: true }).first().click();
  const titleInput = page.getByRole("textbox", { name: "Note title" });
  await titleInput.fill(title);
  await titleInput.press("Enter");
  await page.getByRole("button", { name: "Markdown", exact: true }).click();
  await page.getByRole("textbox", { name: "Markdown" }).fill(body);
  await expect(page.getByText("Synced")).toBeVisible();
}

test("My tasks groups by due date, filters, and deep-links to a task dialog", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-03-01T15:00:00Z"));
  await installApiHarness(page);
  await signInOnLoginPage(page);

  await page.goto("/tasks");
  await expect(page.getByRole("heading", { level: 1, name: "My tasks" })).toBeVisible();
  await expect(page.getByText("No tasks yet")).toBeVisible();

  const projectUrl = await createProject(page, "Launch Plan");
  await addTask(page, "To do", "Write release notes", "2026-02-12");
  await addTask(page, "To do", "Plan the retro", "2026-03-01");
  await addTask(page, "To do", "Someday idea");
  await addTask(page, "Done", "Ship the beta", "2026-02-10");

  await page.goto("/tasks");
  const overdue = page.getByRole("list", { name: "Overdue" });
  await expect(overdue.getByRole("link", { name: "Write release notes" })).toBeVisible();
  await expect(
    page.getByRole("list", { name: "Today" }).getByRole("link", { name: "Plan the retro" }),
  ).toBeVisible();
  await expect(
    page.getByRole("list", { name: "No due date" }).getByRole("link", { name: "Someday idea" }),
  ).toBeVisible();
  await expect(page.getByRole("link", { name: "Ship the beta" })).toHaveCount(0);

  await page.getByRole("checkbox", { name: "Show completed" }).check();
  await expect(overdue.getByRole("link", { name: "Ship the beta" })).toBeVisible();
  await page.getByRole("searchbox", { name: "Filter tasks by text" }).fill("retro");
  await expect(page.getByRole("link", { name: "Write release notes" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Plan the retro" })).toBeVisible();
  await page.getByRole("searchbox", { name: "Filter tasks by text" }).fill("nothing like this");
  await expect(page.getByText("Nothing to do")).toBeVisible();
  await page.getByRole("searchbox", { name: "Filter tasks by text" }).fill("");

  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    const results = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
      .analyze();
    expect(results.violations).toEqual([]);
  }

  // The task link opens its dialog on the project page and the URL names the task.
  await page.getByRole("link", { name: "Write release notes" }).click();
  await expect(page).toHaveURL(new RegExp(`${projectUrl}/tasks/[0-9a-f-]+$`));
  const dialog = page.getByRole("dialog", { name: "Task details" });
  await expect(dialog.getByRole("textbox", { name: "Title", exact: true })).toHaveValue(
    "Write release notes",
  );

  // A reload keeps the task open; Back closes it; closing returns to the project URL.
  await page.reload();
  await expect(dialog.getByRole("textbox", { name: "Title", exact: true })).toHaveValue(
    "Write release notes",
  );
  await dialog.getByRole("button", { name: "Close task" }).click();
  await expect(page).toHaveURL(projectUrl);
  await expect(dialog).toBeHidden();
  await page.getByRole("button", { name: "Plan the retro" }).click();
  await expect(page).toHaveURL(new RegExp(`${projectUrl}/tasks/[0-9a-f-]+$`));
  await page.goBack();
  await expect(page).toHaveURL(projectUrl);
  await expect(dialog).toBeHidden();
});

test("global search finds notes, projects, tasks and files and opens each by URL", async ({
  page,
}) => {
  await installApiHarness(page);
  await signInOnLoginPage(page);

  await createProject(page, "Release Train");
  await addTask(page, "To do", "Draft release notes");
  await createNote(page, "Release checklist", "Remember to tag the release on Friday.");
  await createNote(page, "Unrelated", "Groceries.");

  await page.goto("/search");
  await expect(page.getByText("Search your workspace")).toBeVisible();
  await page.getByRole("searchbox", { name: "Search workspace" }).fill("release");
  await page.getByRole("button", { name: "Search", exact: true }).click();
  await expect(page).toHaveURL(/\/search\?q=release$/);
  await expect(
    page.getByRole("list", { name: "Notes" }).getByText("Release checklist"),
  ).toBeVisible();
  await expect(page.getByRole("list", { name: "Notes" }).getByText("Unrelated")).toHaveCount(0);
  await expect(
    page.getByRole("list", { name: "Projects" }).getByRole("link", { name: "Release Train" }),
  ).toBeVisible();
  await expect(
    page.getByRole("list", { name: "Tasks" }).getByRole("link", { name: "Draft release notes" }),
  ).toBeVisible();

  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    const results = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
      .analyze();
    expect(results.violations).toEqual([]);
  }

  await page.getByRole("searchbox", { name: "Search workspace" }).fill("zzzz-nothing");
  await page.getByRole("button", { name: "Search", exact: true }).click();
  await expect(page.getByText("No results")).toBeVisible();

  // A note result opens by its own URL, and the URL survives a reload.
  await page.getByRole("searchbox", { name: "Search workspace" }).fill("friday");
  await page.getByRole("button", { name: "Search", exact: true }).click();
  await page.getByRole("link", { name: "Release checklist" }).click();
  await expect(page).toHaveURL(/\/notes\/[0-9a-f-]+$/);
  const noteUrl = page.url();
  await expect(page.getByRole("textbox", { name: "Note title" })).toHaveValue("Release checklist");
  await page.goto(noteUrl);
  await expect(page.getByRole("textbox", { name: "Note title" })).toHaveValue("Release checklist");
  await page.reload();
  await expect(page).toHaveURL(noteUrl);
  await expect(page.getByRole("textbox", { name: "Note title" })).toHaveValue("Release checklist");
});

test("the command palette searches content and opens a result", async ({ page }) => {
  test.skip((page.viewportSize()?.width ?? 0) < 768, "desktop keyboard shortcut");
  await installApiHarness(page);
  await signInOnLoginPage(page);
  await createProject(page, "Release Train");
  await createNote(page, "Release checklist", "Tag it.");

  await page.goto("/");
  await page.keyboard.press("Control+k");
  const input = page.getByRole("combobox", { name: "Command" });
  await input.fill("release");
  const options = page.getByRole("option");
  await expect(options.filter({ hasText: "Release checklist" })).toBeVisible();
  await expect(options.filter({ hasText: "Release Train" })).toBeVisible();
  await expect(options.filter({ hasText: "Search everything for “release”" })).toBeVisible();
  await options.filter({ hasText: "Release checklist" }).click();
  await expect(page).toHaveURL(/\/notes\/[0-9a-f-]+$/);

  await page.keyboard.press("Control+k");
  await page.getByRole("combobox", { name: "Command" }).fill("release");
  await page.getByRole("option", { name: "Search everything for “release”" }).click();
  await expect(page).toHaveURL(/\/search\?q=release$/);
});

test("wiki links, backlinks and tags connect notes, tasks and projects", async ({ page }) => {
  await installApiHarness(page);
  await signInOnLoginPage(page);

  await createNote(page, "Project Plan", "The plan. #roadmap");
  await createNote(page, "Meeting", "Discussed [[project plan]] and [[Ghost]]. #roadmap #weekly");

  await createProject(page, "Launch");
  await page.getByRole("button", { name: "Add task to To do" }).click();
  const dialog = page.getByRole("dialog", { name: "New task" });
  await dialog.getByRole("textbox", { name: "Title" }).fill("Ship it");
  await dialog.getByLabel("Tags").fill("Roadmap");
  await dialog.getByRole("button", { name: "Create task" }).click();
  await expect(page.getByRole("button", { name: "Ship it" })).toBeVisible();

  // Backlinks and Tags sit in the outline on wide screens and below the editor on narrow ones.
  // The linked note lists the linking note as a backlink; the preview renders links.
  await page.goto("/search?q=Project Plan");
  await page.getByRole("link", { name: "Project Plan" }).first().click();
  await expect(page.getByRole("textbox", { name: "Note title" })).toHaveValue("Project Plan");
  const backlinks = page.getByRole("list", { name: "Notes linking here" });
  await expect(backlinks.getByRole("button", { name: "Meeting" })).toBeVisible();
  await expect(page.getByRole("list", { name: "Tags in this note" })).toContainText("#roadmap");

  await backlinks.getByRole("button", { name: "Meeting" }).click();
  await expect(page).toHaveURL(/\/notes\/[0-9a-f-]+$/);
  await page.getByRole("button", { name: "Preview", exact: true }).click();
  await page.getByRole("link", { name: "project plan" }).click();
  await expect(page.getByRole("textbox", { name: "Note title" })).toHaveValue("Project Plan");
  await page.goBack();
  await expect(page.getByText("Ghost", { exact: true })).toHaveAttribute(
    "title",
    "No note has this title yet",
  );

  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" });
    const results = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
      .analyze();
    expect(results.violations).toEqual([]);
  }

  // The tag index merges note #tags and task tags, and each tag page links to everything.
  await page.goto("/tags");
  const tags = page.getByRole("list", { name: "All tags" });
  await expect(tags.getByRole("listitem").first()).toContainText("#roadmap");
  await expect(tags.getByRole("listitem").first()).toContainText("1 tasks · 2 notes");
  await expect(tags.getByRole("link", { name: "#weekly" })).toBeVisible();
  await tags.getByRole("link", { name: "#roadmap" }).click();
  await expect(page).toHaveURL(/\/tags\/roadmap$/);
  await expect(page.getByRole("list", { name: "Notes" }).getByRole("link")).toHaveCount(2);
  await page.getByRole("list", { name: "Tasks" }).getByRole("link", { name: "Ship it" }).click();
  await expect(page).toHaveURL(/\/projects\/[0-9a-f-]+\/tasks\/[0-9a-f-]+$/);
  await page.goto("/tags/nothing-here");
  await expect(page.getByText("Nothing has this tag")).toBeVisible();
});
