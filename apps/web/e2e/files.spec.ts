import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { installApiHarness, signInOnLoginPage } from "./api-harness";

const SAMPLE_IMAGE_PATH = resolve(process.cwd(), "public/files-preview/alpine-lake.webp");

test("uploads files, navigates nested folders, renders live previews and persists notes across reload", async ({
  page,
}) => {
  await installApiHarness(page);
  await signInOnLoginPage(page);

  // Create a workspace note inline (no modal) so Details drawer can link it to an uploaded file.
  await page.getByRole("button", { name: "New note", exact: true }).first().click();
  const noteTitle = page.getByRole("textbox", { name: "Note title" });
  await expect(noteTitle).toBeFocused();
  await noteTitle.fill("Asset reference");
  await noteTitle.press("Enter");
  await expect(page.getByText("Notes / Asset reference")).toBeVisible();

  await page.goto("/files");
  await expect(page.getByRole("heading", { name: "Files", level: 1 })).toBeVisible();
  await expect(page.getByText("This folder is empty")).toBeVisible();

  // Create root folder inline (prefilled "New folder") + duplicate validation + nested subfolder.
  await page.getByRole("main").getByRole("button", { name: "New folder" }).click();
  let folderInput = page.getByRole("textbox", { name: "New folder name" });
  await expect(folderInput).toHaveValue("New folder");
  await expect(folderInput).toBeFocused();
  await folderInput.fill("Design assets");
  await folderInput.press("Enter");
  await expect(page.getByRole("button", { name: /^Design assets/ })).toBeVisible();

  await page.getByRole("main").getByRole("button", { name: "New folder" }).click();
  folderInput = page.getByRole("textbox", { name: "New folder name" });
  await folderInput.fill("Design assets");
  await page.getByRole("button", { name: "Create folder", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("already in use");
  await page.getByRole("button", { name: "Cancel", exact: true }).click();

  // Navigate into Design assets and create Exports via inline input + Accept button.
  await page.getByRole("button", { name: /^Design assets/ }).click();
  await page.getByRole("main").getByRole("button", { name: "New folder" }).click();
  folderInput = page.getByRole("textbox", { name: "New folder name" });
  await folderInput.fill("Exports");
  await page.getByRole("button", { name: "Create folder", exact: true }).click();
  await page.getByRole("button", { name: /^Exports/ }).click();
  const location = page.getByRole("navigation", { name: "File location" });
  await expect(location.getByText("Exports")).toBeFocused();
  await location.getByRole("button", { name: "All files" }).click();

  // Upload image + markdown + binary archive into root.
  const fileChooserPromise = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Upload file", exact: true }).click();
  const chooser = await fileChooserPromise;
  await chooser.setFiles([
    {
      name: "Alpine lake.webp",
      mimeType: "image/webp",
      buffer: readFileSync(SAMPLE_IMAGE_PATH),
    },
    {
      name: "Field notes.md",
      mimeType: "text/markdown",
      buffer: Buffer.from("## Observations\n\n- Stored in R2 and indexed in D1.\n", "utf8"),
    },
    {
      name: "Asset pack.zip",
      mimeType: "application/zip",
      buffer: Buffer.from("PK\x03\x04dummy", "utf8"),
    },
  ]);

  const photo = page.getByRole("button", { name: "Alpine lake.webp", exact: true });
  await expect(photo).toBeVisible();

  // Switch to list view and filter by image.
  await page.getByRole("button", { name: "List view" }).click();
  const table = page.getByRole("table", { name: "Items in this folder" });
  await expect(table.getByRole("button", { name: "Design assets", exact: true })).toBeVisible();
  await page.getByRole("combobox", { name: "File type" }).selectOption("image");
  await expect(table.getByRole("button", { name: "Field notes.md", exact: true })).toBeHidden();
  await page.getByRole("searchbox", { name: "Search this folder" }).fill("alpine");
  await expect(table.getByRole("row")).toHaveCount(2);

  // Open image preview and confirm natural dimensions loaded from API blob.
  await photo.click();
  const imgPreview = page.getByRole("dialog", { name: "Alpine lake.webp" });
  const image = imgPreview.getByRole("img", { name: "Alpine lake.webp" });
  await expect(image).toBeVisible();
  await expect
    .poll(() => image.evaluate((el: HTMLImageElement) => el.naturalWidth))
    .toBeGreaterThan(0);
  await page.keyboard.press("Escape");
  await expect(imgPreview).toBeHidden();

  // Reset filters and test Markdown preview + persistent Details notes.
  await page.getByRole("combobox", { name: "File type" }).selectOption("all");
  await page.getByRole("searchbox", { name: "Search this folder" }).fill("");
  await page.getByRole("button", { name: "Grid view" }).click();
  await page.getByRole("button", { name: "Field notes.md", exact: true }).click();
  const viewer = page.getByRole("dialog", { name: "Field notes.md" });
  await expect(viewer.getByRole("heading", { name: "Observations" })).toBeVisible();

  await viewer.getByRole("button", { name: /Details/ }).click();
  const drawer = viewer.getByRole("region", { name: "File details and notes" });
  await drawer.getByRole("button", { name: "New", exact: true }).click();
  await drawer.getByRole("textbox", { name: "Note title" }).fill("Summary.md");
  await drawer
    .getByRole("textbox", { name: "Note content" })
    .fill("## Key takeaway\n\nKeep **clean** filenames.");
  await drawer.getByRole("button", { name: "Save note" }).click();
  await expect(drawer.getByRole("heading", { name: "Key takeaway" })).toBeVisible();

  await drawer.getByRole("button", { name: "Link", exact: true }).click();
  await drawer.getByRole("checkbox", { name: /Asset reference/ }).check();
  await viewer.getByRole("button", { name: "Close" }).click();

  // Reload: uploaded files, folders and attached/linked notes all persist from API.
  await page.reload();
  await expect(page.getByRole("button", { name: "Field notes.md", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Design assets/ })).toBeVisible();
  await page.getByRole("button", { name: "Field notes.md", exact: true }).click();
  await page
    .getByRole("dialog", { name: "Field notes.md" })
    .getByRole("button", { name: /Details/ })
    .click();
  await expect(page.getByRole("heading", { name: "Key takeaway" })).toBeVisible();
});

test("supports drag-and-drop into folders, external file drop onto a folder, rename and delete", async ({
  page,
}) => {
  test.skip((page.viewportSize()?.width ?? 0) < 768, "desktop drag-and-drop");
  await installApiHarness(page);
  await signInOnLoginPage(page);
  await page.goto("/files");

  // Create target folder "Inbox assets" inline.
  await page.getByRole("main").getByRole("button", { name: "New folder" }).click();
  const folderInput = page.getByRole("textbox", { name: "New folder name" });
  await folderInput.fill("Inbox assets");
  await folderInput.press("Enter");

  // Upload a root file.
  const chooserPromise = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Upload file", exact: true }).click();
  const chooser = await chooserPromise;
  await chooser.setFiles({
    name: "roadmap.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("Q1 file roadmap", "utf8"),
  });

  const fileCard = page.locator(".files-card", { hasText: "roadmap.txt" });
  const folderShell = page.locator(".files-folder-shell", { hasText: "Inbox assets" });
  await expect(fileCard).toBeVisible();
  await expect(folderShell).toBeVisible();

  // Drag the file card onto the folder card to move it inside.
  await fileCard.dragTo(folderShell);
  await expect(page.locator(".files-card", { hasText: "roadmap.txt" })).toHaveCount(0);

  // Also test dropping an external file directly onto the folder card!
  const dropResult = await folderShell.evaluate((el) => {
    const dt = new DataTransfer();
    dt.items.add(new File(["dropped directly"], "dropped-in-folder.txt", { type: "text/plain" }));
    el.dispatchEvent(
      new DragEvent("dragover", { bubbles: true, cancelable: true, dataTransfer: dt }),
    );
    el.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: dt }));
    return true;
  });
  expect(dropResult).toBe(true);

  // Open Inbox assets and confirm both files are inside, then rename and delete one.
  await page.getByRole("button", { name: /^Inbox assets/ }).click();
  await expect(page.getByRole("button", { name: "roadmap.txt", exact: true })).toBeVisible();
  await expect(
    page.getByRole("button", { name: "dropped-in-folder.txt", exact: true }),
  ).toBeVisible();

  await page.getByRole("button", { name: "Actions for roadmap.txt" }).click();
  await page.getByRole("menuitem", { name: "Rename…" }).click();
  const renameDialog = page.getByRole("dialog", { name: "Rename file" });
  await renameDialog.getByRole("textbox", { name: "File name" }).fill("q1-roadmap.txt");
  await renameDialog.getByRole("button", { name: "Save name" }).click();
  await expect(page.getByRole("button", { name: "q1-roadmap.txt", exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Actions for q1-roadmap.txt" }).click();
  await page.getByRole("menuitem", { name: "Delete…" }).click();
  await page
    .getByRole("dialog", { name: "Delete file?" })
    .getByRole("button", { name: "Delete" })
    .click();
  await expect(page.getByRole("button", { name: "q1-roadmap.txt", exact: true })).toHaveCount(0);
});

test("creates public and password-protected folder magic links and enforces access on /share/:token", async ({
  context,
  page,
}) => {
  // Install harness on BrowserContext so an unauthenticated guest tab shares the same API store.
  await installApiHarness(context);
  await signInOnLoginPage(page);
  await page.goto("/files");

  // Create "Client Deliverables" folder inline with a nested file inside.
  await page.getByRole("main").getByRole("button", { name: "New folder" }).click();
  const folderInput = page.getByRole("textbox", { name: "New folder name" });
  await folderInput.fill("Client Deliverables");
  await folderInput.press("Enter");

  await page.getByRole("button", { name: /^Client Deliverables/ }).click();
  const chooserPromise = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Upload file", exact: true }).click();
  const chooser = await chooserPromise;
  await chooser.setFiles({
    name: "handoff.md",
    mimeType: "text/markdown",
    buffer: Buffer.from("# Deliverable\n\nReady for client review.\n", "utf8"),
  });
  await expect(page.getByRole("button", { name: "handoff.md", exact: true })).toBeVisible();

  // Create a public magic link from "Share folder".
  await page.getByRole("button", { name: "Share folder" }).click();
  const dialog = page.getByRole("dialog", { name: 'Share "Client Deliverables"' });
  await dialog.getByRole("button", { name: "Create magic link" }).click();
  const publicUrl = await dialog
    .getByRole("textbox", { name: "Magic link URL" })
    .first()
    .inputValue();
  const publicPath = new URL(publicUrl).pathname;
  expect(publicPath).toMatch(/^\/share\//);

  // Open the public magic link in a fresh guest page without any session token.
  const guest = await context.newPage();
  await guest.goto(publicPath);
  await expect(guest.getByRole("heading", { name: "Client Deliverables", level: 1 })).toBeVisible();
  await expect(guest.getByRole("button", { name: "handoff.md", exact: true })).toBeVisible();
  await guest.getByRole("button", { name: "handoff.md", exact: true }).click();
  await expect(guest.getByRole("heading", { name: "Deliverable", exact: true })).toBeVisible();
  await guest.keyboard.press("Escape");

  // Accessibility check on unlocked /share/:token in light & dark themes.
  for (const scheme of ["light", "dark"] as const) {
    await guest.emulateMedia({ colorScheme: scheme });
    const axeResults = await new AxeBuilder({ page: guest })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
      .analyze();
    expect(axeResults.violations).toEqual([]);
  }

  // Upgrade the same magic link to password-protected.
  await dialog.getByRole("button", { name: "Add password" }).click();
  await dialog.getByRole("textbox", { name: "New link password" }).fill("open-sesame");
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(dialog.getByText("Password", { exact: true })).toBeVisible();

  // Guest reloads -> now blocked behind password gate and file name is hidden!
  await guest.reload();
  await expect(guest.getByText("protected with a password")).toBeVisible();
  await expect(guest.getByRole("button", { name: "handoff.md", exact: true })).toHaveCount(0);

  // Wrong password shows error; right password unlocks the shared folder.
  await guest.getByRole("textbox", { name: "Password" }).fill("wrong-pass");
  await guest.getByRole("button", { name: "Unlock folder" }).click();
  await expect(guest.getByRole("alert")).toContainText("incorrect share password");

  await guest.getByRole("textbox", { name: "Password" }).fill("open-sesame");
  await guest.getByRole("button", { name: "Unlock folder" }).click();
  await expect(guest.getByRole("button", { name: "handoff.md", exact: true })).toBeVisible();

  // Revoke magic link -> guest reload sees "Link unavailable".
  await dialog.getByRole("button", { name: "Revoke magic link" }).click();
  await expect(dialog.getByText("No active magic links")).toBeVisible();
  await guest.reload();
  await expect(guest.getByRole("heading", { name: "Link unavailable" })).toBeVisible();
  await guest.close();
});

test("archives, trashes, restores, and permanently deletes files across /files, /archive, and /trash", async ({
  page,
}) => {
  await installApiHarness(page);
  await signInOnLoginPage(page);

  await page.goto("/files");
  await expect(page.getByRole("heading", { name: "Files", level: 1 })).toBeVisible();

  await page.locator('input[type="file"]').setInputFiles([
    {
      name: "alpha-brief.md",
      mimeType: "text/markdown",
      buffer: Buffer.from("# Alpha Brief\n\nReady for archive.", "utf8"),
    },
    {
      name: "beta-notes.txt",
      mimeType: "text/plain",
      buffer: Buffer.from("Temporary scratch notes", "utf8"),
    },
  ]);

  await expect(page.getByRole("button", { name: "alpha-brief.md", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "beta-notes.txt", exact: true })).toBeVisible();

  // Archive alpha-brief.md
  await page.getByRole("button", { name: "Actions for alpha-brief.md" }).click();
  await page.getByRole("menuitem", { name: "Archive", exact: true }).click();
  await expect(page.getByRole("button", { name: "alpha-brief.md", exact: true })).toHaveCount(0);

  await page.reload();
  await expect(page.getByRole("button", { name: "alpha-brief.md", exact: true })).toHaveCount(0);

  await page.goto("/archive");
  await expect(page.getByRole("heading", { level: 1, name: "Archive" })).toBeVisible();
  const archivedRow = page.getByRole("listitem").filter({ hasText: "alpha-brief.md" });
  await expect(archivedRow).toBeVisible();

  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    const axeResults = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
      .analyze();
    expect(axeResults.violations).toEqual([]);
  }

  await archivedRow.getByRole("button", { name: "Restore" }).click();
  await expect(archivedRow).toHaveCount(0);

  await page.goto("/files");
  await expect(page.getByRole("button", { name: "alpha-brief.md", exact: true })).toBeVisible();

  // Delete alpha-brief.md and beta-notes.txt (move to Trash)
  await page.getByRole("button", { name: "Actions for alpha-brief.md" }).click();
  await page.getByRole("menuitem", { name: "Delete…" }).click();
  await page
    .getByRole("dialog", { name: "Delete file?" })
    .getByRole("button", { name: "Delete", exact: true })
    .click();
  await expect(page.getByRole("button", { name: "alpha-brief.md", exact: true })).toHaveCount(0);

  await page.getByRole("button", { name: "Actions for beta-notes.txt" }).click();
  await page.getByRole("menuitem", { name: "Delete…" }).click();
  await page
    .getByRole("dialog", { name: "Delete file?" })
    .getByRole("button", { name: "Delete", exact: true })
    .click();
  await expect(page.getByRole("button", { name: "beta-notes.txt", exact: true })).toHaveCount(0);

  await page.reload();
  await page.goto("/trash");
  await expect(page.getByRole("heading", { level: 1, name: "Trash" })).toBeVisible();

  const trashedAlpha = page.getByRole("listitem").filter({ hasText: "alpha-brief.md" });
  const trashedBeta = page.getByRole("listitem").filter({ hasText: "beta-notes.txt" });
  await expect(trashedAlpha).toBeVisible();
  await expect(trashedBeta).toBeVisible();

  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    const axeResults = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
      .analyze();
    expect(axeResults.violations).toEqual([]);
  }

  // Restore alpha-brief.md and permanently delete beta-notes.txt
  await trashedAlpha.getByRole("button", { name: "Restore" }).click();
  await expect(trashedAlpha).toHaveCount(0);

  await page.getByRole("button", { name: "Delete beta-notes.txt permanently" }).click();
  await expect(trashedBeta).toHaveCount(0);
  await expect(page.getByText("Trash is empty")).toBeVisible();

  await page.reload();
  await expect(page.getByText("Trash is empty")).toBeVisible();

  await page.goto("/files");
  await expect(page.getByRole("button", { name: "alpha-brief.md", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "beta-notes.txt", exact: true })).toHaveCount(0);
});

test("favorites files, opens starred files from /favorites, shows files in /recent, and passes axe", async ({
  page,
}) => {
  await installApiHarness(page);
  await signInOnLoginPage(page);

  await page.goto("/files");
  await page.locator('input[type="file"]').setInputFiles({
    name: "brand-guide.md",
    mimeType: "text/markdown",
    buffer: Buffer.from("# Brand Guide\n\nColor and type tokens.", "utf8"),
  });
  await expect(page.getByRole("button", { name: "brand-guide.md", exact: true })).toBeVisible();

  // Star directly from file card button
  const addFav = page.getByRole("button", { name: "Add brand-guide.md to favorites" });
  await expect(addFav).toHaveAttribute("aria-pressed", "false");
  await addFav.click();
  await expect(
    page.getByRole("button", { name: "Remove brand-guide.md from favorites" }),
  ).toHaveAttribute("aria-pressed", "true");

  await page.reload();
  await page.goto("/favorites");
  await expect(page.getByRole("heading", { level: 1, name: "Favorites" })).toBeVisible();
  await expect(page.getByRole("link", { name: "brand-guide.md" })).toBeVisible();

  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    const axeResults = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
      .analyze();
    expect(axeResults.violations).toEqual([]);
  }

  // Clicking starred file opens /files with the FileViewerModal and Remove from favorites button
  await page.getByRole("link", { name: "brand-guide.md" }).click();
  await expect(page).toHaveURL(/\/files\?preview=/);
  const viewer = page.getByRole("dialog", { name: "brand-guide.md" });
  await expect(viewer).toBeVisible();
  await expect(viewer.getByRole("button", { name: "Remove from favorites" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await viewer.getByRole("button", { name: "Close" }).click();

  await page.goto("/recent");
  await expect(page.getByRole("heading", { level: 1, name: "Recently edited" })).toBeVisible();
  await expect(page.getByRole("link", { name: "brand-guide.md" })).toBeVisible();

  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    const axeResults = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
      .analyze();
    expect(axeResults.violations).toEqual([]);
  }

  // Unstar from /favorites and verify persistence across reload
  await page.goto("/favorites");
  await page.getByRole("button", { name: "Remove brand-guide.md from favorites" }).click();
  await expect(page.getByText("No favorites yet")).toBeVisible();
  await page.reload();
  await expect(page.getByText("No favorites yet")).toBeVisible();
});
