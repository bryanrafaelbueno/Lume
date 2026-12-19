import { expect, test } from "@playwright/test";
import { apiPost, registerViaApi, uniqueEmail } from "./helpers";

test("opens calendar event details, edits and deletes events with confirmation, and navigates database records", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const user = await registerViaApi(page.request, uniqueEmail("calendar-parity"), "Calendar User");
  const workspace = await apiPost<{ workspace: { id: string } }>(
    page.request,
    "/api/workspaces",
    { name: `Calendar Parity ${Date.now()}` },
    user.csrfToken,
  );
  const workspaceId = workspace.workspace.id;
  const parent = await apiPost<{ page: { id: string } }>(
    page.request,
    `/api/workspaces/${workspaceId}/pages`,
    { title: "Calendar Parent" },
    user.csrfToken,
  );
  const database = await apiPost<{
    database: {
      database: { id: string };
      dataSources: Array<{ id: string }>;
    };
  }>(
    page.request,
    `/api/workspaces/${workspaceId}/databases`,
    {
      name: "Calendar Events DB",
      parentPageId: parent.page.id,
      properties: [
        { name: "Name", type: "title" },
        { name: "Due", type: "date" },
      ],
    },
    user.csrfToken,
  );
  const sourceId = database.database.dataSources[0]!.id;
  const now = new Date();
  const todayIso = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  const createdRecord = await apiPost<{ record: { id: string }; page: { id: string } }>(
    page.request,
    `/api/data-sources/${sourceId}/records`,
    { properties: { Name: "Calendar DB E2E", Due: todayIso } },
    user.csrfToken,
  );
  await page.goto("/app/calendar");
  await expect(page.getByRole("heading", { name: "Calendar", exact: true })).toBeVisible();
  const databaseEvent = page.getByRole("button", { name: "Calendar DB E2E", exact: true });
  await expect(databaseEvent).toBeVisible();
  await databaseEvent.click();
  await expect(page).toHaveURL(
    new RegExp(`/app/db/${database.database.database.id}\\?record=${createdRecord.record.id}$`),
  );
  const recordPeek = page.getByRole("complementary", { name: "Record details" });
  await expect(recordPeek).toBeVisible();
  await expect(recordPeek.getByLabel(/^Name/)).toHaveValue("Calendar DB E2E");

  await page.goto("/app/calendar");
  await page.getByRole("button", { name: "Event", exact: true }).click();
  const createDialog = page.getByRole("dialog", { name: "New event" });
  await expect(createDialog).toBeVisible();
  await createDialog.getByLabel("Title", { exact: true }).fill("Calendar Parity E2E");
  await createDialog.getByLabel("Location", { exact: true }).fill("Room 1");
  await createDialog.getByRole("button", { name: /^Start:/ }).click();
  const startCalendar = page.getByRole("dialog", { name: "Start calendar" });
  await startCalendar.getByRole("button", { name: "Today", exact: true }).click();
  await startCalendar.getByRole("button", { name: "Done", exact: true }).click();
  await createDialog.getByRole("button", { name: /^End:/ }).click();
  const endCalendar = page.getByRole("dialog", { name: "End calendar" });
  await endCalendar.getByRole("button", { name: "Today", exact: true }).click();
  await endCalendar.getByRole("button", { name: "Done", exact: true }).click();
  await createDialog.getByLabel("Description", { exact: true }).fill("Initial agenda");
  await createDialog.getByRole("button", { name: "Create event", exact: true }).click();
  await expect(createDialog).toBeHidden();
  await expect(page.getByText("Event created.")).toBeVisible();
  const eventButton = page.getByRole("button", { name: "Calendar Parity E2E", exact: true });
  await expect(eventButton).toBeVisible();

  await eventButton.click();
  const details = page.getByRole("dialog", { name: "Event details" });
  await expect(details).toBeVisible();
  await expect(details).toContainText("Room 1");
  await expect(details).toContainText("Initial agenda");
  await details.getByRole("button", { name: "Edit event", exact: true }).click();
  const editDialog = page.getByRole("dialog", { name: "Edit event" });
  await expect(editDialog).toBeVisible();
  await expect(editDialog.getByLabel("Title", { exact: true })).toHaveValue("Calendar Parity E2E");
  await expect(editDialog.getByLabel("Location", { exact: true })).toHaveValue("Room 1");
  await editDialog.getByLabel("Title", { exact: true }).fill("Calendar Parity Edited");
  await editDialog.getByLabel("Location", { exact: true }).fill("Room 2");
  await editDialog.getByLabel("Description", { exact: true }).fill("Updated agenda");
  await editDialog.getByRole("button", { name: "Save changes", exact: true }).click();
  await expect(editDialog).toBeHidden();
  await expect(page.getByText("Event updated.")).toBeVisible();
  const editedEvent = page.getByRole("button", { name: "Calendar Parity Edited", exact: true });
  await expect(editedEvent).toBeVisible();

  await editedEvent.click();
  const editedDetails = page.getByRole("dialog", { name: "Event details" });
  await expect(editedDetails).toContainText("Room 2");
  await expect(editedDetails).toContainText("Updated agenda");
  await editedDetails.getByRole("button", { name: "Delete event", exact: true }).click();
  const confirmDelete = page.getByRole("dialog", { name: "Delete event" });
  await expect(confirmDelete).toBeVisible();
  await confirmDelete.getByRole("button", { name: "Delete event", exact: true }).click();
  await expect(confirmDelete).toBeHidden();
  await expect(page.getByText("Event deleted.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Calendar Parity Edited", exact: true })).toHaveCount(0);
});
