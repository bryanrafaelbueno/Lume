import { expect, test } from "@playwright/test";
import { apiPost, registerViaApi, uniqueEmail } from "./helpers";

test.describe("Notion parity - Workflowy outline import", () => {
  test("imports nested Workflowy plain-text files as nested bulleted pages", async ({ page }) => {
    test.setTimeout(120_000);
    const user = await registerViaApi(page.request, uniqueEmail("workflowy-import"), "Workflowy Import User");
    const workspace = await apiPost<{ workspace: { id: string } }>(
      page.request,
      "/api/workspaces",
      { name: `Workflowy Import Workspace ${Date.now()}` },
      user.csrfToken,
    );
    const workspaceId = workspace.workspace.id;
    try {
      await page.goto("/app/settings?tab=importexport");
      await expect(page.getByRole("heading", { name: "Import from Workflowy", exact: true })).toBeVisible();
      const outline = [
        "- Project plan",
        "  - Research",
        "    - Interview notes",
        "    - Competitor scan",
        "  - Design",
        "    - Wireframes",
        "- Launch checklist",
        "  - QA pass",
      ].join("\n");
      const second = ["- Alpha", "  - Beta"].join("\n");
      await page.getByLabel("Workflowy export files").setInputFiles([
        { name: "Workflowy outline.txt", mimeType: "text/plain", buffer: Buffer.from(outline) },
        { name: "Second outline.txt", mimeType: "text/plain", buffer: Buffer.from(second) },
      ]);
      await expect(page.getByText("Import complete.").first()).toBeVisible();
      await expect(page.getByText("Imported Workflowy: 2 page(s), 10 blocks.")).toBeVisible();
      const history = page.locator("section.card", {
        has: page.getByRole("heading", { name: "Import history", exact: true }),
      });
      await expect(history.getByText("Workflowy outline.txt", { exact: true })).toBeVisible();
      await expect(history.getByText("Second outline.txt", { exact: true })).toBeVisible();
      await expect(history.getByText("Workflowy", { exact: true })).toHaveCount(2);

      const pagesResponse = await page.request.get(`/api/workspaces/${workspaceId}/pages`);
      expect(pagesResponse.ok()).toBeTruthy();
      const pagesBody = (await pagesResponse.json()) as {
        pages: Array<{ id: string; title: string }>;
      };
      const outlinePage = pagesBody.pages.find((item) => item.title === "Workflowy outline");
      const secondPage = pagesBody.pages.find((item) => item.title === "Second outline");
      expect(outlinePage).toBeTruthy();
      expect(secondPage).toBeTruthy();

      const pageResponse = await page.request.get(`/api/pages/${outlinePage!.id}`);
      expect(pageResponse.ok()).toBeTruthy();
      const pageBody = (await pageResponse.json()) as {
        blocks: Array<{
          type: string;
          richText?: Array<{ text: string }>;
          children?: Array<{
            richText?: Array<{ text: string }>;
            children?: Array<{
              richText?: Array<{ text: string }>;
              children?: Array<{ richText?: Array<{ text: string }> }>;
            }>;
          }>;
        }>;
      };
      const text = (block: { richText?: Array<{ text: string }> }) =>
        (block.richText ?? []).map((span) => span.text).join("");
      expect(pageBody.blocks).toHaveLength(2);
      expect(pageBody.blocks.map(text)).toEqual(["Project plan", "Launch checklist"]);
      expect(pageBody.blocks[0]?.type).toBe("bulleted_list_item");
      expect(pageBody.blocks[0]?.children?.map(text)).toEqual(["Research", "Design"]);
      expect(pageBody.blocks[0]?.children?.[0]?.children?.map(text)).toEqual(["Interview notes", "Competitor scan"]);
      expect(pageBody.blocks[0]?.children?.[1]?.children?.map(text)).toEqual(["Wireframes"]);
      expect(pageBody.blocks[1]?.children?.map(text)).toEqual(["QA pass"]);

      const secondResponse = await page.request.get(`/api/pages/${secondPage!.id}`);
      expect(secondResponse.ok()).toBeTruthy();
      const secondBody = (await secondResponse.json()) as {
        blocks: Array<{ richText?: Array<{ text: string }>; children?: Array<{ richText?: Array<{ text: string }> }> }>;
      };
      expect(secondBody.blocks.map(text)).toEqual(["Alpha"]);
      expect(secondBody.blocks[0]?.children?.map(text)).toEqual(["Beta"]);
    } finally {
      await page.request
        .delete(`/api/workspaces/${workspaceId}`, { headers: { "x-csrf-token": user.csrfToken } })
        .catch(() => undefined);
    }
  });
});
