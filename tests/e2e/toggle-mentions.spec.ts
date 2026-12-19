import { expect, test } from "@playwright/test";
import { apiPost, openDemoApp } from "./helpers";

type BlockNode = {
  id: string;
  type: string;
  richText?: Array<{ text: string; mention?: { type?: string; id?: string; date?: string } }>;
  children?: BlockNode[];
};

function textOf(block: BlockNode | undefined): string {
  return (block?.richText ?? []).map((span) => span.text).join("");
}

test.describe("Notion parity - collapsible toggles and inline date/person mentions", () => {
  test("creates toggle children with Enter, collapses them and renders them on public and collaborative pages", async ({
    page,
    browser,
  }) => {
    test.setTimeout(120_000);
    const session = await openDemoApp(page);
    const ws = (await (await page.request.get("/api/workspaces")).json()) as {
      workspaces: Array<{ id: string }>;
    };
    const workspaceId = ws.workspaces[0]!.id;
    const created = await apiPost<{ page: { id: string } }>(
      page.request,
      `/api/workspaces/${workspaceId}/pages`,
      { title: "Toggle Parity E2E" },
      session.csrfToken,
    );
    const pageId = created.page.id;
    const publicContext = await browser.newContext();
    const publicPage = await publicContext.newPage();
    const collabContext = await browser.newContext();
    const collabPage = await collabContext.newPage();
    const pageTree = async () => {
      const detail = (await (await page.request.get(`/api/pages/${pageId}`)).json()) as { blocks: BlockNode[] };
      return detail.blocks;
    };
    try {
      await page.goto(`/app/page/${pageId}`);
      await expect(page.getByLabel("Page title")).toHaveValue("Toggle Parity E2E");
      const first = page.locator(".block-editable").first();
      await first.click();
      await page.keyboard.type("/");
      await page.getByLabel("Filter commands").fill("Toggle");
      await page.getByLabel("Filter commands").press("Enter");
      const toggleRow = page.locator(".block-toggle-row");
      await expect(toggleRow).toBeVisible();
      const toggleText = toggleRow.locator(".block-editable").first();
      await expect(toggleText).toBeFocused();
      await page.keyboard.type("Release details");
      await page.keyboard.press("Enter");
      const editables = page.locator(".block-editable");
      await expect(editables).toHaveCount(2);
      const firstChild = editables.nth(1);
      await expect(firstChild).toBeFocused();
      await page.keyboard.type("First child");
      await page.keyboard.press("Enter");
      await expect(editables).toHaveCount(3);
      const secondChild = editables.nth(2);
      await expect(secondChild).toBeFocused();
      await page.keyboard.type("Second child");
      await page.getByRole("button", { name: "Collapse toggle" }).click();
      await expect
        .poll(async () => {
          const toggle = (await pageTree())[0];
          return {
            type: toggle?.type,
            title: textOf(toggle),
            children: toggle?.children?.map((child) => textOf(child)),
          };
        })
        .toEqual({ type: "toggle", title: "Release details", children: ["First child", "Second child"] });
      await expect(page.getByText("First child", { exact: true })).toHaveCount(0);
      await expect(page.getByText("Second child", { exact: true })).toHaveCount(0);
      await page.getByRole("button", { name: "Expand toggle" }).click();
      await expect(page.getByText("First child", { exact: true })).toBeVisible();
      await expect(page.getByText("Second child", { exact: true })).toBeVisible();

      await page.reload();
      await expect(page.locator(".block-toggle-row")).toContainText("Release details");
      await expect(page.getByText("First child", { exact: true })).toBeVisible();
      await expect(page.getByText("Second child", { exact: true })).toBeVisible();

      const viewAccess = await page.request.put(`/api/pages/${pageId}/access`, {
        headers: { "x-csrf-token": session.csrfToken },
        data: { generalAccess: "public", publicLevel: "view" },
      });
      expect(viewAccess.ok(), await viewAccess.text()).toBeTruthy();
      const slug = ((await viewAccess.json()) as { generalAccess: { slug: string } }).generalAccess.slug;
      await publicPage.goto(`/p/${slug}`);
      const publicToggle = publicPage.locator(".public-toggle-button");
      await expect(publicToggle).toContainText("Release details");
      await expect(publicPage.getByText("First child", { exact: true })).toHaveCount(0);
      await publicToggle.click();
      await expect(publicToggle).toHaveAttribute("aria-expanded", "true");
      await expect(publicPage.getByText("First child", { exact: true })).toBeVisible();
      await expect(publicPage.getByText("Second child", { exact: true })).toBeVisible();
      await publicToggle.click();
      await expect(publicPage.getByText("First child", { exact: true })).toHaveCount(0);

      const editAccess = await page.request.put(`/api/pages/${pageId}/access`, {
        headers: { "x-csrf-token": session.csrfToken },
        data: { generalAccess: "public", publicLevel: "edit" },
      });
      expect(editAccess.ok(), await editAccess.text()).toBeTruthy();
      await collabPage.goto(`/p/${slug}`);
      const collapseButton = collabPage.getByRole("button", { name: "Collapse toggle" });
      await expect(collapseButton).toBeVisible();
      await expect(collabPage.getByText("First child", { exact: true })).toBeVisible();
      await collapseButton.click();
      const expandButton = collabPage.getByRole("button", { name: "Expand toggle" });
      await expect(expandButton).toHaveAttribute("aria-expanded", "false");
      await expect(collabPage.getByText("First child", { exact: true })).toHaveCount(0);
      await expandButton.click();
      await expect(collabPage.getByText("Second child", { exact: true })).toBeVisible();
    } finally {
      await page.request.delete(`/api/pages/${pageId}/permanent`, {
        headers: { "x-csrf-token": session.csrfToken },
      });
      await publicContext.close();
      await collabContext.close();
    }
  });

  test("inserts dynamic date, custom date and person mentions and renders them publicly", async ({ page, browser }) => {
    test.setTimeout(120_000);
    const session = await openDemoApp(page);
    const ws = (await (await page.request.get("/api/workspaces")).json()) as {
      workspaces: Array<{ id: string }>;
    };
    const workspaceId = ws.workspaces[0]!.id;
    const created = await apiPost<{ page: { id: string } }>(
      page.request,
      `/api/workspaces/${workspaceId}/pages`,
      { title: "Mentions Parity E2E", text: "Plan for " },
      session.csrfToken,
    );
    const pageId = created.page.id;
    const publicContext = await browser.newContext();
    const publicPage = await publicContext.newPage();
    const targetDate = new Date();
    targetDate.setDate(targetDate.getDate() + 2);
    const iso = `${targetDate.getFullYear()}-${String(targetDate.getMonth() + 1).padStart(2, "0")}-${String(targetDate.getDate()).padStart(2, "0")}`;
    const formatted = targetDate.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
    const dayAria = targetDate.toLocaleDateString("en-US", {
      weekday: "long",
      month: "long",
      day: "numeric",
      year: "numeric",
    });
    try {
      await page.goto(`/app/page/${pageId}`);
      const editable = page.locator(".block-editable").first();
      await expect(editable).toContainText("Plan for");
      await editable.click();
      await page.keyboard.press("End");
      await page.keyboard.type("@Today");
      const mentionMenu = page.getByRole("listbox", { name: "Page mentions" });
      await expect(mentionMenu).toBeVisible();
      await mentionMenu.getByRole("option", { name: /^Today\b/ }).click();
      await expect(mentionMenu).toBeHidden();
      await expect(editable.locator(".inline-date-mention")).toHaveText("Today");

      await page.keyboard.type(" and ");
      await page.keyboard.type("@Tomorrow");
      await mentionMenu.getByRole("option", { name: /^Tomorrow\b/ }).click();
      await page.keyboard.type(" with ");
      await page.keyboard.type("@Lume User");
      await mentionMenu.getByRole("option", { name: /Lume User/ }).click();
      await expect(editable.locator(".inline-date-mention")).toHaveCount(2);
      await expect(editable.locator(".inline-date-mention").nth(1)).toHaveText("Tomorrow");
      await expect(editable.locator(".inline-user-mention")).toHaveText("@Lume User");

      await page.keyboard.type(" or ");
      await page.keyboard.type("@Pick");
      await mentionMenu.getByRole("option", { name: /Pick a date/ }).click();
      await page.getByRole("button", { name: "Mention date: Select date" }).click();
      const calendar = page.getByRole("dialog", { name: "Mention date calendar" });
      await expect(calendar).toBeVisible();
      await calendar.getByRole("button", { name: dayAria, exact: true }).click();
      await expect(mentionMenu).toBeHidden();
      await expect(editable.locator(".inline-date-mention")).toHaveCount(3);
      await expect(editable.locator(".inline-date-mention").nth(2)).toHaveText(formatted);
      await page.keyboard.type(".");
      await page.getByLabel("Page title").click();

      await expect
        .poll(async () => {
          const detail = (await (await page.request.get(`/api/pages/${pageId}`)).json()) as { blocks: BlockNode[] };
          const spans = detail.blocks[0]?.richText ?? [];
          return {
            dates: spans.filter((span) => span.mention?.type === "date").map((span) => span.mention?.date),
            people: spans.filter((span) => span.mention?.type === "user").map((span) => span.mention?.id),
          };
        })
        .toEqual({ dates: ["today", "tomorrow", iso], people: [session.userId] });

      await page.reload();
      const reloaded = page.locator(".block-editable").first();
      await expect(reloaded.locator(".inline-date-mention")).toHaveText(["Today", "Tomorrow", formatted]);
      await expect(reloaded.locator(".inline-user-mention")).toHaveText("@Lume User");

      const viewAccess = await page.request.put(`/api/pages/${pageId}/access`, {
        headers: { "x-csrf-token": session.csrfToken },
        data: { generalAccess: "public", publicLevel: "view" },
      });
      expect(viewAccess.ok(), await viewAccess.text()).toBeTruthy();
      const slug = ((await viewAccess.json()) as { generalAccess: { slug: string } }).generalAccess.slug;
      await publicPage.goto(`/p/${slug}`);
      await expect(publicPage.locator(".inline-date-mention")).toHaveText(["Today", "Tomorrow", formatted]);
      await expect(publicPage.locator(".inline-user-mention")).toHaveText("@Lume User");
      await expect(publicPage.locator(".inline-date-mention").first()).toHaveAttribute("title", /Today · /);
    } finally {
      await page.request.delete(`/api/pages/${pageId}/permanent`, {
        headers: { "x-csrf-token": session.csrfToken },
      });
      await publicContext.close();
    }
  });
});
