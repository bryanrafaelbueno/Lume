import { expect, test } from "@playwright/test";
import { apiPost, chooseSelectMenu, registerViaApi, uniqueEmail } from "./helpers";

test.describe("Notion parity - database and property permissions", () => {
  test("manages database permissions, Can create pages and per-column restrictions", async ({ browser }) => {
    test.setTimeout(150_000);
    const ownerContext = await browser.newContext();
    const memberContext = await browser.newContext();
    const ownerPage = await ownerContext.newPage();
    const memberPage = await memberContext.newPage();
    const memberEmail = uniqueEmail("dbperm-member");
    let workspaceId = "";
    let ownerCsrf = "";
    let databaseId = "";
    try {
      const owner = await registerViaApi(ownerPage.request, uniqueEmail("dbperm-owner"), "Permissions Owner");
      ownerCsrf = owner.csrfToken;
      const member = await registerViaApi(memberPage.request, memberEmail, "Permissions Member");
      const workspace = await apiPost<{ workspace: { id: string } }>(
        ownerPage.request,
        "/api/workspaces",
        { name: `Database Permissions E2E ${Date.now()}` },
        owner.csrfToken,
      );
      workspaceId = workspace.workspace.id;
      const invite = await ownerPage.request.post(`/api/workspaces/${workspaceId}/invitations`, {
        data: { email: memberEmail, role: "member" },
        headers: { "x-csrf-token": owner.csrfToken },
      });
      expect(invite.ok(), await invite.text()).toBeTruthy();
      const inviteBody = (await invite.json()) as { inviteToken: string };
      const accepted = await memberPage.request.post(`/api/invitations/${inviteBody.inviteToken}/accept`, {
        headers: { "x-csrf-token": member.csrfToken },
      });
      expect(accepted.ok(), await accepted.text()).toBeTruthy();

      const database = await apiPost<{
        database: { database: { id: string }; dataSources: Array<{ id: string }> };
      }>(
        ownerPage.request,
        `/api/workspaces/${workspaceId}/databases`,
        {
          name: "Permissions E2E Database",
          properties: [
            { name: "Name", type: "title" },
            { name: "Salary", type: "number" },
            { name: "Notes", type: "rich_text" },
          ],
        },
        owner.csrfToken,
      );
      databaseId = database.database.database.id;
      const dataSourceId = database.database.dataSources[0]!.id;
      await apiPost(
        ownerPage.request,
        `/api/data-sources/${dataSourceId}/records`,
        { properties: { Name: "Owner Row", Salary: 1000, Notes: "Private notes" } },
        owner.csrfToken,
      );

      await ownerPage.goto(`/app/db/${databaseId}`);
      await expect(ownerPage.getByLabel("Database name")).toHaveValue("Permissions E2E Database");

      await ownerPage.getByRole("button", { name: "Database permissions", exact: true }).click();
      const permissionsModal = ownerPage.getByRole("dialog", { name: "Database permissions" });
      await expect(permissionsModal).toBeVisible();
      await expect(permissionsModal.getByText("No database permissions")).toBeVisible();
      await chooseSelectMenu(ownerPage, permissionsModal, "Permission principal", "Permissions Member");
      await chooseSelectMenu(ownerPage, permissionsModal, "Permission access level", "Can view");
      await permissionsModal.getByLabel("Can also create pages").check();
      await permissionsModal.getByRole("button", { name: "Save permission", exact: true }).click();
      await expect(ownerPage.getByText("Permission saved.").first()).toBeVisible();
      const permissionRow = permissionsModal.locator(".access-rule-row", { hasText: "Permissions Member" });
      await expect(permissionRow).toContainText("Can view");
      await expect(permissionRow).toContainText("Can also create pages");
      await permissionsModal.getByRole("button", { name: "Close", exact: true }).click();

      await ownerPage.getByRole("button", { name: "Property access", exact: true }).click();
      const propertyModal = ownerPage.getByRole("dialog", { name: "Property access" });
      await expect(propertyModal).toBeVisible();
      await propertyModal.getByRole("button", { name: "Select property Salary", exact: true }).click();
      await chooseSelectMenu(ownerPage, propertyModal, "Default property access", "Can view property & values");
      await chooseSelectMenu(ownerPage, propertyModal, "Exception principal", "Permissions Member");
      await chooseSelectMenu(ownerPage, propertyModal, "Exception access level", "No access");
      await propertyModal.getByRole("button", { name: "Add exception", exact: true }).click();
      await expect(propertyModal.getByRole("list", { name: "Property access exceptions" })).toContainText(
        "Permissions Member",
      );
      await propertyModal.getByRole("button", { name: "Save property access", exact: true }).click();
      await expect(ownerPage.getByText("Property access saved.").first()).toBeVisible();
      await expect(propertyModal.getByRole("list", { name: "Properties with access rules" })).toContainText(
        "Restricted",
      );
      await propertyModal.getByRole("button", { name: "Close", exact: true }).click();

      await memberPage.goto(`/app/db/${databaseId}`);
      await expect(memberPage.getByLabel("Database name")).toHaveValue("Permissions E2E Database");
      await expect(memberPage.locator(".db-table")).toBeVisible();
      await expect(memberPage.getByRole("button", { name: "New record", exact: true })).toBeVisible();
      await expect(memberPage.getByRole("columnheader", { name: /Salary/ })).toHaveCount(0);
      await expect(memberPage.getByRole("columnheader", { name: /Notes/ })).toBeVisible();
      await expect(memberPage.getByRole("cell", { name: "Owner Row", exact: true })).toBeVisible();

      await memberPage.getByRole("button", { name: "New record", exact: true }).click();
      const newRecordModal = memberPage.getByRole("dialog", { name: "New record" });
      await expect(newRecordModal).toBeVisible();
      await newRecordModal.getByLabel("Name", { exact: true }).fill("Member Created");
      await newRecordModal.getByRole("button", { name: "Create record", exact: true }).click();
      await expect(memberPage.getByRole("cell", { name: "Member Created", exact: true })).toBeVisible();

      await ownerPage.getByRole("button", { name: "Database permissions", exact: true }).click();
      const permissionsAgain = ownerPage.getByRole("dialog", { name: "Database permissions" });
      await chooseSelectMenu(ownerPage, permissionsAgain, "Permission principal", "Permissions Member");
      await chooseSelectMenu(ownerPage, permissionsAgain, "Permission access level", "Can edit content");
      await permissionsAgain.getByRole("button", { name: "Save permission", exact: true }).click();
      await expect(ownerPage.getByText("Permission saved.").first()).toBeVisible();
      await expect(permissionsAgain.locator(".access-rule-row", { hasText: "Permissions Member" })).toContainText(
        "Can edit content",
      );
      await permissionsAgain.getByRole("button", { name: "Close", exact: true }).click();

      await memberPage.reload();
      await expect(memberPage.getByLabel("Name of Owner Row", { exact: true })).toBeVisible();
      await expect(memberPage.getByLabel("Name of Member Created", { exact: true })).toBeVisible();
      await expect(memberPage.getByLabel("Notes of Owner Row", { exact: true })).toBeVisible();
      await expect(memberPage.getByLabel("Salary of Owner Row", { exact: true })).toHaveCount(0);
    } finally {
      if (workspaceId && ownerCsrf) {
        await ownerPage.request
          .delete(`/api/workspaces/${workspaceId}`, { headers: { "x-csrf-token": ownerCsrf } })
          .catch(() => undefined);
      }
      await ownerContext.close();
      await memberContext.close();
    }
  });
});
