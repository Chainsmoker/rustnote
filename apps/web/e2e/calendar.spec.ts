import { expect, test, type Page } from "@playwright/test";
import { installApiHarness, signInOnLoginPage } from "./api-harness";

test.use({ timezoneId: "America/Lima" });

async function addDatedTask(page: Page, column: string, title: string, due: string) {
  await page.getByRole("button", { name: `Add task to ${column}` }).click();
  const dialog = page.getByRole("dialog", { name: "New task" });
  await dialog.getByRole("textbox", { name: "Title" }).fill(title);
  await dialog.getByLabel("Due date").fill(due);
  await dialog.getByRole("button", { name: "Create task" }).click();
  await expect(page.getByRole("button", { name: title })).toBeVisible();
}

test("shows real task due dates, filters status and opens task details", async ({ page }) => {
  // It is still February locally when UTC has already changed to March.
  await page.clock.setFixedTime(new Date("2026-03-01T03:00:00Z"));
  await installApiHarness(page);
  await signInOnLoginPage(page);

  await page.goto("/calendar");
  await expect(page.getByText("Sample data")).toHaveCount(0);
  await expect(page.getByText("No tasks have a due date yet.")).toBeVisible();

  await page.goto("/projects");
  await page.getByRole("button", { name: "Create project" }).click();
  const create = page.getByRole("dialog", { name: "New project" });
  await create.getByRole("textbox", { name: "Project name" }).fill("Launch Plan");
  await create.getByRole("button", { name: "Create project" }).click();
  await expect(page).toHaveURL(/\/projects\/[0-9a-f-]+$/);
  const projectUrl = page.url();
  await addDatedTask(page, "To do", "Write release notes", "2026-02-12");
  await addDatedTask(page, "Done", "Ship the beta", "2026-02-12");
  await page.getByRole("button", { name: "Add task to To do" }).click();
  const undated = page.getByRole("dialog", { name: "New task" });
  await undated.getByRole("textbox", { name: "Title" }).fill("Someday idea");
  await undated.getByRole("button", { name: "Create task" }).click();
  await expect(page.getByRole("button", { name: "Someday idea" })).toBeVisible();

  await page.goto("/calendar");
  const calendar = page.getByRole("table", { name: "February 2026" });
  await expect(calendar).toBeVisible();
  await expect(calendar.getByRole("button", { name: /February 28/ })).toHaveAttribute(
    "aria-current",
    "date",
  );
  // Undated tasks never appear.
  await expect(page.getByText("Someday idea")).toHaveCount(0);

  const dueDay = calendar.getByRole("button", { name: /February 12/ });
  await expect(dueDay).toHaveAccessibleName(/2 tasks$/);
  await page.getByRole("combobox", { name: "Task status" }).selectOption("done");
  await expect(dueDay).toHaveAccessibleName(/1 task$/);
  await page.getByRole("combobox", { name: "Task status" }).selectOption("todo");
  await expect(dueDay).toHaveAccessibleName(/1 task$/);
  await page.getByRole("combobox", { name: "Task status" }).selectOption("all");

  await dueDay.click();
  const day = page.getByRole("dialog", { name: "Thursday, February 12, 2026" });
  await day.getByRole("button", { name: /Write release notes/ }).click();
  const details = page.getByRole("dialog", { name: "Write release notes" });
  await expect(details.getByText("Thursday, February 12, 2026")).toBeVisible();
  await expect(details.getByText("Launch Plan", { exact: true })).toBeVisible();
  await details.getByRole("button", { name: "Back to day" }).click();
  await expect(day).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(day).toBeHidden();
  await expect(dueDay).toBeFocused();

  await dueDay.click();
  await page
    .getByRole("dialog", { name: "Thursday, February 12, 2026" })
    .getByRole("button", { name: /Ship the beta/ })
    .click();
  await page.getByRole("link", { name: "Open in project" }).click();
  await expect(page).toHaveURL(projectUrl);

  await page.goto("/calendar");
  await page.getByRole("button", { name: "Next month" }).click();
  await expect(page.getByRole("table", { name: "March 2026" })).toBeVisible();
  await expect(page.getByText("No matching tasks in this view.")).toBeVisible();
  await page.getByRole("button", { name: "Today", exact: true }).click();
  await expect(page.getByRole("table", { name: "February 2026" })).toBeVisible();

  const week = page.getByRole("button", { name: "Week", exact: true });
  await week.click();
  await expect(week).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("table").getByRole("row")).toHaveCount(2);
  const heading = page.getByRole("main").getByRole("heading", { level: 2 });
  const currentTitle = await heading.textContent();
  await page.getByRole("button", { name: "Previous week" }).click();
  await expect(heading).not.toHaveText(currentTitle ?? "");
});
