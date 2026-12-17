import { expect, test } from "@playwright/test";

test("sample board preview: filters, creates and moves a task with the status control", async ({
  page,
}) => {
  await page.goto("/projects/board-preview");
  await page.getByRole("combobox", { name: "Filter by priority" }).selectOption("urgent");
  await expect(page.getByRole("button", { name: "Markdown editor preview mode" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Command palette", exact: true })).toBeHidden();
  await page.getByRole("combobox", { name: "Filter by priority" }).selectOption("all");
  await page.getByRole("button", { name: "Add task to In progress" }).click();
  const create = page.getByRole("dialog", { name: "New task" });
  await create.getByRole("textbox", { name: "Title" }).fill("Review the roadmap");
  await create.getByRole("button", { name: "Create task" }).click();
  const inProgress = page.getByRole("region", { name: "In progress", exact: true });
  await inProgress.getByRole("button", { name: "Review the roadmap" }).click();
  const edit = page.getByRole("dialog", { name: "Task details" });
  await edit.getByRole("combobox", { name: "Status" }).selectOption("done");
  await edit.getByRole("button", { name: "Save changes" }).click();
  await expect(
    page
      .getByRole("region", { name: "Done", exact: true })
      .getByRole("button", { name: "Review the roadmap" }),
  ).toBeVisible();
  await page.reload();
  await expect(page.getByRole("button", { name: "Review the roadmap" })).toBeHidden();
});

test("sample board preview: drags a card to another column", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === "mobile", "desktop pointer drag");
  await page.goto("/projects/board-preview");
  const card = page.getByRole("button", { name: "Outline onboarding flow" });
  const done = page.getByRole("region", { name: "Done", exact: true });
  await card.dragTo(done.getByRole("heading", { name: "Done", exact: true }));
  await expect(done.getByRole("button", { name: "Outline onboarding flow" })).toBeVisible();
});

test("sample board preview: opens a centered modal to create with description and tags, then deletes", async ({
  page,
}) => {
  await page.goto("/projects/board-preview");
  await page.getByRole("button", { name: "New task" }).click();
  const dialog = page.getByRole("dialog", { name: "New task" });
  await expect(dialog).toBeVisible();

  const viewport = page.viewportSize();
  const box = await dialog.boundingBox();
  if (viewport && box) {
    const dialogCenterX = box.x + box.width / 2;
    const dialogCenterY = box.y + box.height / 2;
    expect(Math.abs(dialogCenterX - viewport.width / 2)).toBeLessThan(24);
    expect(Math.abs(dialogCenterY - viewport.height / 2)).toBeLessThan(48);
  }

  await dialog.getByRole("textbox", { name: "Title" }).fill("Audit modal focus ring");
  await dialog.getByRole("textbox", { name: /Description/ }).fill("Check contrast in both themes.");
  await dialog.getByRole("textbox", { name: "Tags" }).fill("ui, a11y");
  await dialog.getByRole("button", { name: "Create task" }).click();

  const card = page.getByRole("article", { name: "Audit modal focus ring" });
  await expect(card).toContainText("Check contrast in both themes.");
  await expect(card).toContainText("#ui");
  await expect(card).toContainText("#a11y");

  await card.getByRole("button", { name: "Audit modal focus ring" }).click();
  const edit = page.getByRole("dialog", { name: "Task details" });
  await edit.getByRole("button", { name: "Delete task" }).click();
  await expect(page.getByRole("article", { name: "Audit modal focus ring" })).toBeHidden();
});
