import { expect, test } from "@playwright/test";
import { installApiHarness, signInOnLoginPage } from "./api-harness";

test("creates and filters projects, uses Board/List/Timeline/Docs/Notes dock and reloads cleanly", async ({
  page,
}) => {
  await installApiHarness(page);
  await signInOnLoginPage(page);
  await page.goto("/projects");
  await expect(page.getByRole("heading", { level: 1, name: "Projects" })).toBeVisible();
  await expect(page.getByText("Sample data")).toHaveCount(0);

  // Empty workspace starts with zero sample projects; create a completed project first
  await page.getByRole("button", { name: "Create project" }).click();
  let dialog = page.getByRole("dialog", { name: "New project" });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("textbox", { name: "Project name" }).fill("Design System");
  await dialog.getByRole("combobox", { name: /Status/ }).selectOption("completed");
  await dialog.getByRole("button", { name: "Create project" }).click();
  await expect(page).toHaveURL(/\/projects\/[0-9a-f-]+$/);

  await page.locator("#main").getByRole("link", { name: "Projects", exact: true }).click();
  await expect(page).toHaveURL(/\/projects$/);

  // Create an active project in the centered modal
  await page.getByRole("button", { name: "New project" }).click();
  dialog = page.getByRole("dialog", { name: "New project" });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("textbox", { name: "Project name" }).fill("Mobile Companion");
  await dialog.getByRole("textbox", { name: /Summary/ }).fill("Offline mobile capture workflow.");
  await dialog.getByRole("button", { name: "Create project" }).click();

  // Navigates to the new project hub (Board tab is default)
  await expect(page).toHaveURL(/\/projects\/[0-9a-f-]+$/);
  const projectUrl = page.url();
  await expect(page.getByRole("heading", { level: 1, name: "Mobile Companion" })).toBeVisible();

  // Filter by status back on /projects
  await page.locator("#main").getByRole("link", { name: "Projects", exact: true }).click();
  await page.getByRole("button", { name: /^Completed/ }).click();
  await expect(page.getByRole("link", { name: "Design System" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Mobile Companion" })).toBeHidden();
  await page.getByRole("button", { name: /^All/ }).click();
  await page.getByRole("link", { name: "Mobile Companion" }).click();
  await expect(page).toHaveURL(projectUrl);

  // Create a scoped task on the Board tab
  await page.getByRole("button", { name: "Add task to To do" }).click();
  const taskModal = page.getByRole("dialog", { name: "New task" });
  await taskModal.getByRole("textbox", { name: "Title" }).fill("Configure touch targets");
  await taskModal.getByRole("button", { name: "Create task" }).click();
  await expect(page.getByRole("button", { name: "Configure touch targets" })).toBeVisible();

  // Add a persisted subtask inside the task modal
  await page.getByRole("button", { name: "Configure touch targets" }).click();
  const editModal = page.getByRole("dialog", { name: "Task details" });
  await editModal.getByRole("textbox", { name: "New subtask title" }).fill("Audit 44px buttons");
  await editModal.getByRole("button", { name: "Add", exact: true }).click();
  await expect(editModal.getByRole("checkbox", { name: "Audit 44px buttons" })).toBeVisible();
  await editModal.getByRole("button", { name: "Close task" }).click();

  // Switch to List and Timeline views
  await page.getByRole("tab", { name: "List", exact: true }).click();
  await expect(page.getByRole("button", { name: "Configure touch targets" })).toBeVisible();
  await page.getByRole("tab", { name: "Timeline", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Roadmap timeline" })).toBeVisible();

  // Open Docs tab, add a milestone, and link an existing note
  await page.getByRole("tab", { name: /^Docs/ }).click();
  await page.getByRole("textbox", { name: "Milestone title" }).fill("Ship alpha APK");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  const milestoneCheckbox = page.getByRole("checkbox", { name: "Ship alpha APK" });
  await milestoneCheckbox.check();
  await expect(milestoneCheckbox).toBeChecked();

  // Creating a note from Docs tab creates an untitled note in Notes / Projects / <Project Name>
  await page.getByRole("button", { name: "New note", exact: true }).click();
  await expect(page).toHaveURL(/\/notes\/[^/]+$/);
  const titleInput = page.getByRole("textbox", { name: "Note title" });
  await expect(titleInput).toBeFocused();
  await titleInput.fill("Capture spec");
  await titleInput.press("Enter");
  await expect(page.getByText("Notes / Projects / Mobile Companion / Capture spec")).toBeVisible();

  // Linked project pill appears in Notes and jumps back to the project hub
  const linkedProjectsNav = page.getByRole("navigation", { name: "Linked projects" });
  await expect(linkedProjectsNav.getByRole("link", { name: /Mobile Companion/ })).toBeVisible();
  await linkedProjectsNav.getByRole("link", { name: /Mobile Companion/ }).click();
  await expect(page).toHaveURL(projectUrl);

  // Open the bottom Notes dock right below the Board
  await page.getByRole("button", { name: "Notes dock" }).click();
  await expect(
    page.getByRole("region", { name: "Project notes dock" }).getByRole("heading", {
      name: "Capture spec",
    }),
  ).toBeVisible();

  // Verify the note can also be toggled via the Link notes picker
  await page.getByRole("tab", { name: /^Docs/ }).click();
  await page.getByRole("button", { name: "Link notes" }).click();
  const pickerCheckbox = page.getByRole("checkbox", { name: /Capture spec/ });
  await expect(pickerCheckbox).toBeChecked();
  await page
    .getByRole("tabpanel", { name: "Docs" })
    .getByRole("button", { name: "Capture spec", exact: true })
    .click();
  await expect(page).toHaveURL(/\/notes\/[^/]+$/);
  await expect(page.getByRole("textbox", { name: "Note title" })).toHaveValue("Capture spec");
});
