import { expect, test } from "@playwright/test";
import { apiPost, chooseSelectMenu, registerViaApi, uniqueEmail } from "./helpers";

test.describe("Notion parity - account preferences and public badge", () => {
  test("starts on Home, begins weeks on Monday in calendars and date pickers and hides the public badge", async ({
    browser,
  }) => {
    test.setTimeout(120_000);
    const context = await browser.newContext();
    const page = await context.newPage();
    const user = await registerViaApi(page.request, uniqueEmail("preferences"), "Preferences User");
    const workspace = await apiPost<{ workspace: { id: string } }>(
      page.request,
      "/api/workspaces",
      { name: `Preferences ${Date.now()}` },
      user.csrfToken,
    );
    const workspaceId = workspace.workspace.id;
    const createdPage = await apiPost<{ page: { id: string } }>(
      page.request,
      `/api/workspaces/${workspaceId}/pages`,
      { title: "Preferences Page", text: "Preferences body content." },
      user.csrfToken,
    );
    const pageId = createdPage.page.id;
    const database = await apiPost<{
      database: { database: { id: string }; dataSources: Array<{ id: string }> };
    }>(
      page.request,
      `/api/workspaces/${workspaceId}/databases`,
      {
        name: "Preference Dates",
        properties: [
          { name: "Name", type: "title" },
          { name: "Due", type: "date" },
        ],
      },
      user.csrfToken,
    );
    const databaseId = database.database.database.id;
    const dataSourceId = database.database.dataSources[0]!.id;
    await apiPost(
      page.request,
      `/api/data-sources/${dataSourceId}/records`,
      { properties: { Name: "Date row", Due: "2030-01-15" } },
      user.csrfToken,
    );
    const access = await page.request.put(`/api/pages/${pageId}/access`, {
      headers: { "x-csrf-token": user.csrfToken },
      data: { generalAccess: "public", publicLevel: "view" },
    });
    expect(access.ok(), await access.text()).toBeTruthy();
    const slug = ((await access.json()) as { generalAccess: { slug: string } }).generalAccess.slug;
    try {
      await page.goto("/app");
      await expect(page).toHaveURL(new RegExp(`/app/page/${pageId}$`));
      await page.goto("/app/settings?tab=profile");
      await expect(page.getByRole("heading", { name: "Profile", exact: true })).toBeVisible();
      await chooseSelectMenu(page, page, "Start week on", "Monday");
      await chooseSelectMenu(page, page, "Open at startup", "Home");
      await page.locator(".settings-save-bar").getByRole("button", { name: "Save settings" }).click();
      await expect(page.getByText("Profile updated.")).toBeVisible();
      const me = await (await page.request.get("/api/auth/me")).json();
      expect((me as { user: { weekStartsOn: number; startupPage: string } }).user).toMatchObject({
        weekStartsOn: 1,
        startupPage: "home",
      });

      await page.goto("/app");
      await expect(page).toHaveURL(/\/app\/home$/);
      await expect(page.getByRole("heading", { level: 1 })).toContainText(/Good (morning|afternoon|evening),/);

      await page.goto("/app/calendar");
      await expect(page.getByRole("heading", { name: "Calendar", exact: true })).toBeVisible();
      await expect(page.locator(".calendar-weekday")).toHaveText(["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]);

      await page.goto(`/app/db/${databaseId}`);
      await page.locator(".db-table").waitFor({ state: "visible", timeout: 30000 });
      await page.getByRole("button", { name: /^Due of Date row/ }).click();
      const dateDialog = page.getByRole("dialog", { name: "Due of Date row calendar" });
      await expect(dateDialog).toBeVisible();
      await expect(dateDialog.locator(".date-picker-weekdays span")).toHaveText([
        "Mo",
        "Tu",
        "We",
        "Th",
        "Fr",
        "Sa",
        "Su",
      ]);
      await dateDialog.getByRole("button", { name: "Close", exact: true }).click();

      await page.goto(`/p/${slug}`);
      await expect(page.getByRole("heading", { name: "Preferences Page", exact: true })).toBeVisible();
      await expect(page.getByText(/Published with Lume/)).toBeVisible();
      await page.goto("/app/settings?tab=workspace");
      const badgeToggle = page.getByLabel("Show 'Published with Lume' badge on public pages");
      await expect(badgeToggle).toBeChecked();
      await badgeToggle.uncheck();
      await page.locator(".settings-save-bar").getByRole("button", { name: "Save settings" }).click();
      await expect(page.getByText("Workspace updated.")).toBeVisible();

      await page.goto(`/p/${slug}`);
      await expect(page.getByRole("heading", { name: "Preferences Page", exact: true })).toBeVisible();
      await expect(page.getByText(/Published with Lume/)).toHaveCount(0);
      await expect(page.getByText("Made with Lume Workspace.")).toHaveCount(0);
    } finally {
      await page.request
        .delete(`/api/workspaces/${workspaceId}`, { headers: { "x-csrf-token": user.csrfToken } })
        .catch(() => undefined);
      await context.close();
    }
  });
});
