import { createHash } from "node:crypto";
import { expect, test } from "@playwright/test";
import { apiPost, openDemoApp } from "./helpers";

test.describe("Notion parity - multipart uploads", () => {
  test("uploads files above 20 MiB in parts with progress for media blocks and comment attachments", async ({
    page,
  }) => {
    test.setTimeout(180_000);
    const session = await openDemoApp(page);
    const ws = (await (await page.request.get("/api/workspaces")).json()) as {
      workspaces: Array<{ id: string }>;
    };
    const workspaceId = ws.workspaces[0]!.id;
    const created = await apiPost<{ page: { id: string } }>(
      page.request,
      `/api/workspaces/${workspaceId}/pages`,
      { title: "Large Upload E2E", text: "Multipart uploads" },
      session.csrfToken,
    );
    const pageId = created.page.id;
    const fileBlock = await apiPost<{ block: { id: string } }>(
      page.request,
      `/api/pages/${pageId}/blocks`,
      { type: "file", content: {}, richText: [] },
      session.csrfToken,
    );
    const data = Buffer.alloc(20 * 1024 * 1024 + 1, 0x6b);
    data[data.length - 1] = 0x37;
    const expectedSha = createHash("sha256").update(data).digest("hex");
    const uploadedFileIds: string[] = [];

    await page.route("**/api/uploads/**/parts/*", async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 300));
      await route.continue();
    });

    try {
      await page.goto(`/app/page/${pageId}`);
      const fileRow = page.locator(`.block-row[data-block-id="${fileBlock.block.id}"]`);
      await expect(fileRow).toBeVisible();
      await fileRow.getByLabel("Upload file", { exact: true }).setInputFiles({
        name: "large-sample.bin",
        mimeType: "application/octet-stream",
        buffer: data,
      });

      const mediaProgress = page.getByRole("progressbar", {
        name: "Uploading large-sample.bin upload progress",
      });
      await expect(mediaProgress).toBeVisible();
      await expect
        .poll(async () => (await mediaProgress.getAttribute("aria-valuetext")) ?? "", { timeout: 20000 })
        .toContain("part");
      await expect(page.getByText("File uploaded.")).toBeVisible({ timeout: 60000 });
      await expect(mediaProgress).toBeHidden({ timeout: 10000 });
      await expect(fileRow.getByRole("link", { name: /large-sample\.bin/ })).toBeVisible();

      const detail = (await (await page.request.get(`/api/pages/${pageId}`)).json()) as {
        blocks: Array<{ id: string; type: string; content: Record<string, unknown> }>;
      };
      const savedBlock = detail.blocks.find((block) => block.id === fileBlock.block.id);
      const mediaFileId = String(savedBlock?.content.fileId ?? "");
      expect(mediaFileId).toBeTruthy();
      uploadedFileIds.push(mediaFileId);
      const mediaMeta = (await (await page.request.get(`/api/files/${mediaFileId}`)).json()) as {
        file: { name: string; sizeBytes: number; sha256: string; downloadUrl: string; status: string };
      };
      expect(mediaMeta.file).toMatchObject({
        name: "large-sample.bin",
        sizeBytes: data.length,
        sha256: expectedSha,
        status: "uploaded",
      });
      const mediaDownload = await page.request.get(mediaMeta.file.downloadUrl);
      expect(mediaDownload.status()).toBe(200);
      expect(Buffer.from(await mediaDownload.body()).equals(data)).toBe(true);

      // Large attachment through the comment composer with the same multipart progress.
      await page.getByRole("button", { name: "Comments", exact: true }).click();
      const comments = page.getByRole("dialog", { name: "Comments" });
      await expect(comments).toBeVisible();
      await comments.getByLabel("New comment").fill("Large attachment note");
      await comments.getByLabel("Attach files", { exact: true }).setInputFiles({
        name: "large-notes.bin",
        mimeType: "application/octet-stream",
        buffer: data,
      });
      const attachmentProgress = page.getByRole("progressbar", {
        name: "Uploading large-notes.bin upload progress",
      });
      await expect(attachmentProgress).toBeVisible();
      await expect
        .poll(async () => (await attachmentProgress.getAttribute("aria-valuetext")) ?? "", { timeout: 20000 })
        .toContain("part");
      await expect(page.getByText("File attached.")).toBeVisible({ timeout: 60000 });
      await expect(attachmentProgress).toBeHidden({ timeout: 10000 });
      await expect(comments.locator(".comment-attachment-chip", { hasText: "large-notes.bin" })).toBeVisible();
      await comments.getByRole("button", { name: "Comment", exact: true }).click();
      await expect(comments.locator(".comment-thread").first()).toContainText("Large attachment note");
      const commentList = (await (
        await page.request.get(`/api/pages/${pageId}/comments?includeResolved=true`)
      ).json()) as {
        comments: Array<{
          id: string;
          content: string;
          attachments?: Array<{ fileId: string; name: string; sizeBytes: number; downloadUrl: string }>;
        }>;
      };
      const comment = commentList.comments.find((item) => item.content === "Large attachment note");
      const attachment = comment?.attachments?.[0];
      expect(attachment).toMatchObject({
        name: "large-notes.bin",
        sizeBytes: data.length,
      });
      expect(attachment?.downloadUrl).toContain("/content?expires=");
      uploadedFileIds.push(attachment!.fileId);
      const attachmentDownload = await page.request.get(attachment!.downloadUrl);
      expect(attachmentDownload.status()).toBe(200);
      expect(Buffer.from(await attachmentDownload.body()).equals(data)).toBe(true);
      await expect(comments.getByRole("link", { name: /large-notes\.bin/ })).toBeVisible();
    } finally {
      for (const fileId of uploadedFileIds) {
        await page.request.delete(`/api/files/${fileId}`, {
          headers: { "x-csrf-token": session.csrfToken },
        });
      }
      await page.request.delete(`/api/pages/${pageId}/permanent`, {
        headers: { "x-csrf-token": session.csrfToken },
      });
    }
  });
});
