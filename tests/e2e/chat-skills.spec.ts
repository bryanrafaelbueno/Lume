import { createServer, type Server } from "node:http";
import { expect, test } from "@playwright/test";
import { apiPost, registerViaApi, uniqueEmail } from "./helpers";

async function createSkill(
  request: Parameters<typeof apiPost>[0],
  workspaceId: string,
  csrfToken: string,
  name = "Meeting recap",
) {
  const created = await apiPost<{ skill: { id: string; name: string } }>(
    request,
    `/api/workspaces/${workspaceId}/ai/skills`,
    { name, description: "Summarizes meetings", instructions: "Always list owners and deadlines." },
    csrfToken,
  );
  return created.skill;
}

test.describe("Notion parity - AI chat skills", () => {
  test("picks a workspace skill from the slash command and the Skills picker", async ({ page }) => {
    test.setTimeout(120_000);
    const user = await registerViaApi(page.request, uniqueEmail("chat-skills"), "Chat Skills User");
    const workspace = await apiPost<{ workspace: { id: string } }>(
      page.request,
      "/api/workspaces",
      { name: `Chat Skills ${Date.now()}` },
      user.csrfToken,
    );
    const workspaceId = workspace.workspace.id;
    try {
      const skill = await createSkill(page.request, workspaceId, user.csrfToken);
      await page.goto("/app/ai?tab=chat");
      const composer = page.getByLabel("Message to Lume AI");
      await expect(composer).toBeVisible();
      await expect(page.getByRole("button", { name: "Skills", exact: true })).toBeVisible();
      await composer.fill("/");
      const picker = page.getByRole("region", { name: "Skills picker", exact: true });
      await expect(picker).toBeVisible();
      await picker.getByRole("button", { name: new RegExp(skill.name) }).click();
      await expect(page.getByText(`Skill: ${skill.name}`, { exact: true })).toBeVisible();
      await expect(composer).toHaveValue("");
      await page.getByRole("button", { name: `Remove skill ${skill.name}`, exact: true }).click();
      await expect(page.getByText(`Skill: ${skill.name}`, { exact: true })).toHaveCount(0);

      await page.getByRole("button", { name: "Skills", exact: true }).click();
      await expect(picker).toBeVisible();
      await picker.getByLabel("Search skills").fill("zzz-no-match");
      await expect(picker.getByText("No skills match your search.")).toBeVisible();
      await picker.getByLabel("Search skills").fill("meeting");
      await picker.getByRole("button", { name: new RegExp(skill.name) }).click();
      await expect(page.getByText(`Skill: ${skill.name}`, { exact: true })).toBeVisible();
    } finally {
      await page.request
        .delete(`/api/workspaces/${workspaceId}`, { headers: { "x-csrf-token": user.csrfToken } })
        .catch(() => undefined);
    }
  });

  test("sends the selected skill instructions to the AI provider", async ({ page }) => {
    test.skip(
      Boolean(process.env.LUME_E2E_URL) &&
        !/^https?:\/\/(127\.0\.0\.1|localhost)(:|\/|$)/.test(process.env.LUME_E2E_URL ?? ""),
      "Requires a local fake AI provider reachable by the server.",
    );
    test.setTimeout(120_000);
    const user = await registerViaApi(page.request, uniqueEmail("chat-skills-send"), "Chat Skills Sender");
    const workspace = await apiPost<{ workspace: { id: string } }>(
      page.request,
      "/api/workspaces",
      { name: `Chat Skills Send ${Date.now()}` },
      user.csrfToken,
    );
    const workspaceId = workspace.workspace.id;
    let fakeServer: Server | null = null;
    const received: string[] = [];
    try {
      fakeServer = createServer((request, response) => {
        let body = "";
        request.on("data", (chunk) => {
          body += String(chunk);
        });
        request.on("end", () => {
          if (request.method === "POST" && request.url?.includes("/chat/completions")) {
            received.push(body);
            response.writeHead(200, { "content-type": "application/json" });
            response.end(JSON.stringify({ choices: [{ message: { content: "Skill answer from Lume E2E AI." } }] }));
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
        data: { provider: "openai", apiKey: "sk-e2e-skill", baseUrl: `${fakeOrigin}/v1`, model: "e2e-model" },
      });
      expect(configuredAi.ok(), await configuredAi.text()).toBeTruthy();
      const skill = await createSkill(page.request, workspaceId, user.csrfToken);

      await page.goto("/app/ai?tab=chat");
      await page.getByLabel("Message to Lume AI").waitFor({ state: "visible" });
      await page.getByRole("button", { name: "Skills", exact: true }).waitFor({ state: "visible" });
      await page.getByLabel("Message to Lume AI").fill("/");
      const picker = page.getByRole("region", { name: "Skills picker", exact: true });
      await expect(picker).toBeVisible();
      await picker.getByRole("button", { name: new RegExp(skill.name) }).click();
      await page.getByLabel("Message to Lume AI").fill("Summarize the sync");
      await page.getByRole("button", { name: "Send", exact: true }).click();
      await expect(page.getByText("Skill answer from Lume E2E AI.")).toBeVisible();
      await expect.poll(() => received.length).toBeGreaterThan(0);
      expect(received[0]).toContain("Skill name: Meeting recap");
      expect(received[0]).toContain("Always list owners and deadlines.");
    } finally {
      await page.request
        .delete(`/api/workspaces/${workspaceId}`, { headers: { "x-csrf-token": user.csrfToken } })
        .catch(() => undefined);
      if (fakeServer) await new Promise<void>((resolve) => fakeServer!.close(() => resolve()));
    }
  });
});
