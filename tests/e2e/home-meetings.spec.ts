import { createServer, type Server } from "node:http";
import { expect, test } from "@playwright/test";
import { apiPost, openDemoApp } from "./helpers";

test.describe("Notion parity - Home, Meetings hub and AI Meeting Notes deep links", () => {
  test("shows upcoming events and meeting notes on Home and Meetings, creates a note from the linked tab and cleans up", async ({
    page,
  }) => {
    test.setTimeout(90_000);
    const session = await openDemoApp(page);
    const workspaces = (await (await page.request.get("/api/workspaces")).json()) as {
      workspaces: Array<{ id: string }>;
    };
    const workspaceId = workspaces.workspaces[0]!.id;
    const stamp = Date.now();
    const eventTitle = `Home Sync ${stamp}`;
    const noteTitle = `Weekly Home Sync ${stamp}`;
    const startAt = new Date(Date.now() + 2 * 86_400_000);
    startAt.setUTCHours(15, 0, 0, 0);
    const endAt = new Date(startAt.getTime() + 60 * 60_000);
    const event = await apiPost<{ event: { id: string } }>(
      page.request,
      `/api/workspaces/${workspaceId}/calendar/events`,
      {
        title: eventTitle,
        description: "Weekly planning with the team",
        location: "Room 4",
        startAt: startAt.toISOString(),
        endAt: endAt.toISOString(),
      },
      session.csrfToken,
    );
    let noteId: string | null = null;
    let notePageId: string | null = null;
    let fakeAi: Server | null = null;
    let previousAiProvider = "none";
    try {
      const aiStatusBefore = (await (await page.request.get(`/api/workspaces/${workspaceId}/ai/status`)).json()) as {
        provider: string;
      };
      previousAiProvider = aiStatusBefore.provider;
      fakeAi = createServer((request, response) => {
        if (request.method === "POST" && request.url === "/api/generate") {
          response.writeHead(200, { "content-type": "application/json" });
          response.end(
            JSON.stringify({
              response:
                "# Summary\n- The team shipped the sprint board.\n- Next they will add meeting notes to Home.\n# Decisions\n- Add meeting notes to Home",
            }),
          );
          return;
        }
        response.writeHead(404);
        response.end();
      });
      await new Promise<void>((resolve) => fakeAi!.listen(0, "127.0.0.1", () => resolve()));
      const address = fakeAi.address();
      const fakeAiPort = typeof address === "object" && address ? address.port : 0;
      const configuredAi = await page.request.put(`/api/workspaces/${workspaceId}/ai/config`, {
        headers: { "x-csrf-token": session.csrfToken },
        data: { provider: "ollama", baseUrl: `http://127.0.0.1:${fakeAiPort}`, model: "e2e-ollama" },
      });
      expect(configuredAi.ok(), await configuredAi.text()).toBeTruthy();
      await page.reload();
      const sidebar = page.locator(".sidebar-nav");
      await sidebar.getByRole("link", { name: "Meetings", exact: true }).click();
      await expect(page).toHaveURL(/\/app\/meetings$/);
      await expect(page.getByRole("heading", { name: "Meetings", exact: true })).toBeVisible();
      await expect(page.getByRole("region", { name: "Lume Notetaker" })).toBeVisible();
      await expect(page.getByRole("region", { name: "Upcoming meetings" })).toContainText(eventTitle);
      await expect(page.getByRole("region", { name: "Upcoming meetings" })).toContainText("Room 4");

      await page.getByRole("link", { name: "New meeting note" }).first().click();
      await expect(page).toHaveURL(/\/app\/ai\?tab=meetings$/);
      await expect(page.getByRole("tab", { name: "Meeting Notes" })).toHaveAttribute("aria-selected", "true");
      await page.locator("#meet-title").fill(noteTitle);
      await page
        .locator("#meet-transcript")
        .fill("Alice: We shipped the sprint board. Bob: Next we need meeting notes on Home. Alice: Agreed.");
      await page.getByLabel(/participants consented/i).check();
      await page.getByRole("button", { name: "Generate summary and page" }).click();
      await expect(page.getByText("Meeting note created.")).toBeVisible();
      const notesResponse = await (await page.request.get(`/api/workspaces/${workspaceId}/ai/meeting-notes`)).json();
      const createdNote = (
        notesResponse.meetingNotes as Array<{ id: string; title: string; pageId: string | null }>
      ).find((note) => note.title === noteTitle);
      expect(createdNote).toBeTruthy();
      noteId = createdNote!.id;
      notePageId = createdNote!.pageId;
      await expect(page.getByText(noteTitle)).toBeVisible();

      await sidebar.getByRole("link", { name: "Home", exact: true }).click();
      await expect(page).toHaveURL(/\/app\/home$/);
      await expect(page.getByRole("heading", { level: 1 })).toContainText(/Good (morning|afternoon|evening),/);
      const shortcuts = page.getByRole("navigation", { name: "Quick links" });
      for (const label of ["My tasks", "Meetings", "Calendar", "Agent routines", "Library", "Sprints"]) {
        await expect(shortcuts.getByRole("link", { name: label, exact: true })).toBeVisible();
      }
      await expect(page.getByRole("region", { name: "Upcoming events" })).toContainText(eventTitle);
      await expect(page.getByRole("region", { name: "Meeting notes" })).toContainText(noteTitle);
      await expect(page.getByRole("region", { name: "Recent pages" })).toBeVisible();
      await expect(page.getByRole("region", { name: "My tasks" })).toBeVisible();
      await expect(page.getByRole("region", { name: "Agent routines" })).toBeVisible();

      await page.getByRole("link", { name: "Open Meetings" }).first().click();
      await expect(page).toHaveURL(/\/app\/meetings$/);
      await expect(page.getByRole("region", { name: "Meeting history" })).toContainText(noteTitle);

      await page.goto("/app/library");
      const libraryTabs = page.getByRole("tablist", { name: "Library sections" });
      await expect(libraryTabs.getByRole("tab", { name: /^Meeting notes/ })).toContainText("1");
      await libraryTabs.getByRole("tab", { name: /^Meeting notes/ }).click();
      const meetingList = page.getByRole("list", { name: "Meeting notes" });
      await expect(meetingList).toContainText(noteTitle);
      await page.getByLabel("Search meeting notes").fill("does-not-exist");
      await expect(page.getByText("No meeting notes match your search")).toBeVisible();
      await page.getByLabel("Search meeting notes").fill(noteTitle);
      await expect(meetingList).toContainText(noteTitle);
    } finally {
      await page.request.put(`/api/workspaces/${workspaceId}/ai/config`, {
        headers: { "x-csrf-token": session.csrfToken },
        data: { provider: previousAiProvider },
      });
      if (fakeAi) await new Promise<void>((resolve) => fakeAi!.close(() => resolve()));
      await page.request.delete(`/api/calendar/events/${event.event.id}`, {
        headers: { "x-csrf-token": session.csrfToken },
      });
      if (noteId) {
        await page.request.delete(`/api/ai/meeting-notes/${noteId}`, {
          headers: { "x-csrf-token": session.csrfToken },
        });
      }
      if (notePageId) {
        await page.request.delete(`/api/pages/${notePageId}/permanent`, {
          headers: { "x-csrf-token": session.csrfToken },
        });
      }
    }
  });
});
