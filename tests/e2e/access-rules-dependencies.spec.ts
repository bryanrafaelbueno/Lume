import { expect, test } from "@playwright/test";
import { apiPost, chooseSelectMenu, openDemoApp } from "./helpers";

test.describe("Notion parity - access rules and record dependencies", () => {
  test("manages property access rules in a database", async ({ page }) => {
    const session = await openDemoApp(page);
    const ws = (await (await page.request.get("/api/workspaces")).json()) as {
      workspaces: Array<{ id: string }>;
    };
    const workspaceId = ws.workspaces[0]!.id;
    const created = await apiPost<{ database: { database: { id: string }; dataSources: Array<{ id: string }> } }>(
      page.request,
      `/api/workspaces/${workspaceId}/databases`,
      {
        name: `Access Rules E2E ${Date.now()}`,
        properties: [
          { name: "Name", type: "title" },
          { name: "Owner", type: "people" },
          { name: "Creator", type: "created_by" },
        ],
      },
      session.csrfToken,
    );
    const databaseId = created.database.database.id;
    const dataSourceId = created.database.dataSources[0]!.id;
    try {
      await page.goto(`/app/db/${databaseId}`);
      await expect(page.getByLabel("Database name")).toHaveValue(/Access Rules E2E/);
      await page.getByRole("button", { name: "Access rules", exact: true }).click();
      const modal = page.getByRole("dialog", { name: "Access rules" });
      await expect(modal).toBeVisible();
      await expect(modal).toContainText("No access rules");

      await chooseSelectMenu(page, modal, "Rule person property", "Owner");
      await chooseSelectMenu(page, modal, "Rule access level", "Can edit");
      await expect(modal).toContainText("Edit record properties and page content");
      await modal.getByRole("button", { name: "Add access rule" }).click();
      await expect(page.getByText("Access rule added.")).toBeVisible();
      const ruleRow = modal.locator(".access-rule-row", { hasText: "Owner" });
      await expect(ruleRow).toContainText("Can edit");
      await expect(ruleRow).toContainText("People listed in this property get can edit access.");

      await expect
        .poll(async () => {
          const response = await page.request.get(`/api/data-sources/${dataSourceId}/access-rules`);
          const body = (await response.json()) as {
            rules: Array<{ propertyId: string; level: string }>;
          };
          return body.rules.some((rule) => rule.propertyId === "Owner" && rule.level === "edit");
        })
        .toBe(true);

      await modal.getByRole("button", { name: "Close", exact: true }).click();
      await page.getByRole("button", { name: "Access rules", exact: true }).click();
      await expect(page.getByRole("dialog", { name: "Access rules" }).locator(".access-rule-row")).toContainText(
        "Owner",
      );

      const reopened = page.getByRole("dialog", { name: "Access rules" });
      await reopened.getByRole("button", { name: "Remove access rule for Owner" }).click();
      const confirm = page.getByRole("dialog", { name: "Remove access rule" });
      await expect(confirm).toBeVisible();
      await confirm.getByRole("button", { name: "Remove", exact: true }).click();
      await expect(page.getByText("Access rule removed.")).toBeVisible();
      await expect(reopened).toContainText("No access rules");
      const after = (await (await page.request.get(`/api/data-sources/${dataSourceId}/access-rules`)).json()) as {
        rules: unknown[];
      };
      expect(after.rules).toHaveLength(0);
    } finally {
      await page.request.delete(`/api/databases/${databaseId}`, {
        headers: { "x-csrf-token": session.csrfToken },
      });
    }
  });

  test("adds, traverses and removes dependencies from the record peek", async ({ page }) => {
    const session = await openDemoApp(page);
    const ws = (await (await page.request.get("/api/workspaces")).json()) as {
      workspaces: Array<{ id: string }>;
    };
    const workspaceId = ws.workspaces[0]!.id;
    const suffix = Date.now();
    const created = await apiPost<{ database: { database: { id: string }; dataSources: Array<{ id: string }> } }>(
      page.request,
      `/api/workspaces/${workspaceId}/databases`,
      {
        name: `Dependencies E2E ${suffix}`,
        properties: [
          { name: "Name", type: "title" },
          { name: "Status", type: "status", config: { options: ["To do", "Done"] } },
        ],
      },
      session.csrfToken,
    );
    const databaseId = created.database.database.id;
    const dataSourceId = created.database.dataSources[0]!.id;
    const design = await apiPost<{ record: { id: string } }>(
      page.request,
      `/api/data-sources/${dataSourceId}/records`,
      { properties: { Name: "Design" } },
      session.csrfToken,
    );
    const build = await apiPost<{ record: { id: string } }>(
      page.request,
      `/api/data-sources/${dataSourceId}/records`,
      { properties: { Name: "Build" } },
      session.csrfToken,
    );
    try {
      await page.goto(`/app/db/${databaseId}`);
      const buildRow = page.getByLabel("Name of Build").locator("xpath=ancestor::tr");
      await buildRow.getByRole("button", { name: "Open" }).click();
      const peek = page.getByRole("complementary", { name: "Record details" });
      await expect(peek).toBeVisible();
      const dependencies = peek.locator(".record-dependencies");
      await expect(dependencies).toContainText("No dependencies yet.");

      await chooseSelectMenu(page, peek, "Add dependency", "Design");
      await expect(page.getByText("Dependency added.")).toBeVisible();
      await expect(dependencies).toContainText("Blocked by");
      await expect(dependencies).toContainText("Design");
      await expect(dependencies).toContainText("1");
      await expect
        .poll(async () => {
          const response = await page.request.get(`/api/records/${build.record.id}/dependencies`);
          const body = (await response.json()) as { blockedBy: Array<{ id: string }> };
          return body.blockedBy.some((item) => item.id === design.record.id);
        })
        .toBe(true);

      // Traverse from the dependent record to the record that blocks it and remove the dependency there.
      await dependencies.getByRole("button", { name: "Design", exact: true }).click();
      await expect(peek.locator(".record-peek-header")).toContainText("Design");
      await expect(dependencies).toContainText("Blocking");
      await expect(dependencies).toContainText("Build");
      await dependencies.getByRole("button", { name: "Remove blocking dependency for Build" }).click();
      await expect(page.getByText("Dependency removed.")).toBeVisible();
      await expect(dependencies).toContainText("No dependencies yet.");
      const after = (await (await page.request.get(`/api/records/${design.record.id}/dependencies`)).json()) as {
        blockedBy: unknown[];
        blocking: unknown[];
      };
      expect(after.blocking).toHaveLength(0);
      const buildAfter = (await (await page.request.get(`/api/records/${build.record.id}/dependencies`)).json()) as {
        blockedBy: unknown[];
      };
      expect(buildAfter.blockedBy).toHaveLength(0);
    } finally {
      await page.request.delete(`/api/databases/${databaseId}`, {
        headers: { "x-csrf-token": session.csrfToken },
      });
    }
  });
});
