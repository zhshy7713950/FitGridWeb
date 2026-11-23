import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { spawn, type ChildProcess } from "node:child_process";

import {
  chromium,
  type Browser,
  type BrowserContext,
  type Page,
} from "playwright-core";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

const nextEnvPath = new URL("../../next-env.d.ts", import.meta.url);
const appBasePath = process.env.NEXT_BASE_PATH === "/fitgrid" ? "/fitgrid" : "";

async function availablePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  await new Promise<void>((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  });
  if (!port) throw new Error("Unable to allocate a local UI demo port");
  return port;
}

function chromeExecutable(): string {
  const candidates = [
    process.env.FITGRID_CHROME_PATH,
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/usr/bin/google-chrome",
    "/usr/bin/google-chrome-stable",
    "/usr/bin/chromium",
  ].filter((candidate): candidate is string => Boolean(candidate));
  const executable = candidates.find(existsSync);
  if (!executable) {
    throw new Error("Chrome is required for the FitGrid UI demo smoke test; set FITGRID_CHROME_PATH");
  }
  return executable;
}

async function waitForServer(url: string, child: ChildProcess, output: () => string): Promise<void> {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`UI demo server exited before it was ready:\n${output()}`);
    }
    try {
      const response = await fetch(url);
      if (response.ok) return;
    } catch {
      // The development server has not opened its socket yet.
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`UI demo server did not become ready:\n${output()}`);
}

async function stop(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null) return;
  child.kill("SIGTERM");
  await Promise.race([
    new Promise<void>((resolve) => child.once("exit", () => resolve())),
    new Promise<void>((resolve) => setTimeout(resolve, 3_000)),
  ]);
  if (child.exitCode === null) child.kill("SIGKILL");
}

async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const widths = await page.evaluate(() => ({
    viewport: window.innerWidth,
    body: document.body.scrollWidth,
    document: document.documentElement.scrollWidth,
  }));
  expect(widths.body).toBeLessThanOrEqual(widths.viewport);
  expect(widths.document).toBeLessThanOrEqual(widths.viewport);
}

async function expectMobileNavigation(page: Page): Promise<void> {
  const navigation = page.getByRole("navigation", { name: "主导航" });
  expect(await navigation.evaluate((element) => window.getComputedStyle(element).position))
    .toBe("sticky");
  const navigationBox = await navigation.boundingBox();
  const topbarBox = await page.getByRole("banner").boundingBox();
  expect(navigationBox).not.toBeNull();
  expect(topbarBox).not.toBeNull();
  expect(navigationBox!.y).toBeGreaterThanOrEqual(topbarBox!.y + topbarBox!.height - 1);
  expect(await navigation.isVisible()).toBe(true);
}

function expectExactlyOneBasePrefix(pathname: string): void {
  if (!appBasePath) {
    expect(pathname.startsWith("/fitgrid/")).toBe(false);
    return;
  }
  expect(pathname.startsWith(`${appBasePath}/`)).toBe(true);
  expect(pathname).not.toContain(`${appBasePath}${appBasePath}`);
}

