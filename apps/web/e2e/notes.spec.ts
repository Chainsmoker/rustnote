import { expect, test, type Page } from "@playwright/test";
import { installApiHarness, signInOnLoginPage } from "./api-harness";

async function explorer(page: Page) {
  const openNav = page.getByRole("button", { name: "Open navigation" });
  const nav = page.getByRole("navigation", { name: "Workspace" });
  if ((await openNav.isVisible()) && !(await nav.isVisible())) await openNav.click();
  const folders = nav.getByRole("button", { name: "Notes", exact: true });
  const region = nav.getByRole("region", { name: "Note folders" });
  if (!(await region.isVisible())) await folders.click();
  return region;
}

async function createRootFolder(page: Page, name: string) {
  const openNav = page.getByRole("button", { name: "Open navigation" });
  const nav = page.getByRole("navigation", { name: "Workspace" });
  if ((await openNav.isVisible()) && !(await nav.isVisible())) await openNav.click();
  await nav.getByRole("button", { name: "New folder", exact: true }).click();
  const input = nav.getByRole("textbox", { name: "New folder name" });
  await expect(input).toHaveValue("New folder");
  await expect(input).toBeFocused();
  await input.fill(name);
  await input.press("Enter");
  await expect(input).toBeHidden();
}

test("opens a folder context menu by pointer and keyboard", async ({ page }) => {
  test.skip((page.viewportSize()?.width ?? 0) < 768, "desktop pointer layout");
  await installApiHarness(page);
  await signInOnLoginPage(page);

  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Home", exact: true })).toBeVisible();
  await createRootFolder(page, "Design");

  const tree = await explorer(page);
  await expect(page).toHaveURL(/\/$/);
  const folder = tree.getByRole("button", { name: "Design", exact: true });
  await folder.click({ button: "right" });
  const menu = page.getByRole("menu", { name: "Actions for Design" });
  await expect(menu.getByRole("menuitem", { name: "Rename…" })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await expect(menu.getByRole("menuitem", { name: "New subfolder" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await expect(folder).toBeFocused();

  await folder.press("Shift+F10");
  await menu.getByRole("menuitem", { name: "New subfolder" }).click();
  const draftInput = tree.getByRole("textbox", { name: "New folder name" });
  await expect(draftInput).toHaveValue("New folder");
  await expect(draftInput).toBeFocused();
  await draftInput.fill("Explorations");
  await tree.getByRole("button", { name: "Create folder", exact: true }).click();
  await expect(folder).toHaveAttribute("aria-expanded", "true");
  await expect(tree.getByRole("button", { name: "Explorations", exact: true })).toBeVisible();
});

test("registers, creates, edits, moves, renames, syncs across reload, and deletes a note", async ({
  page,
}) => {
  await installApiHarness(page);
  await signInOnLoginPage(page);

  await createRootFolder(page, "Research");
  await createRootFolder(page, "Reviews");

  let tree = await explorer(page);
  await tree.getByRole("button", { name: "Actions for Research" }).click();
  await page.getByRole("menuitem", { name: "New note" }).click();
  await expect(page).toHaveURL(/\/notes\/[^/]+$/);
  const titleInput = page.getByRole("textbox", { name: "Note title" });
  await expect(titleInput).toHaveValue("Untitled");
  await expect(titleInput).toBeFocused();
  await titleInput.fill("Field notes");
  await titleInput.press("Enter");
  await expect(page.getByText("Notes / Research / Field notes")).toBeVisible();

  await page.getByRole("button", { name: "Markdown", exact: true }).click();
  const editor = page.getByRole("textbox", { name: "Markdown" });
  await editor.fill("## Observations\n\nSynced via /api/v1 SDK.");
  await expect(page.getByText("Synced")).toBeVisible();

  await page.getByRole("button", { name: "Current note actions" }).click();
  await page.getByRole("menuitem", { name: "Move to…" }).click();
  const move = page.getByRole("dialog", { name: "Move note" });
  await move.getByRole("combobox", { name: "Destination" }).selectOption({ label: "Reviews" });
  await move.getByRole("button", { name: "Move", exact: true }).click();
  await expect(page.getByText("Notes / Reviews / Field notes")).toBeVisible();
  await expect(editor).toHaveValue("## Observations\n\nSynced via /api/v1 SDK.");

  tree = await explorer(page);
  await tree.getByRole("button", { name: "Actions for Field notes" }).click();
  await page.getByRole("menuitem", { name: "Rename…" }).click();
  const rename = page.getByRole("dialog", { name: "Rename note" });
  await rename.getByRole("textbox", { name: "Note name" }).fill("Interview synthesis");
  await rename.getByRole("button", { name: "Save name" }).click();
  await expect(page.getByRole("textbox", { name: "Note title" })).toHaveValue(
    "Interview synthesis",
  );

  // Reload the page: session restores via /api/v1/auth/me and synced notes remain intact.
  await page.reload();
  await expect(page.getByRole("textbox", { name: "Note title" })).toHaveValue(
    "Interview synthesis",
  );
  await expect(page.getByText("Notes / Reviews / Interview synthesis")).toBeVisible();
  await page.getByRole("button", { name: "Markdown", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Markdown" })).toHaveValue(
    "## Observations\n\nSynced via /api/v1 SDK.",
  );

  // Cancel delete preserves focus; confirming delete moves note to Trash and persists across reload.
  tree = await explorer(page);
  await tree.getByRole("button", { name: "Reviews", exact: true }).click();
  const actions = tree.getByRole("button", { name: "Actions for Interview synthesis" });
  await actions.click();
  await page.getByRole("menuitem", { name: "Delete…" }).click();
  const remove = page.getByRole("dialog", { name: "Delete note?" });
  await expect(remove.getByRole("button", { name: "Cancel" })).toBeFocused();
  await remove.getByRole("button", { name: "Cancel" }).click();
  await expect(actions).toBeFocused();
  await actions.click();
  await page.getByRole("menuitem", { name: "Delete…" }).click();
  await remove.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(tree.getByRole("button", { name: "Interview synthesis", exact: true })).toHaveCount(
    0,
  );

  await page.reload();
  await expect(page.getByRole("heading", { name: "No note open" })).toBeVisible();
});

test("edits blocks, toggles checklists, switches Split/Preview and persists via API", async ({
  page,
}) => {
  await installApiHarness(page);
  await signInOnLoginPage(page);

  await page.getByRole("button", { name: "New note", exact: true }).first().click();
  const titleInput = page.getByRole("textbox", { name: "Note title" });
  await expect(titleInput).toBeFocused();
  await titleInput.fill("Release checklist");
  await titleInput.press("Enter");

  await page.getByRole("button", { name: "Markdown", exact: true }).click();
  await page
    .getByRole("textbox", { name: "Markdown" })
    .fill(
      [
        "## Next steps",
        "",
        "- [x] Outline the workspace structure",
        "- [ ] Collect feedback from the first review",
        "",
        "| Trigger | Result |",
        "| --- | --- |",
        "| `## ` | Heading 2 block |",
      ].join("\n"),
    );
  await expect(page.getByText("Synced")).toBeVisible();

  await page.getByRole("button", { name: "Blocks", exact: true }).click();
  await expect(page.getByRole("button", { name: "Blocks", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );

  const secondTodo = page.getByRole("checkbox", {
    name: 'Toggle "Collect feedback from the first review"',
  });
  await expect(secondTodo).not.toBeChecked();
  await secondTodo.click();
  await expect(secondTodo).toBeChecked();

  await page.getByRole("button", { name: "Heading 2", exact: true }).click();
  const activeBlock = page.locator(".block-row[data-focused='true'] textarea");
  await activeBlock.fill("Release notes");
  await expect(page.getByText("Synced")).toBeVisible();

  await page.getByRole("button", { name: "Preview", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Release notes" })).toBeVisible();
  await expect(page.getByRole("table")).toBeVisible();
  await expect(page.getByRole("checkbox", { name: "Toggle task 2" })).toBeChecked();

  await page.getByRole("button", { name: "Split", exact: true }).click();
  const source = page.getByRole("textbox", { name: "Markdown" });
  await expect(source).toHaveValue(/- \[x\] Collect feedback from the first review/);
  await expect(source).toHaveValue(/## Release notes/);

  // Reload and confirm the edited blocks persisted in the API.
  await page.reload();
  await expect(page.getByRole("textbox", { name: "Note title" })).toHaveValue("Release checklist");
  await page.getByRole("button", { name: "Markdown", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Markdown" })).toHaveValue(
    /- \[x\] Collect feedback from the first review/,
  );
  await expect(page.getByRole("textbox", { name: "Markdown" })).toHaveValue(/## Release notes/);
});

test("archives notes in /archive, restores from /archive and /trash, and empties trash", async ({
  page,
}) => {
  await installApiHarness(page);
  await signInOnLoginPage(page);

  await page.getByRole("button", { name: "New note", exact: true }).first().click();
  const titleInput = page.getByRole("textbox", { name: "Note title" });
  await titleInput.fill("Quarterly review");
  await titleInput.press("Enter");
  await expect(page.getByText("Notes / Quarterly review")).toBeVisible();

  await page.getByRole("button", { name: "Current note actions" }).click();
  await page.getByRole("menuitem", { name: "Archive", exact: true }).click();
  await expect(page.getByRole("heading", { name: "No note open" })).toBeVisible();

  await page.reload();
  await page.goto("/archive");
  await expect(page.getByRole("heading", { level: 1, name: "Archive" })).toBeVisible();
  const archivedRow = page.getByRole("listitem").filter({ hasText: "Quarterly review" });
  await expect(archivedRow).toBeVisible();
  await archivedRow.getByRole("button", { name: "Restore" }).click();
  await expect(archivedRow).toHaveCount(0);

  const tree = await explorer(page);
  const noteBtn = tree.getByRole("button", { name: "Quarterly review", exact: true });
  await expect(noteBtn).toBeVisible();

  await tree.getByRole("button", { name: "Actions for Quarterly review" }).click();
  await page.getByRole("menuitem", { name: "Delete…" }).click();
  await page
    .getByRole("dialog", { name: "Delete note?" })
    .getByRole("button", { name: "Delete", exact: true })
    .click();

  await page.reload();
  await page.goto("/trash");
  await expect(page.getByRole("heading", { level: 1, name: "Trash" })).toBeVisible();
  const trashedRow = page.getByRole("listitem").filter({ hasText: "Quarterly review" });
  await expect(trashedRow).toBeVisible();

  await trashedRow.getByRole("button", { name: "Restore" }).click();
  await expect(trashedRow).toHaveCount(0);

  const restoredTree = await explorer(page);
  await expect(
    restoredTree.getByRole("button", { name: "Quarterly review", exact: true }),
  ).toBeVisible();

  await restoredTree.getByRole("button", { name: "Actions for Quarterly review" }).click();
  await page.getByRole("menuitem", { name: "Delete…" }).click();
  await page
    .getByRole("dialog", { name: "Delete note?" })
    .getByRole("button", { name: "Delete", exact: true })
    .click();

  await page.goto("/trash");
  await expect(page.getByRole("listitem").filter({ hasText: "Quarterly review" })).toBeVisible();
  await page.getByRole("button", { name: "Empty trash" }).click();
  await expect(page.getByText("Trash is empty")).toBeVisible();

  await page.reload();
  await expect(page.getByText("Trash is empty")).toBeVisible();
});

test("stars notes from context menu and surfaces them in /favorites and /recent", async ({
  page,
}) => {
  await installApiHarness(page);
  await signInOnLoginPage(page);

  await page.getByRole("button", { name: "New note", exact: true }).first().click();
  const titleInput = page.getByRole("textbox", { name: "Note title" });
  await titleInput.fill("Design tokens spec");
  await titleInput.press("Enter");
  await expect(page.getByText("Notes / Design tokens spec")).toBeVisible();

  const tree = await explorer(page);
  await tree.getByRole("button", { name: "Actions for Design tokens spec" }).click();
  await page.getByRole("menuitem", { name: "Add to favorites", exact: true }).click();
  await expect(page.getByRole("button", { name: "Remove from favorites" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );

  await page.reload();
  await page.goto("/favorites");
  await expect(page.getByRole("heading", { level: 1, name: "Favorites" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Design tokens spec", exact: true })).toBeVisible();

  await page.goto("/recent");
  await expect(page.getByRole("heading", { level: 1, name: "Recently edited" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Design tokens spec", exact: true })).toBeVisible();

  await page.goto("/favorites");
  await page.getByRole("button", { name: "Remove Design tokens spec from favorites" }).click();
  await expect(page.getByText("No favorites yet")).toBeVisible();
});
