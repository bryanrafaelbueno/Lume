import { type APIRequestContext, expect, type Page } from "@playwright/test";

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
  const response = await request.post("/api/auth/register", { data: { email, name, password: "SenhaForte123" } });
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