describe.sequential("database-free UI demo", () => {
  let server: ChildProcess | undefined;
  let browser: Browser | undefined;
  let activeContext: BrowserContext | undefined;
  let baseUrl = "";
  let output = "";
  let originalNextEnv: string | undefined;

  beforeAll(async () => {
    const port = await availablePort();
    baseUrl = `http://127.0.0.1:${port}${appBasePath}`;
    originalNextEnv = await readFile(nextEnvPath, "utf8");
    server = spawn("pnpm", ["run", "dev:ui", "--port", String(port)], {
      cwd: process.cwd(),
      env: {
        ...process.env,
        NODE_ENV: "development",
        DATABASE_URL: "",
        MIGRATION_DATABASE_URL: "",
        BETTER_AUTH_URL: "",
        BETTER_AUTH_SECRET: "",
        OWNER_REF_SECRET: "",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    server.stdout?.on("data", (chunk: Buffer) => { output += chunk.toString("utf8"); });
    server.stderr?.on("data", (chunk: Buffer) => { output += chunk.toString("utf8"); });

    await waitForServer(`${baseUrl}/login`, server, () => output);
    browser = await chromium.launch({
      executablePath: chromeExecutable(),
      headless: true,
      args: ["--no-sandbox"],
    });
  }, 40_000);

  afterEach(async () => {
    await activeContext?.close();
    activeContext = undefined;
  });

  afterAll(async () => {
    await activeContext?.close();
    await browser?.close();
    if (server) await stop(server);
    if (originalNextEnv !== undefined) await writeFile(nextEnvPath, originalNextEnv);
  });

  async function newPage({
    width = 390,
    height = 844,
    clipboardWriteRejects = false,
  }: {
    width?: number;
    height?: number;
    clipboardWriteRejects?: boolean;
  } = {}): Promise<{ page: Page; consoleErrors: string[] }> {
    if (!browser) throw new Error("UI demo browser did not start");
    activeContext = await browser.newContext({ viewport: { width, height } });
    if (clipboardWriteRejects) {
      await activeContext.addInitScript(() => {
        let clipboardWriteAttempts = 0;
        Object.defineProperty(navigator, "clipboard", {
          configurable: true,
          value: {
            writeText: () => {
              clipboardWriteAttempts += 1;
              return Promise.reject(new DOMException("Clipboard permission denied", "NotAllowedError"));
            },
          },
        });
        Object.defineProperty(window, "__fitgridClipboardWriteAttempts", {
          configurable: true,
          get: () => clipboardWriteAttempts,
        });
      });
    }
    const page = await activeContext.newPage();
    const consoleErrors: string[] = [];
    page.on("console", (message) => {
      if (message.type() === "error") consoleErrors.push(message.text());
    });
    return { page, consoleErrors };
  }

  const themeLabel: Record<"light" | "warm" | "dark", string> = {
    light: "晨雾",
    warm: "暖瓷",
    dark: "曜黑",
  };
  const themeColorHex: Record<"light" | "warm" | "dark", string> = {
    light: "#eaece8",
    warm: "#f2ede2",
    dark: "#0a0d10",
  };
  const bodyRgb: Record<"light" | "warm" | "dark", string> = {
    light: "rgb(234, 236, 232)",
    warm: "rgb(242, 237, 226)",
    dark: "rgb(10, 13, 16)",
  };
  const surfaceHexPattern: Record<"light" | "warm" | "dark", RegExp> = {
    light: /^#f6f7f4$/i,
    warm: /^#faf7f1$/i,
    dark: /^#11161c$/i,
  };
  const surfaceRgb: Record<"light" | "warm" | "dark", string> = {
    light: "rgb(246, 247, 244)",
    warm: "rgb(250, 247, 241)",
    dark: "rgb(17, 22, 28)",
  };

  async function selectTheme(page: Page, theme: "light" | "warm" | "dark") {
    const switcher = page.getByRole("group", { name: "外观主题" });
    const targetButton = switcher.getByRole("button", { name: themeLabel[theme], exact: true });
    if (await page.locator("html").getAttribute("data-theme") !== theme) {
      await targetButton.click();
    }
    await expect.poll(() => page.locator("html").getAttribute("data-theme")).toBe(theme);
    await expect.poll(() => targetButton.getAttribute("aria-pressed")).toBe("true");
  }

  it("restores the saved theme before React loads", async () => {
    const { page } = await newPage({ width: 1440, height: 900 });
    await page.addInitScript(() => localStorage.setItem("fitgrid-theme", "dark"));
    await page.route(/\/_next\/static\/.*\.js(?:\?|$)/, (route) => route.abort());
    await page.goto(`${baseUrl}/login`, { waitUntil: "domcontentloaded" });
    expect(await page.locator("html").getAttribute("data-theme")).toBe("dark");
    expect(await page.locator('meta[name="theme-color"]').getAttribute("content")).toBe(themeColorHex.dark);
    expect(await page.locator("body").evaluate((body) => getComputedStyle(body).backgroundColor)).toBe(bodyRgb.dark);
  }, 30_000);

  it("defaults to light and remembers theme across navigation, reload, tabs and login", async () => {
    const { page, consoleErrors } = await newPage({ width: 1440, height: 900 });
    await page.emulateMedia({ colorScheme: "dark" });
    await page.goto(`${baseUrl}/login`, { waitUntil: "networkidle" });
    expect(await page.locator("html").getAttribute("data-theme")).toBe("light");
    await page.getByLabel("用户名", { exact: true }).fill("demo");
    await page.getByLabel("密码", { exact: true }).fill("fitgrid-demo");
    await selectTheme(page, "dark");
    expect(await page.getByLabel("用户名", { exact: true }).inputValue()).toBe("demo");
    expect(await page.getByLabel("密码", { exact: true }).inputValue()).toBe("fitgrid-demo");
    expect(await page.evaluate(() => localStorage.getItem("fitgrid-theme"))).toBe("dark");
    await page.getByRole("button", { name: "登录工作台" }).click();
    await page.waitForURL(`${baseUrl}/grids`);
    expect(await page.locator("html").getAttribute("data-theme")).toBe("dark");
    await page.reload({ waitUntil: "networkidle" });
    expect(await page.locator("html").getAttribute("data-theme")).toBe("dark");
    expect(await page.locator('meta[name="theme-color"]').count()).toBe(1);
    expect(await page.locator('meta[name="theme-color"]').getAttribute("content")).toBe(themeColorHex.dark);
    expect(await page.locator('meta[name="color-scheme"]').getAttribute("content")).toBe("dark");

    const otherTab = await page.context().newPage();
    await otherTab.goto(`${baseUrl}/login`, { waitUntil: "networkidle" });
    await selectTheme(otherTab, "warm");
    await expect.poll(() => page.locator("html").getAttribute("data-theme")).toBe("warm");
    await selectTheme(page, "dark");
    await expect.poll(() => otherTab.locator("html").getAttribute("data-theme")).toBe("dark");
    await otherTab.close();

    await page.getByRole("button", { name: "退出登录" }).click();
    await page.waitForURL(`${baseUrl}/login`);
    expect(await page.locator("html").getAttribute("data-theme")).toBe("dark");
    await page.getByLabel("密码", { exact: true }).fill("fitgrid-demo");
    await page.getByRole("button", { name: "登录工作台" }).click();
    await page.waitForURL(`${baseUrl}/grids`);
    expect(await page.locator("html").getAttribute("data-theme")).toBe("dark");
    expect(consoleErrors).toEqual([]);
  }, 60_000);

  it.each(["light", "warm", "dark"] as const)("applies the %s theme throughout the app without changing layouts", async (theme) => {
    const { page, consoleErrors } = await newPage({ width: 1440, height: 900 });
    await page.goto(`${baseUrl}/login`, { waitUntil: "networkidle" });
    await selectTheme(page, theme);
    for (const path of ["/login", "/grids", "/grids/new", "/grids/import", "/price-alerts", "/price-alerts/new", "/settings/notifications", "/settings/security", "/admin", "/admin/data", "/invite/invalid-demo-invitation-token-0001"]) {
      await page.goto(`${baseUrl}${path}`, { waitUntil: "networkidle" });
      expect(await page.locator("html").getAttribute("data-theme")).toBe(theme);
      expect(await page.getByRole("group", { name: "外观主题" }).isVisible()).toBe(true);
      const surfaceValues = await page.locator("main, main *").evaluateAll(elements => [...new Set(elements.map(element => getComputedStyle(element).getPropertyValue("--surface").trim()))]);
      expect(surfaceValues).toHaveLength(1);
      expect(surfaceValues[0]).toMatch(surfaceHexPattern[theme]);
      await expectNoHorizontalOverflow(page);
    }

    await page.goto(`${baseUrl}/grids`, { waitUntil: "networkidle" });
    await page.getByRole("link", { name: "黄金 ETF", exact: true }).waitFor();
    for (const width of [320, 390, 768, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await expectNoHorizontalOverflow(page);
      const toggle = page.getByRole("group", { name: "外观主题" });
      const toggleBox = await toggle.boundingBox();
      expect(toggleBox).not.toBeNull();
      expect(toggleBox!.x).toBeGreaterThanOrEqual(0);
      expect(toggleBox!.x + toggleBox!.width).toBeLessThanOrEqual(width);
      if (width < 768) expect(toggleBox!.height).toBeGreaterThanOrEqual(32);
      await page.screenshot({ path: `/tmp/fitgrid-theme-${theme}-${width}-grids.png`, fullPage: true });
    }
    await page.getByRole("button", { name: "数据备份", exact: true }).click();
    const backup = page.getByRole("dialog", { name: "数据备份" });
    expect(await backup.evaluate(e => getComputedStyle(e).backgroundColor)).toBe(surfaceRgb[theme]);
    await page.getByRole("button", { name: "关闭数据备份", exact: true }).click();
    await page.getByRole("link", { name: "黄金 ETF", exact: true }).click();
    await page.waitForURL(`${baseUrl}/grids/demo-grid-01`);
    const medium = page.locator('tbody tr[data-grid-size="medium"]');
    const large = page.locator('tbody tr[data-grid-size="large"]');
    await medium.waitFor();
    const expectedMedium = theme === "dark" ? "rgb(56, 189, 248)" : theme === "warm" ? "rgb(20, 88, 115)" : "rgb(15, 91, 120)";
    const expectedLarge = theme === "dark" ? "rgb(251, 191, 36)" : theme === "warm" ? "rgb(126, 75, 0)" : "rgb(118, 70, 0)";
    expect(await medium.locator("td:nth-child(2) span").evaluate(e => getComputedStyle(e).color)).toBe(expectedMedium);
    expect(await large.locator("td:nth-child(2) span").evaluate(e => getComputedStyle(e).color)).toBe(expectedLarge);
    await page.screenshot({ path: `/tmp/fitgrid-theme-${theme}-detail.png`, fullPage: true });
    await page.getByRole("button", { name: "查看第 1 笔明细" }).click();
    const inspector = page.getByRole("dialog", { name: "网格行明细" });
    expect(await inspector.evaluate(e => getComputedStyle(e).backgroundColor)).toBe(surfaceRgb[theme]);
    await page.getByRole("button", { name: "关闭", exact: true }).click();
    await page.setViewportSize({ width: 320, height: 844 });
    await expectNoHorizontalOverflow(page);
    await page.getByRole("button", { name: "更多操作" }).click();
    const menu = page.getByRole("group", { name: "更多操作菜单" });
    expect(await menu.evaluate(e => getComputedStyle(e).backgroundColor)).toBe(surfaceRgb[theme]);
    await page.keyboard.press("Escape");
    expect(consoleErrors).toEqual([]);
  }, 120_000);

  it("keeps invalid invitations public and removes every registration field", async () => {
    const { page, consoleErrors } = await newPage();
    await page.goto(`${baseUrl}/invite/invalid-demo-invitation-token-0001`, {
      waitUntil: "domcontentloaded",
    });

    await expect.poll(
      () => page.getByRole("heading", { name: "邀请无效或已失效" }).isVisible(),
      { timeout: 20_000 },
    )
      .toBe(true);
    expect(await page.getByLabel("用户名").count()).toBe(0);
    expect(await page.getByLabel("密码", { exact: true }).count()).toBe(0);
    expect(await page.getByLabel("确认密码").count()).toBe(0);
    const loginHref = await page.getByRole("link", { name: "前往登录" }).getAttribute("href");
    expect(loginHref).toBe(`${appBasePath}/login`);
    expectExactlyOneBasePrefix(new URL(loginHref!, baseUrl).pathname);
    await expectNoHorizontalOverflow(page);
    expect(consoleErrors).toEqual([]);
  }, 30_000);

  it("validates and accepts a valid invitation before navigating to login", async () => {
    const { page, consoleErrors } = await newPage();
    await page.goto(`${baseUrl}/invite/valid-demo-invitation-token-000001`, {
      waitUntil: "domcontentloaded",
    });
    await expect.poll(() => page.getByRole("heading", { name: "创建你的账户" }).isVisible())
      .toBe(true);

    await page.getByLabel("用户名").fill("ab");
    await page.getByLabel("密码", { exact: true }).fill("short");
    await page.getByLabel("确认密码").fill("different");
    await page.getByRole("button", { name: "创建账号" }).click();
    expect(await page.getByText("用户名长度必须为 3–64 个字符").isVisible()).toBe(true);
    expect(await page.getByText("密码长度必须为 12–128 个字符").isVisible()).toBe(true);
    expect(await page.getByText("两次输入的密码不一致").isVisible()).toBe(true);
    expect(page.url()).toBe(`${baseUrl}/invite/valid-demo-invitation-token-000001`);

    await page.getByLabel("用户名").fill("smoke.member");
    await page.getByLabel("密码", { exact: true }).fill("strong-password-1");
    await page.getByLabel("确认密码").fill("strong-password-1");
    await Promise.all([
      page.waitForURL(`${baseUrl}/login`),
      page.getByRole("button", { name: "创建账号" }).click(),
    ]);
    expectExactlyOneBasePrefix(new URL(page.url()).pathname);
    await expectNoHorizontalOverflow(page);
    expect(consoleErrors).toEqual([]);
  }, 30_000);

  it("covers security navigation, validation, and successful password change on mobile", async () => {
    const { page, consoleErrors } = await newPage();
    await page.goto(`${baseUrl}/grids`, { waitUntil: "domcontentloaded" });
    // The navigation is server rendered; wait for the client workspace to hydrate.
    await page.getByRole("link", { name: "黄金 ETF", exact: true }).waitFor();
    const securityLink = page.getByRole("link", { name: "安全设置" });
    const adminLink = page.getByRole("link", { name: "账号管理" });
    const dataLink = page.getByRole("link", { name: "数据管理" });
    await expect.poll(() => securityLink.isVisible()).toBe(true);
    expect(await adminLink.isVisible()).toBe(true);
    expect(await dataLink.isVisible()).toBe(true);
    expect(await securityLink.getAttribute("href")).toBe(`${appBasePath}/settings/security`);
    expect(await adminLink.getAttribute("href")).toBe(`${appBasePath}/admin`);
    expect(await dataLink.getAttribute("href")).toBe(`${appBasePath}/admin/data`);

    await securityLink.click();
    await page.waitForURL(`${baseUrl}/settings/security`);
    await expect.poll(() => page.getByRole("heading", { name: "修改密码" }).isVisible()).toBe(true);
    await page.getByLabel("当前密码").fill("current-password");
    await page.getByLabel("新密码", { exact: true }).fill("short");
    await page.getByLabel("确认新密码").fill("different");
    await page.getByRole("button", { name: "修改密码" }).click();
    expect(await page.getByText("新密码长度必须为 12–128 个字符").isVisible()).toBe(true);
    expect(await page.getByText("两次输入的新密码不一致").isVisible()).toBe(true);

    await page.getByLabel("新密码", { exact: true }).fill("next-password-1");
    await page.getByLabel("确认新密码").fill("next-password-1");
    await page.getByRole("button", { name: "修改密码" }).click();
    await expect.poll(() => page.getByText("密码已更新，其他设备的会话已撤销").isVisible())
      .toBe(true);
    expect(await page.getByLabel("当前密码").count()).toBe(0);
    await expectMobileNavigation(page);
    await expectNoHorizontalOverflow(page);
    expect(consoleErrors).toEqual([]);
  }, 30_000);

  it("separates data custody from account administration", async () => {
    const { page, consoleErrors } = await newPage({
      width: 1440,
      height: 900,
      clipboardWriteRejects: true,
    });
    await page.goto(`${baseUrl}/admin`, { waitUntil: "domcontentloaded" });
    await expect.poll(() => page.getByRole("heading", { name: "账号管理" }).isVisible())
      .toBe(true);
    await expect.poll(() => page.locator("tbody tr").count()).toBe(3);
    expect(await page.getByText("管理员权限已验证").isVisible()).toBe(true);
    expect(await page.getByText(/产品数量/).count()).toBe(0);
    expect(await page.getByRole("button", { name: /查看产品/ }).count()).toBe(0);
    expect(await page.getByRole("heading", { name: "数据保险库" }).count()).toBe(0);

    await page.getByRole("link", { name: "数据管理" }).click();
    await page.waitForURL(`${baseUrl}/admin/data`);
    await expect.poll(() => page.getByRole("heading", { level: 1, name: "数据管理" }).isVisible())
      .toBe(true);
    expect(await page.getByRole("heading", { name: "数据保险库" }).isVisible()).toBe(true);
    const history = page.getByRole("list", { name: "历史备份" });
    await expect.poll(() => history.getByRole("listitem").count()).toBe(2);

    await page.getByRole("button", { name: "创建备份" }).click();
    const backupVaultDialog = page.getByRole("dialog", { name: "创建便携备份" });
    await backupVaultDialog.getByLabel("当前管理员密码").fill("current-password");
    await backupVaultDialog.getByLabel("独立备份密码").fill("portable-password");
    await backupVaultDialog.getByLabel("再次确认备份密码").fill("portable-password");
    await backupVaultDialog.getByRole("button", { name: "确认创建" }).click();
    const executionRail = page.getByRole("list", { name: "备份执行阶段" });
    await expect.poll(
      () => executionRail.locator('[aria-current="step"]').textContent(),
      { timeout: 5_000 },
    )
      .toContain("正在生成");
    await expect.poll(
      () => executionRail.locator('[aria-current="step"]').textContent(),
      { timeout: 5_000 },
    )
      .toContain("正在加密");
    await expect.poll(
      () => executionRail.locator('[aria-current="step"]').textContent(),
      { timeout: 5_000 },
    )
      .toContain("可以下载");
    await expect.poll(() => history.getByRole("listitem").count()).toBe(3);
    const downloadEvent = page.waitForEvent("download", { timeout: 5_000 });
    await history.getByRole("button", { name: /下载备份/ }).first().evaluate((button) => (
      (button as HTMLButtonElement).click()
    ));
    const downloadedArchive = await downloadEvent;
    expect(downloadedArchive.suggestedFilename()).toBe("fitgridweb-20260903T080000Z.fitgridbackup");
    expect(page.url()).toBe(`${baseUrl}/admin/data`);

    await page.getByRole("link", { name: "账号管理" }).click();
    await page.waitForURL(`${baseUrl}/admin`);
    await expect.poll(() => page.getByRole("heading", { level: 1, name: "账号管理" }).isVisible())
      .toBe(true);

    await page.getByRole("button", { name: "创建邀请" }).click();
    const invitationInput = page.getByLabel("新邀请链接");
    await expect.poll(() => invitationInput.isVisible()).toBe(true);
    const invitationUrl = await invitationInput.inputValue();
    const invitationPath = new URL(invitationUrl).pathname;
    expect(invitationPath).toMatch(new RegExp(`^${appBasePath}/invite/demo-admin-invitation-\\d+$`));
    expectExactlyOneBasePrefix(invitationPath);
    expect(await page.evaluate(() => typeof navigator.clipboard?.writeText)).toBe("function");

    await page.getByRole("button", { name: "复制邀请链接" }).click();
    const manualCopyAlert = page.getByText("无法自动复制，请选中上方链接并手动复制。");
    await expect.poll(() => manualCopyAlert.isVisible()).toBe(true);
    expect(await page.evaluate(() => (
      window as Window & { __fitgridClipboardWriteAttempts?: number }
    ).__fitgridClipboardWriteAttempts)).toBe(1);
    expect(await invitationInput.evaluate((input) => ({
      active: document.activeElement === input,
      end: (input as HTMLInputElement).selectionEnd,
      length: (input as HTMLInputElement).value.length,
      start: (input as HTMLInputElement).selectionStart,
    }))).toEqual({ active: true, start: 0, end: invitationUrl.length, length: invitationUrl.length });

    const memberRow = page.locator("tbody tr").filter({ hasText: "ledger.operator" });
    expect(await memberRow.locator("td").nth(2).textContent()).toBe("启用");
    await memberRow.getByRole("button", { name: "禁用 ledger.operator" }).click();
    const dialog = page.getByRole("dialog", { name: "确认禁用账号" });
    expect(await dialog.isVisible()).toBe(true);
    expect(await memberRow.locator("td").nth(2).textContent()).toBe("启用");
    await dialog.getByRole("button", { name: "确认禁用" }).click();
    await expect.poll(() => dialog.count()).toBe(0);
    await expect.poll(() => memberRow.locator("td").nth(2).textContent()).toBe("禁用");
    expect(await memberRow.getByRole("button", { name: "启用 ledger.operator" }).isEnabled())
      .toBe(true);

    await page.setViewportSize({ width: 320, height: 844 });
    await expectMobileNavigation(page);
    await expectNoHorizontalOverflow(page);
    for (const label of ["网格产品", "账号管理", "数据管理", "安全设置"]) {
      const link = page.getByRole("link", { name: label });
      expect(await link.isVisible()).toBe(true);
      const linkBox = await link.boundingBox();
      const labelBox = await link.locator("span").boundingBox();
      expect(linkBox).not.toBeNull();
      expect(labelBox).not.toBeNull();
      expect(labelBox!.x + labelBox!.width).toBeLessThanOrEqual(linkBox!.x + linkBox!.width);
    }
    expect(await page.getByRole("button", { name: "创建新邀请" }).isEnabled()).toBe(true);
    expect(consoleErrors).toEqual([]);
  }, 30_000);

  it("retains the complete grid workflow at desktop and mobile breakpoints", async () => {
    const { page, consoleErrors } = await newPage();
    await page.goto(`${baseUrl}/login`, { waitUntil: "networkidle" });
    const ladder = await page.locator("svg").first().boundingBox();
    const heading = await page.getByRole("heading", { name: /让每一道网格\s*都有清晰依据/ }).boundingBox();
    expect(ladder).not.toBeNull();
    expect(heading).not.toBeNull();
    expect(ladder!.y + ladder!.height).toBeLessThanOrEqual(heading!.y);

    await page.getByLabel("用户名").fill("demo");
    await page.getByLabel("密码").fill("fitgrid-demo");
    await Promise.all([
      page.waitForURL(`${baseUrl}/grids`),
      page.getByRole("button", { name: "登录工作台" }).click(),
    ]);
    const rosterOptions = page.getByRole("listbox", { name: "产品列表" }).getByRole("option");
    await expect.poll(() => rosterOptions.count()).toBe(20);
    expect(await page.getByRole("table", { name: "网格产品" }).count()).toBe(0);
    expect(await page.getByRole("button", { name: /游标卡尺/ }).count()).toBe(0);
    await expect.poll(() => page.getByRole("table", { name: "网格明细" }).isVisible()).toBe(true);
    const mobileMenuTrigger = page.getByRole("button", { name: "更多操作" });
    expect(await mobileMenuTrigger.isVisible()).toBe(true);
    expect(await page.getByRole("button", { name: "刷新" }).isVisible()).toBe(false);
    await mobileMenuTrigger.click();
    let mobileMenu = page.getByRole("group", { name: "更多操作菜单" });
    const expectedImportHref = `${appBasePath}/grids/import`;
    expect(await mobileMenu.getByRole("link", { name: "导入数据" }).getAttribute("href"))
      .toBe(expectedImportHref);
    expectExactlyOneBasePrefix(expectedImportHref);
    await page.keyboard.press("Escape");
    await expect.poll(() => mobileMenu.count()).toBe(0);
    const mobileBuyFontSize = await page.locator('tbody td[data-label="买入价"]').first()
      .evaluate((element) => window.getComputedStyle(element).fontSize);
    expect(mobileBuyFontSize).toBe("12px");
    expect(await page.locator("thead th:visible").count()).toBe(0);
    const exportPaths: string[] = [];
    await page.route("**/api/v1/grid-trades/export?format=*", async (route) => {
      const requestUrl = new URL(route.request().url());
      exportPaths.push(`${requestUrl.pathname}${requestUrl.search}`);
      const format = requestUrl.searchParams.get("format");
      await route.fulfill({
        body: JSON.stringify({ format }),
        contentType: "application/json",
        headers: {
          "Content-Disposition": `attachment; filename="fitgridweb-${format}-2026-09-03.json"`,
        },
        status: 200,
      });
    });
    await mobileMenuTrigger.click();
    mobileMenu = page.getByRole("group", { name: "更多操作菜单" });
    await mobileMenu.getByRole("button", { name: "数据备份" }).click();
    const backupDialog = page.getByRole("dialog", { name: "数据备份" });
    expect(await backupDialog.isVisible()).toBe(true);
    expect(await backupDialog.getByRole("button", { name: "下载 Android 兼容 JSON" }).isVisible())
      .toBe(true);
    expect(await backupDialog.getByRole("button", { name: "下载 Web 完整备份" }).isVisible())
      .toBe(true);
    await backupDialog.getByRole("button", { name: "下载 Android 兼容 JSON" }).click();
    await expect.poll(() => backupDialog.getByRole("button", { name: "下载 Android 兼容 JSON" }).isEnabled())
      .toBe(true);
    await backupDialog.getByRole("button", { name: "下载 Web 完整备份" }).click();
    await expect.poll(() => backupDialog.getByRole("button", { name: "下载 Web 完整备份" }).isEnabled())
      .toBe(true);
    expect(exportPaths).toEqual([
      `${appBasePath}/api/v1/grid-trades/export?format=android`,
      `${appBasePath}/api/v1/grid-trades/export?format=web`,
    ]);
    for (const exportPath of exportPaths) expectExactlyOneBasePrefix(exportPath);
    await backupDialog.getByRole("button", { name: "关闭数据备份" }).click();
    await expect.poll(() => backupDialog.count()).toBe(0);

    await expectMobileNavigation(page);
    await expectNoHorizontalOverflow(page);
    await expect.poll(() => rosterOptions.count()).toBe(20);
    await page.getByRole("searchbox", { name: "搜索产品名称或代码" }).fill("518880");
    await expect.poll(() => rosterOptions.count()).toBe(1);
    await expect(page.getByRole("link", { name: "黄金 ETF", exact: true }).count()).resolves.toBe(1);
    await page.getByRole("button", { name: "清除搜索" }).click();
    await expect.poll(() => rosterOptions.count()).toBe(20);
    await page.getByRole("button", { name: "加载更多" }).click();
    await expect.poll(() => rosterOptions.count()).toBe(24);

    await mobileMenuTrigger.click();
    mobileMenu = page.getByRole("group", { name: "更多操作菜单" });
    await mobileMenu.getByRole("button", { name: "刷新" }).click();
    await expect.poll(() => page.getByRole("status", { name: "正在刷新…" }).count()).toBe(1);
    await expect.poll(() => page.getByRole("status", { name: "正在刷新…" }).count()).toBe(0);
    await page.getByRole("link", { name: "黄金 ETF", exact: true }).click();
    await page.waitForURL(`${baseUrl}/grids/demo-grid-01`);
    const detailMenuTrigger = page.getByRole("button", { name: "更多操作" });
    await expect.poll(() => detailMenuTrigger.isVisible()).toBe(true);
    expect(await page.getByRole("button", { name: "重新计算" }).isVisible()).toBe(false);
    await detailMenuTrigger.click();
    const detailMenu = page.getByRole("group", { name: "更多操作菜单" });
    expect(await detailMenu.locator("button, a").allTextContents()).toEqual([
      "重新计算",
      "编辑产品",
      "查看估值",
      "创建股价提醒",
      "删除产品",
    ]);
    expect(await detailMenu.getByRole("link", { name: "查看估值" }).getAttribute("href")).toBe(`${appBasePath}/grids/demo-grid-01/valuation`);
    const alertHref = await detailMenu.getByRole("link", { name: "创建股价提醒" }).getAttribute("href");
    const alertUrl = new URL(alertHref!, baseUrl);
    expect(alertUrl.pathname).toBe(`${appBasePath}/price-alerts/new`);
    expect(alertUrl.searchParams.get("code")).toBe("518880");
    await page.keyboard.press("Escape");
    const mobileTableBox = await page.getByRole("region", { name: "网格计算结果" }).boundingBox();
    const mobileParametersBox = await page.locator('[aria-label="产品参数摘要"]').boundingBox();
    expect(mobileTableBox).not.toBeNull();
    expect(mobileParametersBox).not.toBeNull();
    expect(mobileParametersBox!.y + mobileParametersBox!.height).toBeLessThanOrEqual(mobileTableBox!.y + 1);
    expect(await page.getByRole("columnheader", { name: "序号" }).evaluate(
      (element) => window.getComputedStyle(element).fontSize,
    )).toBe("12px");
    expect(await page.locator("tbody td:nth-child(3)").first().evaluate(
      (element) => window.getComputedStyle(element).fontSize,
    )).toBe("12px");
    const mobileBackHref = await page.getByRole("link", { name: "返回网格产品" }).getAttribute("href");
    expect(mobileBackHref).toBe(`${appBasePath}/grids`);
    expectExactlyOneBasePrefix(new URL(mobileBackHref!, baseUrl).pathname);
    const gridRowPalette = async (size: "small" | "medium" | "large") => (
      page.locator(`tbody tr[data-grid-size="${size}"]`).evaluate((row) => ({
        backgrounds: Array.from(row.querySelectorAll("td")).map(
          (cell) => window.getComputedStyle(cell).backgroundColor,
        ),
        labelColor: window.getComputedStyle(row.querySelector("td:nth-child(2) span")!).color,
      }))
    );
    const smallPalette = await gridRowPalette("small");
    const mediumPalette = await gridRowPalette("medium");
    const largePalette = await gridRowPalette("large");
    expect(new Set(mediumPalette.backgrounds).size).toBe(1);
    expect(new Set(largePalette.backgrounds).size).toBe(1);
    expect(mediumPalette.backgrounds[0]).not.toBe(smallPalette.backgrounds[0]);
    expect(largePalette.backgrounds[0]).not.toBe(smallPalette.backgrounds[0]);
    expect(mediumPalette.backgrounds[0]).not.toBe(largePalette.backgrounds[0]);
    expect(mediumPalette.labelColor).toBe("rgb(15, 91, 120)");
    expect(largePalette.labelColor).toBe("rgb(118, 70, 0)");
    const mediumRow = page.locator('tbody tr[data-grid-size="medium"]');
    const mediumDefaultBackground = mediumPalette.backgrounds[0];
    await mediumRow.locator("td").first().click();
    const mediumSelectedBackground = await mediumRow.locator("td").first().evaluate(
      (cell) => window.getComputedStyle(cell).backgroundColor,
    );
    expect(mediumSelectedBackground).not.toBe(mediumDefaultBackground);
    await page.getByRole("button", { name: "关闭" }).click();
    const firstCalculationRow = page.getByRole("button", { name: "查看第 1 笔明细" }).locator("xpath=ancestor::tr");
    expect(await firstCalculationRow.locator('[data-trade-side="buy"]').first().getAttribute("data-trade-side"))
      .toBe("buy");
    expect(await firstCalculationRow.locator('[data-trade-side="sell"]').first().getAttribute("data-trade-side"))
      .toBe("sell");
    await firstCalculationRow.locator('[data-trade-side="sell"]').first().click();
    const mobileInspector = page.getByRole("dialog", { name: "网格行明细" });
    expect(await mobileInspector.isVisible()).toBe(true);
    expect(await mobileInspector.textContent()).toContain("1 / 3");
    expect(await mobileInspector.locator('[data-trade-side="buy"]').count()).toBeGreaterThan(0);
    expect(await mobileInspector.locator('[data-trade-side="sell"]').count()).toBeGreaterThan(0);
    await page.getByRole("button", { name: "关闭" }).click();
    await expect.poll(() => mobileInspector.count()).toBe(0);
    await page.getByRole("link", { name: /网格产品 \/ 518880/ }).click();
    await page.waitForURL(`${baseUrl}/grids`);

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect.poll(() => rosterOptions.count()).toBe(20);
    expect(await page.getByRole("button", { name: "更多操作" }).isVisible()).toBe(false);
    expect(await page.getByRole("button", { name: "刷新" }).isVisible()).toBe(true);
    expect(await page.getByRole("table", { name: "网格产品" }).count()).toBe(0);
    expect(await page.getByRole("button", { name: /游标卡尺/ }).count()).toBe(0);
    await expect.poll(() => page.getByRole("table", { name: "网格明细" }).isVisible()).toBe(true);
    expect(await page.locator("thead th:visible").allTextContents()).toEqual([
      "序号",
      "种类",
      "档位",
      "买入价",
      "买入量",
      "卖出价",
      "卖出量",
    ]);
    await page.locator("tbody tr").nth(1).click();
    const readout = page.getByRole("region", { name: "选中档位买卖信息" });
    await expect.poll(() => readout.textContent()).toContain("第 2 档");
    const readoutBuyColor = await readout.locator('[data-trade-side="buy"] strong').first().evaluate(
      (element) => window.getComputedStyle(element).color,
    );
    const readoutSellColor = await readout.locator('[data-trade-side="sell"] strong').first().evaluate(
      (element) => window.getComputedStyle(element).color,
    );
    expect(readoutBuyColor).not.toBe(readoutSellColor);
    const directionBadge = page.getByText("做多", { exact: true }).first();
    expect(await directionBadge.isVisible()).toBe(true);
    const directionFontSize = await directionBadge.evaluate(
      (element) => Number.parseFloat(window.getComputedStyle(element).fontSize),
    );
    expect(directionFontSize).toBeGreaterThanOrEqual(11);

    await page.getByRole("link", { name: "新建产品" }).click();
    await page.waitForURL(`${baseUrl}/grids/new`);
    expect(await page.getByRole("link", { name: "返回网格产品" }).getAttribute("href"))
      .toBe(`${appBasePath}/grids`);
    await page.getByLabel("搜索产品代码或名称").fill("510300");
    await page.getByRole("button",{name:"搜索产品",exact:true}).click();
    await page.getByRole("button",{name:"确认选择 沪深 300 ETF 510300.SH"}).click();
    await expect.poll(()=>page.getByText(/已确认/).isVisible()).toBe(true);
    await page.getByLabel("产品名称").fill("Smoke 新建产品");
    await Promise.all([
      page.waitForURL(`${baseUrl}/grids/demo-grid-created-01`),
      page.getByRole("button", { name: "创建产品" }).click(),
    ]);
    await expect.poll(() => (
      page.getByRole("heading", { name: "Smoke 新建产品" }).isVisible()
    )).toBe(true);

    await page.getByRole("link", { name: "编辑产品" }).click();
    await page.waitForURL(`${baseUrl}/grids/demo-grid-created-01/edit`);
    expect(await page.getByRole("link", { name: "返回产品详情" }).getAttribute("href"))
      .toBe(`${appBasePath}/grids/demo-grid-created-01`);
    await page.getByLabel("产品名称").fill("Smoke 编辑产品");
    await Promise.all([
      page.waitForURL(`${baseUrl}/grids/demo-grid-created-01`),
      page.getByRole("button", { name: "保存修改" }).click(),
    ]);
    await expect.poll(() => (
      page.getByRole("heading", { name: "Smoke 编辑产品" }).isVisible()
    )).toBe(true);

    await page.getByRole("button", { name: "删除产品" }).click();
    await page.getByLabel("输入产品代码确认").fill("510300.SH");
    await Promise.all([
      page.waitForURL(`${baseUrl}/grids`),
      page.getByRole("button", { name: "确认永久删除" }).click(),
    ]);
    await expect.poll(() => page.getByRole("link", { name: "Smoke 编辑产品" }).count()).toBe(0);

    await page.getByRole("link", { name: "黄金 ETF" }).click();
    await page.waitForURL(`${baseUrl}/grids/demo-grid-01`);
    expect(await page.getByRole("button", { name: "更多操作" }).isVisible()).toBe(false);
    await expect.poll(() => page.getByRole("button", { name: "重新计算" }).isVisible()).toBe(true);
    const desktopParametersBox = await page.locator('[aria-label="产品参数摘要"]').boundingBox();
    const desktopTableBox = await page.getByRole("region", { name: "网格计算结果" }).boundingBox();
    expect(desktopParametersBox).not.toBeNull();
    expect(desktopTableBox).not.toBeNull();
    expect(desktopParametersBox!.y + desktopParametersBox!.height).toBeLessThanOrEqual(
      desktopTableBox!.y,
    );
    expect(await page.getByRole("columnheader", { name: "序号" }).evaluate(
      (element) => window.getComputedStyle(element).fontSize,
    )).toBe("11px");
    expect(await page.locator("tbody td:nth-child(3)").first().evaluate(
      (element) => window.getComputedStyle(element).fontSize,
    )).toBe("13px");
    const accountBarBox = await page.getByRole("banner").boundingBox();
    const desktopBackBox = await page.getByRole("link", { name: "返回网格产品" }).boundingBox();
    expect(accountBarBox).not.toBeNull();
    expect(desktopBackBox).not.toBeNull();
    expect(desktopBackBox!.x).toBeGreaterThanOrEqual(accountBarBox!.x);
    await page.getByRole("button", { name: "查看第 1 笔明细" }).click();
    expect(await page.getByRole("dialog", { name: "网格行明细" }).isVisible()).toBe(true);
    await page.getByRole("button", { name: "关闭" }).click();
    await page.getByRole("button", { name: "重新计算" }).click();
    await expect.poll(() => page.getByRole("status", { name: "正在计算…" }).count()).toBe(0);
    await page.getByRole("button", { name: "删除产品" }).click();
    await page.getByLabel("输入产品代码确认").fill("518880");
    await Promise.all([
      page.waitForURL(`${baseUrl}/grids`),
      page.getByRole("button", { name: "确认永久删除" }).click(),
    ]);
    await expect.poll(() => page.getByRole("link", { name: "黄金 ETF" }).count()).toBe(0);

    await page.getByRole("button", { name: "退出登录" }).click();
    await page.waitForURL(`${baseUrl}/login`);
    await expect.poll(() => page.getByLabel("用户名").inputValue()).toBe("demo");
    expect(await page.getByLabel("密码").inputValue()).toBe("");
    expect(consoleErrors).toEqual([]);
  }, 60_000);
  it("creates and independently manages multiple reminders for one confirmed product on mobile", async () => {
    const { page, consoleErrors } = await newPage();
    await page.goto(`${baseUrl}/price-alerts/new`, { waitUntil: "networkidle" });
    await page.getByLabel("产品代码或名称").fill("518880");
    await page.getByRole("button", { name: "搜索产品" }).click();
    const confirm = page.getByRole("button", { name: "确认选择 黄金 ETF 518880.SH" });
    await expect.poll(() => confirm.isVisible()).toBe(true);
    expect(await page.getByRole("button", { name: "保存提醒" }).count()).toBe(0);
    await expectNoHorizontalOverflow(page);
    await page.screenshot({ path: "/tmp/fitgrid-expansion-search-mobile.png", fullPage: true });
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    await expectNoHorizontalOverflow(page);
    await page.screenshot({ path: "/tmp/fitgrid-expansion-search-desktop.png", fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
    await confirm.click();
    await page.getByLabel("提醒条件").selectOption("ma_touch");
    await page.getByLabel("均线天数").fill("500");
    await page.getByRole("button", { name: "保存提醒" }).click();
    await expect.poll(() => page.getByText("向上触及 MA500", { exact: true }).isVisible()).toBe(true);
    expect(new URL(page.url()).pathname).toBe(`${appBasePath}/price-alerts/new`);
    const product = page.getByRole("article", { name: "黄金 ETF的提醒" });
    await expect.poll(() => product.getByText("2 条提醒", { exact: true }).isVisible()).toBe(true);
    expect(await page.getByRole("button", { name: "保存提醒" }).count()).toBe(0);
    await product.getByRole("button", { name: "增加更多提醒" }).click();
    expect(await page.getByLabel("保存后启用").isChecked()).toBe(false);
    await page.getByLabel("目标价格").fill("6.92");
    await page.getByRole("button", { name: "保存提醒" }).click();
    await expect.poll(() => product.getByRole("alert").textContent()).toContain("已存在相同提醒");
    expect(await page.getByLabel("目标价格").inputValue()).toBe("6.92");
    await page.getByLabel("目标价格").fill("6");
    await page.getByLabel("触发方向").selectOption("down");
    await page.getByRole("button", { name: "保存提醒" }).click();
    await expect.poll(() => product.getByText("3 条提醒", { exact: true }).isVisible()).toBe(true);
    await expectNoHorizontalOverflow(page);
    await page.getByRole("link", { name: "← 返回股价提醒" }).click();
    await page.waitForURL(`${baseUrl}/price-alerts`);
    await expect.poll(() => product.getByText("3 条提醒", { exact: true }).isVisible()).toBe(true);
    expect(await product.getByText("缓存分钟收盘价", { exact: true }).count()).toBe(1);
    const down = product.getByRole("group", { name: "提醒：向下触及 6", exact: true });
    await down.getByRole("button", { name: "恢复" }).click();
    await expect.poll(() => down.getByRole("button", { name: "暂停" }).isVisible()).toBe(true);
    expect(await product.getByRole("group", { name: "提醒：向上触及 MA500", exact: true }).getByRole("button", { name: "恢复" }).isVisible()).toBe(true);
    await expectNoHorizontalOverflow(page);
    await page.screenshot({ path: "/tmp/fitgrid-multiple-alerts-mobile.png", fullPage: true });
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    await expectNoHorizontalOverflow(page);
    await page.screenshot({ path: "/tmp/fitgrid-multiple-alerts-desktop.png", fullPage: true });
    await down.getByRole("button", { name: "删除", exact: true }).click();
    await down.getByRole("button", { name: "确认删除", exact: true }).click();
    await expect.poll(() => product.getByText("2 条提醒", { exact: true }).isVisible()).toBe(true);
    expect(await down.count()).toBe(0);
    expect(consoleErrors).toEqual([]);
  }, 60_000);

  it("aligns price alert table headers with row cells across desktop and tablet viewports without horizontal overflow", async () => {
    const { page, consoleErrors } = await newPage({ width: 1440, height: 900 });
    await page.goto(`${baseUrl}/price-alerts`, { waitUntil: "networkidle" });
    const card = page.getByRole("article", { name: "黄金 ETF的提醒" });
    await expect.poll(() => card.isVisible()).toBe(true);

    // Add a second rule on the same product so multi-row alignment is checked too
    await card.getByRole("button", { name: "+ 增加" }).click();
    await page.getByLabel("目标价格").fill("6.50");
    await page.getByRole("button", { name: "保存提醒" }).click();
    await expect.poll(() => card.getByText("2 条提醒", { exact: true }).isVisible()).toBe(true);

    for (const width of [1440, 768]) {
      await page.setViewportSize({ width, height: 900 });
      await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
      await expectNoHorizontalOverflow(page);

      const alignments = await page.evaluate(() => {
        const cards = Array.from(document.querySelectorAll("article"));
        return cards.map((article) => {
          const header = Array.from(article.querySelectorAll("div")).find((el) => {
            const texts = Array.from(el.children).map((c) => c.textContent?.trim());
            return texts.length === 5 && texts[0] === "监控条件" && texts[4] === "操作";
          });
          if (!header) throw new Error("Missing price alert table header");
          const headerBoxes = Array.from(header.children).map((c) => {
            const r = c.getBoundingClientRect();
            return { left: r.left, right: r.right, width: r.width };
          });
          const rows = Array.from(article.querySelectorAll('[role="group"][aria-label^="提醒："]'));
          if (!rows.length) throw new Error("Missing price alert rows");
          return rows.map((row) => {
            const cellBoxes = Array.from(row.children).slice(0, 5).map((c) => {
              const r = c.getBoundingClientRect();
              return { left: r.left, right: r.right, width: r.width };
            });
            return {
              leftDiffs: [0, 1, 2, 3].map((i) => Math.abs(headerBoxes[i].left - cellBoxes[i].left)),
              rightDiff: Math.abs(headerBoxes[4].right - cellBoxes[4].right),
              colWidths: cellBoxes.map((b) => b.width),
            };
          });
        });
      });

      for (const cardRows of alignments) {
        for (const row of cardRows) {
          for (const diff of row.leftDiffs) expect(diff).toBeLessThanOrEqual(1);
          expect(row.rightDiff).toBeLessThanOrEqual(1);
        }
      }
    }

    await page.setViewportSize({ width: 390, height: 844 });
    await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    await expectNoHorizontalOverflow(page);
    expect(consoleErrors).toEqual([]);
  }, 60_000);

});
