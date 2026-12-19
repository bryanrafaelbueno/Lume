import { expect, test } from "@playwright/test";
import { apiPost, registerViaApi, uniqueEmail } from "./helpers";

test.describe("Notion parity - workspace custom emojis", () => {
  test("adds, renames, uses in the page icon picker and deletes a custom emoji", async ({ browser }) => {
    test.setTimeout(120_000);
    const context = await browser.newContext();
    const page = await context.newPage();
    const stamp = Date.now();
    const owner = await registerViaApi(page.request, uniqueEmail("emoji-owner"), "Emoji Owner");
    const workspace = await apiPost<{ workspace: { id: string } }>(
      page.request,
      "/api/workspaces",
      { name: `Emoji Workspace ${stamp}` },
      owner.csrfToken,
    );
    const workspaceId = workspace.workspace.id;
    const createdPage = await apiPost<{ page: { id: string } }>(
      page.request,
      `/api/workspaces/${workspaceId}/pages`,
      { title: "Emoji Icon Page", text: "Pick a custom emoji icon." },
      owner.csrfToken,
    );
    const pageId = createdPage.page.id;
    let brandSvgRequests = 0;
    page.on("request", (request) => {
      if (request.url().includes("/api/icons/svg")) brandSvgRequests += 1;
    });
    try {
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" fill="#7aa2ff"/><circle cx="9" cy="10" r="1.2" fill="#ffffff"/><circle cx="15" cy="10" r="1.2" fill="#ffffff"/></svg>`;
      const upload = await page.request.post(`/api/workspaces/${workspaceId}/files`, {
        headers: { "x-csrf-token": owner.csrfToken },
        multipart: {
          file: { name: "party-parrot.svg", mimeType: "image/svg+xml", buffer: Buffer.from(svg) },
        },
      });
      expect(upload.ok(), await upload.text()).toBeTruthy();

      await page.goto("/app/settings?tab=emojis");
      await expect(page.getByRole("heading", { name: "Emoji", exact: true })).toBeVisible();
      await expect(page.getByRole("heading", { name: "No custom emojis yet" })).toBeVisible();
      const fileChooserPromise = page.waitForEvent("filechooser");
      await page.getByRole("button", { name: "Add emoji", exact: true }).click();
      const fileChooser = await fileChooserPromise;
      await fileChooser.setFiles({
        name: "party-parrot.svg",
        mimeType: "image/svg+xml",
        buffer: Buffer.from(svg),
      });
      const newDialog = page.getByRole("dialog", { name: "New emoji" });
      await expect(newDialog).toBeVisible();
      await expect(newDialog.getByLabel("Name")).toHaveValue("party-parrot");
      await newDialog.getByLabel("Name").press("Enter");
      await expect(page.getByText("Emoji created.")).toBeVisible();
      const card = page.getByRole("article", { name: "Emoji party-parrot" });
      await expect(card).toBeVisible();
      await expect(card).toContainText(":party-parrot:");
      await expect(card).toContainText("Added by you");
      await expect(card.locator("img")).toBeVisible();
      await expect
        .poll(async () => await card.locator("img").evaluate((element: HTMLImageElement) => element.naturalWidth))
        .toBeGreaterThan(0);

      await card.getByRole("button", { name: "Rename party-parrot" }).click();
      const renameDialog = page.getByRole("dialog", { name: "Rename emoji" });
      await expect(renameDialog).toBeVisible();
      await renameDialog.getByLabel("Name").fill("party-bird");
      await renameDialog.getByRole("button", { name: "Save changes" }).click();
      await expect(page.getByText("Emoji updated.")).toBeVisible();
      const renamedCard = page.getByRole("article", { name: "Emoji party-bird" });
      await expect(renamedCard).toContainText(":party-bird:");

      await page.goto(`/app/page/${pageId}`);
      await page.getByRole("button", { name: "Change page icon" }).click();
      const iconDialog = page.getByRole("dialog", { name: "Choose an icon" });
      await expect(iconDialog).toBeVisible();
      await expect(iconDialog.getByRole("button", { name: /^Lume/ })).toHaveAttribute("aria-pressed", "true");
      await expect.poll(() => brandSvgRequests).toBe(0);
      await iconDialog.getByRole("button", { name: /^Emojis/ }).click();
      await iconDialog.getByLabel("Search icons").fill("party-bird");
      await expect(iconDialog.getByRole("button", { name: "Select workspace emoji party-bird" })).toBeVisible();
      await iconDialog.getByLabel("Search icons").fill("");
      await iconDialog.getByRole("button", { name: /^Workspace/ }).click();
      await iconDialog.getByRole("button", { name: "Select workspace emoji party-bird" }).click();
      await iconDialog.getByRole("button", { name: "Use icon" }).click();
      await expect(iconDialog).toBeHidden();
      await expect(page.locator(".page-icon-btn img")).toBeVisible();
      await expect(page.locator(".page-icon-btn img")).toHaveAttribute("src", /\/api\/icons\/file\/fil_/);
      await page.reload();
      await expect(page.getByLabel("Page title")).toHaveValue("Emoji Icon Page");
      await expect(page.locator(".page-icon-btn img")).toBeVisible();

      await page.goto("/app/settings?tab=emojis");
      const deleteCard = page.getByRole("article", { name: "Emoji party-bird" });
      await expect(deleteCard).toBeVisible();
      await deleteCard.getByRole("button", { name: "Delete party-bird" }).click();
      const deleteDialog = page.getByRole("dialog", { name: "Delete emoji" });
      await expect(deleteDialog).toBeVisible();
      await deleteDialog.getByRole("button", { name: "Delete emoji" }).click();
      await expect(page.getByText("Emoji deleted.")).toBeVisible();
      await expect(page.getByRole("heading", { name: "No custom emojis yet" })).toBeVisible();
      await page.goto("/app/settings?tab=workspace");
      const restrictToggle = page.getByLabel("Limit custom emoji creation to workspace owners");
      await expect(restrictToggle).toBeVisible();
      await restrictToggle.check();
      await page.locator(".settings-save-bar").getByRole("button", { name: "Save settings" }).click();
      await expect(page.getByText("Workspace updated.")).toBeVisible();
      await expect
        .poll(async () => {
          const result = (await (await page.request.get("/api/workspaces")).json()) as {
            workspaces: Array<{ id: string; settings: { restrictCustomEmojiCreation?: boolean } }>;
          };
          return result.workspaces.find((item) => item.id === workspaceId)?.settings.restrictCustomEmojiCreation;
        })
        .toBe(true);
    } finally {
      await page.request
        .delete(`/api/workspaces/${workspaceId}`, { headers: { "x-csrf-token": owner.csrfToken } })
        .catch(() => undefined);
      await context.close();
    }
  });
});
