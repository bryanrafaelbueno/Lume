import { createServer, type Server } from "node:http";
import { expect, test } from "@playwright/test";
import { apiPost, chooseSelectMenu, registerViaApi, uniqueEmail } from "./helpers";

async function patchMe(
  request: import("@playwright/test").APIRequestContext,
  csrfToken: string,
  data: Record<string, unknown>,
) {
  const response = await request.patch("/api/users/me", {
    data,
    headers: { "x-csrf-token": csrfToken },
  });
  expect(response.ok(), await response.text()).toBeTruthy();
  return (await response.json()) as { user: Record<string, unknown> };
}

test.describe("Notion parity - remaining account preferences", () => {
  test("number format, text direction and AI follow-up preferences persist and apply", async ({ page }) => {
    test.setTimeout(150_000);
    const user = await registerViaApi(page.request, uniqueEmail("account-prefs"), "Account Prefs User");
    const workspace = await apiPost<{ workspace: { id: string } }>(
      page.request,
      "/api/workspaces",
      { name: `Account Prefs Workspace ${Date.now()}` },
      user.csrfToken,
    );
    const workspaceId = workspace.workspace.id;
    const database = await apiPost<{
      database: { database: { id: string }; dataSources: Array<{ id: string }> };
    }>(
      page.request,
      `/api/workspaces/${workspaceId}/databases`,
      {
        name: "Number Format Database",
        properties: [
          { name: "Name", type: "title" },
          { name: "Amount", type: "number" },
          { name: "Total", type: "formula", config: { expression: 'prop("Amount")' } },
        ],
      },
      user.csrfToken,
    );
    const databaseId = database.database.database.id;
    const dataSourceId = database.database.dataSources[0]!.id;
    await apiPost(
      page.request,
      `/api/data-sources/${dataSourceId}/records`,
      { properties: { Name: "Big number row", Amount: 1234567.89 } },
      user.csrfToken,
    );
    const createdPage = await apiPost<{ page: { id: string } }>(
      page.request,
      `/api/workspaces/${workspaceId}/pages`,
      { title: "Direction Page", text: "Direction target text" },
      user.csrfToken,
    );
    const pageId = createdPage.page.id;
    try {
      await page.goto("/app/settings?tab=profile");
      await expect(page.getByRole("heading", { name: "Preferences", exact: true })).toBeVisible();
      await chooseSelectMenu(page, page, "Number format", "1.000.000,00");
      await page.getByLabel("Always show text direction controls").check();
      await chooseSelectMenu(page, page, "AI follow-up messages", "Queue");
      await page.locator(".settings-save-bar").getByRole("button", { name: "Save settings" }).click();
      await expect(page.getByText("Profile updated.")).toBeVisible();
      const me = (await (await page.request.get("/api/auth/me")).json()) as {
        user: { numberFormat: string; showTextDirection: boolean; aiFollowUp: string; profileDiscoverable: boolean };
      };
      expect(me.user).toMatchObject({
        numberFormat: "dot",
        showTextDirection: true,
        aiFollowUp: "queue",
        profileDiscoverable: true,
      });

      await page.goto(`/app/db/${databaseId}`);
      await page.locator(".db-table").waitFor({ state: "visible", timeout: 30000 });
      await expect(page.getByRole("cell", { name: "1.234.567,89", exact: true })).toBeVisible();

      await page.goto(`/app/settings?tab=profile`);
      await chooseSelectMenu(page, page, "Number format", "1,000,000.00");
      await page.locator(".settings-save-bar").getByRole("button", { name: "Save settings" }).click();
      await expect(page.getByText("Profile updated.")).toBeVisible();
      await page.goto(`/app/db/${databaseId}`);
      await page.locator(".db-table").waitFor({ state: "visible", timeout: 30000 });
      await expect(page.getByRole("cell", { name: "1,234,567.89", exact: true })).toBeVisible();

      await page.goto(`/app/page/${pageId}`);
      const paragraph = page.locator(".block-editable").first();
      await expect(paragraph).toContainText("Direction target text");
      await paragraph.click();
      await page.locator(".block-row", { has: paragraph }).getByRole("button", { name: "Block options" }).click();
      const directionGroup = page.getByRole("group", { name: "Text direction" });
      await expect(directionGroup).toBeVisible();
      await directionGroup.getByRole("button", { name: "Right to left" }).click();
      await expect(paragraph).toHaveAttribute("dir", "rtl");
      await page.getByLabel("Page title").click();
      await expect
        .poll(async () => {
          const detail = (await (await page.request.get(`/api/pages/${pageId}`)).json()) as {
            blocks: Array<{ content?: { direction?: string } }>;
          };
          return detail.blocks[0]?.content?.direction;
        })
        .toBe("rtl");
      await page.reload();
      await expect(page.locator(".block-editable").first()).toHaveAttribute("dir", "rtl");

      const access = await page.request.put(`/api/pages/${pageId}/access`, {
        headers: { "x-csrf-token": user.csrfToken },
        data: { generalAccess: "public", publicLevel: "view" },
      });
      expect(access.ok(), await access.text()).toBeTruthy();
      const slug = ((await access.json()) as { generalAccess: { slug: string } }).generalAccess.slug;
      await page.goto(`/p/${slug}`);
      await expect(page.locator('p[dir="rtl"]')).toContainText("Direction target text");

      await patchMe(page.request, user.csrfToken, { showTextDirection: false });
      await page.goto(`/app/page/${pageId}`);
      const paragraphAgain = page.locator(".block-editable").first();
      await paragraphAgain.click();
      await page.locator(".block-row", { has: paragraphAgain }).getByRole("button", { name: "Block options" }).click();
      await expect(page.getByRole("group", { name: "Text direction" })).toHaveCount(0);
    } finally {
      await page.request
        .delete(`/api/workspaces/${workspaceId}`, { headers: { "x-csrf-token": user.csrfToken } })
        .catch(() => undefined);
    }
  });

  test("profile discoverability hides the email invite preview", async ({ browser }) => {
    test.setTimeout(120_000);
    const ownerContext = await browser.newContext();
    const viewerContext = await browser.newContext();
    const ownerPage = await ownerContext.newPage();
    const viewerPage = await viewerContext.newPage();
    const targetEmail = uniqueEmail("discover-target");
    try {
      const target = await registerViaApi(ownerPage.request, targetEmail, "Discover Target");
      const viewer = await registerViaApi(viewerPage.request, uniqueEmail("discover-viewer"), "Discover Viewer");
      const workspace = await apiPost<{ workspace: { id: string } }>(
        viewerPage.request,
        "/api/workspaces",
        { name: `Discover Workspace ${Date.now()}` },
        viewer.csrfToken,
      );
      const workspaceId = workspace.workspace.id;
      try {
        await viewerPage.goto("/app/settings?tab=members");
        const inviteInput = viewerPage.getByLabel("Invitee email");
        await inviteInput.fill(targetEmail);
        const preview = viewerPage.locator(".invite-profile-preview");
        await expect(preview).toContainText("Inviting Discover Target");

        await patchMe(ownerPage.request, target.csrfToken, { profileDiscoverable: false });
        await inviteInput.fill("");
        await inviteInput.fill(targetEmail);
        await expect(preview).toContainText("We will send an email invitation.");
        await expect(preview).not.toContainText("Discover Target");
      } finally {
        await viewerPage.request
          .delete(`/api/workspaces/${workspaceId}`, { headers: { "x-csrf-token": viewer.csrfToken } })
          .catch(() => undefined);
      }
    } finally {
      await ownerContext.close();
      await viewerContext.close();
    }
  });

  test("AI follow-up queue and steer preferences control messages while Lume AI is responding", async ({ page }) => {
    test.setTimeout(150_000);
    const user = await registerViaApi(page.request, uniqueEmail("ai-followup"), "AI Follow-up User");
    const workspace = await apiPost<{ workspace: { id: string } }>(
      page.request,
      "/api/workspaces",
      { name: `AI Follow-up Workspace ${Date.now()}` },
      user.csrfToken,
    );
    const workspaceId = workspace.workspace.id;
    let fakeAi: Server | null = null;
    try {
      fakeAi = createServer((request, response) => {
        if (request.method === "POST" && request.url === "/api/generate") {
          let body = "";
          request.on("data", (chunk) => {
            body += String(chunk);
          });
          request.on("end", () => {
            let prompt = body;
            try {
              prompt = (JSON.parse(body) as { prompt?: string }).prompt ?? body;
            } catch {
              // keep raw body
            }
            const delay = prompt.includes("STEER_SLOW") ? 3000 : prompt.includes("FIRST_SLOW") ? 1200 : 60;
            const answer = prompt.includes("STEER_NOW")
              ? "Answer STEER_NOW"
              : prompt.includes("STEER_SLOW")
                ? "Answer STEER_SLOW"
                : prompt.includes("QUEUED_SECOND")
                  ? "Answer QUEUED_SECOND"
                  : prompt.includes("FIRST_SLOW")
                    ? "Answer FIRST_SLOW"
                    : "Answer OTHER";
            setTimeout(() => {
              if (response.writableEnded) return;
              response.writeHead(200, { "content-type": "application/json" });
              response.end(JSON.stringify({ response: answer }));
            }, delay);
          });
          return;
        }
        response.writeHead(404);
        response.end();
      });
      await new Promise<void>((resolve) => fakeAi!.listen(0, "127.0.0.1", () => resolve()));
      const address = fakeAi.address();
      const port = typeof address === "object" && address ? address.port : 0;
      const configured = await page.request.put(`/api/workspaces/${workspaceId}/ai/config`, {
        headers: { "x-csrf-token": user.csrfToken },
        data: { provider: "ollama", baseUrl: `http://127.0.0.1:${port}`, model: "e2e-ollama" },
      });
      expect(configured.ok(), await configured.text()).toBeTruthy();

      await patchMe(page.request, user.csrfToken, { aiFollowUp: "queue" });
      await page.goto("/app/ai?tab=chat");
      const chatInput = page.getByLabel("Message to Lume AI");
      await expect(chatInput).toBeVisible();
      await chatInput.fill("FIRST_SLOW");
      await page.getByRole("button", { name: "Send", exact: true }).click();
      await expect(page.getByText("follow-ups will be queued")).toBeVisible();
      await chatInput.fill("QUEUED_SECOND");
      await page.getByRole("button", { name: "Send", exact: true }).click();
      const queue = page.getByLabel("Queued follow-up messages");
      await expect(queue).toContainText("Queued: QUEUED_SECOND");
      await expect(page.getByText("Answer FIRST_SLOW", { exact: true })).toBeVisible({ timeout: 15_000 });
      await expect(page.getByText("Answer QUEUED_SECOND", { exact: true })).toBeVisible({ timeout: 15_000 });
      await expect(queue).toHaveCount(0);

      await patchMe(page.request, user.csrfToken, { aiFollowUp: "steer" });
      await page.reload();
      await expect(page.getByLabel("Message to Lume AI")).toBeVisible();
      await page.getByRole("button", { name: "New conversation" }).click();
      const steerInput = page.getByLabel("Message to Lume AI");
      await steerInput.fill("STEER_SLOW");
      await page.getByRole("button", { name: "Send", exact: true }).click();
      await expect(page.getByText("a follow-up will steer the answer")).toBeVisible();
      await steerInput.fill("STEER_NOW");
      await page.getByRole("button", { name: "Send", exact: true }).click();
      await expect(page.getByText("Answer STEER_NOW", { exact: true })).toBeVisible({ timeout: 1500 });
      await page.waitForTimeout(2000);
      await expect(page.getByText("Answer STEER_SLOW", { exact: true })).toHaveCount(0);
    } finally {
      if (fakeAi) await new Promise<void>((resolve) => fakeAi!.close(() => resolve()));
      await page.request
        .delete(`/api/workspaces/${workspaceId}`, { headers: { "x-csrf-token": user.csrfToken } })
        .catch(() => undefined);
    }
  });
});
