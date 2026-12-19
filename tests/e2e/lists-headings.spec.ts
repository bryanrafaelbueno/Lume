import { expect, test } from "@playwright/test";
import { apiPost, openDemoApp } from "./helpers";

type TreeBlock = { id: string; type: string; richText?: Array<{ text: string }>; children?: TreeBlock[] };

function flatten(blocks: TreeBlock[]): TreeBlock[] {
  return blocks.flatMap((block) => [block, ...flatten(block.children ?? [])]);
}

test.describe("Notion parity - headings and bulleted/numbered lists", () => {
  test("supports heading 4, list shortcuts, Tab/Shift+Tab indentation, numbering resets and semantic public lists", async ({
    page,
    context,
  }) => {
    test.setTimeout(90_000);
    const session = await openDemoApp(page);
    const ws = (await (await page.request.get("/api/workspaces")).json()) as {
      workspaces: Array<{ id: string }>;
    };
    const workspaceId = ws.workspaces[0]!.id;
    const created = await apiPost<{ page: { id: string } }>(
      page.request,
      `/api/workspaces/${workspaceId}/pages`,
      { title: "Headings Lists E2E" },
      session.csrfToken,
    );
    const pageId = created.page.id;
    const pageBlocks = async () => {
      const response = await page.request.get(`/api/pages/${pageId}`);
      const body = (await response.json()) as { blocks: TreeBlock[] };
      return body.blocks;
    };
    const socialPage = await context.newPage();
    try {
      await page.goto(`/app/page/${pageId}`);
      const editables = page.locator(".block-editable");
      await expect(editables.first()).toBeVisible();
      await editables.first().click();
      await page.keyboard.type("#### Heading four");
      const headingFour = page.locator('[aria-label="Block heading_4"]');
      await expect(headingFour).toContainText("Heading four");
      await page.keyboard.press("Enter");
      await expect(editables).toHaveCount(2);
      await expect(editables.last()).toBeFocused();

      await page.keyboard.type("- Item um");
      await expect(page.locator('[aria-label="Block bulleted_list_item"]')).toHaveCount(1);
      await expect(page.locator(".block-bullet-dot").first()).toBeVisible();
      await page.keyboard.press("Enter");
      await expect(editables).toHaveCount(3);
      await expect(editables.last()).toBeFocused();
      await page.keyboard.type("Item dois");
      await expect(editables.last()).toContainText("Item dois");
      await page.keyboard.press("Tab");
      await expect
        .poll(async () => {
          const blocks = await pageBlocks();
          const itemOne = flatten(blocks).find((block) => block.richText?.[0]?.text === "Item um");
          return itemOne?.children?.map((child) => child.richText?.[0]?.text);
        })
        .toEqual(["Item dois"]);
      await expect(editables.last()).toBeFocused();
      const childMargin = await editables
        .last()
        .locator('xpath=ancestor::div[@role="listitem"][1]')
        .evaluate((element) => getComputedStyle(element).marginLeft);
      expect(childMargin).toBe("22px");
      await page.keyboard.press("Shift+Tab");
      await expect
        .poll(async () => {
          const blocks = await pageBlocks();
          const itemOne = flatten(blocks).find((block) => block.richText?.[0]?.text === "Item um");
          const itemTwo = blocks.find((block) => block.richText?.[0]?.text === "Item dois");
          return {
            children: itemOne?.children?.length ?? 0,
            itemTwoParent: itemTwo?.id ?? null,
            rootCount: blocks.length,
          };
        })
        .toMatchObject({ children: 0, rootCount: 3 });
      await expect
        .poll(async () =>
          editables
            .last()
            .locator('xpath=ancestor::div[@role="listitem"][1]')
            .evaluate((element) => getComputedStyle(element).marginLeft),
        )
        .toBe("0px");
      await expect(editables.last()).toBeFocused();

      await page.keyboard.press("Enter");
      await expect(editables).toHaveCount(4);
      await expect(editables.last()).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(editables.last()).toHaveAttribute("aria-label", "Block paragraph");
      await page.keyboard.type("1. Primeiro");
      await expect(page.locator('[aria-label="Block numbered_list_item"]')).toHaveCount(1);
      await page.keyboard.press("Enter");
      await expect(editables).toHaveCount(5);
      await expect(editables.last()).toBeFocused();
      await page.keyboard.type("Segundo");
      await page.keyboard.press("Enter");
      await expect(editables).toHaveCount(6);
      await expect(editables.last()).toBeFocused();
      await page.keyboard.type("Terceiro");
      await expect(page.locator(".block-number-marker")).toHaveText(["1.", "2.", "3."]);
      await page.keyboard.press("Enter");
      await expect(editables).toHaveCount(7);
      await expect(editables.last()).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(editables.last()).toHaveAttribute("aria-label", "Block paragraph");
      await page.keyboard.type("Separador");
      await expect(page.locator('[aria-label="Block paragraph"]', { hasText: "Separador" })).toBeVisible();
      await page.keyboard.press("Enter");
      await expect(editables).toHaveCount(8);
      await expect(editables.last()).toBeFocused();
      await page.keyboard.type("1. Outra lista");
      await expect(page.locator(".block-number-marker")).toHaveText(["1.", "2.", "3.", "1."]);
      await page.keyboard.press("Enter");
      await expect(editables).toHaveCount(9);
      await expect(editables.last()).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(editables.last()).toHaveAttribute("aria-label", "Block paragraph");
      await page.keyboard.type("- Item pai");
      await expect(editables.last()).toHaveAttribute("aria-label", "Block bulleted_list_item");
      await page.keyboard.press("Enter");
      await expect(editables).toHaveCount(10);
      await expect(editables.last()).toBeFocused();
      await page.keyboard.type("Item filho");
      await expect(editables.last()).toContainText("Item filho");
      await page.keyboard.press("Tab");
      await expect
        .poll(async () => {
          const blocks = await pageBlocks();
          const parent = flatten(blocks).find((block) => block.richText?.[0]?.text === "Item pai");
          return parent?.children?.map((child) => child.richText?.[0]?.text);
        })
        .toEqual(["Item filho"]);
      await page.waitForTimeout(400);

      const access = await page.request.put(`/api/pages/${pageId}/access`, {
        headers: { "x-csrf-token": session.csrfToken },
        data: { generalAccess: "public", publicLevel: "view" },
      });
      expect(access.ok(), await access.text()).toBeTruthy();
      const slug = ((await access.json()) as { generalAccess: { slug: string } }).generalAccess.slug;

      await socialPage.goto(`/p/${slug}`, { waitUntil: "domcontentloaded" });
      await expect(socialPage.locator("h5.block-heading-4")).toHaveText("Heading four");
      await expect(socialPage.locator("article > .public-list-bulleted").first().locator(":scope > li")).toHaveText([
        "Item um",
        "Item dois",
      ]);
      const nestedParent = socialPage.locator("article > .public-list-bulleted").last().locator(":scope > li").first();
      await expect(nestedParent).toContainText("Item pai");
      await expect(nestedParent.locator("ul.public-list li")).toHaveText("Item filho");
      const numberedLists = socialPage.locator("ol.public-list");
      await expect(numberedLists).toHaveCount(2);
      await expect(numberedLists.first().locator(":scope > li")).toHaveText(["Primeiro", "Segundo", "Terceiro"]);
      await expect(numberedLists.nth(1).locator(":scope > li")).toHaveText(["Outra lista"]);
      await expect(socialPage.locator("article p", { hasText: "Separador" })).toBeVisible();
      const markerStyle = await numberedLists.first().evaluate((element) => getComputedStyle(element).listStyleType);
      expect(markerStyle).toBe("decimal");

      const editAccess = await page.request.put(`/api/pages/${pageId}/access`, {
        headers: { "x-csrf-token": session.csrfToken },
        data: { generalAccess: "public", publicLevel: "edit" },
      });
      expect(editAccess.ok(), await editAccess.text()).toBeTruthy();
      await socialPage.reload({ waitUntil: "domcontentloaded" });
      await socialPage.locator(".public-collab-editable").first().waitFor({ state: "visible", timeout: 15000 });
      const prefixes = await socialPage
        .locator("[data-collab-prefix]")
        .evaluateAll((elements) => elements.map((element) => (element.textContent ?? "").trim()));
      expect(prefixes).toEqual([
        "• Item um",
        "• Item dois",
        "1. Primeiro",
        "2. Segundo",
        "3. Terceiro",
        "1. Outra lista",
        "• Item pai",
        "• Item filho",
      ]);
    } finally {
      await socialPage.close();
      await page.request.delete(`/api/pages/${pageId}/permanent`, {
        headers: { "x-csrf-token": session.csrfToken },
      });
    }
  });
});
