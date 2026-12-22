import { expect, test } from "@playwright/test";
import { apiPost, chooseSelectMenu, openDemoApp } from "./helpers";

test.describe("Notion parity - rich code, equation, link and media blocks", () => {
  test("edits code, equations, bookmarks, embeds and media with friendly controls and public parity", async ({
    page,
    context,
  }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    const session = await openDemoApp(page);
    const ws = (await (await page.request.get("/api/workspaces")).json()) as {
      workspaces: Array<{ id: string }>;
    };
    const workspaceId = ws.workspaces[0]!.id;
    const created = await apiPost<{ page: { id: string } }>(
      page.request,
      `/api/workspaces/${workspaceId}/pages`,
      { title: "Rich Blocks E2E" },
      session.csrfToken,
    );
    const pageId = created.page.id;
    const addBlock = async (payload: Record<string, unknown>) => {
      const result = await apiPost<{ block: { id: string } }>(
        page.request,
        `/api/pages/${pageId}/blocks`,
        payload,
        session.csrfToken,
      );
      return result.block.id;
    };
    const blockContent = async (blockId: string) => {
      const response = await page.request.get(`/api/pages/${pageId}`);
      const body = (await response.json()) as {
        blocks: Array<{ id: string; content: Record<string, unknown>; richText?: Array<{ text: string }> }>;
      };
      return body.blocks.find((block) => block.id === blockId);
    };
    try {
      const codeId = await addBlock({
        type: "code",
        richText: [{ text: "const answer = 42;" }],
        content: { language: "plain text" },
      });
      const equationId = await addBlock({ type: "equation", content: { expression: "E = mc^2" } });
      const bookmarkId = await addBlock({ type: "bookmark", content: {} });
      const embedId = await addBlock({
        type: "embed",
        content: { url: "https://example.com/embed-me", title: "External page" },
      });
      const youtubeVideoId = await addBlock({
        type: "video",
        content: { url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ", caption: "Launch video" },
      });
      const directVideoId = await addBlock({
        type: "video",
        content: { url: "https://example.com/clip.mp4" },
      });
      const audioId = await addBlock({
        type: "audio",
        content: { url: "https://example.com/sound.mp3" },
      });
      const fileId = await addBlock({
        type: "file",
        content: { url: "https://example.com/guide.pdf", caption: "Guide" },
      });
      const pdfId = await addBlock({
        type: "pdf",
        content: { url: "https://example.com/manual.pdf", caption: "Manual" },
      });

      await page.goto(`/app/page/${pageId}`);
      const codeRow = page.locator(`.block-row[data-block-id="${codeId}"]`);
      await expect(codeRow).toBeVisible();
      await expect(codeRow.locator(".block-code-input")).toHaveCount(0);
      await codeRow.locator(".code-editor-view").click();
      await chooseSelectMenu(page, codeRow, "Code language", "JavaScript");
      await expect
        .poll(async () => (await blockContent(codeId))?.content)
        .toMatchObject({ language: "javascript", code: "const answer = 42;" });
      const codeInput = codeRow.locator(".block-code-input");
      const replaceText = async (locator: typeof codeInput, text: string) => {
        await locator.click();
        await page.keyboard.press("Control+A");
        await page.keyboard.type(text);
      };
      await replaceText(codeInput, "const answer = 43;");
      await page.getByLabel("Page title").click();
      await expect(codeRow.locator(".block-code-input")).toHaveCount(0);
      await expect
        .poll(async () => (await blockContent(codeId))?.content)
        .toMatchObject({ language: "javascript", code: "const answer = 43;" });
      await codeRow.locator(".code-editor-view").hover();
      await codeRow.getByRole("button", { name: "Copy code", exact: true }).click();
      await expect(codeRow.getByRole("button", { name: "Copy code", exact: true })).toContainText("Copied");

      const equationRow = page.locator(`.block-row[data-block-id="${equationId}"]`);
      await expect(equationRow.locator(".equation-preview .katex").first()).toBeVisible();
      await expect(equationRow.locator(".equation-input")).toHaveCount(0);
      await equationRow.locator(".block-equation-card").click();
      const equationInput = equationRow.locator(".equation-input");
      await replaceText(equationInput, "\\frac{1}{2}");
      await expect(equationRow.locator(".equation-preview annotation").first()).toHaveText("\\frac{1}{2}");
      await page.getByLabel("Page title").click();
      await expect(equationRow.locator(".equation-input")).toHaveCount(0);
      await expect.poll(async () => (await blockContent(equationId))?.content.expression).toBe("\\frac{1}{2}");
      await expect.poll(async () => (await blockContent(equationId))?.richText?.[0]?.text).toBe("\\frac{1}{2}");
      await expect(equationRow.locator(".equation-preview .katex").first()).toBeVisible();
      await equationRow.locator(".block-equation-card").click();
      await replaceText(equationInput, "\\frac{");
      await expect(equationRow.locator(".equation-error")).toContainText("Invalid LaTeX");
      await replaceText(equationInput, "x^2 + y^2 = z^2");
      await expect(equationRow.locator(".equation-error")).toHaveCount(0);
      await expect(equationRow.locator(".equation-preview .katex").first()).toBeVisible();
      await expect(equationRow.locator(".equation-preview annotation").first()).toHaveText("x^2 + y^2 = z^2");
      await page.getByLabel("Page title").click();
      await expect(equationRow.locator(".equation-input")).toHaveCount(0);
      await expect.poll(async () => (await blockContent(equationId))?.content.expression).toBe("x^2 + y^2 = z^2");

      const bookmarkRow = page.locator(`.block-row[data-block-id="${bookmarkId}"]`);
      await bookmarkRow.getByLabel("Bookmark URL", { exact: true }).fill("https://example.com/reference");
      await bookmarkRow.getByLabel("Link title", { exact: true }).fill("Reference guide");
      await bookmarkRow.getByRole("button", { name: "Add link", exact: true }).click();
      await expect(bookmarkRow.locator(".link-card")).toContainText("Reference guide");
      await expect(bookmarkRow.locator(".link-card")).toContainText("example.com");
      await bookmarkRow.locator(".link-card").hover();
      await bookmarkRow.getByRole("button", { name: "Edit bookmark", exact: true }).click();
      let dialog = page.getByRole("dialog", { name: "Edit bookmark" });
      await expect(dialog).toBeVisible();
      await dialog.getByLabel("Link URL", { exact: true }).fill("javascript:alert(1)");
      await dialog.getByRole("button", { name: "Save link", exact: true }).click();
      await expect(dialog.getByRole("alert")).toContainText("Enter a valid http:// or https:// link.");
      await dialog.getByLabel("Link URL", { exact: true }).fill("https://example.com/reference");
      await dialog.getByLabel("Title", { exact: true }).fill("Reference guide v2");
      await dialog.getByLabel("Description", { exact: true }).fill("Helpful reading");
      await dialog.getByRole("button", { name: "Save link", exact: true }).click();
      await expect(dialog).toBeHidden();
      await expect(bookmarkRow.locator(".link-card")).toContainText("Reference guide v2");
      await expect(bookmarkRow.locator(".link-card")).toContainText("Helpful reading");
      await expect
        .poll(async () => (await blockContent(bookmarkId))?.content)
        .toMatchObject({
          url: "https://example.com/reference",
          title: "Reference guide v2",
          description: "Helpful reading",
        });

      const embedRow = page.locator(`.block-row[data-block-id="${embedId}"]`);
      await expect(embedRow.locator(".link-card")).toContainText("Inline preview is not available for this site.");
      await embedRow.locator(".link-card").hover();
      await embedRow.getByRole("button", { name: "Edit embed", exact: true }).click();
      dialog = page.getByRole("dialog", { name: "Edit embed" });
      await dialog.getByLabel("Link URL", { exact: true }).fill("https://www.youtube.com/watch?v=dQw4w9WgXcQ");
      await dialog.getByLabel("Title", { exact: true }).fill("Launch video");
      await dialog.getByRole("button", { name: "Save link", exact: true }).click();
      await expect(dialog).toBeHidden();
      await expect(embedRow.locator(".link-embed-shell iframe")).toHaveAttribute(
        "src",
        "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ",
      );
      await expect
        .poll(async () => (await blockContent(embedId))?.content.url)
        .toBe("https://www.youtube.com/watch?v=dQw4w9WgXcQ");

      const youtubeVideoRow = page.locator(`.block-row[data-block-id="${youtubeVideoId}"]`);
      await expect(youtubeVideoRow.locator(".media-embed-frame iframe")).toHaveAttribute(
        "src",
        "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ",
      );
      const directVideoRow = page.locator(`.block-row[data-block-id="${directVideoId}"]`);
      await expect(directVideoRow.locator("video")).toBeVisible();
      await directVideoRow.locator(".block-media-clean-wrap").click();
      const videoCaption = directVideoRow.getByLabel("Video caption", { exact: true });
      await expect(videoCaption).toBeVisible();
      await videoCaption.fill("Product demo");
      await videoCaption.press("Enter");
      await expect.poll(async () => (await blockContent(directVideoId))?.content.caption).toBe("Product demo");

      const audioRow = page.locator(`.block-row[data-block-id="${audioId}"]`);
      await expect(audioRow.locator("audio")).toBeVisible();
      await audioRow.locator(".block-media-clean-wrap").click();
      const audioCaption = audioRow.getByLabel("Audio caption", { exact: true });
      await expect(audioCaption).toBeVisible();
      await audioCaption.fill("Podcast episode");
      await audioCaption.press("Enter");
      await expect.poll(async () => (await blockContent(audioId))?.content.caption).toBe("Podcast episode");

      const fileRow = page.locator(`.block-row[data-block-id="${fileId}"]`);
      await expect(fileRow.locator(".media-file-card")).toContainText("Guide");
      await fileRow.locator(".block-media-clean-wrap").click();
      const fileCaption = fileRow.getByLabel("File caption", { exact: true });
      await expect(fileCaption).toBeVisible();
      await fileCaption.fill("Guide v2");
      await fileCaption.press("Enter");
      await expect.poll(async () => (await blockContent(fileId))?.content.caption).toBe("Guide v2");
      await expect(fileRow.locator(".media-file-card")).toContainText("Guide v2");

      const pdfRow = page.locator(`.block-row[data-block-id="${pdfId}"]`);
      await expect(pdfRow.locator(".media-file-card")).toContainText("Manual");
      await pdfRow.getByRole("button", { name: "Preview PDF", exact: true }).click();
      await expect(pdfRow.locator('iframe[title="PDF preview: Manual"]')).toBeVisible();
      await pdfRow.getByRole("button", { name: "Hide PDF preview", exact: true }).click();
      await expect(pdfRow.locator('iframe[title="PDF preview: Manual"]')).toHaveCount(0);

      const accessResponse = await page.request.put(`/api/pages/${pageId}/access`, {
        headers: { "x-csrf-token": session.csrfToken },
        data: { generalAccess: "public", publicLevel: "view" },
      });
      expect(accessResponse.ok(), await accessResponse.text()).toBeTruthy();
      const accessBody = (await accessResponse.json()) as { generalAccess: { slug?: string } };
      const publicPage = await context.newPage();
      await publicPage.goto(`/p/${accessBody.generalAccess.slug}`, { waitUntil: "domcontentloaded" });
      const publicCode = publicPage.locator(".rich-code-block");
      await expect(publicCode).toContainText("JavaScript");
      await expect(publicCode).toContainText("const answer = 43;");
      await expect(publicPage.locator(".public-equation .katex").first()).toBeVisible();
      const publicBookmark = publicPage.locator(".link-card", { hasText: "Reference guide v2" });
      await expect(publicBookmark).toContainText("Helpful reading");
      await expect(publicBookmark).toContainText("example.com");
      await expect(publicPage.locator('iframe[src="https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ"]')).toHaveCount(
        2,
      );
      await expect(publicPage.locator("video.public-media-player")).toBeVisible();
      await expect(publicPage.locator("audio.public-media-player")).toBeVisible();
      await expect(publicPage.locator(".media-file-card").first()).toContainText("Guide v2");
      await publicPage.getByRole("button", { name: "Preview PDF", exact: true }).click();
      await expect(publicPage.locator('iframe[title="PDF preview: Manual"]')).toBeVisible();
      await publicPage.close();
    } finally {
      await page.request.delete(`/api/pages/${pageId}/permanent`, {
        headers: { "x-csrf-token": session.csrfToken },
      });
    }
  });
});
