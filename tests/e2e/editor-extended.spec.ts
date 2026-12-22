import http from "node:http";
import { expect, test } from "@playwright/test";
import { apiPatch, apiPost, chooseSelectMenu, openDemoApp, uniqueEmail } from "./helpers";

test.describe("VFY-TC-043/044/045/050/075/077 - Editor, navigation, workspace and database UI", () => {
  test("TOC, contextual toolbar, block menu and block duplication", async ({ page }) => {
    await openDemoApp(page);
    await page.locator(".sidebar .page-tree-item", { hasText: "Welcome to Lume" }).click();
    await expect(page.getByLabel("Page title")).toHaveValue("Welcome to Lume");
    const toc = page.locator(".page-toc-rail").getByRole("button").first();
    await expect(toc).toBeVisible();
    await toc.click();
    const firstBlock = page.locator(".block-row").first();
    await firstBlock.hover();
    await firstBlock.locator('[aria-label="Block options"]').click();
    await expect(page.getByRole("button", { name: /Duplicate block/ })).toBeVisible();
    await expect(page.getByRole("button", { name: /Delete block/ })).toBeVisible();
    const blockMenu = page.locator(".block-options-menu");
    const footerBefore = await blockMenu.locator(".block-options-footer").boundingBox();
    await blockMenu.locator(".block-options-scroll").evaluate((element) => {
      element.scrollTop = element.scrollHeight;
    });
    const footerAfter = await blockMenu.locator(".block-options-footer").boundingBox();
    expect(footerBefore && footerAfter).toBeTruthy();
    expect(Math.abs(footerAfter!.y - footerBefore!.y)).toBeLessThan(1);
    await page.keyboard.press("Escape");
    await page.locator(".block-editable").first().click();
    const toolbar = page.getByRole("toolbar", { name: "Text formatting" });
    await expect(toolbar).toBeVisible();
    await toolbar.locator('button[title="Bold"]').click();
    await expect(page.getByText(/Select text in the block/)).toBeVisible();
    await page.locator(".page-title-input").click();
    await expect(page.getByLabel("Page title")).toBeFocused();
    await expect(page.getByRole("toolbar", { name: "Text formatting" })).toBeHidden();
    await firstBlock.hover();
    const handleBox = await firstBlock.locator(".block-handle").boundingBox();
    const editableBox = await page.locator(".block-editable").first().boundingBox();
    expect(handleBox && editableBox).toBeTruthy();
    expect(handleBox!.x + handleBox!.width).toBeLessThanOrEqual(editableBox!.x - 4);

    await page.getByRole("button", { name: "More actions" }).click();
    await expect(page.locator(".editor-more-menu")).toBeVisible();
    await page.getByLabel("Page title").click();
    await expect(page.locator(".editor-more-menu")).toBeHidden();

    await page.getByRole("button", { name: "More actions" }).click();
    await expect(page.locator(".editor-more-menu select")).toHaveCount(0);
    await page.locator(".page-layout-trigger").click();
    const layoutPanel = page.getByRole("group", { name: "Appearance and layout" });
    await expect(layoutPanel).toBeVisible();
    await layoutPanel.getByRole("switch", { name: "Full width" }).click();
    await expect(layoutPanel.getByRole("switch", { name: "Full width" })).toHaveAttribute("aria-checked", "true");
    await expect(page.locator(".editor-page")).toHaveCSS("max-width", "1120px");
    await layoutPanel.getByRole("radio", { name: "Serif font" }).click();
    await expect(layoutPanel.getByRole("radio", { name: "Serif font" })).toHaveAttribute("aria-checked", "true");
    await expect(page.locator(".editor-page")).toHaveCSS("font-family", /serif/i);
    await layoutPanel.getByRole("radio", { name: "Default font" }).click();
    await layoutPanel.getByRole("switch", { name: "Full width" }).click();
    await expect(page.locator(".editor-page")).toHaveCSS("max-width", "760px");
    await page.keyboard.press("Escape");
    await expect(page.locator(".editor-more-menu")).toBeHidden();
    await page.getByRole("button", { name: "More actions" }).click();
    await expect(page.locator(".page-layout-trigger")).toContainText("Default");
    await page.keyboard.press("Escape");
    await expect(page.locator(".editor-more-menu")).toBeHidden();
  });

  test("workspace switcher, history, deep links and AI tab in settings", async ({ page }) => {
    await openDemoApp(page);
    await page.locator(".sidebar-header .workspace-switcher").click();
    await expect(page.getByRole("menu").getByText("Workspaces")).toBeVisible();
    await expect(page.getByLabel("New workspace name")).toBeVisible();
    await page.keyboard.press("Escape");
    await page.goto("/app/styleguide");
    await expect(page.getByRole("heading", { name: /Lume Design System/ })).toBeVisible();
    await page.goto("/app/settings");
    await page.locator(".settings-nav").getByRole("button", { name: "AI", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Lume AI" })).toBeVisible();
    await expect(page.getByRole("combobox", { name: "AI provider" })).toContainText("None (disabled)");
    await chooseSelectMenu(page, page, "AI provider", "Ollama (local)");
    await expect(page.getByLabel(/API base URL/)).toBeVisible();
    await page.locator("#ai-base-url").fill("http://127.0.0.1:11434");
    await page.getByRole("button", { name: "Save settings" }).click();
    await expect(page.getByText("AI configuration saved.")).toBeVisible();
    // reset so it does not interfere with other tests
    await chooseSelectMenu(page, page, "AI provider", "None (disabled)");
    await page.getByRole("button", { name: "Save settings" }).click();
    await expect(page.getByText(/AI is off/).first()).toBeVisible();

    // Audio transcription is configured separately from text AI.
    await expect(page.getByRole("heading", { name: "Audio transcription" })).toBeVisible();
    await expect(page.getByRole("combobox", { name: "Transcription provider" })).toContainText("None (disabled)");
    await chooseSelectMenu(page, page, "Transcription provider", "OpenAI-compatible Whisper");
    await page.locator("#transcription-base-url").fill("http://127.0.0.1:11434/v1");
    await page.locator("#transcription-api-key").fill("sk-e2e-transcription");
    await page.locator("#transcription-model").fill("whisper-e2e");
    await page.getByRole("button", { name: "Save transcription" }).click();
    await expect(page.getByText("Transcription configuration saved.")).toBeVisible();
    await expect(page.getByText(/Audio transcription is ready/)).toBeVisible();
    await chooseSelectMenu(page, page, "Transcription provider", "None (disabled)");
    await page.getByRole("button", { name: "Save transcription" }).click();
    await expect(page.getByText(/Audio transcription is off/)).toBeVisible();
  });

  test("database UI: filter, sort and database creation from the sidebar menu", async ({ page }) => {
    await openDemoApp(page);
    await page.locator(".sidebar .page-tree-item", { hasText: "Projects" }).click();
    await expect(page.getByLabel("Database name")).toHaveValue("Projects");
    await page.getByRole("button", { name: "View", exact: true }).click();
    const viewPicker = page.getByRole("dialog", { name: "Add a new view" });
    await expect(viewPicker).toBeVisible();
    for (const label of [
      "Table",
      "Board",
      "Gallery",
      "List",
      "Chart",
      "Dashboard",
      "Timeline",
      "Feed",
      "Map",
      "Calendar",
      "Form",
    ]) {
      await expect(viewPicker.getByRole("button", { name: label, exact: true })).toBeVisible();
    }
    await expect(viewPicker.getByRole("button", { name: "New data source", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "View", exact: true }).click();
    await expect(viewPicker).toBeHidden();
    await page.getByRole("button", { name: "Filter and sort" }).click();
    await page.getByLabel("Filter by property").click();
    await page
      .getByRole("listbox", { name: "Filter by property" })
      .getByRole("option", { name: /Status/ })
      .click();
    const filterInput = page.getByLabel("Filter value");
    await expect(filterInput).toBeVisible();
    await filterInput.fill("Done");
    await page.getByLabel("Sort by").click();
    await page.getByRole("listbox", { name: "Sort by" }).getByRole("option", { name: "Budget", exact: true }).click();
    await expect(page.locator("table.data-table tbody tr").first()).toBeVisible();
    await filterInput.fill("");
    await page
      .locator(".sidebar-section")
      .filter({ hasText: "Private" })
      .getByRole("button", { name: "Create page or database" })
      .click();
    await page.getByRole("menuitem", { name: "New database" }).click();
    const dialog = page.getByRole("dialog", { name: "New database" });
    await dialog.getByLabel("Database name").fill("Inline Database E2E");
    await dialog.getByRole("button", { name: "Create database" }).click();
    await expect(dialog).toBeHidden();
    await expect(page).toHaveURL(/\/app\/db\//);
    await expect(page.locator("#main-content").getByLabel("Database name")).toHaveValue("Inline Database E2E");
  });

  test("page visibility: private, workspace and public", async ({ page }) => {
    await openDemoApp(page);
    await page.locator(".sidebar .page-tree-item", { hasText: "Welcome to Lume" }).click();
    await expect(page.getByLabel("Page title")).toHaveValue("Welcome to Lume");
    const trigger = page.getByRole("button", { name: /Page visibility/ });
    await expect(trigger).toContainText("Private");
    await trigger.click();
    await page.getByRole("menuitemradio", { name: /Public/ }).click();
    await expect(trigger).toContainText("Public");
    await expect(page.locator(".visibility-menu").getByRole("button", { name: "Copy link" })).toBeVisible();
    await expect(page.locator(".visibility-link")).toContainText("/p/");
    await page.reload();
    await expect(page.getByRole("button", { name: /Page visibility/ })).toContainText("Public");
    await page.getByRole("button", { name: /Page visibility/ }).click();
    await page.getByRole("menuitemradio", { name: /Workspace/ }).click();
    await expect(page.getByRole("button", { name: /Page visibility/ })).toContainText("Workspace");
    await page.getByRole("button", { name: /Page visibility/ }).click();
    await page.getByRole("menuitemradio", { name: /Private/ }).click();
    await expect(page.getByRole("button", { name: /Page visibility/ })).toContainText("Private");
  });

  test("icon picker: search, color, emojis and persistence", async ({ page }) => {
    const session = await openDemoApp(page);
    await page.locator(".sidebar .page-tree-item", { hasText: "Welcome to Lume" }).click();
    await expect(page.getByLabel("Page title")).toHaveValue("Welcome to Lume");
    const pageId = new URL(page.url()).pathname.split("/").pop()!;
    try {
      await page.getByRole("button", { name: "Change page icon" }).click();
      let dialog = page.getByRole("dialog", { name: "Choose an icon" });
      await expect(dialog).toBeVisible();
      await dialog.getByRole("button", { name: /^Lume/ }).click();
      await dialog.getByLabel("Search icons").fill("rocket");
      await dialog.getByRole("button", { name: "Select rocket" }).click();
      await dialog.getByRole("button", { name: "Indigo" }).click();
      await dialog.getByRole("button", { name: "Use icon" }).click();
      await expect(dialog).toBeHidden();
      await expect(page.locator(".page-icon-btn svg")).toHaveCSS("color", "rgb(129, 140, 248)");
      await page.reload();
      await expect(page.getByLabel("Page title")).toHaveValue("Welcome to Lume");
      await expect(page.locator(".page-icon-btn svg")).toHaveCSS("color", "rgb(129, 140, 248)");

      await page.getByRole("button", { name: "Change page icon" }).click();
      dialog = page.getByRole("dialog", { name: "Choose an icon" });
      await dialog.getByRole("button", { name: /Emojis/ }).click();
      await dialog.getByLabel("Search icons").fill("party");
      await dialog.getByRole("button", { name: "Select emoji partying face" }).click();
      await dialog.getByRole("button", { name: "Use icon" }).click();
      await expect(dialog).toBeHidden();
      await expect(page.locator(".page-icon-btn .page-emoji")).toHaveText("\u{1F973}");
      await page.reload();
      await expect(page.locator(".page-icon-btn .page-emoji")).toHaveText("\u{1F973}");
      await page.reload();
      await expect(page.locator(".page-icon-btn .page-emoji")).toHaveText("\u{1F973}");

      await page.getByRole("button", { name: "Change page icon" }).click();
      dialog = page.getByRole("dialog", { name: "Choose an icon" });
      const png = Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
        "base64",
      );
      await dialog
        .getByLabel("Upload custom icon")
        .setInputFiles({ name: "custom.png", mimeType: "image/png", buffer: png });
      await expect(dialog.locator(".icon-picker-preview .page-custom-icon")).toBeVisible();
      await dialog.getByRole("button", { name: "Use icon" }).click();
      await expect(dialog).toBeHidden();
      const customIcon = page.locator(".page-icon-btn .page-custom-icon");
      await expect(customIcon).toBeVisible();
      await expect.poll(() => customIcon.getAttribute("src")).toContain("/api/icons/file/");
      await expect
        .poll(() => customIcon.evaluate((element: HTMLImageElement) => element.naturalWidth))
        .toBeGreaterThan(0);
      await page.reload();
      const persistedCustomIcon = page.locator(".page-icon-btn .page-custom-icon");
      await expect(persistedCustomIcon).toBeVisible();
      await expect
        .poll(() => persistedCustomIcon.evaluate((element: HTMLImageElement) => element.naturalWidth))
        .toBeGreaterThan(0);
    } finally {
      await apiPatch(page.request, `/api/pages/${pageId}`, { icon: "\u{1F44B}" }, session.csrfToken);
    }
  });

  test("Inbox: readable, grouped activity without technical identifiers", async ({ page }) => {
    const session = await openDemoApp(page);
    const createdResponse = page.waitForResponse(
      (response) =>
        response.url().includes("/api/workspaces/") &&
        response.url().endsWith("/pages") &&
        response.request().method() === "POST",
    );
    await page
      .locator(".topbar")
      .getByRole("button", { name: /New page/ })
      .click();
    const createdBody = (await (await createdResponse).json()) as { page: { id: string } };
    const pageId = createdBody.page.id;
    await expect(page).toHaveURL(new RegExp(`/app/page/${pageId}$`));
    try {
      const title = page.getByLabel("Page title");
      const titlePatch = page.waitForResponse(
        (response) => response.url().endsWith(`/api/pages/${pageId}`) && response.request().method() === "PATCH",
      );
      await title.fill("Activity Project");
      await title.blur();
      await titlePatch;
      await page.getByRole("button", { name: "Change page icon" }).click();
      const dialog = page.getByRole("dialog", { name: "Choose an icon" });
      await dialog.getByRole("button", { name: /^Lume/ }).click();
      await dialog.getByLabel("Search icons").fill("rocket");
      await dialog.getByRole("button", { name: "Select rocket" }).click();
      await dialog.getByRole("button", { name: "Use icon" }).click();
      await expect(dialog).toBeHidden();

      await page.locator(".sidebar-link", { hasText: "Inbox" }).click();
      await expect(page.getByRole("heading", { name: "Inbox and activity" })).toBeVisible();
      const reminderTitleBox = await page.getByLabel("Reminder title").boundingBox();
      expect(reminderTitleBox?.width ?? 0).toBeGreaterThan(220);
      const activitySection = page.locator("section").filter({ has: page.getByRole("heading", { name: "Activity" }) });
      await expect(activitySection.getByText(/created the page/).first()).toBeVisible();
      await expect(activitySection.getByText(/Activity Project/).first()).toBeVisible();
      await expect(activitySection.getByText(/made updates to page/).first()).toBeVisible();
      await expect(activitySection.getByText(/grouped updates/).first()).toBeVisible();
      await expect(activitySection).not.toContainText("page.");
      await expect(activitySection).not.toContainText("workspace.");
    } finally {
      await page.request.delete(`/api/pages/${pageId}/permanent`, {
        headers: { "x-csrf-token": session.csrfToken },
      });
    }
  });

  test("Markdown shortcuts, inline formatting and floating toolbar above the active block", async ({ page }) => {
    const session = await openDemoApp(page);
    const ws = (await (await page.request.get("/api/workspaces")).json()) as { workspaces: Array<{ id: string }> };
    const created = await apiPost<{ page: { id: string } }>(
      page.request,
      `/api/workspaces/${ws.workspaces[0]!.id}/pages`,
      { title: "Markdown E2E" },
      session.csrfToken,
    );
    const pageId = created.page.id;
    try {
      await page.goto(`/app/page/${pageId}`);
      await expect(page.getByLabel("Page title")).toHaveValue("Markdown E2E");
      const editable = page.locator(".block-editable");
      await editable.first().click();
      await page.keyboard.type("# Markdown Heading");
      await expect(page.locator(".block-heading-1")).toContainText("Markdown Heading");

      const toolbar = page.getByRole("toolbar", { name: "Text formatting" });
      await expect(toolbar).toBeVisible();
      const row = editable.first().locator("xpath=ancestor::div[contains(@class,'block-row')]");
      const rowBox = await row.boundingBox();
      const toolbarBox = await toolbar.boundingBox();
      expect(rowBox && toolbarBox).toBeTruthy();
      expect(toolbarBox!.y + toolbarBox!.height).toBeLessThanOrEqual(rowBox!.y);

      await page.keyboard.press("Enter");
      await expect(editable).toHaveCount(2);
      await expect(editable.nth(1)).toBeFocused();
      await page.keyboard.type("- bullet item");
      await expect(page.locator('[aria-label="Block bulleted_list_item"]')).toContainText("bullet item");

      await page.keyboard.press("Enter");
      await expect(editable).toHaveCount(3);
      await expect(editable.nth(2)).toBeFocused();
      await page.keyboard.type("- [ ] task item");
      await expect(page.locator('[aria-label="Block to_do"]')).toContainText("task item");
      await expect(page.locator(".block-todo-check")).not.toBeChecked();

      await page.keyboard.press("Enter");
      await expect(editable).toHaveCount(4);
      await expect(editable.nth(3)).toBeFocused();
      await page.keyboard.press("Enter");
      await page.keyboard.type("1. numbered item");
      await expect(page.locator('[aria-label="Block numbered_list_item"]')).toContainText("numbered item");
      await expect(page.locator(".block-number-marker").first()).toHaveText("1.");

      await page.keyboard.press("Enter");
      await expect(editable).toHaveCount(5);
      await expect(editable.nth(4)).toBeFocused();
      await expect(page.locator('[aria-label="Block numbered_list_item"]')).toHaveCount(2);
      await expect(page.locator(".block-number-marker").nth(1)).toHaveText("2.");
      await page.keyboard.type("second numbered item");
      await page.keyboard.press("Enter");
      await expect(editable).toHaveCount(6);
      await expect(editable.nth(5)).toBeFocused();
      await expect(page.locator(".block-number-marker").nth(2)).toHaveText("3.");
      await page.keyboard.press("Enter");
      await page.keyboard.type("> quoted text");
      await expect(page.locator(".block-quote")).toContainText("quoted text");

      await page.keyboard.press("Enter");
      await expect(editable).toHaveCount(7);
      await expect(editable.nth(6)).toBeFocused();
      await page.keyboard.type(
        "This is **bold** and *italic* and `code` and [link](https://example.com) and ~~strike~~ end",
      );
      const rich = editable.nth(6);
      await expect(rich.locator("strong")).toHaveText("bold");
      await expect(rich.locator("em")).toHaveText("italic");
      await expect(rich.locator("code")).toHaveText("code");
      await expect(rich.locator('a[href="https://example.com"]')).toHaveText("link");
      await expect(rich.locator("s")).toHaveText("strike");
      await expect(rich).toContainText("end");

      await page.keyboard.press("Enter");
      await expect(editable).toHaveCount(8);
      await expect(editable.nth(7)).toBeFocused();
      await page.keyboard.type("---");
      await page.keyboard.press("Enter");
      await expect(page.locator(".block-divider")).toBeVisible();
      await expect(editable.last()).toBeFocused();
      await page.keyboard.type("```ts");
      await page.keyboard.press("Enter");
      await expect(page.locator(".block-code")).toContainText("TypeScript");
      const codeEditable = page.locator(".block-code .block-editable");
      await expect(codeEditable).toBeFocused();
      await page.keyboard.type("const x = 1;");

      await page.getByLabel("Page title").click();
      await expect(toolbar).toHaveCount(0);

      await page.reload();
      await expect(page.locator(".block-heading-1")).toContainText("Markdown Heading");
      await expect(page.locator('[aria-label="Block bulleted_list_item"]')).toContainText("bullet item");
      await expect(page.locator('[aria-label="Block to_do"]')).toContainText("task item");
      await expect(page.locator('[aria-label="Block numbered_list_item"]')).toHaveCount(2);
      await expect(page.locator('[aria-label="Block numbered_list_item"]').first()).toContainText("numbered item");
      await expect(page.locator(".block-quote")).toContainText("quoted text");
      const persistedRich = page.locator(".block-editable").filter({ hasText: "This is bold" });
      await expect(persistedRich.locator("strong")).toHaveText("bold");
      await expect(persistedRich.locator("em")).toHaveText("italic");
      await expect(persistedRich.locator("code")).toHaveText("code");
      await expect(persistedRich.locator("s")).toHaveText("strike");
      await expect(page.locator(".block-divider")).toBeVisible();
      await expect(page.locator(".block-code-view-text")).toContainText("const x = 1;");

      const sidebarRow = page.locator(".page-tree-row", { hasText: "Markdown E2E" });
      await sidebarRow.hover();
      await sidebarRow.getByRole("button", { name: "Move Markdown E2E to trash" }).click();
      await expect(page.getByText("Moved to trash.")).toBeVisible();
      await expect(page.locator(".sidebar .page-tree-item", { hasText: "Markdown E2E" })).toHaveCount(0);
      await expect(page).not.toHaveURL(new RegExp(pageId));
    } finally {
      await page.request.delete(`/api/pages/${pageId}/permanent`, {
        headers: { "x-csrf-token": session.csrfToken },
      });
    }
  });

  test("Share dialog keeps focus, favorite toggles, and AI integrates with the page", async ({ page }) => {
    const session = await openDemoApp(page);
    const ws = (await (await page.request.get("/api/workspaces")).json()) as { workspaces: Array<{ id: string }> };
    const workspaceId = ws.workspaces[0]!.id;
    const created = await apiPost<{ page: { id: string } }>(
      page.request,
      `/api/workspaces/${workspaceId}/pages`,
      { title: "AI Page E2E", text: "Roadmap planning notes for Q3." },
      session.csrfToken,
    );
    const pageId = created.page.id;
    const receivedBodies: string[] = [];
    const fakeProvider = http.createServer((req, res) => {
      let body = "";
      req.on("data", (chunk) => (body += chunk));
      req.on("end", () => {
        receivedBodies.push(body);
        res.writeHead(200, { "content-type": "application/json" });
        const content = body.includes("RESTRUCTURE_PAGE")
          ? "# AI Page\n\n## New section\n\n- First topic\n- Second topic\n\n**Bold point**"
          : body.includes("Rewrite as a short title")
            ? "Rewritten by fake AI."
            : "Based on the accessible sources, this page covers roadmap planning.";
        res.end(JSON.stringify({ choices: [{ message: { content } }] }));
      });
    });
    await new Promise<void>((resolve) => fakeProvider.listen(0, "127.0.0.1", () => resolve()));
    const address = fakeProvider.address();
    if (!address || typeof address === "string") throw new Error("Fake provider has no port");
    try {
      await page.goto(`/app/page/${pageId}`);
      await expect(page.getByLabel("Page title")).toHaveValue("AI Page E2E");
      await expect(page.locator(".block-editable").first()).toContainText("Roadmap planning notes");

      await page.getByRole("button", { name: "Favorite", exact: true }).click();
      await expect(page.getByRole("button", { name: "Favorited", exact: true })).toBeVisible();
      await page.getByRole("button", { name: "Favorited", exact: true }).click();
      await expect(page.getByRole("button", { name: "Favorite", exact: true })).toBeVisible();

      await page.getByRole("button", { name: /Share/ }).click();
      const shareDialog = page.getByRole("dialog", { name: "Share page" });
      await expect(shareDialog).toBeVisible();
      const inviteEmail = shareDialog.getByLabel("Invitee email");
      const recipient = uniqueEmail("typing");
      await inviteEmail.click();
      await page.keyboard.type(recipient);
      await expect(inviteEmail).toHaveValue(recipient);
      await expect(inviteEmail).toBeFocused();
      await shareDialog.getByRole("button", { name: "Invite", exact: true }).click();
      await expect(shareDialog.getByText(/Invitation created\. Email delivery is not configured/)).toBeVisible();
      await expect(shareDialog.getByRole("button", { name: "Copy link" })).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(shareDialog).toBeHidden();

      const configured = await page.request.put(`/api/workspaces/${workspaceId}/ai/config`, {
        headers: { "x-csrf-token": session.csrfToken },
        data: {
          provider: "openai",
          apiKey: "sk-e2e-page",
          baseUrl: `http://127.0.0.1:${address.port}/v1`,
          model: "gpt-e2e",
        },
      });
      expect(configured.ok(), await configured.text()).toBeTruthy();

      await page.getByRole("button", { name: "More actions" }).click();
      await page.getByRole("menuitem", { name: "Edit with AI" }).click();
      const drawer = page.getByRole("complementary", { name: "Edit page with AI" });
      await expect(drawer).toBeVisible();
      await expect(drawer).toContainText("connected apps such as GitHub and Google Drive");
      await expect(page.getByRole("dialog", { name: "Lume AI" })).toHaveCount(0);
      const pageChat = drawer.getByLabel("Ask AI to edit this page");
      await pageChat.fill("RESTRUCTURE_PAGE with headings, topics and bullet points");
      const drawerRequestPromise = page.waitForRequest(
        (request) =>
          request.url().includes(`/api/workspaces/${workspaceId}/ai/chat`) &&
          request.method() === "POST" &&
          (request.postData() ?? "").includes("RESTRUCTURE_PAGE"),
      );
      await drawer.getByRole("button", { name: "Send", exact: true }).click();
      const drawerPayload = (await drawerRequestPromise).postDataJSON() as {
        mode?: string;
        pageId?: string;
        useConnectors?: boolean;
      };
      expect(drawerPayload.mode).toBe("page_edit");
      expect(drawerPayload.pageId).toBe(pageId);
      expect(drawerPayload.useConnectors).toBe(true);
      await expect(drawer.getByRole("heading", { name: "New section" })).toBeVisible();
      await drawer.getByRole("button", { name: "Replace page" }).click();
      expect(
        receivedBodies.some((body) => body.includes("ready-to-use Markdown") && body.includes("Do not refuse")),
      ).toBe(true);
      await expect(page.getByText("Page content replaced.")).toBeVisible();
      await expect(page.locator('[aria-label="Block heading_1"]')).toContainText("AI Page");
      await expect(page.locator('[aria-label="Block heading_2"]')).toContainText("New section");
      await expect(page.locator('[aria-label="Block bulleted_list_item"]')).toHaveCount(2);
      await expect(page.locator(".block-editable strong")).toContainText("Bold point");
      await expect(page).toHaveURL(new RegExp(pageId));
      expect(receivedBodies.some((body) => body.includes("Roadmap planning notes"))).toBe(true);
      await drawer.getByRole("button", { name: "Close AI panel" }).click();
      await expect(drawer).toBeHidden();

      await page.getByRole("button", { name: "Add block" }).click();
      const paragraph = page.locator(".block-editable").last();
      await expect(paragraph).toBeFocused();
      await page.keyboard.type("Short title");
      await expect(paragraph).toContainText("Short title");
      const toolbarAi = page
        .getByRole("toolbar", { name: "Text formatting" })
        .getByRole("button", { name: "Edit with AI" });
      await expect(toolbarAi).toBeVisible();
      await toolbarAi.click();
      const inlineAiInput = page.getByLabel("Edit with AI");
      await expect(inlineAiInput).toBeVisible();
      await expect(page.getByRole("dialog", { name: "Lume AI" })).toHaveCount(0);
      await inlineAiInput.fill("Rewrite as a short title");
      await inlineAiInput.press("Enter");
      await expect(paragraph).toContainText("Rewritten by fake AI.");
      await expect(page.getByText("AI edit applied.")).toBeVisible();
      expect(receivedBodies.some((body) => body.includes("Rewrite as a short title"))).toBe(true);

      await page.goto("/app/settings");
      await page.locator(".settings-nav").getByRole("button", { name: "Workspace", exact: true }).click();
      await page.getByRole("button", { name: "Save settings" }).click();
      await expect(page.getByText("Workspace updated.").first()).toBeVisible();
    } finally {
      await page.request
        .put(`/api/workspaces/${workspaceId}/ai/config`, {
          headers: { "x-csrf-token": session.csrfToken },
          data: { provider: "none" },
        })
        .catch(() => undefined);
      await page.request.delete(`/api/pages/${pageId}/permanent`, {
        headers: { "x-csrf-token": session.csrfToken },
      });
      await new Promise<void>((resolve) => fakeProvider.close(() => resolve()));
    }
  });

  test("page covers from Unsplash, link and upload persist and can be removed", async ({ page }) => {
    const session = await openDemoApp(page);
    const ws = (await (await page.request.get("/api/workspaces")).json()) as {
      workspaces: Array<{ id: string }>;
    };
    const created = await apiPost<{ page: { id: string } }>(
      page.request,
      `/api/workspaces/${ws.workspaces[0]!.id}/pages`,
      { title: "Cover E2E", text: "Covered page" },
      session.csrfToken,
    );
    const pageId = created.page.id;
    try {
      await page.goto(`/app/page/${pageId}`);
      await page.getByRole("button", { name: "Add cover" }).click();
      let dialog = page.getByRole("dialog", { name: "Choose page cover" });
      await expect(dialog).toBeVisible();
      await expect(dialog.getByRole("tab", { name: "Unsplash" })).toHaveAttribute("aria-selected", "true");
      await dialog.getByLabel("Search Unsplash photos").fill("chem");
      await dialog.getByRole("button", { name: "Choose photo: Chemistry glass" }).click();
      await expect(dialog.getByRole("img", { name: "Cover preview" })).toHaveCSS(
        "background-image",
        /images\.unsplash\.com/,
      );
      await dialog.getByRole("button", { name: "Use cover" }).click();
      await expect(dialog).toBeHidden();
      await expect(page.getByText("Cover updated.")).toBeVisible();
      const cover = page.locator(".editor-cover");
      await expect(cover).toBeVisible();
      await expect
        .poll(() => cover.evaluate((element) => getComputedStyle(element).backgroundImage))
        .toContain("photo-1576086213369-97a306d36557");
      const coverBox = await cover.boundingBox();
      expect(coverBox).toBeTruthy();
      expect(coverBox!.width / coverBox!.height).toBeGreaterThan(3.5);
      await page.reload();
      await expect(page.locator(".editor-cover")).toBeVisible();

      await page.getByRole("button", { name: "More actions" }).click();
      await page.getByRole("menuitem", { name: "Change cover" }).click();
      dialog = page.getByRole("dialog", { name: "Choose page cover" });
      await dialog.getByRole("tab", { name: "Link" }).click();
      await dialog.getByLabel("Cover image link").fill("http://insecure.example/cover.jpg");
      await expect(dialog.getByText("Enter a valid https:// image link.")).toBeVisible();
      await dialog
        .getByLabel("Cover image link")
        .fill("https://images.unsplash.com/photo-1441974231531-c6227db76b6e?auto=format&fit=crop&w=1200&q=80");
      await dialog.getByRole("button", { name: "Use cover" }).click();
      await expect(dialog).toBeHidden();
      await expect
        .poll(() => page.locator(".editor-cover").evaluate((element) => getComputedStyle(element).backgroundImage))
        .toContain("photo-1441974231531-c6227db76b6e");
      await page.reload();
      await expect
        .poll(() => page.locator(".editor-cover").evaluate((element) => getComputedStyle(element).backgroundImage))
        .toContain("photo-1441974231531-c6227db76b6e");

      await page.locator(".editor-cover-wrap").hover();
      await page.getByRole("button", { name: "Change cover" }).click();
      dialog = page.getByRole("dialog", { name: "Choose page cover" });
      await dialog.getByRole("tab", { name: "Upload" }).click();
      const png = Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
        "base64",
      );
      await dialog
        .getByLabel("Upload cover image")
        .setInputFiles({ name: "cover.png", mimeType: "image/png", buffer: png });
      await expect(dialog.getByRole("img", { name: "Selected cover preview" })).toBeVisible();
      await dialog.getByRole("button", { name: "Use cover" }).click();
      await expect(dialog).toBeHidden();
      await expect
        .poll(() => page.locator(".editor-cover").evaluate((element) => getComputedStyle(element).backgroundImage))
        .toMatch(/\/api\/covers\/file\/fil_/);
      const detail = (await (await page.request.get(`/api/pages/${pageId}`)).json()) as {
        page: { cover: string | null };
      };
      expect(detail.page.cover).toContain("/api/covers/file/");
      const coverResponse = await page.request.get(detail.page.cover!);
      expect(coverResponse.status()).toBe(200);
      expect(coverResponse.headers()["content-type"]).toContain("image/png");
      const coverMeta = (await (await page.request.get(`/api/pages/${pageId}`)).json()) as {
        page: { cover: string | null };
      };
      expect(coverMeta.page.cover).toBe(detail.page.cover);

      await page.locator(".editor-cover-wrap").hover();
      await page.getByRole("button", { name: "Remove", exact: true }).click();
      await expect(page.getByText("Cover removed.")).toBeVisible();
      await expect(page.locator(".editor-cover")).toHaveCount(0);
      await page.reload();
      await expect(page.locator(".editor-cover")).toHaveCount(0);
      await expect(page.getByRole("button", { name: "Add cover" })).toBeVisible();
    } finally {
      await page.request.delete(`/api/pages/${pageId}/permanent`, {
        headers: { "x-csrf-token": session.csrfToken },
      });
    }
  });

  test("backspacing typed text keeps the block until it is already empty", async ({ page }) => {
    const session = await openDemoApp(page);
    const ws = (await (await page.request.get("/api/workspaces")).json()) as {
      workspaces: Array<{ id: string }>;
    };
    const created = await apiPost<{ page: { id: string } }>(
      page.request,
      `/api/workspaces/${ws.workspaces[0]!.id}/pages`,
      { title: "Backspace E2E" },
      session.csrfToken,
    );
    const pageId = created.page.id;
    try {
      await page.goto(`/app/page/${pageId}`);
      const editable = page.locator(".block-editable");
      await expect(editable).toHaveCount(1);
      await editable.first().click();
      await page.keyboard.type("wdasd");
      await expect(editable.first()).toHaveText("wdasd");
      for (let index = 0; index < 5; index += 1) {
        await page.keyboard.press("Backspace");
      }
      await expect(editable).toHaveCount(1);
      await expect(editable.first()).toHaveText("");
      await page.keyboard.type("Corrected text");
      await expect(editable.first()).toHaveText("Corrected text");
      await page.locator(".page-title-input").click();
      await expect(editable.first()).toHaveText("Corrected text");
      await page.reload();
      await expect(page.locator(".block-editable")).toHaveCount(1);
      await expect(page.locator(".block-editable").first()).toHaveText("Corrected text");
      const detail = (await (await page.request.get(`/api/pages/${pageId}`)).json()) as {
        blocks: Array<{ type: string; richText?: Array<{ text: string }> }>;
      };
      expect(detail.blocks).toHaveLength(1);
      expect(detail.blocks[0]?.richText?.map((span) => span.text).join("")).toBe("Corrected text");

      await editable.first().click();
      await page.keyboard.press("End");
      await page.keyboard.press("Enter");
      await expect(editable).toHaveCount(2);
      await expect(editable.nth(1)).toBeFocused();
      await page.keyboard.type("- bullet");
      await expect(page.locator('[aria-label="Block bulleted_list_item"]')).toHaveCount(1);
      for (let index = 0; index < 6; index += 1) {
        await page.keyboard.press("Backspace");
      }
      await expect(editable.nth(1)).toHaveText("");
      await expect(page.locator('[aria-label="Block bulleted_list_item"]')).toHaveCount(1);
      await page.keyboard.press("Backspace");
      await expect(page.locator('[aria-label="Block bulleted_list_item"]')).toHaveCount(0);
      await expect(page.locator('[aria-label="Block paragraph"]')).toHaveCount(2);
      await expect(editable.nth(1)).toBeFocused();

      await page.keyboard.type("1. step");
      await expect(page.locator('[aria-label="Block numbered_list_item"]')).toHaveCount(1);
      for (let index = 0; index < 4; index += 1) {
        await page.keyboard.press("Backspace");
      }
      await expect(page.locator('[aria-label="Block numbered_list_item"]')).toHaveCount(1);
      await page.keyboard.press("Backspace");
      await expect(page.locator('[aria-label="Block numbered_list_item"]')).toHaveCount(0);
      await expect(page.locator('[aria-label="Block paragraph"]')).toHaveCount(2);
      await expect(editable).toHaveCount(2);
    } finally {
      await page.request.delete(`/api/pages/${pageId}/permanent`, {
        headers: { "x-csrf-token": session.csrfToken },
      });
    }
  });

  test("Inline database table with properties, formula and row editing", async ({ page }) => {
    const session = await openDemoApp(page);
    const ws = (await (await page.request.get("/api/workspaces")).json()) as { workspaces: Array<{ id: string }> };
    const workspaceId = ws.workspaces[0]!.id;
    const created = await apiPost<{ page: { id: string } }>(
      page.request,
      `/api/workspaces/${workspaceId}/pages`,
      { title: "Inline Database E2E" },
      session.csrfToken,
    );
    const pageId = created.page.id;
    try {
      await page.goto(`/app/page/${pageId}`);
      await expect(page.getByLabel("Page title")).toHaveValue("Inline Database E2E");
      await page.locator(".block-editable").first().click();
      await page.keyboard.type("/");
      const filter = page.getByLabel("Filter commands");
      await expect(filter).toBeVisible();
      await filter.fill("Database");
      await filter.press("Enter");
      const inlineDb = page.locator(".inline-database");
      await expect(inlineDb).toBeVisible();
      await inlineDb.hover();

      await inlineDb.getByRole("button", { name: "Properties", exact: true }).click();
      const inlineProperties = page.getByRole("dialog", { name: /Properties - / });
      await expect(inlineProperties).toBeVisible();
      await inlineProperties.getByLabel("New property name").fill("Score");
      await chooseSelectMenu(page, inlineProperties, "Property type", "Number");
      await inlineProperties.getByRole("button", { name: "Add property" }).click();
      await expect(page.getByText("Property created.").first()).toBeVisible();
      await inlineProperties.getByLabel("New property name").fill("Double");
      await chooseSelectMenu(page, inlineProperties, "Property type", "Formula");
      await inlineProperties.getByLabel("Formula expression", { exact: true }).fill('prop("Score") * 2');
      await inlineProperties.getByRole("button", { name: "Add property" }).click();
      await inlineProperties.getByRole("button", { name: "Close", exact: true }).click();
      await expect(inlineDb.locator("th", { hasText: "Score" })).toBeVisible();
      await expect(inlineDb.locator("th", { hasText: "Double" })).toBeVisible();

      await inlineDb.hover();
      await inlineDb.getByRole("button", { name: /New row/ }).click();
      await expect(inlineDb.locator("tbody tr")).toHaveCount(1);
      const scoreInput = inlineDb.getByLabel(/^Score row/);
      await scoreInput.fill("4");
      await scoreInput.blur();
      await expect(inlineDb.locator("tbody tr").first()).toContainText("8");

      await inlineDb.hover();
      await inlineDb.getByRole("link", { name: /Open full database/ }).click();
      await expect(page).toHaveURL(/\/app\/db\//);
      await page.getByRole("button", { name: "Add property", exact: true }).click();
      const dialog = page.getByRole("dialog", { name: /Properties - / });
      await dialog.getByRole("button", { name: "Edit formula Double" }).click();
      await dialog.getByLabel("Formula expression for Double").fill('prop("Score") * 3');
      await dialog.getByRole("button", { name: "Save", exact: true }).click();
      await expect(page.getByText("Formula updated.")).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(page.locator("table.data-table tbody")).toContainText("12");
    } finally {
      const all = (await (await page.request.get(`/api/workspaces/${workspaceId}/pages`)).json()) as {
        pages: Array<{ id: string; parentId: string | null }>;
      };
      for (const item of all.pages.filter((item) => item.id === pageId || item.parentId === pageId)) {
        await page.request.delete(`/api/pages/${item.id}/permanent`, {
          headers: { "x-csrf-token": session.csrfToken },
        });
      }
    }
  });

  test("simple table controls, page duplicate, comments and version restore", async ({ page }) => {
    test.setTimeout(120_000);
    const session = await openDemoApp(page);
    const ws = (await (await page.request.get("/api/workspaces")).json()) as { workspaces: Array<{ id: string }> };
    const workspaceId = ws.workspaces[0]!.id;
    const created = await apiPost<{ page: { id: string } }>(
      page.request,
      `/api/workspaces/${workspaceId}/pages`,
      { title: "Interactions E2E", text: "First line" },
      session.csrfToken,
    );
    const pageId = created.page.id;
    let duplicateId: string | null = null;
    let backlinkId: string | null = null;
    try {
      await page.goto(`/app/page/${pageId}`);
      await expect(page.getByLabel("Page title")).toHaveValue("Interactions E2E");
      const first = page.locator(".block-editable").first();
      await first.click();
      await page.keyboard.press("Enter");
      await expect(page.locator(".block-editable")).toHaveCount(2);
      await expect(page.locator(".block-editable").nth(1)).toBeFocused();
      await page.keyboard.type("/");
      const filter = page.getByLabel("Filter commands");
      await expect(filter).toBeVisible();
      await filter.fill("Simple table");
      await filter.press("Enter");
      await expect(page.locator(".simple-table-block")).toBeVisible();
      await expect(page.locator(".simple-table-view")).toBeVisible();
      await page.locator(".simple-table-view").click();
      await expect(page.getByLabel("Cell 1,1")).toBeVisible();
      await page.getByRole("button", { name: "Row", exact: true }).click();
      await expect(page.getByLabel("Cell 3,2")).toBeVisible();
      await page.getByRole("button", { name: "Column", exact: true }).click();
      await expect(page.getByLabel("Cell 3,3")).toBeVisible();
      await page.getByLabel("Cell 1,1").fill("Header");
      await page.getByLabel("Cell 1,1").blur();
      await expect(page.locator(".simple-table-view")).toBeVisible();
      await page.locator(".simple-table-view").click();
      await page.getByRole("button", { name: "Last row", exact: true }).click();
      await expect(page.getByLabel("Cell 3,3")).toHaveCount(0);
      await page.getByRole("button", { name: "Last column", exact: true }).click();
      await expect(page.getByLabel("Cell 1,3")).toHaveCount(0);
      await page.waitForTimeout(400);

      await page.getByRole("button", { name: "More actions" }).click();
      await page.getByRole("menuitem", { name: "Duplicate page" }).click();
      await expect(page.getByText("Page duplicated.")).toBeVisible();
      await expect(page).not.toHaveURL(new RegExp(`${pageId}$`));
      duplicateId = page.url().split("/").pop() ?? null;
      await expect(page.getByLabel("Page title")).toHaveValue("Interactions E2E (copy)");
      await expect(page.locator(".simple-table-view")).toBeVisible();
      await page.locator(".simple-table-view").click();
      await expect(page.getByLabel("Cell 1,1")).toHaveValue("Header");
      await expect(page.locator(".block-editable").first()).toContainText("First line");

      await page.goto(`/app/page/${pageId}`);
      await expect(page.getByLabel("Page title")).toHaveValue("Interactions E2E");
      await page.getByRole("button", { name: "Comments" }).click();
      const comments = page.getByRole("dialog", { name: "Comments" });
      await expect(comments).toBeVisible();
      await comments.getByLabel("New comment").fill("Looks good");
      await comments.getByRole("button", { name: "Comment", exact: true }).click();
      await expect(comments.getByText("Looks good")).toBeVisible();
      await comments
        .getByRole("button", { name: /React with/ })
        .first()
        .click();
      await expect(comments.locator(".comment-actions .chip")).toHaveCount(1);
      await comments.getByRole("button", { name: "Resolve" }).click();
      await expect(comments.getByText("Looks good")).toHaveCount(0);
      await comments.getByLabel("Show resolved").check();
      await expect(comments.getByText("Looks good")).toBeVisible();
      await expect(comments.getByText("Resolved", { exact: true })).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(comments).toBeHidden();

      await page.getByRole("button", { name: "More actions" }).click();
      await page.getByRole("menuitem", { name: "History" }).click();
      const history = page.getByRole("dialog", { name: "Version history" });
      await expect(history).toBeVisible();
      await history.getByPlaceholder("Version label (e.g. before review)").fill("before edit");
      await history.getByRole("button", { name: "Save version" }).click();
      await expect(page.getByText("Version saved.")).toBeVisible();
      await expect(history.getByText("before edit")).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(history).toBeHidden();

      await page.locator(".block-editable").first().click();
      await page.keyboard.press("End");
      await page.keyboard.type(" edited");
      await page.getByLabel("Page title").click();
      await page.waitForTimeout(500);

      await page.getByRole("button", { name: "More actions" }).click();
      await page.getByRole("menuitem", { name: "History" }).click();
      const historyAgain = page.getByRole("dialog", { name: "Version history" });
      const savedRow = historyAgain.locator(".item-row", { hasText: "before edit" });
      await expect(savedRow).toBeVisible();
      await savedRow.getByRole("button", { name: "Restore" }).click();
      const restoreDialog = page.getByRole("dialog", { name: "Restore version" });
      await expect(restoreDialog).toBeVisible();
      await restoreDialog.getByRole("button", { name: "Restore", exact: true }).click();
      await expect(page.getByText("Version restored.")).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(historyAgain).toBeHidden();
      await expect(page.locator(".block-editable").first()).toHaveText("First line");

      const linking = await apiPost<{ page: { id: string } }>(
        page.request,
        `/api/workspaces/${workspaceId}/pages`,
        { title: "Backlink Source E2E", text: "See [[Interactions E2E]] for context" },
        session.csrfToken,
      );
      backlinkId = linking.page.id;
      await page.getByRole("button", { name: "More actions" }).click();
      await page.getByRole("menuitem", { name: /Backlinks/ }).click();
      const backlinks = page.getByRole("dialog", { name: "Backlinks and references" });
      await expect(backlinks).toBeVisible();
      await expect(backlinks.getByText("Backlink Source E2E")).toBeVisible();
      await expect(backlinks.getByText(/See \[\[Interactions E2E\]\]/)).toBeVisible();
      await page.keyboard.press("Escape");
    } finally {
      for (const id of [pageId, duplicateId, backlinkId].filter((value): value is string => Boolean(value))) {
        await page.request.delete(`/api/pages/${id}/permanent`, {
          headers: { "x-csrf-token": session.csrfToken },
        });
      }
    }
  });

  test("drag block reorder, comment mention suggestions and configurable button block", async ({ page }) => {
    const session = await openDemoApp(page);
    const ws = (await (await page.request.get("/api/workspaces")).json()) as { workspaces: Array<{ id: string }> };
    const workspaceId = ws.workspaces[0]!.id;
    const created = await apiPost<{ page: { id: string } }>(
      page.request,
      `/api/workspaces/${workspaceId}/pages`,
      { title: "Mentions and drag E2E", text: "Alpha" },
      session.csrfToken,
    );
    const pageId = created.page.id;
    try {
      const detail = ((await await page.request.get(`/api/page-x`).catch(() => null)) ?? null) as unknown;
      void detail;
      const firstBlockId = (await (await page.request.get(`/api/pages/${pageId}`)).json()) as {
        blocks: Array<{ id: string }>;
      };
      await apiPost(
        page.request,
        `/api/pages/${pageId}/blocks`,
        { type: "paragraph", richText: [{ text: "Beta" }], afterBlockId: firstBlockId.blocks[0]!.id },
        session.csrfToken,
      );
      await page.goto(`/app/page/${pageId}`);
      await expect(page.getByLabel("Page title")).toHaveValue("Mentions and drag E2E");
      const editable = page.locator(".block-editable");
      await expect(editable).toHaveCount(2);
      await expect(editable.nth(0)).toHaveText("Alpha");
      await expect(editable.nth(1)).toHaveText("Beta");

      await page.locator(".block-drag-handle").nth(1).dragTo(page.locator(".block-row").first());
      await expect(editable.nth(0)).toHaveText("Beta");
      await expect(editable.nth(1)).toHaveText("Alpha");
      await expect(page.locator(".block-list")).not.toContainText("blk_");

      const secondRow = page.locator(".block-row").nth(1);
      const secondRowBox = await secondRow.boundingBox();
      expect(secondRowBox).toBeTruthy();
      await page
        .locator(".block-drag-handle")
        .first()
        .dragTo(secondRow, {
          targetPosition: { x: Math.min(320, secondRowBox!.width - 20), y: secondRowBox!.height - 4 },
        });
      await expect(editable.nth(0)).toHaveText("Alpha");
      await expect(editable.nth(1)).toHaveText("Beta");
      await expect(page.locator(".block-list")).not.toContainText("blk_");

      await page.getByRole("button", { name: "Comments" }).click();
      const comments = page.getByRole("dialog", { name: "Comments" });
      await expect(comments).toBeVisible();
      const commentBox = comments.getByLabel("New comment");
      await commentBox.fill("@Lum");
      const suggestions = comments.getByRole("listbox", { name: "Mention suggestions" });
      await expect(suggestions).toBeVisible();
      await suggestions.getByRole("option", { name: /Lume User/ }).click();
      await expect(commentBox).toHaveValue("@Lume User ");
      await page.keyboard.type("please review");
      await comments.getByRole("button", { name: "Comment", exact: true }).click();
      await expect(comments.getByText("@Lume User please review")).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(comments).toBeHidden();

      await page.getByRole("button", { name: "Add block" }).click();
      await expect(editable).toHaveCount(3);
      await expect(editable.last()).toBeFocused();
      await page.keyboard.type("/");
      const filter = page.getByLabel("Filter commands");
      await expect(filter).toBeVisible();
      await filter.fill("Button");
      await filter.press("Enter");
      const buttonBlock = page.locator(".button-block");
      await expect(buttonBlock).toBeVisible();
      await buttonBlock.hover();
      await buttonBlock.getByRole("button", { name: "Configure button" }).click();
      const labelInput = buttonBlock.getByLabel("Button label");
      await labelInput.fill("Say hello");
      await labelInput.blur();
      await buttonBlock.getByRole("button", { name: "Add action" }).click();
      const actionTypeTrigger = buttonBlock.getByLabel("Button action type 1");
      await expect(actionTypeTrigger).toBeVisible();
      await expect(actionTypeTrigger.locator(".select-menu-trigger-icon svg")).toBeVisible();
      await actionTypeTrigger.click();
      const actionMenu = buttonBlock.getByRole("listbox", { name: "Button action type 1" });
      await expect(actionMenu).toBeVisible();
      await expect(actionMenu.locator(".select-menu-option-icon svg").first()).toBeVisible();
      for (const label of [
        "Insert blocks",
        "Add page to",
        "Edit pages in",
        "Send notification to",
        "Send mail to",
        "Send webhook",
        "Show confirmation",
        "Open page",
        "Open URL",
        "Define variables",
      ]) {
        await expect(actionMenu.getByRole("option", { name: new RegExp(label) })).toBeVisible();
      }
      await expect(actionMenu).not.toContainText("Slack");
      await page.keyboard.press("Escape");
      await expect(actionMenu).toBeHidden();
      const actionValue = buttonBlock.getByLabel("Button action value 1");
      await actionValue.fill("Hello from button");
      await actionValue.blur();
      await expect(buttonBlock.getByText("When", { exact: true })).toBeVisible();
      await expect(buttonBlock.getByText("The button is clicked")).toBeVisible();
      await expect(buttonBlock.getByText("Do", { exact: true })).toBeVisible();
      await buttonBlock.getByRole("button", { name: "Done" }).click();
      await expect(buttonBlock.getByLabel("Button label")).toHaveCount(0);
      const runButton = buttonBlock.getByRole("button", { name: /Say hello/ });
      await expect(runButton).toBeVisible();
      await runButton.click();
      await expect(page.getByText("Button executed.")).toBeVisible();
      await expect(page.locator(".block-editable", { hasText: "Hello from button" })).toBeVisible();
      const mentionBlock = await apiPost<{ block: { id: string } }>(
        page.request,
        `/api/pages/${pageId}/blocks`,
        { type: "bookmark", content: { url: `${new URL(page.url()).origin}/app/page/${pageId}` } },
        session.csrfToken,
      );
      expect(mentionBlock.block.id).toBeTruthy();
      await page.reload();
      const mentionCard = page.locator(".page-mention-card");
      await expect(mentionCard).toBeVisible();
      await expect(mentionCard).toHaveAttribute("href", `/app/page/${pageId}`);
      await expect(mentionCard).toContainText("Mentions and drag E2E");
      await expect(mentionCard).toContainText("Page mention");
      await expect(page.getByLabel("Bookmark URL")).toHaveCount(0);
    } finally {
      await page.request.delete(`/api/pages/${pageId}/permanent`, {
        headers: { "x-csrf-token": session.csrfToken },
      });
    }
  });

  test("multi-block Markdown paste fills the current block and inserts the rest", async ({ page }) => {
    const session = await openDemoApp(page);
    const ws = (await (await page.request.get("/api/workspaces")).json()) as {
      workspaces: Array<{ id: string }>;
    };
    const created = await apiPost<{ page: { id: string } }>(
      page.request,
      `/api/workspaces/${ws.workspaces[0]!.id}/pages`,
      { title: "Paste Markdown E2E" },
      session.csrfToken,
    );
    const pageId = created.page.id;
    try {
      await page.goto(`/app/page/${pageId}`);
      const first = page.locator(".block-editable").first();
      await first.click();
      await page.evaluate(() => {
        const element = document.querySelector(".block-editable");
        const transfer = new DataTransfer();
        transfer.setData("text/plain", "# Pasted Title\n\nPasted paragraph\n\n1. First step\n2. Second step");
        element?.dispatchEvent(
          new ClipboardEvent("paste", { clipboardData: transfer, bubbles: true, cancelable: true }),
        );
      });
      await expect(page.locator('[aria-label="Block heading_1"]')).toContainText("Pasted Title");
      await expect(page.locator('[aria-label="Block paragraph"]')).toContainText("Pasted paragraph");
      await expect(page.locator('[aria-label="Block numbered_list_item"]')).toHaveCount(2);
      await expect(page.locator(".block-number-marker").first()).toHaveText("1.");
      await expect(page.locator(".block-number-marker").nth(1)).toHaveText("2.");
      await expect(page.locator(".block-editable")).toHaveCount(4);
      await page.reload();
      await expect(page.locator('[aria-label="Block heading_1"]')).toContainText("Pasted Title");
      await expect(page.locator('[aria-label="Block paragraph"]')).toContainText("Pasted paragraph");
      await expect(page.locator('[aria-label="Block numbered_list_item"]')).toHaveCount(2);
      const detail = (await (await page.request.get(`/api/pages/${pageId}`)).json()) as {
        blocks: Array<{ type: string; richText?: Array<{ text: string }> }>;
      };
      expect(detail.blocks.map((block) => block.type)).toEqual([
        "heading_1",
        "paragraph",
        "numbered_list_item",
        "numbered_list_item",
      ]);
      expect(detail.blocks[0]?.richText?.map((span) => span.text).join("")).toBe("Pasted Title");
    } finally {
      await page.request.delete(`/api/pages/${pageId}/permanent`, {
        headers: { "x-csrf-token": session.csrfToken },
      });
    }
  });

  test("columns layout and synced block copies", async ({ page }) => {
    const session = await openDemoApp(page);
    const ws = (await (await page.request.get("/api/workspaces")).json()) as { workspaces: Array<{ id: string }> };
    const workspaceId = ws.workspaces[0]!.id;
    const created = await apiPost<{ page: { id: string } }>(
      page.request,
      `/api/workspaces/${workspaceId}/pages`,
      { title: "Columns and sync E2E" },
      session.csrfToken,
    );
    const pageId = created.page.id;
    try {
      await page.goto(`/app/page/${pageId}`);
      await expect(page.getByLabel("Page title")).toHaveValue("Columns and sync E2E");
      const first = page.locator(".block-editable").first();
      await first.click();
      await page.keyboard.type("/");
      const filter = page.getByLabel("Filter commands");
      await expect(filter).toBeVisible();
      await filter.fill("Columns");
      await filter.press("Enter");
      const columns = page.locator(".block-columns .block-column");
      await expect(columns).toHaveCount(2);
      const leftEditable = columns.nth(0).locator(".block-editable").first();
      const rightEditable = columns.nth(1).locator(".block-editable").first();
      await expect(leftEditable).toBeFocused();
      await page.keyboard.type("Left column");
      await rightEditable.click();
      await page.keyboard.type("Right column");
      const leftBox = await leftEditable.boundingBox();
      const rightBox = await rightEditable.boundingBox();
      expect(leftBox && rightBox).toBeTruthy();
      expect(Math.abs(leftBox!.y - rightBox!.y)).toBeLessThan(12);
      expect(rightBox!.x).toBeGreaterThan(leftBox!.x + 40);
      await leftEditable.click();
      await page.keyboard.press("End");
      await page.keyboard.press("Enter");
      await expect(columns.nth(0).locator(".block-editable")).toHaveCount(2);
      const leftSecond = columns.nth(0).locator(".block-editable").nth(1);
      await expect(leftSecond).toBeFocused();
      await page.keyboard.type("Left second");
      await expect(leftSecond).toHaveText("Left second");
      await expect(columns.nth(1).locator(".block-editable").first()).toHaveText("Right column");

      await page.getByRole("button", { name: "Add block" }).click();
      const blocks = page.locator(".block-editable");
      await expect(blocks.last()).toBeFocused();
      await page.keyboard.type("/");
      const syncFilter = page.getByLabel("Filter commands");
      await syncFilter.fill("Synced block");
      await syncFilter.press("Enter");
      const synced = page.locator(".block-synced");
      await expect(synced).toHaveCount(1);
      const source = synced.locator(".block-editable");
      await expect(source).toBeFocused();
      await page.keyboard.type("Shared text");
      await source.blur();
      await page.waitForTimeout(400);

      const originalRow = page.locator(".block-row", { has: source });
      await originalRow.hover();
      await originalRow.getByRole("button", { name: "Block options" }).click();
      await page.getByRole("button", { name: /Sync as copy/ }).click();
      await expect(page.getByText("Synced block created.")).toBeVisible();
      await expect(synced).toHaveCount(2);
      await expect(synced.nth(1)).toContainText("Shared text");

      await source.click();
      await page.keyboard.press("End");
      await page.keyboard.type(" updated");
      await source.blur();
      await expect(synced.nth(1)).toContainText("Shared text updated");

      const copyRow = page.locator(".block-row").last();
      await copyRow.hover();
      await copyRow.getByRole("button", { name: "Block options" }).click();
      await page.getByRole("button", { name: "Unsync", exact: true }).click();
      await expect(page.getByText("Block unsynced.")).toBeVisible();
      await expect(synced).toHaveCount(1);
      const detachedRow = page.locator(".block-row").last();
      const detached = detachedRow.locator(".block-editable");
      await expect(detached).toContainText("Shared text updated");
      await expect(detached).toHaveAttribute("contenteditable", "true");

      await source.click();
      await page.keyboard.press("End");
      await page.keyboard.type(" again");
      await source.blur();
      await expect(synced).toContainText("Shared text updated again");
      await expect(detached).toContainText("Shared text updated");
      await expect(detached).not.toContainText("again");

      const sourceRow = page.locator(".block-row", { has: source });
      await sourceRow.hover();
      await sourceRow.getByRole("button", { name: "Block options" }).click();
      await page.getByRole("button", { name: /Sync as copy/ }).click();
      await expect(page.getByText("Synced block created.")).toBeVisible();
      await expect(synced).toHaveCount(2);

      const newCopyRow = page
        .locator(".block-row")
        .filter({ has: page.locator(".block-synced") })
        .nth(1);
      await newCopyRow.hover();
      await newCopyRow.getByRole("button", { name: "Block options" }).click();
      const deleteCopy = page.getByRole("button", { name: /Delete block/ });
      await expect(deleteCopy).toBeEnabled();
      await deleteCopy.click();
      const deleteDialog = page.getByRole("dialog", { name: "Delete block" });
      await deleteDialog.getByRole("button", { name: "Delete", exact: true }).click();
      await expect(synced).toHaveCount(1);
      await expect(synced.first()).toContainText("Shared text updated again");
    } finally {
      await page.request.delete(`/api/pages/${pageId}/permanent`, {
        headers: { "x-csrf-token": session.csrfToken },
      });
    }
  });

  test("tabs block switches panels and keeps content per tab", async ({ page }) => {
    const session = await openDemoApp(page);
    const ws = (await (await page.request.get("/api/workspaces")).json()) as { workspaces: Array<{ id: string }> };
    const workspaceId = ws.workspaces[0]!.id;
    const created = await apiPost<{ page: { id: string } }>(
      page.request,
      `/api/workspaces/${workspaceId}/pages`,
      { title: "Tabs E2E" },
      session.csrfToken,
    );
    const pageId = created.page.id;
    try {
      await page.goto(`/app/page/${pageId}`);
      await expect(page.getByLabel("Page title")).toHaveValue("Tabs E2E");
      await page.locator(".block-editable").first().click();
      await page.keyboard.type("/");
      const filter = page.getByLabel("Filter commands");
      await expect(filter).toBeVisible();
      await filter.fill("Tabs");
      await filter.press("Enter");
      const tablist = page.getByRole("tablist", { name: "Tabs" });
      await expect(tablist).toBeVisible();
      await expect(tablist.getByRole("tab")).toHaveCount(2);
      const firstPanelEditable = page.locator(".block-tab-panel .block-editable").first();
      await expect(firstPanelEditable).toBeFocused();
      await page.keyboard.type("Content one");
      await tablist.getByRole("tab", { name: "Tab 2" }).click();
      const secondPanelEditable = page.locator(".block-tab-panel .block-editable").first();
      await secondPanelEditable.click();
      await page.keyboard.type("Content two");
      await expect(page.locator(".block-tab-panel")).toContainText("Content two");
      await tablist.getByRole("tab", { name: "Tab 1" }).click();
      await expect(page.locator(".block-tab-panel")).toContainText("Content one");
      await page.locator(".block-tabs").hover();
      await page.getByLabel("Active tab label").fill("Overview");
      await expect(tablist.getByRole("tab", { name: "Overview" })).toBeVisible();
    } finally {
      await page.request.delete(`/api/pages/${pageId}/permanent`, {
        headers: { "x-csrf-token": session.csrfToken },
      });
    }
  });

  test("selection toolbar, inline AI edit and slash menu icons with full block catalog", async ({ page }) => {
    const session = await openDemoApp(page);
    const ws = (await (await page.request.get("/api/workspaces")).json()) as { workspaces: Array<{ id: string }> };
    const workspaceId = ws.workspaces[0]!.id;
    const receivedBodies: string[] = [];
    const fakeProvider = http.createServer((req, res) => {
      let body = "";
      req.on("data", (chunk) => {
        body += chunk;
      });
      req.on("end", () => {
        receivedBodies.push(body);
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ choices: [{ message: { content: "Edited by AI." } }] }));
      });
    });
    await new Promise<void>((resolve) => fakeProvider.listen(0, "127.0.0.1", () => resolve()));
    const address = fakeProvider.address();
    if (!address || typeof address === "string") throw new Error("Fake AI provider has no port");
    const created = await apiPost<{ page: { id: string } }>(
      page.request,
      `/api/workspaces/${workspaceId}/pages`,
      { title: "Selection and slash E2E" },
      session.csrfToken,
    );
    const pageId = created.page.id;
    const selectText = async (locator: ReturnType<typeof page.locator>, text: string) => {
      await locator.evaluate((element, target) => {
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
      }, text);
    };
    try {
      await page.goto(`/app/page/${pageId}`);
      await expect(page.getByLabel("Page title")).toHaveValue("Selection and slash E2E");
      const firstEditable = page.locator(".block-editable").first();
      await firstEditable.click();
      await page.keyboard.type("/");
      const filter = page.getByLabel("Filter commands");
      await expect(filter).toBeVisible();
      await expect(page.locator(".slash-menu .slash-icon svg").first()).toBeVisible();
      expect(await page.locator(".slash-menu .slash-icon svg").count()).toBeGreaterThanOrEqual(20);
      await filter.fill("PDF");
      await expect(page.locator(".slash-menu").getByRole("option", { name: /PDF/ })).toBeVisible();
      await filter.fill("Board view");
      await expect(page.locator(".slash-menu").getByRole("option", { name: /Board view/ })).toBeVisible();
      await filter.fill("Heading 4");
      await filter.press("Enter");
      const heading4 = page.locator('[aria-label="Block heading_4"]');
      await expect(heading4).toBeVisible();
      await expect(heading4).toBeFocused();
      await page.keyboard.type("Dashboard title");
      await expect(heading4).toContainText("Dashboard title");

      const headingId = await heading4.getAttribute("data-block-id");
      await apiPost(
        page.request,
        `/api/pages/${pageId}/blocks`,
        { type: "paragraph", text: "Hello world from Lume", afterBlockId: headingId },
        session.csrfToken,
      );
      await page.reload();
      const paragraph = page.locator('[aria-label="Block paragraph"]');
      await expect(paragraph).toContainText("Hello world from Lume");
      await selectText(paragraph, "Hello");
      const selectionToolbar = page.getByRole("toolbar", { name: "Selection menu" });
      await expect(selectionToolbar).toBeVisible();
      for (const label of [
        "Text color",
        "Bold",
        "Italic",
        "Underline",
        "Strikethrough",
        "Inline code",
        "Link",
        "Clear formatting",
      ]) {
        await expect(selectionToolbar.getByRole("button", { name: label, exact: true })).toBeVisible();
      }
      await expect(selectionToolbar.getByRole("button", { name: "Comment" })).toBeVisible();
      for (const skill of ["Improve writing", "Proofread", "Explain", "Reformat"]) {
        await expect(selectionToolbar.getByRole("menuitem", { name: skill })).toBeVisible();
      }
      await expect(selectionToolbar.getByRole("button", { name: "Edit with AI" })).toBeVisible();

      await selectionToolbar.getByRole("button", { name: "Bold", exact: true }).click();
      await expect(paragraph.locator("strong")).toHaveText("Hello");
      await selectionToolbar.getByRole("button", { name: "Text color", exact: true }).click();
      await selectionToolbar.getByRole("button", { name: "Text color blue" }).click();
      await expect(paragraph.locator('[data-color="blue"]')).toContainText("Hello");

      await selectionToolbar.getByRole("button", { name: /Turn into Text/ }).click();
      await page.getByRole("menuitem", { name: "Heading 2", exact: true }).click();
      await expect(selectionToolbar).toBeHidden();
      const heading2 = page.locator('[aria-label="Block heading_2"]');
      await expect(heading2).toContainText("Hello world from Lume");

      await selectText(heading2, "Hello");
      await expect(selectionToolbar).toBeVisible();
      await selectionToolbar.getByRole("button", { name: "Comment" }).click();
      const commentsDialog = page.getByRole("dialog", { name: "Comments" });
      await expect(commentsDialog).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(commentsDialog).toBeHidden();

      const configured = await page.request.put(`/api/workspaces/${workspaceId}/ai/config`, {
        headers: { "x-csrf-token": session.csrfToken },
        data: {
          provider: "openai",
          apiKey: "sk-selection-e2e",
          baseUrl: `http://127.0.0.1:${address.port}/v1`,
          model: "gpt-selection-e2e",
        },
      });
      expect(configured.ok(), await configured.text()).toBeTruthy();
      await selectText(heading2, "Hello");
      await expect(selectionToolbar).toBeVisible();
      await selectionToolbar.getByRole("button", { name: "Edit with AI" }).click();
      const aiInput = page.getByLabel("Edit with AI");
      await expect(aiInput).toBeVisible();
      await aiInput.fill("Make it short");
      const selectionWritePromise = page.waitForRequest(
        (request) =>
          request.url().includes(`/api/workspaces/${workspaceId}/ai/write`) &&
          request.method() === "POST" &&
          (request.postData() ?? "").includes("Make it short"),
      );
      await aiInput.press("Enter");
      const selectionWritePayload = (await selectionWritePromise).postDataJSON() as {
        pageId?: string;
        text?: string;
      };
      expect(selectionWritePayload.pageId).toBe(pageId);
      expect(selectionWritePayload.text).toContain("Hello");
      await expect(heading2).toContainText("Edited by AI.");
      await expect(page.getByRole("toolbar", { name: "Selection menu" })).toBeHidden();
      expect(receivedBodies.some((body) => body.includes("Make it short") && body.includes("Hello"))).toBe(true);
    } finally {
      await page.request
        .put(`/api/workspaces/${workspaceId}/ai/config`, {
          headers: { "x-csrf-token": session.csrfToken },
          data: { provider: "none" },
        })
        .catch(() => undefined);
      await page.request.delete(`/api/pages/${pageId}/permanent`, {
        headers: { "x-csrf-token": session.csrfToken },
      });
      await new Promise<void>((resolve) => fakeProvider.close(() => resolve()));
    }
  });

  test("selection toolbar stays inside the viewport when Turn into expands near the bottom", async ({ page }) => {
    const session = await openDemoApp(page);
    const ws = (await (await page.request.get("/api/workspaces")).json()) as {
      workspaces: Array<{ id: string }>;
    };
    const content = Array.from({ length: 9 }, (_, index) => ({
      type: "paragraph",
      richText: [{ text: index === 8 ? "Simulador 3D de reparo de videogames" : `Filler block ${index + 1}` }],
    }));
    const created = await apiPost<{ page: { id: string } }>(
      page.request,
      `/api/workspaces/${ws.workspaces[0]!.id}/pages`,
      { title: "Selection viewport E2E", content },
      session.csrfToken,
    );
    const pageId = created.page.id;
    try {
      await page.setViewportSize({ width: 1000, height: 620 });
      await page.goto(`/app/page/${pageId}`);
      const target = page.locator(".block-editable").last();
      await target.scrollIntoViewIfNeeded();
      await target.click();
      await page.keyboard.press("End");
      await target.evaluate((element) => {
        const range = document.createRange();
        range.selectNodeContents(element);
        const selection = window.getSelection();
        selection?.removeAllRanges();
        selection?.addRange(range);
        document.dispatchEvent(new Event("selectionchange"));
      });
      const toolbar = page.getByRole("toolbar", { name: "Selection menu" });
      await expect(toolbar).toBeVisible();
      await toolbar.getByRole("button", { name: /Turn into/ }).click();
      await expect(page.getByRole("menuitem", { name: "Heading 1", exact: true })).toBeVisible();
      const box = await toolbar.boundingBox();
      expect(box).toBeTruthy();
      expect(box!.y).toBeGreaterThanOrEqual(8);
      expect(box!.y + box!.height).toBeLessThanOrEqual(612);
      await page.getByRole("menuitem", { name: "Heading 1", exact: true }).click();
      await expect(page.locator('[aria-label="Block heading_1"]')).toContainText("Simulador");
    } finally {
      await page.request.delete(`/api/pages/${pageId}/permanent`, {
        headers: { "x-csrf-token": session.csrfToken },
      });
    }
  });

  test("pages can be nested arbitrarily deep, created as subpages and moved into other pages", async ({ page }) => {
    const session = await openDemoApp(page);
    const ws = (await (await page.request.get("/api/workspaces")).json()) as {
      workspaces: Array<{ id: string }>;
    };
    const workspaceId = ws.workspaces[0]!.id;
    const createdIds: string[] = [];
    const createPageViaApi = async (payload: Record<string, unknown>) => {
      const result = await apiPost<{ page: { id: string } }>(
        page.request,
        `/api/workspaces/${workspaceId}/pages`,
        payload,
        session.csrfToken,
      );
      createdIds.push(result.page.id);
      return result.page.id;
    };
    const rootId = await createPageViaApi({ title: "Nest Root", text: "Root page" });
    const dragSourceId = await createPageViaApi({ title: "Nest Drag Source", text: "Dragged page" });
    let parentId = rootId;
    for (let level = 1; level <= 5; level += 1) {
      parentId = await createPageViaApi({
        title: `Nest Level ${level}`,
        parentType: "page",
        parentId,
      });
    }
    try {
      await page.goto(`/app/page/${dragSourceId}`);
      await expect(page.locator(".sidebar .page-tree-item", { hasText: "Nest Root" })).toBeVisible();
      const deepItem = page.locator(".sidebar .page-tree-item", { hasText: "Nest Level 5" });
      await expect(deepItem).toBeVisible();
      const rootItem = page
        .locator(".sidebar .page-tree-item")
        .filter({ hasText: /^.*Nest Root$/ })
        .first();
      const rootPadding = await rootItem.evaluate((element) =>
        Number.parseFloat(getComputedStyle(element).paddingLeft),
      );
      const deepPadding = await deepItem.evaluate((element) =>
        Number.parseFloat(getComputedStyle(element).paddingLeft),
      );
      expect(deepPadding).toBeGreaterThan(rootPadding + 40);

      const rootRow = page.locator(".page-tree-row", { hasText: "Nest Root" });
      await rootRow.hover();
      await rootRow.getByRole("button", { name: "Add subpage inside Nest Root" }).click();
      await expect(page).toHaveURL(/\/app\/page\/(?!.*NestRoot)/);
      await expect(page.getByLabel("Page title")).toHaveValue("");
      await page.getByLabel("Page title").fill("Nest UI Child");
      await page.getByLabel("Page title").blur();
      const uiChildItem = page.locator(".sidebar .page-tree-item", { hasText: "Nest UI Child" });
      await expect(uiChildItem).toBeVisible();
      createdIds.push(new URL(page.url()).pathname.split("/").pop()!);
      const uiChildPadding = await uiChildItem.evaluate((element) =>
        Number.parseFloat(getComputedStyle(element).paddingLeft),
      );
      expect(uiChildPadding).toBeGreaterThan(rootPadding + 10);

      const sourceRow = page.locator(".page-tree-row", { hasText: "Nest Drag Source" });
      const targetRow = page.locator(".page-tree-row", { hasText: "Nest Root" });
      await sourceRow.dragTo(targetRow);
      await expect(page.getByText('Page moved inside "Nest Root".')).toBeVisible();
      const nestedSourceItem = page.locator(".sidebar .page-tree-item", { hasText: "Nest Drag Source" });
      await expect
        .poll(() => nestedSourceItem.evaluate((element) => Number.parseFloat(getComputedStyle(element).paddingLeft)))
        .toBeGreaterThan(rootPadding + 10);
      const moved = (await (await page.request.get(`/api/pages/${dragSourceId}`)).json()) as {
        page: { parentId: string | null; parentType: string };
      };
      expect(moved.page).toMatchObject({ parentId: rootId, parentType: "page" });
      await page.reload();
      await expect(page.locator(".sidebar .page-tree-item", { hasText: "Nest Drag Source" })).toBeVisible();
      await expect(page.locator(".sidebar .page-tree-item", { hasText: "Nest Level 5" })).toBeVisible();
    } finally {
      for (const id of [...createdIds].reverse()) {
        await page.request
          .delete(`/api/pages/${id}/permanent`, { headers: { "x-csrf-token": session.csrfToken } })
          .catch(() => undefined);
      }
    }
  });

  test("cross-block selection deletes selected text and merged blocks at once", async ({ page }) => {
    const session = await openDemoApp(page);
    const ws = (await (await page.request.get("/api/workspaces")).json()) as {
      workspaces: Array<{ id: string }>;
    };
    const created = await apiPost<{ page: { id: string } }>(
      page.request,
      `/api/workspaces/${ws.workspaces[0]!.id}/pages`,
      {
        title: "Cross block delete E2E",
        content: [
          { type: "paragraph", richText: [{ text: "Hello world" }] },
          { type: "paragraph", richText: [{ text: "Middle block" }] },
          { type: "paragraph", richText: [{ text: "Last paragraph" }] },
        ],
      },
      session.csrfToken,
    );
    const pageId = created.page.id;
    try {
      await page.goto(`/app/page/${pageId}`);
      const editables = page.locator(".block-editable");
      await expect(editables).toHaveCount(3);
      const helloPoint = await page.evaluate(() => {
        const node = document.querySelector(".block-editable")!.firstChild!;
        const range = document.createRange();
        range.setStart(node, 1);
        range.setEnd(node, 2);
        const rect = range.getBoundingClientRect();
        return { x: rect.left + 1, y: rect.top + rect.height / 2 };
      });
      const firstEditableBox = await editables.first().boundingBox();
      expect(firstEditableBox).toBeTruthy();
      await editables.first().dblclick({
        position: { x: helloPoint.x - firstEditableBox!.x, y: helloPoint.y - firstEditableBox!.y },
      });
      expect(await page.evaluate(() => window.getSelection()?.getRangeAt(0).toString())).toBe("Hello");
      await expect(page.getByRole("toolbar", { name: "Selection menu" })).toBeVisible();
      await editables.first().click();
      const firstBox = await editables.first().boundingBox();
      expect(firstBox).toBeTruthy();
      await page.mouse.move(firstBox!.x + 2, firstBox!.y + firstBox!.height / 2);
      await page.mouse.down();
      await page.mouse.move(firstBox!.x + Math.min(firstBox!.width - 2, 58), firstBox!.y + firstBox!.height / 2, {
        steps: 4,
      });
      await expect(page.getByRole("toolbar", { name: "Selection menu" })).toBeHidden();
      await page.mouse.up();
      await expect(page.getByRole("toolbar", { name: "Selection menu" })).toBeVisible();
      await editables.first().click();
      const dragPoints = await page.evaluate(() => {
        const nodes = Array.from(document.querySelectorAll<HTMLElement>(".block-editable"));
        const startRange = document.createRange();
        startRange.setStart(nodes[0]!.firstChild!, 6);
        startRange.setEnd(nodes[0]!.firstChild!, 7);
        const endRange = document.createRange();
        endRange.setStart(nodes[2]!.firstChild!, 4);
        endRange.setEnd(nodes[2]!.firstChild!, 5);
        const startRect = startRange.getBoundingClientRect();
        const endRect = endRange.getBoundingClientRect();
        return {
          start: { x: startRect.left + 1, y: startRect.top + startRect.height / 2 },
          end: { x: endRect.left + 1, y: endRect.top + endRect.height / 2 },
        };
      });
      await page.mouse.move(dragPoints.start.x, dragPoints.start.y);
      await page.mouse.down();
      await page.mouse.move(dragPoints.end.x, dragPoints.end.y, { steps: 8 });
      await expect(page.getByRole("toolbar", { name: "Text formatting" })).toBeHidden();
      await expect(page.getByRole("toolbar", { name: "Selection menu" })).toBeHidden();
      await page.mouse.up();
      await expect(page.getByRole("toolbar", { name: "Selection menu" })).toBeHidden();
      const selectedRange = await page.evaluate(() => {
        const selection = window.getSelection();
        const range = selection?.rangeCount ? selection.getRangeAt(0) : null;
        return {
          text: range?.toString(),
          startBlock: range?.startContainer.parentElement?.getAttribute("data-block-id"),
          endBlock: range?.endContainer.parentElement?.getAttribute("data-block-id"),
        };
      });
      expect(selectedRange.text).toBe("worldMiddle blockLast");
      expect(selectedRange.startBlock).not.toBe(selectedRange.endBlock);
      await page.keyboard.press("Backspace");
      await expect(editables).toHaveCount(1);
      await expect(editables.first()).toHaveText("Hello  paragraph");
      await expect
        .poll(async () => {
          const detail = (await (await page.request.get(`/api/pages/${pageId}`)).json()) as {
            blocks: Array<{ richText?: Array<{ text: string }> }>;
          };
          return detail.blocks.map((block) => (block.richText ?? []).map((span) => span.text).join("")).join("|");
        })
        .toBe("Hello  paragraph");
      await page.reload();
      await expect(page.locator(".block-editable")).toHaveCount(1);
      await expect(page.locator(".block-editable").first()).toHaveText("Hello  paragraph");
    } finally {
      await page.request.delete(`/api/pages/${pageId}/permanent`, {
        headers: { "x-csrf-token": session.csrfToken },
      });
    }
  });

  test("plus button adds blocks, block menu closes on field click, and image blocks accept links and uploads", async ({
    page,
  }) => {
    test.setTimeout(90_000);
    const session = await openDemoApp(page);
    const ws = (await (await page.request.get("/api/workspaces")).json()) as { workspaces: Array<{ id: string }> };
    const workspaceId = ws.workspaces[0]!.id;
    const created = await apiPost<{ page: { id: string } }>(
      page.request,
      `/api/workspaces/${workspaceId}/pages`,
      { title: "Media block E2E" },
      session.csrfToken,
    );
    const pageId = created.page.id;
    const png = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
      "base64",
    );
    try {
      await page.goto(`/app/page/${pageId}`);
      await expect(page.getByLabel("Page title")).toHaveValue("Media block E2E");
      const firstRow = page.locator(".block-row").first();
      await firstRow.hover();
      await firstRow.getByRole("button", { name: "Insert block below" }).click();
      await expect(page.getByLabel("Filter commands")).toBeVisible();
      await page.locator(".block-editable").first().dblclick();
      await expect(page.getByLabel("Filter commands")).toBeHidden();
      await expect(page.locator(".block-editable")).toHaveCount(2);

      const secondRow = page.locator(".block-row").nth(1);
      await secondRow.hover();
      await secondRow.getByRole("button", { name: "Block options" }).click();
      await expect(page.locator(".block-options-menu")).toBeVisible();
      await page.locator(".block-editable").first().dblclick();
      await expect(page.locator(".block-options-menu")).toBeHidden();

      const secondEditable = page.locator(".block-editable").nth(1);
      await secondEditable.click();
      await page.keyboard.type("/image");
      const filter = page.getByLabel("Filter commands");
      await expect(filter).toBeVisible();
      await filter.fill("Image");
      await filter.press("Enter");
      const media = page.locator(".block-media");
      await expect(media).toBeVisible();
      const urlInput = media.getByLabel("Media URL");
      const imageLink = new URL("/favicon.svg", page.url()).toString();
      await urlInput.fill(imageLink);
      await media.getByRole("button", { name: "Add image" }).click();
      const cleanImage = page.locator(".block-media-host img");
      await expect(cleanImage).toHaveAttribute("src", imageLink);
      await expect
        .poll(() => cleanImage.evaluate((element: HTMLImageElement) => element.naturalWidth))
        .toBeGreaterThan(0);
      await expect(page.locator(".block-media-host").getByLabel("Media URL")).toHaveCount(0);
      await expect(page.getByLabel("Image caption")).toBeHidden();
      await expect(page.getByRole("button", { name: "Change image" })).toBeHidden();
      await page.locator(".block-image-frame").click();
      await expect(page.getByLabel("Image caption")).toBeVisible();
      await page.getByRole("button", { name: "Change image" }).click();
      await expect(page.locator(".block-media").getByLabel("Media URL")).toBeVisible();
      await page
        .locator(".block-media")
        .getByLabel("Upload image")
        .setInputFiles({ name: "pixel.png", mimeType: "image/png", buffer: png });
      await expect(page.getByText("File uploaded.")).toBeVisible();
      await expect.poll(() => page.locator(".block-media-host img").getAttribute("src")).toContain("/api/files/");
      await expect
        .poll(() => page.locator(".block-media-host img").evaluate((element: HTMLImageElement) => element.naturalWidth))
        .toBeGreaterThan(0);
      await expect(page.locator(".block-media-host").getByLabel("Media URL")).toHaveCount(0);

      await page.reload();
      const persisted = page.locator(".block-media-host img");
      await expect(persisted).toBeVisible();
      await expect.poll(() => persisted.getAttribute("src")).toContain("/api/files/");
      await expect
        .poll(() => persisted.evaluate((element: HTMLImageElement) => element.naturalWidth))
        .toBeGreaterThan(0);
      await expect(page.locator(".block-media-host").getByLabel("Media URL")).toHaveCount(0);
      await expect(page.getByLabel("Image caption")).toBeHidden();
      await page.locator(".block-image-frame").click();
      await expect(page.getByLabel("Image caption")).toBeVisible();

      const caption = page.getByLabel("Image caption");
      await caption.fill("Study diagram");
      await caption.press("Enter");
      await expect(page.locator(".block-image-frame img")).toHaveAttribute("alt", "Study diagram");
      await page.getByRole("button", { name: "Medium", exact: true }).click();
      const imageFrame = page.locator(".block-image-frame");
      await expect(imageFrame).toHaveAttribute("data-width-percent", "75");
      const imageResizeHandle = page.getByRole("slider", { name: "Resize image" });
      await imageResizeHandle.focus();
      await page.keyboard.press("ArrowRight");
      await expect(imageFrame).toHaveAttribute("data-width-percent", "80");
      await page.getByRole("button", { name: "Small", exact: true }).click();
      await expect(imageFrame).toHaveAttribute("data-width-percent", "50");
      await expect(page.getByRole("button", { name: "Small", exact: true })).toHaveAttribute("aria-pressed", "true");
      await chooseSelectMenu(page, page, "Image crop", "16:9");
      await expect(imageFrame).toHaveAttribute("data-crop-aspect", "16:9");
      await expect(imageFrame).toHaveClass(/cropped/);
      await expect(imageFrame).toHaveCSS("aspect-ratio", "16 / 9");
      await expect(page.locator(".block-image-frame img")).toHaveCSS("object-fit", "cover");

      await page.reload();
      const reloadedFrame = page.locator(".block-image-frame");
      await expect(reloadedFrame).toHaveAttribute("data-width-percent", "50");
      await expect(reloadedFrame).toHaveAttribute("data-crop-aspect", "16:9");
      await expect(reloadedFrame).toHaveClass(/cropped/);
      await expect(page.getByLabel("Image caption")).toBeHidden();
      await expect(page.locator(".block-image-caption-display")).toHaveText("Study diagram");
      await expect(page.getByRole("button", { name: "Small", exact: true })).toBeHidden();
      await reloadedFrame.click();
      await expect(page.getByLabel("Image caption")).toBeVisible();
      await expect(page.getByLabel("Image caption")).toHaveValue("Study diagram");
      await expect(page.locator(".block-image-frame img")).toHaveAttribute("alt", "Study diagram");

      await page.getByRole("button", { name: /Share/ }).click();
      const shareDialog = page.getByRole("dialog", { name: "Share page" });
      await expect(shareDialog).toBeVisible();
      await chooseSelectMenu(page, shareDialog, "General access", "Anyone with the link");
      const publicCode = shareDialog.locator("code").first();
      await expect(publicCode).toContainText("/p/");
      const publicUrl = (await publicCode.textContent())!.trim();
      const publicPage = await page.context().newPage();
      await publicPage.goto(publicUrl);
      const publicFigure = publicPage.locator(".public-image-figure");
      await expect(publicFigure).toHaveClass(/cropped/);
      await expect(publicFigure).toHaveAttribute("style", /width:\s*50%/);
      const publicCropFrame = publicFigure.locator(".public-image-crop-frame");
      await expect(publicCropFrame).toHaveClass(/cropped/);
      await expect(publicCropFrame).toHaveAttribute("style", /aspect-ratio:\s*16\s*\/\s*9/);
      await expect(publicFigure.locator("img")).toHaveAttribute("alt", "Study diagram");
      await expect(publicFigure.locator("img")).toHaveCSS("object-fit", "cover");
      await expect(publicFigure.locator("figcaption")).toHaveText("Study diagram");
      await publicPage.close();
      await shareDialog.getByRole("button", { name: "Close" }).click();
    } finally {
      await page.request.delete(`/api/pages/${pageId}/permanent`, {
        headers: { "x-csrf-token": session.csrfToken },
      });
    }
  });
  test("locking a page makes it read-only for its owner until unlocked", async ({ page }) => {
    const session = await openDemoApp(page);
    const ws = (await (await page.request.get("/api/workspaces")).json()) as { workspaces: Array<{ id: string }> };
    const created = await apiPost<{ page: { id: string } }>(
      page.request,
      `/api/workspaces/${ws.workspaces[0]!.id}/pages`,
      { title: "Locked E2E Page", text: "Locked body text" },
      session.csrfToken,
    );
    const pageId = created.page.id;
    try {
      const detail = (await (await page.request.get(`/api/pages/${pageId}`)).json()) as {
        blocks: Array<{ id: string }>;
      };
      const blockId = detail.blocks[0]!.id;
      await page.goto(`/app/page/${pageId}`);
      await expect(page.getByLabel("Page title")).toHaveValue("Locked E2E Page");
      const editable = page.locator(".block-editable").first();
      await expect(editable).toContainText("Locked body text");
      await page.getByRole("button", { name: "More actions" }).click();
      await page.getByRole("menuitem", { name: "Lock page" }).click();
      await expect(page.getByText(/Page locked - read-only/)).toBeVisible();
      await expect(editable).toHaveAttribute("contenteditable", "false");
      await expect(page.getByLabel("Page title")).toHaveAttribute("readonly", "");
      await expect(page.getByRole("button", { name: "Add block" })).toHaveCount(0);
      await editable.click();
      await page.keyboard.type(" should not appear");
      await expect(editable).not.toContainText("should not appear");
      const blockedPatch = await page.request.patch(`/api/blocks/${blockId}`, {
        headers: { "x-csrf-token": session.csrfToken },
        data: { text: "Blocked while locked" },
      });
      expect(blockedPatch.status()).toBe(403);
      await page.getByRole("button", { name: "More actions" }).click();
      await page.getByRole("menuitem", { name: "Unlock page" }).click();
      await expect(page.getByText(/Page locked - read-only/)).toHaveCount(0);
      await expect(editable).toHaveAttribute("contenteditable", "true");
      await expect(page.getByRole("button", { name: "Add block" })).toBeVisible();
      await editable.click();
      await page.keyboard.press("End");
      await page.keyboard.type(" unlocked");
      await expect(editable).toContainText("unlocked");
      await page.getByLabel("Page title").click();
      await expect
        .poll(async () => {
          const response = await page.request.get(`/api/pages/${pageId}`);
          return JSON.stringify(await response.json());
        })
        .toContain("unlocked");
    } finally {
      await page.request.post(`/api/pages/${pageId}/unlock`, {
        headers: { "x-csrf-token": session.csrfToken },
      });
      await page.request.delete(`/api/pages/${pageId}`, {
        headers: { "x-csrf-token": session.csrfToken },
      });
    }
  });

  test("anchored comments with replies, copy link and move page flows", async ({ page }) => {
    const session = await openDemoApp(page);
    const ws = (await (await page.request.get("/api/workspaces")).json()) as { workspaces: Array<{ id: string }> };
    const workspaceId = ws.workspaces[0]!.id;
    const unique = Date.now();
    const targetTitle = `Move Target ${unique}`;
    const target = await apiPost<{ page: { id: string } }>(
      page.request,
      `/api/workspaces/${workspaceId}/pages`,
      { title: targetTitle },
      session.csrfToken,
    );
    const created = await apiPost<{ page: { id: string } }>(
      page.request,
      `/api/workspaces/${workspaceId}/pages`,
      { title: `Anchored Comments ${unique}`, text: "First anchored line" },
      session.csrfToken,
    );
    const pageId = created.page.id;
    const targetId = target.page.id;
    try {
      await page.goto(`/app/page/${pageId}`);
      const editable = page.locator(".block-editable").first();
      await expect(editable).toContainText("First anchored line");

      await page.getByRole("button", { name: "Copy link", exact: true }).click();
      await expect(page.getByText("Link copied.")).toBeVisible();

      await editable.click();
      await page.evaluate(() => {
        const element = document.querySelector(".block-editable");
        if (!element) throw new Error("Missing editable block");
        const range = document.createRange();
        range.selectNodeContents(element);
        const selection = window.getSelection();
        selection?.removeAllRanges();
        selection?.addRange(range);
        document.dispatchEvent(new Event("selectionchange"));
      });
      const toolbar = page.getByRole("toolbar", { name: "Selection menu" });
      await expect(toolbar).toBeVisible();
      await toolbar.getByRole("button", { name: "Comment", exact: true }).click();
      const comments = page.getByRole("dialog", { name: "Comments" });
      await expect(comments).toBeVisible();
      await expect(comments.getByText("Commenting on selected text")).toBeVisible();
      await expect(comments.locator(".comment-anchor-banner-quote")).toHaveText("First anchored line");
      await comments.getByLabel("New comment").fill("Anchored note");
      await comments.getByRole("button", { name: "Comment", exact: true }).click();
      await expect(comments.getByText("Anchored note")).toBeVisible();
      const anchorChip = comments.locator(".comment-anchor-chip").first();
      await expect(anchorChip).toContainText("First anchored line");
      await expect(anchorChip).not.toContainText("blk_");
      const detail = (await (await page.request.get(`/api/pages/${pageId}`)).json()) as {
        blocks: Array<{ id: string }>;
      };
      const blockId = detail.blocks[0]!.id;
      await expect
        .poll(async () => {
          const response = await page.request.get(`/api/pages/${pageId}/comments`);
          const body = (await response.json()) as {
            comments: Array<{ content: string; blockId: string | null; parentId: string | null }>;
          };
          return body.comments.find((comment) => comment.content === "Anchored note");
        })
        .toMatchObject({ blockId, parentId: null });

      const thread = comments.locator(".comment-thread").first();
      await thread.getByRole("button", { name: "Reply", exact: true }).click();
      await comments.getByLabel("Reply to Lume User").fill("Reply note");
      await comments.getByRole("button", { name: "Send reply" }).click();
      await expect(comments.locator(".comment-replies")).toContainText("Reply note");
      await expect
        .poll(async () => {
          const response = await page.request.get(`/api/pages/${pageId}/comments`);
          const body = (await response.json()) as {
            comments: Array<{ content: string; blockId: string | null; parentId: string | null }>;
          };
          const parent = body.comments.find((comment) => comment.content === "Anchored note");
          const reply = body.comments.find((comment) => comment.content === "Reply note");
          return Boolean(parent && reply?.parentId === parent.id && reply.blockId === blockId);
        })
        .toBe(true);

      await comments.getByRole("button", { name: "Comment on page" }).click();
      await expect(comments.locator(".comment-anchor-banner")).toHaveCount(0);
      await comments.getByLabel("New comment").fill("Page wide note");
      await comments.getByRole("button", { name: "Comment", exact: true }).click();
      await expect(comments.getByText("Page wide note")).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(comments).toBeHidden();

      await page.getByRole("button", { name: "More actions" }).click();
      await page.getByRole("menuitem", { name: "Move page" }).click();
      const moveDialog = page.getByRole("dialog", { name: "Move page" });
      await expect(moveDialog).toBeVisible();
      await chooseSelectMenu(page, moveDialog, "Move page destination", targetTitle);
      await moveDialog.getByRole("button", { name: "Move", exact: true }).click();
      await expect(page.getByText("Page moved.")).toBeVisible();
      await expect(moveDialog).toBeHidden();
      await expect
        .poll(async () => {
          const response = await page.request.get(`/api/pages/${pageId}`);
          const body = (await response.json()) as { page: { parentId: string | null } };
          return body.page.parentId;
        })
        .toBe(targetId);
      await page.reload();
      await expect(page.getByLabel("Page title")).toHaveValue(`Anchored Comments ${unique}`);
      await expect(page.locator(".sidebar .page-tree-item", { hasText: `Anchored Comments ${unique}` })).toBeVisible();
    } finally {
      await page.request.delete(`/api/pages/${pageId}/permanent`, {
        headers: { "x-csrf-token": session.csrfToken },
      });
      await page.request.delete(`/api/pages/${targetId}/permanent`, {
        headers: { "x-csrf-token": session.csrfToken },
      });
    }
  });
});
