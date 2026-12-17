import { chromium } from "@playwright/test";

const base = process.env.LUME_SCREENSHOT_URL ?? "http://127.0.0.1:8797";
const out = "docs/screenshots";
const loginEmail = process.env.LUME_SCREENSHOT_EMAIL ?? process.env.LUME_SEED_EMAIL ?? "seed@lume.local";
const loginPassword = process.env.LUME_SCREENSHOT_PASSWORD ?? process.env.LUME_SEED_PASSWORD ?? "";

const browser = await chromium.launch();
const context = await browser.newContext({
  viewport: { width: 1440, height: 900 },
  locale: "pt-BR",
  timezoneId: "America/Sao_Paulo",
});
const page = await context.newPage();

async function fontsReady() {
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(250);
}

// Login (dark)
await page.goto(`${base}/app`);
await page.getByRole("heading", { name: "Entrar" }).waitFor();
await fontsReady();
await page.screenshot({ path: `${out}/login-dark.png` });

await page.request.post(`${base}/api/auth/login`, {
  data: { email: loginEmail, password: loginPassword },
});

// Abre direto no último projeto/página visitada
await page.evaluate(() => window.localStorage.setItem("lume_theme", "dark"));
await page.goto(`${base}/app`);
await page.locator(".sidebar").waitFor();
await page.waitForURL(/\/app\/(?:page|db)\//);

// Editor dark
await page.locator(".sidebar .page-tree-item", { hasText: "Bem-vindo ao Lume" }).click();
await page.getByLabel("Título da página").waitFor();
await fontsReady();
await page.screenshot({ path: `${out}/editor-dark.png` });

// Database dark
await page.locator(".sidebar .page-tree-item", { hasText: "Projetos" }).click();
await page.getByLabel("Nome do database").waitFor();
await page.getByRole("cell", { name: "Lançamento do site", exact: true }).waitFor();
await fontsReady();
await page.screenshot({ path: `${out}/database-dark.png` });

// Styleguide (light, dark, high contrast)
for (const [theme, file] of [
  ["light", "styleguide-light.png"],
  ["dark", "styleguide-dark.png"],
  ["high", "styleguide-high.png"],
]) {
  await page.evaluate((value) => window.localStorage.setItem("lume_theme", value), theme);
  await page.goto(`${base}/app/styleguide`);
  await page.getByRole("heading", { name: /Lume Design System/ }).waitFor();
  await fontsReady();
  await page.screenshot({ path: `${out}/${file}` });
}

// IA e Admin (dark)
await page.evaluate(() => window.localStorage.setItem("lume_theme", "dark"));
await page.goto(`${base}/app/ai`);
await page.getByRole("heading", { name: "Lume IA" }).waitFor();
await fontsReady();
await page.screenshot({ path: `${out}/ai-dark.png` });

await page.goto(`${base}/app/admin`);
await page.getByRole("heading", { name: "Administração & Segurança" }).waitFor();
await fontsReady();
await page.screenshot({ path: `${out}/admin-dark.png` });

// Mobile
const mobile = await browser.newContext({
  viewport: { width: 390, height: 844 },
  isMobile: true,
  hasTouch: true,
  locale: "pt-BR",
  timezoneId: "America/Sao_Paulo",
});
const mobilePage = await mobile.newPage();
await mobilePage.request.post(`${base}/api/auth/login`, {
  data: { email: loginEmail, password: loginPassword },
});
await mobilePage.goto(`${base}/app`);
await mobilePage.locator(".sidebar").waitFor();
await mobilePage.waitForURL(/\/app\/(?:page|db)\//);
await mobilePage.getByRole("button", { name: "Abrir menu" }).tap();
await mobilePage.locator(".sidebar.open .page-tree-item", { hasText: "Bem-vindo ao Lume" }).tap();
await mobilePage.getByLabel("Título da página").waitFor();
await mobilePage.evaluate(() => document.fonts.ready);
await mobilePage.waitForTimeout(300);
await mobilePage.screenshot({ path: `${out}/mobile-editor.png` });

await browser.close();
console.log("Screenshots salvas em docs/screenshots/");
