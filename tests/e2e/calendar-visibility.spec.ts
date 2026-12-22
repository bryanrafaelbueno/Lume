import { expect, test } from "@playwright/test";
import { apiPost, chooseSelectMenu, registerViaApi, uniqueEmail } from "./helpers";

test.describe("Notion parity - calendar visibility and local calendars", () => {
  test("adds a calendar, assigns events, toggles visibility per user and deletes the calendar", async ({ page }) => {
    test.setTimeout(180_000);
    const user = await registerViaApi(page.request, uniqueEmail("calendar-visibility"), "Calendar Visibility User");
    const workspace = await apiPost<{ workspace: { id: string } }>(
      page.request,
      "/api/workspaces",
      { name: `Calendar Visibility Workspace ${Date.now()}` },
      user.csrfToken,
    );
    const workspaceId = workspace.workspace.id;
    try {
      await page.goto("/app/calendar");
      await expect(page.getByRole("heading", { name: "Calendar", exact: true })).toBeVisible();
      const visibility = page.getByRole("region", { name: "Calendar visibility" });
      await expect(visibility).toBeVisible();
      await expect(visibility.getByLabel("Show Lume Calendar")).toBeChecked();
      await expect(visibility.getByText("Lume Calendar", { exact: true })).toBeVisible();

      // Add a local calendar with a custom color.
      await page.getByRole("button", { name: "Add calendar", exact: true }).click();
      const addCalendarDialog = page.getByRole("dialog", { name: "Add calendar" });
      await expect(addCalendarDialog).toBeVisible();
      await addCalendarDialog.getByLabel("Name", { exact: true }).fill("Work");
      await chooseSelectMenu(page, addCalendarDialog, "Color", "Orange");
      await addCalendarDialog.getByRole("button", { name: "Create calendar", exact: true }).click();
      await expect(page.getByText("Calendar added.").first()).toBeVisible();
      await expect(visibility.getByLabel("Show Work")).toBeChecked();
      await expect(visibility.getByText("Work", { exact: true })).toBeVisible();

      const createEvent = async (title: string, calendar?: string) => {
        await page.getByRole("button", { name: "Event", exact: true }).click();
        const dialog = page.getByRole("dialog", { name: "New event" });
        await expect(dialog).toBeVisible();
        if (calendar) await chooseSelectMenu(page, dialog, "Calendar", calendar);
        await dialog.getByLabel("Title", { exact: true }).fill(title);
        await dialog.getByRole("button", { name: /^Start:/ }).click();
        const startCalendar = page.getByRole("dialog", { name: "Start calendar" });
        await startCalendar.getByRole("button", { name: "Today", exact: true }).click();
        await startCalendar.getByRole("button", { name: "Done", exact: true }).click();
        await dialog.getByRole("button", { name: /^End:/ }).click();
        const endCalendar = page.getByRole("dialog", { name: "End calendar" });
        await endCalendar.getByRole("button", { name: "Today", exact: true }).click();
        await endCalendar.getByRole("button", { name: "Done", exact: true }).click();
        await dialog.getByRole("button", { name: "Create event", exact: true }).click();
        await expect(dialog).toBeHidden();
        await expect(page.getByText("Event created.").first()).toBeVisible();
      };
      await createEvent("Work planning", "Work");
      await createEvent("Personal reminder");
      await expect(page.getByRole("button", { name: "Work planning", exact: true })).toBeVisible();
      await expect(page.getByRole("button", { name: "Personal reminder", exact: true })).toBeVisible();

      // Opening the Work event shows its calendar.
      await page.getByRole("button", { name: "Work planning", exact: true }).click();
      const details = page.getByRole("dialog", { name: "Event details" });
      await expect(details).toContainText("Calendar: Work");
      await details.locator(".modal-footer").getByRole("button", { name: "Close", exact: true }).click();

      // Hide the Work calendar: its events disappear and the choice persists after reload.
      await visibility.getByLabel("Show Work").uncheck();
      await expect(page.getByText("Work hidden.").first()).toBeVisible();
      await expect(page.getByRole("button", { name: "Work planning", exact: true })).toHaveCount(0);
      await expect(page.getByRole("button", { name: "Personal reminder", exact: true })).toBeVisible();
      await page.reload();
      await expect(page.getByRole("region", { name: "Calendar visibility" })).toBeVisible();
      await expect(page.getByRole("region", { name: "Calendar visibility" }).getByLabel("Show Work")).not.toBeChecked();
      await expect(page.getByRole("button", { name: "Work planning", exact: true })).toHaveCount(0);
      await expect(page.getByRole("button", { name: "Personal reminder", exact: true })).toBeVisible();

      // Show it again and verify persistence through the API.
      await page.getByRole("region", { name: "Calendar visibility" }).getByLabel("Show Work").check();
      await expect(page.getByText("Work shown.").first()).toBeVisible();
      await expect(page.getByRole("button", { name: "Work planning", exact: true })).toBeVisible();
      const calendarsResponse = await page.request.get(`/api/workspaces/${workspaceId}/calendars`);
      expect(calendarsResponse.ok(), await calendarsResponse.text()).toBeTruthy();
      const calendars = (await calendarsResponse.json()) as {
        calendars: Array<{ id: string; name: string; visible: boolean; primary: boolean; provider: string }>;
      };
      expect(calendars.calendars).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ name: "Lume Calendar", primary: true, visible: true }),
          expect.objectContaining({ name: "Work", provider: "local", primary: false, visible: true }),
        ]),
      );

      // Delete the Work calendar and its events.
      await page.getByRole("button", { name: "Delete Work", exact: true }).click();
      const deleteDialog = page.getByRole("dialog", { name: "Delete calendar" });
      await expect(deleteDialog).toBeVisible();
      await deleteDialog.getByRole("button", { name: "Delete calendar", exact: true }).click();
      await expect(page.getByText("Calendar deleted.").first()).toBeVisible();
      await expect(
        page.getByRole("region", { name: "Calendar visibility" }).getByText("Work", { exact: true }),
      ).toHaveCount(0);
      await expect(page.getByRole("button", { name: "Work planning", exact: true })).toHaveCount(0);
      await expect(page.getByRole("button", { name: "Personal reminder", exact: true })).toBeVisible();
    } finally {
      await page.request
        .delete(`/api/workspaces/${workspaceId}`, { headers: { "x-csrf-token": user.csrfToken } })
        .catch(() => undefined);
    }
  });
});
