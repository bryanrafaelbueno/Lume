import { createServer, type Server } from "node:http";
import { expect, test } from "@playwright/test";
import { apiPost, chooseSelectMenu, registerViaApi, uniqueEmail } from "./helpers";

test.describe("Notion parity - workspace AI web search and memories", () => {
  test("manages personal and agent memories, configures web search and uses both in chat", async ({ page }) => {
    test.setTimeout(180_000);
    const user = await registerViaApi(page.request, uniqueEmail("ai-memory-web"), "AI Memory Web User");
    const workspace = await apiPost<{ workspace: { id: string } }>(
      page.request,
      "/api/workspaces",
      { name: `AI Memory Web Workspace ${Date.now()}` },
      user.csrfToken,
    );
    const workspaceId = workspace.workspace.id;
    const stamp = Date.now();
    const agentName = `Metrics Agent ${stamp}`;
    let fakeServer: Server | null = null;
    const receivedSearch: Array<{ body: string }> = [];
    const receivedAi: Array<{ prompt?: string; system?: string }> = [];
    try {
      fakeServer = createServer((request, response) => {
        let body = "";
        request.on("data", (chunk) => {
          body += String(chunk);
        });
        request.on("end", () => {
          if (request.method === "POST" && request.url === "/search") {
            receivedSearch.push({ body });
            response.writeHead(200, { "content-type": "application/json" });
            response.end(
              JSON.stringify({
                results: [
                  {
                    title: "Lume Web Result",
                    url: "https://example.com/lume-web",
                    content: "Fresh web snippet from the E2E search provider.",
                  },
                ],
              }),
            );
            return;
          }
          if (request.method === "POST" && request.url === "/api/generate") {
            try {
              const parsed = JSON.parse(body) as { prompt?: string; system?: string };
              receivedAi.push({ prompt: parsed.prompt, system: parsed.system });
            } catch {
              receivedAi.push({});
            }
            response.writeHead(200, { "content-type": "application/json" });
            response.end(JSON.stringify({ response: "Answer from Lume E2E AI." }));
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

      await page.goto("/app/settings?tab=ai");
      await expect(page.getByRole("heading", { name: "Workspace AI controls", exact: true })).toBeVisible();
      const allowMemories = page.getByLabel("Allow members to use memories");
      const allowAgentMemories = page.getByLabel("Allow custom agents to use memories");
      await expect(allowMemories).toBeChecked();
      await expect(allowAgentMemories).not.toBeChecked();
      await allowAgentMemories.check();
      await page.getByRole("button", { name: "Save AI controls", exact: true }).click();
      await expect(page.getByText("Workspace AI controls saved.").first()).toBeVisible();
      await expect
        .poll(async () => {
          const response = await page.request.get(`/api/workspaces/${workspaceId}/ai/status`);
          return (await response.json()) as { memories: { enabled: boolean; agentMemoriesEnabled: boolean } };
        })
        .toMatchObject({ memories: { enabled: true, agentMemoriesEnabled: true } });

      // Personal memories: add, edit and delete.
      await expect(page.getByRole("heading", { name: "Memories", exact: true })).toBeVisible();
      await page.getByLabel("New memory").fill("Prefer concise status updates");
      await page.getByRole("button", { name: "Add memory", exact: true }).click();
      await expect(page.getByText("Memory saved.").first()).toBeVisible();
      await expect(page.getByText("Prefer concise status updates", { exact: true })).toBeVisible();
      await page.getByRole("button", { name: "Edit memory: Prefer concise status updates" }).click();
      const editDialog = page.getByRole("dialog", { name: "Edit memory" });
      await expect(editDialog).toBeVisible();
      await editDialog.getByLabel("Memory", { exact: true }).fill("Prefer concise status updates with owners");
      await editDialog.getByRole("button", { name: "Save memory", exact: true }).click();
      await expect(page.getByText("Memory updated.").first()).toBeVisible();
      await expect(page.getByText("Prefer concise status updates with owners", { exact: true })).toBeVisible();

      await page.getByLabel("New memory").fill("Temporary fact to remove");
      await page.getByRole("button", { name: "Add memory", exact: true }).click();
      await expect(page.getByText("Temporary fact to remove", { exact: true })).toBeVisible();
      await page.getByRole("button", { name: "Delete memory: Temporary fact to remove" }).click();
      const deleteDialog = page.getByRole("dialog", { name: "Delete memory" });
      await expect(deleteDialog).toBeVisible();
      await deleteDialog.getByRole("button", { name: "Delete memory", exact: true }).click();
      await expect(page.getByText("Memory deleted.").first()).toBeVisible();
      await expect(page.getByText("Temporary fact to remove", { exact: true })).toHaveCount(0);
      await expect
        .poll(async () => {
          const response = await page.request.get(`/api/workspaces/${workspaceId}/ai/memories`);
          const body = (await response.json()) as { memories: Array<{ content: string }> };
          return body.memories.map((memory) => memory.content);
        })
        .toEqual(["Prefer concise status updates with owners"]);

      // Web search configuration with a local compatible provider.
      await expect(page.getByRole("heading", { name: "Web search", exact: true })).toBeVisible();
      await page.getByLabel("Allow web search in chat").check();
      await chooseSelectMenu(page, page, "Web search provider", "Tavily");
      await page.getByLabel("Web search API key").fill("tvly-e2e-secret");
      await page.getByLabel("Web search base URL (optional)").fill(fakeOrigin);
      await page.getByRole("button", { name: "Save web search", exact: true }).click();
      await expect(page.getByText("Web search settings saved.").first()).toBeVisible();
      await expect(page.getByText("Web search is ready (Tavily)").first()).toBeVisible();
      await expect
        .poll(async () => {
          const response = await page.request.get(`/api/workspaces/${workspaceId}/ai/web-search-config`);
          return (await response.json()) as {
            config: { provider: string; configured: boolean; hasApiKey: boolean; baseUrl: string | null };
          };
        })
        .toMatchObject({
          config: { provider: "tavily", configured: true, hasApiKey: true, baseUrl: fakeOrigin },
        });

      // Chat uses the saved memory and web search results with an external web citation.
      await page.goto("/app/ai?tab=chat");
      const webSearchToggle = page.getByLabel("Search the web");
      await expect(webSearchToggle).toBeVisible();
      await expect(webSearchToggle).toBeChecked();
      await page.getByLabel("Message to Lume AI").fill("What is new on the web?");
      await page.getByRole("button", { name: "Send", exact: true }).click();
      await expect(page.getByText("Answer from Lume E2E AI.")).toBeVisible();
      await expect.poll(() => receivedSearch.length).toBeGreaterThan(0);
      expect(receivedSearch[0]?.body).toContain("tvly-e2e-secret");
      expect(receivedSearch[0]?.body).toContain("What is new on the web?");
      await expect.poll(() => receivedAi.length).toBeGreaterThan(0);
      expect(receivedAi[0]?.system).toContain("User memories");
      expect(receivedAi[0]?.system).toContain("Prefer concise status updates with owners");
      expect(receivedAi[0]?.prompt).toContain("Lume Web Result");
      expect(receivedAi[0]?.prompt).toContain("https://example.com/lume-web");
      const webCitation = page.getByRole("link", { name: "Lume Web Result" });
      await expect(webCitation).toBeVisible();
      await expect(webCitation).toHaveAttribute("href", "https://example.com/lume-web");
      await expect(webCitation).toHaveAttribute("target", "_blank");

      // Turning off web search for a single message skips the search provider.
      const searchesBefore = receivedSearch.length;
      await webSearchToggle.uncheck();
      await page.getByLabel("Message to Lume AI").fill("Use only my workspace pages");
      await page.getByRole("button", { name: "Send", exact: true }).click();
      await expect(page.getByText("Use only my workspace pages")).toBeVisible();
      await expect.poll(() => receivedAi.length).toBeGreaterThan(1);
      expect(receivedSearch.length).toBe(searchesBefore);

      // Agent memories: create an agent, add and delete a memory from the Agents tab.
      await page.goto("/app/ai?tab=agents");
      await expect(page.getByRole("heading", { name: "New Custom Agent", exact: true })).toBeVisible();
      await page.getByLabel("Name", { exact: true }).fill(agentName);
      await page.getByLabel("Instructions", { exact: true }).fill("Report workspace metrics.");
      await page.getByRole("button", { name: "Create agent", exact: true }).click();
      await expect(page.getByText("Agent created.").first()).toBeVisible();
      await page.getByRole("button", { name: `Memories for ${agentName}` }).click();
      const agentMemoriesDialog = page.getByRole("dialog", { name: `Memories for ${agentName}` });
      await expect(agentMemoriesDialog).toBeVisible();
      await agentMemoriesDialog.getByLabel("New agent memory").fill("Always report metrics in USD");
      await agentMemoriesDialog.getByRole("button", { name: "Add memory", exact: true }).click();
      await expect(page.getByText("Agent memory saved.").first()).toBeVisible();
      await expect(agentMemoriesDialog.getByText("Always report metrics in USD", { exact: true })).toBeVisible();
      await agentMemoriesDialog
        .getByRole("button", { name: "Delete agent memory: Always report metrics in USD" })
        .click();
      const deleteAgentMemoryDialog = page.getByRole("dialog", { name: "Delete agent memory" });
      await expect(deleteAgentMemoryDialog).toBeVisible();
      await deleteAgentMemoryDialog.getByRole("button", { name: "Delete memory", exact: true }).click();
      await expect(page.getByText("Agent memory deleted.").first()).toBeVisible();
      await expect(agentMemoriesDialog.getByText("No memories saved for this agent yet.")).toBeVisible();
      await agentMemoriesDialog.getByRole("button", { name: "Close" }).click();
      await expect(agentMemoriesDialog).toBeHidden();

      // Workspace governance disables memories in the Settings UI.
      await page.goto("/app/settings?tab=ai");
      await expect(page.getByRole("heading", { name: "Workspace AI controls", exact: true })).toBeVisible();
      await page.getByLabel("Allow members to use memories").uncheck();
      await page.getByRole("button", { name: "Save AI controls", exact: true }).click();
      await expect(page.getByText("Workspace AI controls saved.").first()).toBeVisible();
      await expect(
        page.getByText(
          "Memories are disabled for this workspace. An owner or admin can enable them in Workspace AI controls.",
        ),
      ).toBeVisible();
      await expect(page.getByLabel("New memory")).toBeDisabled();
      await expect(page.getByRole("button", { name: "Add memory", exact: true })).toBeDisabled();
    } finally {
      await page.request
        .delete(`/api/workspaces/${workspaceId}`, { headers: { "x-csrf-token": user.csrfToken } })
        .catch(() => undefined);
      if (fakeServer) await new Promise<void>((resolve) => fakeServer!.close(() => resolve()));
    }
  });
});
