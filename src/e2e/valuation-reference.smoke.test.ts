import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { chromium, type Browser } from 'playwright-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const baseUrl = process.env.FITGRID_VALUATION_E2E_URL;
describe.skipIf(!baseUrl)('independent valuation reference browser acceptance', () => {
  let browser: Browser;

  beforeAll(async () => {
    const executablePath = [
      process.env.FITGRID_CHROME_PATH,
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/usr/bin/google-chrome',
      '/usr/bin/chromium',
    ].find((p) => p && existsSync(p));
    if (!executablePath) throw new Error('Chrome is required');
    browser = await chromium.launch({ executablePath, headless: true, args: ['--no-sandbox'] });
    await mkdir('output/valuation-reference-ui-2026-10-31/screenshots', { recursive: true });
  });

  afterAll(async () => {
    await browser?.close();
  });

  it.each(['light', 'warm', 'dark'] as const)('keeps unified planner results and budget states readable on desktop/mobile in %s', async (theme) => {
    for (const width of [1440, 390]) {
      const context = await browser.newContext({ viewport: { width, height: 1000 } });
      try {
        await context.addInitScript((t) => localStorage.setItem('fitgrid-theme', t), theme);
        const page = await context.newPage();
        const errors: string[] = [];
        const writes: string[] = [];
        page.on('pageerror', (e) => errors.push(e.message));
        page.on('request', (r) => {
          if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(r.method())) writes.push(r.url());
        });

        await page.goto(`${baseUrl}/grids/demo-grid-05/valuation`);
        const planner = page.getByRole('region', { name: '估值锚定建仓试算' });
        const budget = planner.getByLabel('最大投资本金（CNY）', { exact: true });
        await budget.waitFor();
        expect(await planner.getByRole('button', { name: '计算PE参考参数', exact: true }).isDisabled()).toBe(true);

        await budget.fill('100000');
        for (const metric of ['PE', 'PB', '股息率']) {
          await planner.getByRole('button', { name: new RegExp(`^${metric} ·`) }).click();
          await planner.getByRole('button', { name: `计算${metric}参考参数`, exact: true }).click();
          await planner.getByText('实际首笔金额', { exact: true }).waitFor();
        }

        await planner.getByRole('button', { name: /^PE ·/ }).click();
        await planner.getByRole('button', { name: '计算PE参考参数', exact: true }).click();
        await planner.getByText('实际首笔金额', { exact: true }).waitFor();

        await planner.getByText('查看完整参数与下跌情景', { exact: true }).click();
        expect(await planner.getByText('实际最低买价', { exact: true }).count()).toBe(1);
        expect(await planner.getByText(/下跌 80%/).count()).toBe(1);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

        await page.addStyleTag({ content: 'nextjs-portal { display: none !important; }' });
        await page.screenshot({ path: `output/valuation-reference-ui-2026-10-31/screenshots/reference-${theme}-${width}.png`, fullPage: true });

        await budget.fill('50000');
        expect(await planner.getByText('实际首笔金额', { exact: true }).count()).toBe(0);
        await planner.getByRole('button', { name: '计算PE参考参数', exact: true }).click();
        await planner.getByText('实际首笔金额', { exact: true }).waitFor();

        await page.getByRole('button', { name: '刷新数据', exact: true }).click();
        await page.getByRole('button', { name: '刷新数据', exact: true }).waitFor();
        expect(await planner.getByText('实际首笔金额', { exact: true }).count()).toBe(0);

        await budget.fill('1');
        await planner.getByRole('button', { name: '计算PE参考参数', exact: true }).click();
        await planner.getByRole('alert').waitFor();

        await page.goto(`${baseUrl}/grids/demo-reit-508000/valuation`);
        const reitPlanner = page.getByRole('region', { name: '估值锚定建仓试算' });
        await reitPlanner.getByRole('button', { name: /^现金分派率 ·/ }).waitFor();
        await reitPlanner.getByRole('button', { name: '计算现金分派率参考参数', exact: true }).waitFor();
        expect(await reitPlanner.getByRole('button', { name: /^PE ·/ }).count()).toBe(0);
        expect(await reitPlanner.getByRole('button', { name: /^PB ·/ }).count()).toBe(0);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
        expect(errors).toEqual([]);
        expect(writes).toEqual([]);
      } finally {
        await context.close();
      }
    }
  }, 60_000);
});
