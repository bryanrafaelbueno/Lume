import { expect, test } from "@playwright/test";
import { apiPost, openDemoApp } from "./helpers";

test.describe("Notion parity - rich text highlights and callout styling", () => {
  test("applies background highlights, customizes callouts and persists publicly", async ({ page, context }) => {
    const session = await openDemoApp(page);
    const ws = (await (await page.request.get("/api/workspaces")).json()) as {
      workspaces: Array<{ id: string }>;
    };
    const workspaceId = ws.workspaces[0]!.id;
    const created = await apiPost<{ page: { id: string } }>(
      page.request,
      `/api/workspaces/${workspaceId}/pages`,
      { title: "Highlight and Callout E2E" },
      session.csrfToken,
    );
    const pageId = created.page.id;
    const paragraph = await apiPost<{ block: { id: string } }>(
      page.request,
      `/api/pages/${pageId}/blocks`,
      { type: "paragraph", richText: [{ text: "Hello highlighted world" }] },
      session.csrfToken,
    );
    const callout = await apiPost<{ block: { id: string } }>(
      page.request,
      `/api/pages/${pageId}/blocks`,
      {
        type: "callout",
        content: { color: "blue", icon: "star" },
        richText: [{ text: "Styled callout message" }],
      },
      session.csrfToken,
    );
    const paragraphId = paragraph.block.id;
    const calloutId = callout.block.id;
    try {
      await page.goto(`/app/page/${pageId}`);
      const paragraphEditable = page.locator(`.block-row[data-block-id="${paragraphId}"] .block-editable`);
      await expect(paragraphEditable).toContainText("Hello highlighted world");
      await paragraphEditable.evaluate((element, target) => {
        const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
        let node = walker.nextNode();
        while (node) {
          const index = (node.textContent ?? "").indexOf(target);
          if (index >= 0) {
            const range = document.createRange();
            range.setStart(node, index);
            range.setEnd(node, index + target.length);
            const selection = window.getSelection();
            selection?.removeAllRanges();
            selection?.addRange(range);
            document.dispatchEvent(new Event("selectionchange"));
            return;
          }
          node = walker.nextNode();
        }
      }, "highlighted");
      const toolbar = page.getByRole("toolbar", { name: "Selection menu" });
      await expect(toolbar).toBeVisible();
      await toolbar.getByRole("button", { name: "Background color", exact: true }).click();
      const backgroundGroup = toolbar.getByRole("group", { name: "Background colors" });
      await expect(backgroundGroup).toBeVisible();
      await expect(backgroundGroup.getByRole("button", { name: "Background color yellow" })).toBeVisible();
      await backgroundGroup.getByRole("button", { name: "Background color yellow" }).click();
      const highlighted = paragraphEditable.locator('[data-bg="yellow"]');
      await expect(highlighted).toHaveText("highlighted");
      const background = await highlighted.evaluate((element) => getComputedStyle(element).backgroundColor);
      expect(background).not.toBe("rgba(0, 0, 0, 0)");

      await toolbar.getByRole("button", { name: "Text color", exact: true }).click();
      await toolbar.getByRole("button", { name: "Text color blue" }).click();
      const coloredHighlight = paragraphEditable.locator('[data-color="blue"] [data-bg="yellow"]');
      await expect(coloredHighlight).toHaveText("highlighted");
      await expect
        .poll(async () => {
          const body = (await (await page.request.get(`/api/pages/${pageId}`)).json()) as {
            blocks?: Array<{ id: string; richText?: Array<{ text: string; annotations?: Record<string, unknown> }> }>;
          };
          return body.blocks
            ?.find((block) => block.id === paragraphId)
            ?.richText?.find((span) => span.text.includes("highlighted"))?.annotations;
        })
        .toMatchObject({ color: "blue", backgroundColor: "yellow" });

      await page.reload();
      await expect(page.locator(`.block-row[data-block-id="${paragraphId}"] [data-bg="yellow"]`)).toHaveText(
        "highlighted",
      );

      const calloutElement = page.locator(`.block-row[data-block-id="${calloutId}"] .block-callout`);
      await expect(calloutElement).toHaveAttribute("data-color", "blue");
      await expect(calloutElement).toHaveAttribute("data-icon", "star");
      const initialCalloutBackground = await calloutElement.evaluate(
        (element) => getComputedStyle(element).backgroundColor,
      );
      expect(initialCalloutBackground).not.toBe("rgba(0, 0, 0, 0)");

      await page.locator(`.block-row[data-block-id="${calloutId}"] .block-drag-handle`).click();
      const menu = page.locator(".block-options-menu");
      await expect(menu).toBeVisible();
      await expect(menu.getByRole("button", { name: "Callout color blue" })).toHaveAttribute("aria-pressed", "true");
      await expect(menu.getByRole("button", { name: "Callout icon star" })).toHaveAttribute("aria-pressed", "true");
      await menu.getByRole("button", { name: "Callout color purple" }).click();
      await expect(calloutElement).toHaveAttribute("data-color", "purple");
      await menu.getByRole("button", { name: "Callout icon rocket" }).click();
      await expect(calloutElement).toHaveAttribute("data-icon", "rocket");
      await expect
        .poll(async () => {
          const body = (await (await page.request.get(`/api/pages/${pageId}`)).json()) as {
            blocks?: Array<{ id: string; content?: Record<string, unknown> }>;
          };
          return body.blocks?.find((block) => block.id === calloutId)?.content;
        })
        .toMatchObject({ color: "purple", icon: "rocket" });

      await page.reload();
      const persistedCallout = page.locator(`.block-row[data-block-id="${calloutId}"] .block-callout`);
      await expect(persistedCallout).toHaveAttribute("data-color", "purple");
      await expect(persistedCallout).toHaveAttribute("data-icon", "rocket");
      await expect(persistedCallout.locator("svg").first()).toBeVisible();
      const purpleBackground = await persistedCallout.evaluate((element) => getComputedStyle(element).backgroundColor);
      expect(purpleBackground).not.toBe(initialCalloutBackground);

      const accessResponse = await page.request.put(`/api/pages/${pageId}/access`, {
        headers: { "x-csrf-token": session.csrfToken },
        data: { generalAccess: "public", publicLevel: "view" },
      });
      expect(accessResponse.ok(), await accessResponse.text()).toBeTruthy();
      const accessBody = (await accessResponse.json()) as { generalAccess: { slug?: string } };
      const publicPage = await context.newPage();
      await publicPage.goto(`/p/${accessBody.generalAccess.slug}`);
      const publicHighlight = publicPage.locator('[data-bg="yellow"]');
      await expect(publicHighlight).toHaveText("highlighted");
      const publicHighlightBackground = await publicHighlight.evaluate(
        (element) => getComputedStyle(element).backgroundColor,
      );
      expect(publicHighlightBackground).not.toBe("rgba(0, 0, 0, 0)");
      const publicCallout = publicPage.locator('.block-callout[data-color="purple"][data-icon="rocket"]');
      await expect(publicCallout).toBeVisible();
      const publicCalloutBackground = await publicCallout.evaluate(
        (element) => getComputedStyle(element).backgroundColor,
      );
      expect(publicCalloutBackground).not.toBe("rgba(0, 0, 0, 0)");
      await publicPage.close();
    } finally {
      await page.request.delete(`/api/pages/${pageId}/permanent`, {
        headers: { "x-csrf-token": session.csrfToken },
      });
    }
  });
});
