import { expect, test } from "@playwright/test";
import { apiPost, openDemoApp } from "./helpers";

test.describe("Notion parity - comment attachments", () => {
  test("attaches files to comments and replies, renders signed links and persists them", async ({ page }) => {
    const session = await openDemoApp(page);
    const ws = (await (await page.request.get("/api/workspaces")).json()) as {
      workspaces: Array<{ id: string }>;
    };
    const workspaceId = ws.workspaces[0]!.id;
    const created = await apiPost<{ page: { id: string } }>(
      page.request,
      `/api/workspaces/${workspaceId}/pages`,
      { title: "Comment Attachments E2E" },
      session.csrfToken,
    );
    const pageId = created.page.id;
    await apiPost(
      page.request,
      `/api/pages/${pageId}/blocks`,
      { type: "paragraph", richText: [{ text: "Attachment discussion block" }] },
      session.csrfToken,
    );
    try {
      await page.goto(`/app/page/${pageId}`);
      await page.getByRole("button", { name: "Comments" }).click();
      const comments = page.getByRole("dialog", { name: "Comments" });
      await expect(comments).toBeVisible();

      await comments.getByLabel("New comment").fill("See the attached notes");
      await comments.getByLabel("Attach files", { exact: true }).setInputFiles({
        name: "notes.txt",
        mimeType: "text/plain",
        buffer: Buffer.from("Attachment notes body"),
      });
      await expect(page.getByText("File attached.").last()).toBeVisible();
      await expect(comments.locator(".comment-attachment-chip", { hasText: "notes.txt" })).toBeVisible();
      await comments.getByRole("button", { name: "Comment", exact: true }).click();
      const commentThread = comments.locator(".comment-thread").first();
      await expect(commentThread).toContainText("See the attached notes");
      const attachmentLink = commentThread.getByRole("link", { name: /notes\.txt/ });
      await expect(attachmentLink).toBeVisible();
      const href = (await attachmentLink.getAttribute("href")) ?? "";
      expect(href).toContain("/api/files/");
      expect(href).toContain("/content?expires=");
      const download = await page.request.get(href);
      expect(download.status()).toBe(200);
      expect(await download.text()).toBe("Attachment notes body");

      // Reply with a second attachment.
      await commentThread.getByRole("button", { name: "Reply", exact: true }).click();
      await comments.getByLabel(/Reply to /).fill("Reply with a file");
      await comments.getByLabel("Attach files to reply").setInputFiles({
        name: "reply.txt",
        mimeType: "text/plain",
        buffer: Buffer.from("Reply attachment body"),
      });
      await expect(page.getByText("File attached.").last()).toBeVisible();
      await expect(comments.locator(".comment-attachment-chip", { hasText: "reply.txt" })).toBeVisible();
      await comments.getByRole("button", { name: "Send reply" }).click();
      const reply = comments.locator(".comment-replies").first();
      await expect(reply).toContainText("Reply with a file");
      const replyLink = reply.getByRole("link", { name: /reply\.txt/ });
      await expect(replyLink).toBeVisible();
      const replyDownload = await page.request.get((await replyLink.getAttribute("href")) ?? "");
      expect(replyDownload.status()).toBe(200);
      expect(await replyDownload.text()).toBe("Reply attachment body");

      // Persisted for later viewers.
      await page.reload();
      await page.getByRole("button", { name: "Comments" }).click();
      const reopened = page.getByRole("dialog", { name: "Comments" });
      await expect(reopened.getByRole("link", { name: /notes\.txt/ })).toBeVisible();
      await expect(reopened.getByRole("link", { name: /reply\.txt/ })).toBeVisible();
    } finally {
      const list = await page.request.get(`/api/pages/${pageId}/comments?includeResolved=true`);
      if (list.ok()) {
        const body = (await list.json()) as {
          comments: Array<{ attachments?: Array<{ fileId: string }> }>;
        };
        for (const comment of body.comments) {
          for (const attachment of comment.attachments ?? []) {
            await page.request.delete(`/api/files/${attachment.fileId}`, {
              headers: { "x-csrf-token": session.csrfToken },
            });
          }
        }
      }
      await page.request.delete(`/api/pages/${pageId}/permanent`, {
        headers: { "x-csrf-token": session.csrfToken },
      });
    }
  });
});
