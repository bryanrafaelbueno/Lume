import { createServer, type Server } from "node:http";
import { expect, test } from "@playwright/test";
import { apiPost, chooseSelectMenu, registerViaApi, uniqueEmail } from "./helpers";

async function createMeetingsDatabase(
  request: Parameters<typeof apiPost>[0],
  workspaceId: string,
  csrfToken: string,
  name: string,
) {
  const created = await apiPost<{
    database: { database: { id: string }; dataSources: Array<{ id: string }> };
  }>(
    request,
    `/api/workspaces/${workspaceId}/databases`,
    { name, properties: [{ name: "Name", type: "title" }] },
    csrfToken,
  );
  return created.database.database.id;
}

test.describe("Notion parity - meeting notes workspace settings", () => {
  test("configures meeting notes access and the default meetings database", async ({ page }) => {
    test.setTimeout(120_000);
    const user = await registerViaApi(page.request, uniqueEmail("meeting-settings"), "Meeting Settings User");
    const workspace = await apiPost<{ workspace: { id: string } }>(
      page.request,
      "/api/workspaces",
      { name: `Meeting Notes Settings ${Date.now()}` },
      user.csrfToken,
    );
    const workspaceId = workspace.workspace.id;
    try {
      const databaseId = await createMeetingsDatabase(page.request, workspaceId, user.csrfToken, "Team Meetings");
      await page.goto("/app/settings?tab=meetings");
      await expect(page.getByRole("heading", { name: "Meeting notes", exact: true })).toBeVisible();
      const toggle = page.getByLabel("Enable meeting notes in this workspace");
      await expect(toggle).toBeChecked();
      await chooseSelectMenu(page, page, "Default meetings database", "Team Meetings");
      await page.getByRole("button", { name: "Save meeting notes settings", exact: true }).click();
      await expect(page.getByText("Meeting notes settings saved.").first()).toBeVisible();
      await expect
        .poll(async () => {
          const response = await page.request.get(`/api/workspaces/${workspaceId}`);
          const body = (await response.json()) as { workspace: { settings: Record<string, unknown> } };
          return body.workspace.settings;
        })
        .toMatchObject({ meetingsEnabled: true, defaultMeetingDatabaseId: databaseId });

      await page.reload();
      await expect(page.getByRole("combobox", { name: "Default meetings database" })).toContainText("Team Meetings");
      await page.getByLabel("Enable meeting notes in this workspace").uncheck();
      await page.getByRole("button", { name: "Save meeting notes settings", exact: true }).click();
      await expect(page.getByText("Meeting notes settings saved.").first()).toBeVisible();
      await expect
        .poll(async () => {
          const response = await page.request.get(`/api/workspaces/${workspaceId}`);
          const body = (await response.json()) as { workspace: { settings: Record<string, unknown> } };
          return body.workspace.settings.meetingsEnabled;
        })
        .toBe(false);
    } finally {
      await page.request
        .delete(`/api/workspaces/${workspaceId}`, { headers: { "x-csrf-token": user.csrfToken } })
        .catch(() => undefined);
    }
  });

  test("creates meeting notes in the default database through the UI", async ({ page }) => {
    test.skip(
      Boolean(process.env.LUME_E2E_URL) &&
        !/^https?:\/\/(127\.0\.0\.1|localhost)(:|\/|$)/.test(process.env.LUME_E2E_URL ?? ""),
      "Requires a local fake AI provider reachable by the server.",
    );
    test.setTimeout(120_000);
    const user = await registerViaApi(page.request, uniqueEmail("meeting-create"), "Meeting Create User");
    const workspace = await apiPost<{ workspace: { id: string } }>(
      page.request,
      "/api/workspaces",
      { name: `Meeting Notes Create ${Date.now()}` },
      user.csrfToken,
    );
    const workspaceId = workspace.workspace.id;
    let fakeServer: Server | null = null;
    try {
      fakeServer = createServer((request, response) => {
        let body = "";
        request.on("data", (chunk) => {
          body += String(chunk);
        });
        request.on("end", () => {
          if (request.method === "POST" && request.url === "/api/generate") {
            response.writeHead(200, { "content-type": "application/json" });
            response.end(JSON.stringify({ response: "Summary from Lume E2E AI." }));
            return;
          }
          response.writeHead(404);
          response.end();
        });
      });
      await new Promise<void>((resolve) => fakeServer!.listen(0, "127.0.0.1", () => resolve()));
      const address = fakeServer.address();
      const port = typeof address === "object" && address ? address.port : 0;
      const fakeOrigin = `http://127.0.0.1:${port}`;
      const configuredAi = await page.request.put(`/api/workspaces/${workspaceId}/ai/config`, {
        headers: { "x-csrf-token": user.csrfToken },
        data: { provider: "ollama", baseUrl: fakeOrigin, model: "e2e-ollama" },
      });
      expect(configuredAi.ok(), await configuredAi.text()).toBeTruthy();
      const databaseId = await createMeetingsDatabase(page.request, workspaceId, user.csrfToken, "Team Meetings");
      const settings = await page.request.patch(`/api/workspaces/${workspaceId}`, {
        headers: { "x-csrf-token": user.csrfToken },
        data: { settings: { meetingsEnabled: true, defaultMeetingDatabaseId: databaseId } },
      });
      expect(settings.ok(), await settings.text()).toBeTruthy();

      await page.goto("/app/ai?tab=meetings");
      await expect(page.getByRole("heading", { name: "New meeting note", exact: true })).toBeVisible();
      await page.locator("#meet-title").fill("Weekly sync");
      await page.locator("#meet-transcript").fill("We reviewed the roadmap. Action: publish the summary by Friday.");
      await page.getByLabel("I confirm that participants consented to recording/transcription").check();
      await page.getByRole("button", { name: "Generate summary and page", exact: true }).click();
      await expect(page.getByText("Meeting note created.").first()).toBeVisible();
      await expect
        .poll(async () => {
          const response = await page.request.get(`/api/workspaces/${workspaceId}/ai/meeting-notes`);
          const body = (await response.json()) as { meetingNotes: Array<{ title: string; pageId: string }> };
          return body.meetingNotes.find((note) => note.title === "Weekly sync")?.pageId ?? "";
        })
        .not.toBe("");
      const notesResponse = await page.request.get(`/api/workspaces/${workspaceId}/ai/meeting-notes`);
      const notesBody = (await notesResponse.json()) as { meetingNotes: Array<{ title: string; pageId: string }> };
      const pageId = notesBody.meetingNotes.find((note) => note.title === "Weekly sync")!.pageId;
      const pageResponse = await page.request.get(`/api/pages/${pageId}`);
      expect(pageResponse.ok(), await pageResponse.text()).toBeTruthy();
      const pageBody = (await pageResponse.json()) as {
        page: { title: string; layout: Record<string, unknown> };
      };
      expect(pageBody.page.title).toBe("Notes: Weekly sync");
      expect(pageBody.page.layout.databaseId).toBe(databaseId);
    } finally {
      await page.request
        .delete(`/api/workspaces/${workspaceId}`, { headers: { "x-csrf-token": user.csrfToken } })
        .catch(() => undefined);
      if (fakeServer) await new Promise<void>((resolve) => fakeServer!.close(() => resolve()));
    }
  });
});
