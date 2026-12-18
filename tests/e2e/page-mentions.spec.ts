import { expect, test } from "@playwright/test";
import { apiPost, openDemoApp } from "./helpers";

test.describe("Notion parity - inline page mentions", () => {
  test("inserts a linked page mention from the @ picker, persists it and updates backlinks", async ({ page }) => {
    const session = await openDemoApp(page);
    const ws = (await (await page.request.get("/api/workspaces")).json()) as {
      workspaces: Array<{ id: string }>;
    };
    const workspaceId = ws.workspaces[0]!.id;
    const unique = Date.now();
    const targetTitle = `Mention Target ${unique}`;
    const target = await apiPost<{ page: { id: string } }>(
      page.request,
      `/api/workspaces/${workspaceId}/pages`,
      { title: targetTitle },
      session.csrfToken,
    );
    const source = await apiPost<{ page: { id: string } }>(
      page.request,
      `/api/workspaces/${workspaceId}/pages`,
      { title: `Mention Source ${unique}`, text: "See " },
      session.csrfToken,
    );
    const targetId = target.page.id;
    const sourceId = source.page.id;
    try {
      await page.goto(`/app/page/${sourceId}`);
      const editable = page.locator(".block-editable").first();
      await expect(editable).toContainText("See");
      await editable.click();
      await page.keyboard.press("End");
      await page.keyboard.type("@Mention Target");
      const mentionMenu = page.getByRole("listbox", { name: "Page mentions" });
      await expect(mentionMenu).toBeVisible();
      await mentionMenu.getByRole("option", { name: new RegExp(targetTitle) }).click();
      await expect(mentionMenu).toBeHidden();
      const mention = editable.locator(".inline-page-mention");
      await expect(mention).toHaveText(`@${targetTitle}`);
      await expect(editable).toContainText(`See @${targetTitle}`);

      await expect
        .poll(async () => {
          const detail = (await (await page.request.get(`/api/pages/${sourceId}`)).json()) as {
            blocks: Array<{ richText?: Array<{ text?: string; mention?: { type?: string; id?: string } }> }>;
          };
          const spans = detail.blocks.flatMap((block) => block.richText ?? []);
          return spans.find((span) => span.mention?.type === "page")?.mention?.id ?? "";
        })
        .toBe(targetId);
      await expect
        .poll(async () => {
          const backlinks = (await (await page.request.get(`/api/pages/${targetId}/backlinks`)).json()) as {
            backlinks: Array<{ id?: string; pageId?: string; sourcePageId?: string }>;
          };
          return JSON.stringify(backlinks.backlinks);
        })
        .toContain(sourceId);

      await page.reload();
      const reloadedMention = page.locator(".block-editable .inline-page-mention").first();
      await expect(reloadedMention).toHaveText(`@${targetTitle}`);
      await reloadedMention.click();
      await expect(page).toHaveURL(new RegExp(`/app/page/${targetId}$`));
      await expect(page.getByLabel("Page title")).toHaveValue(targetTitle);
    } finally {
      for (const id of [sourceId, targetId]) {
        await page.request.delete(`/api/pages/${id}/permanent`, {
          headers: { "x-csrf-token": session.csrfToken },
        });
      }
    }
  });
});
