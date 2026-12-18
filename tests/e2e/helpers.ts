import { type APIRequestContext, expect, type Locator, type Page } from "@playwright/test";

export const DEMO = {
  email: process.env.LUME_E2E_DEMO_EMAIL ?? "e2e@lume.local",
  password: process.env.LUME_E2E_DEMO_PASSWORD ?? "",
};

export function uniqueEmail(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}@example.com`;
}

export async function loginAsDemo(page: Page): Promise<{ userId: string; csrfToken: string }> {
  const response = await page.request.post("/api/auth/login", { data: DEMO });
  expect(response.ok(), await response.text()).toBeTruthy();
  const body = (await response.json()) as { user: { id: string }; csrfToken: string };
  return { userId: body.user.id, csrfToken: body.csrfToken };
}

export async function registerViaApi(
  request: APIRequestContext,
  email: string,
  name: string,
): Promise<{ userId: string; csrfToken: string }> {
  const response = await request.post("/api/auth/register", { data: { email, name, password: "StrongPass123" } });
  expect(response.ok(), await response.text()).toBeTruthy();
  const body = (await response.json()) as { user: { id: string }; csrfToken: string };
  return { userId: body.user.id, csrfToken: body.csrfToken };
}

export async function apiPost<T = Record<string, unknown>>(
  request: APIRequestContext,
  path: string,
  data: unknown,
  csrfToken: string,
): Promise<T> {
  const response = await request.post(path, { data, headers: { "x-csrf-token": csrfToken } });
  expect(response.ok(), `${path}: ${response.status()} ${await response.text()}`).toBeTruthy();
  return (await response.json()) as T;
}

export async function apiPatch<T = Record<string, unknown>>(
  request: APIRequestContext,
  path: string,
  data: unknown,
  csrfToken: string,
): Promise<T> {
  const response = await request.patch(path, { data, headers: { "x-csrf-token": csrfToken } });
  expect(response.ok(), `${path}: ${response.status()} ${await response.text()}`).toBeTruthy();
  return (await response.json()) as T;
}

export async function openDemoApp(page: Page): Promise<{ userId: string; csrfToken: string }> {
  const session = await loginAsDemo(page);
  await page.goto("/app");
  await expect(page.locator(".sidebar")).toBeVisible();
  await expect(page).toHaveURL(/\/app\/(?:page|db)\//);
  return session;
}

export async function editorBlocks(page: Page) {
  return page.locator(".block-editable");
}

export async function chooseSelectMenu(
  page: Page,
  scope: Locator | Page,
  label: string,
  option: string,
): Promise<void> {
  await scope.getByRole("combobox", { name: label }).click();
  const escaped = option.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  await page
    .getByRole("listbox", { name: label })
    .getByRole("option", { name: new RegExp(`^${escaped}(?:\\b|\\s|$)`) })
    .first()
    .click();
}

export async function createViewFromPicker(page: Page, label: string): Promise<void> {
  await page.getByRole("button", { name: "View", exact: true }).click();
  const picker = page.getByRole("dialog", { name: "Add a new view" });
  await expect(picker).toBeVisible();
  await picker.getByRole("button", { name: label, exact: true }).click();
  await expect(picker).toBeHidden();
}

export async function listViews(
  page: Page,
  databaseId: string,
): Promise<Array<{ id: string; name: string; type: string }>> {
  const response = await page.request.get(`/api/databases/${databaseId}/views`);
  if (!response.ok()) throw new Error(`GET views failed: ${response.status()} ${await response.text()}`);
  const body = (await response.json()) as { views: Array<{ id: string; name: string; type: string }> };
  return body.views;
}

export async function waitForNewView(
  page: Page,
  databaseId: string,
  existingIds: Set<string>,
): Promise<{ id: string; name: string; type: string }> {
  let created: { id: string; name: string; type: string } | undefined;
  await expect
    .poll(async () => {
      const views = await listViews(page, databaseId);
      created = views.find((view) => !existingIds.has(view.id));
      return created?.id ?? "";
    })
    .not.toBe("");
  if (!created) throw new Error("New view was not created");
  return created;
}
