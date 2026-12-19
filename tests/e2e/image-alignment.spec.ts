import { expect, test } from "@playwright/test";
import { apiPost, openDemoApp } from "./helpers";

test.describe("Notion parity - image alignment", () => {
  test("aligns image blocks left, center and right and persists in editor and public page", async ({
    page,
    context,
  }) => {
    const session = await openDemoApp(page);
    const ws = (await (await page.request.get("/api/workspaces")).json()) as {
      workspaces: Array<{ id: string }>;
    };
    const workspaceId = ws.workspaces[0]!.id;
    const created = await apiPost<{ page: { id: string } }>(
      page.request,
      `/api/workspaces/${workspaceId}/pages`,
      { title: "Image Alignment E2E" },
      session.csrfToken,
    );
    const pageId = created.page.id;
    try {
      const imageUrl = "https://images.unsplash.com/photo-1441974231531-c6227db76b6e?auto=format&fit=crop&w=1200&q=80";
      const blockRes = await apiPost<{ block: { id: string } }>(
        page.request,
        `/api/pages/${pageId}/blocks`,
        {
          type: "image",
          content: { url: imageUrl, caption: "Alignment E2E", widthPercent: 50, align: "left" },
        },
        session.csrfToken,
      );
      const blockId = blockRes.block.id;
      await page.goto(`/app/page/${pageId}`);
      const frame = page.locator(".block-image-frame");
      await expect(frame).toBeVisible();
      const wrap = page.locator(".block-media-image-wrap");
      await expect(wrap).toHaveClass(/image-align-left/);
      await expect(page.getByRole("button", { name: "Align image left" })).toBeHidden();
      await frame.click();
      await expect(page.getByRole("button", { name: "Align image left" })).toBeVisible();
      await expect(page.getByRole("button", { name: "Align image left" })).toHaveAttribute("aria-pressed", "true");
      const leftBoxes = await wrap.evaluate((element) => {
        const frameElement = element.querySelector(".block-image-frame") as HTMLElement;
        const wrapRect = element.getBoundingClientRect();
        const frameRect = frameElement.getBoundingClientRect();
        return { gap: frameRect.left - wrapRect.left, alignItems: getComputedStyle(element).alignItems };
      });
      expect(leftBoxes.gap).toBeLessThan(2);

      await page.getByRole("button", { name: "Align image center" }).click();
      await expect(wrap).toHaveClass(/image-align-center/);
      await expect(page.getByRole("button", { name: "Align image center" })).toHaveAttribute("aria-pressed", "true");
      const centered = await wrap.evaluate((element) => {
        const frameElement = element.querySelector(".block-image-frame") as HTMLElement;
        const wrapRect = element.getBoundingClientRect();
        const frameRect = frameElement.getBoundingClientRect();
        const caption = element.querySelector(".block-image-caption-input") as HTMLElement;
        return {
          leftGap: frameRect.left - wrapRect.left,
          rightGap: wrapRect.right - frameRect.right,
          alignItems: getComputedStyle(element).alignItems,
          captionAlign: getComputedStyle(caption).textAlign,
        };
      });
      expect(centered.alignItems).toBe("center");
      expect(Math.abs(centered.leftGap - centered.rightGap)).toBeLessThan(2);
      expect(centered.captionAlign).toBe("center");
      await expect
        .poll(async () => {
          const body = (await (await page.request.get(`/api/pages/${pageId}`)).json()) as {
            blocks?: Array<{ id: string; content?: Record<string, unknown> }>;
          };
          return body.blocks?.find((item) => item.id === blockId)?.content?.align;
        })
        .toBe("center");

      await page.getByRole("button", { name: "Align image right" }).click();
      await expect(wrap).toHaveClass(/image-align-right/);
      const rightAligned = await wrap.evaluate((element) => {
        const frameElement = element.querySelector(".block-image-frame") as HTMLElement;
        const wrapRect = element.getBoundingClientRect();
        const frameRect = frameElement.getBoundingClientRect();
        const caption = element.querySelector(".block-image-caption-input") as HTMLElement;
        return {
          rightGap: wrapRect.right - frameRect.right,
          alignItems: getComputedStyle(element).alignItems,
          captionAlign: getComputedStyle(caption).textAlign,
        };
      });
      expect(rightAligned.rightGap).toBeLessThan(2);
      expect(rightAligned.captionAlign).toBe("right");
      await page.reload();
      await expect(page.locator(".block-media-image-wrap")).toHaveClass(/image-align-right/);
      await expect(page.getByRole("button", { name: "Align image right" })).toBeHidden();
      await page.locator(".block-image-frame").click();
      await expect(page.getByRole("button", { name: "Align image right" })).toHaveAttribute("aria-pressed", "true");

      await page.getByRole("button", { name: "Align image center" }).click();
      await expect(page.locator(".block-media-image-wrap")).toHaveClass(/image-align-center/);
      await expect
        .poll(async () => {
          const body = (await (await page.request.get(`/api/pages/${pageId}`)).json()) as {
            blocks?: Array<{ id: string; content?: Record<string, unknown> }>;
          };
          return body.blocks?.find((item) => item.id === blockId)?.content?.align;
        })
        .toBe("center");
      const accessResponse = await page.request.put(`/api/pages/${pageId}/access`, {
        headers: { "x-csrf-token": session.csrfToken },
        data: { generalAccess: "public", publicLevel: "view" },
      });
      expect(accessResponse.ok(), await accessResponse.text()).toBeTruthy();
      const accessBody = (await accessResponse.json()) as { generalAccess: { slug?: string } };
      const publicPage = await context.newPage();
      await publicPage.goto(`/p/${accessBody.generalAccess.slug}`);
      const figure = publicPage.locator(".public-image-figure");
      await expect(figure).toBeVisible();
      const publicState = await figure.evaluate((element) => {
        const parent = element.parentElement as HTMLElement;
        const rect = element.getBoundingClientRect();
        const parentRect = parent.getBoundingClientRect();
        const style = getComputedStyle(element);
        return {
          textAlign: style.textAlign,
          leftGap: rect.left - parentRect.left,
          rightGap: parentRect.right - rect.right,
          width: rect.width,
        };
      });
      expect(publicState.textAlign).toBe("center");
      expect(Math.abs(publicState.leftGap - publicState.rightGap)).toBeLessThan(3);
      expect(publicState.width).toBeLessThan(700);
      await publicPage.close();
    } finally {
      await page.request.delete(`/api/pages/${pageId}/permanent`, {
        headers: { "x-csrf-token": session.csrfToken },
      });
    }
  });
});
