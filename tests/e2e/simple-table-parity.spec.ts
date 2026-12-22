import { expect, test } from "@playwright/test";
import { apiPost, openDemoApp } from "./helpers";

type TableContent = {
  rows?: string[][];
  columnWidths?: number[];
  headerRow?: boolean;
  headerColumn?: boolean;
};

test("manages simple table headers, resizable widths and column order in the editor and public views", async ({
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
    { title: "Simple Table Parity E2E" },
    session.csrfToken,
  );
  const pageId = created.page.id;
  const table = await apiPost<{ block: { id: string } }>(
    page.request,
    `/api/pages/${pageId}/blocks`,
    {
      type: "table",
      content: {
        rows: [
          ["Name", "Status"],
          ["Task", "Done"],
          ["Other", "Open"],
        ],
      },
    },
    session.csrfToken,
  );
  const tableId = table.block.id;
  const publicContext = await browser.newContext();
  const publicPage = await publicContext.newPage();
  const collabContext = await browser.newContext();
  const collabPage = await collabContext.newPage();
  const tableContent = async () => {
    const detail = (await (await page.request.get(`/api/pages/${pageId}`)).json()) as {
      blocks: Array<{ id: string; content: TableContent }>;
    };
    return detail.blocks.find((block) => block.id === tableId)?.content;
  };
  try {
    await page.goto(`/app/page/${pageId}`);
    const grid = page.locator(".simple-table-grid");
    await expect(grid).toBeVisible();
    await expect(page.locator(".simple-table-view")).toBeVisible();
    await expect(page.getByRole("button", { name: "Header row", exact: true })).toHaveCount(0);
    await page.locator(".simple-table-view").click();
    await expect(grid.locator("th")).toHaveCount(2);
    await expect(grid.locator("th input").first()).toHaveValue("Name");
    await expect(page.getByRole("button", { name: "Header row", exact: true })).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByRole("button", { name: "Header column", exact: true })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    await page.getByRole("button", { name: "Header column", exact: true }).click();
    await expect(page.getByRole("button", { name: "Header column", exact: true })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(grid.locator("th")).toHaveCount(4);
    await expect(grid.locator('th[scope="row"]')).toHaveCount(2);
    await expect(grid.locator('th[scope="col"]')).toHaveCount(2);

    const resizeFirst = page.getByRole("separator", { name: "Resize column 1" });
    await expect(resizeFirst).toHaveAttribute("aria-valuenow", "180");
    await resizeFirst.focus();
    await page.keyboard.press("ArrowRight");
    await expect(resizeFirst).toHaveAttribute("aria-valuenow", "196");
    const box = await resizeFirst.boundingBox();
    expect(box).toBeTruthy();
    await page.mouse.move(box!.x + 4, box!.y + box!.height / 2);
    await page.mouse.down();
    await page.mouse.move(box!.x + 44, box!.y + box!.height / 2, { steps: 4 });
    await page.mouse.up();
    await expect(resizeFirst).not.toHaveAttribute("aria-valuenow", "196");
    const resizedWidth = Number(await resizeFirst.getAttribute("aria-valuenow"));

    await page.getByRole("button", { name: "Move column 2 left", exact: true }).click();
    await expect(page.getByLabel("Cell 1,1")).toHaveValue("Status");
    await expect(page.getByLabel("Cell 1,2")).toHaveValue("Name");
    await expect(page.getByLabel("Cell 2,1")).toHaveValue("Done");
    await expect(page.getByLabel("Cell 2,2")).toHaveValue("Task");
    await expect
      .poll(async () => {
        const content = await tableContent();
        return {
          rows: content?.rows,
          headerRow: content?.headerRow,
          headerColumn: content?.headerColumn,
          widths: content?.columnWidths,
        };
      })
      .toMatchObject({
        rows: [
          ["Status", "Name"],
          ["Done", "Task"],
          ["Open", "Other"],
        ],
        headerColumn: true,
        widths: [180, resizedWidth],
      });
    await page.getByRole("button", { name: "Column", exact: true }).click();
    await expect(page.locator(".simple-table-grid th")).toHaveCount(5);
    await expect.poll(async () => (await tableContent())?.columnWidths?.length).toBe(3);
    await page.getByRole("button", { name: "Last column", exact: true }).click();
    await expect(page.locator(".simple-table-grid th")).toHaveCount(4);
    await expect.poll(async () => (await tableContent())?.columnWidths?.length).toBe(2);

    await page.reload();
    await expect(page.locator(".simple-table-view")).toBeVisible();
    await expect(page.getByLabel("Cell 1,1")).toHaveCount(0);
    await page.locator(".simple-table-view").click();
    await expect(page.getByLabel("Cell 1,1")).toHaveValue("Status");
    await expect(page.getByLabel("Cell 1,2")).toHaveValue("Name");
    const reloadedResize = page.getByRole("separator", { name: "Resize column 1" });
    await expect(reloadedResize).toHaveAttribute("aria-valuenow", "180");
    const reloadedResizeSecond = page.getByRole("separator", { name: "Resize column 2" });
    await expect(reloadedResizeSecond).toHaveAttribute("aria-valuenow", String(resizedWidth));

    const viewAccess = await page.request.put(`/api/pages/${pageId}/access`, {
      headers: { "x-csrf-token": session.csrfToken },
      data: { generalAccess: "public", publicLevel: "view" },
    });
    expect(viewAccess.ok(), await viewAccess.text()).toBeTruthy();
    const slug = ((await viewAccess.json()) as { generalAccess: { slug: string } }).generalAccess.slug;
    await publicPage.goto(`/p/${slug}`);
    const publicGrid = publicPage.locator(".public-simple-table .simple-table-grid");
    await expect(publicGrid).toBeVisible();
    await expect(publicGrid.locator("th")).toHaveCount(4);
    await expect(publicGrid.locator("th").first()).toHaveText("Status");
    await expect(publicGrid.locator('th[scope="row"]')).toHaveCount(2);
    await expect(publicPage.getByLabel("Cell 1,1")).toHaveCount(0);

    const editAccess = await page.request.put(`/api/pages/${pageId}/access`, {
      headers: { "x-csrf-token": session.csrfToken },
      data: { generalAccess: "public", publicLevel: "edit" },
    });
    expect(editAccess.ok(), await editAccess.text()).toBeTruthy();
    await collabPage.goto(`/p/${slug}`);
    await expect(collabPage.locator(".public-simple-table .simple-table-grid")).toBeVisible();
    await expect(collabPage.locator(".public-simple-table th")).toHaveCount(4);
  } finally {
    await page.request.delete(`/api/pages/${pageId}/permanent`, {
      headers: { "x-csrf-token": session.csrfToken },
    });
    await publicContext.close();
    await collabContext.close();
  }
});
