import { allowBeforeUnload } from './confirmation-helpers.mjs';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';

const require = createRequire(
  process.env.PLAYWRIGHT_PACKAGE || new URL('../package.json', import.meta.url).href,
);
const { chromium } = require('playwright');
const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.CHROMIUM_EXECUTABLE || undefined,
});
const base = (process.env.TEST_URL || 'http://127.0.0.1:4173').replace(/\/$/, '');

try {
  // 3.3: Guest startup must not block on slow /api/account/me RTT
  {
    const ctx = await browser.newContext({ viewport: { width: 1180, height: 820 } });
    const page = await ctx.newPage();
    allowBeforeUnload(page);
    await page.route('**/api/account/me', async (route) => {
      await new Promise((r) => setTimeout(r, 3000));
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ user: null }),
      });
    });
    const started = Date.now();
    await page.goto(base + '/#writing');
    await page.locator('#training-host h1').waitFor({ state: 'visible', timeout: 1500 });
    const elapsed = Date.now() - started;
    assert.ok(elapsed < 1500, `guest route took ${elapsed}ms, blocked on /api/account/me`);
    console.log(`PASS 3.3 guest route mounted in ${elapsed}ms despite 3s /api/account/me delay`);
    await ctx.close();
  }

  // 3.5: Every eager module loaded on Home has a modulepreload link
  {
    const ctx = await browser.newContext({ viewport: { width: 1180, height: 820 } });
    const page = await ctx.newPage();
    await page.goto(base + '/#home');
    await page.waitForFunction(() => !!globalThis.__e30DrawerContext);
    const { loaded, preloaded } = await page.evaluate(() => {
      const loaded = performance
        .getEntriesByType('resource')
        .map((e) => new URL(e.name).pathname)
        .filter((p) => p.endsWith('.mjs'));
      const preloaded = [...document.querySelectorAll('link[rel="modulepreload"]')].map(
        (l) => new URL(l.href).pathname,
      );
      return { loaded: [...new Set(loaded)], preloaded: [...new Set(preloaded)] };
    });
    const missing = loaded.filter((m) => !preloaded.includes(m));
    assert.deepEqual(missing, [], `eager Home modules missing modulepreload: ${missing.join(', ')}`);
    console.log(`PASS 3.5 all ${loaded.length} eager Home modules have modulepreload`);
    await ctx.close();
  }

  // 3.4: Signed-in Home does not eagerly fetch answer-books.json, and rapid focus/visibility syncs are throttled
  {
    const ctx = await browser.newContext({ viewport: { width: 1180, height: 820 } });
    const page = await ctx.newPage();
    allowBeforeUnload(page);
    await page.goto(base + '/#account');
    await page.getByRole('button', { name: '注册账号', exact: true }).click();
    const user = 'perf-' + crypto.randomUUID().slice(0, 8);
    await page.getByLabel('用户名', { exact: true }).fill(user);
    await page.getByLabel('密码', { exact: true }).fill('perf-test-password');
    await page.locator('.account-auth [type=submit]').click();
    await page.getByText('当前账号 · ' + user, { exact: true }).waitFor();
    await page.getByRole('button', { name: '我已保存恢复码' }).click();

    const requests = [];
    page.on('request', (req) => requests.push(new URL(req.url()).pathname));
    await page.goto(base + '/#home');
    await page.waitForFunction(() => !!globalThis.__e30DrawerContext);
    await page.waitForTimeout(300);
    assert.equal(
      requests.includes('/papers/answer-books.json'),
      false,
      'Home must not eagerly download 221KB answer-books.json',
    );
    const beforeBurst = requests.filter((p) => p === '/api/learning').length;
    await page.evaluate(() => {
      for (let i = 0; i < 5; i++) {
        window.dispatchEvent(new Event('focus'));
        document.dispatchEvent(new Event('visibilitychange'));
      }
    });
    await page.waitForTimeout(250);
    const afterBurst = requests.filter((p) => p === '/api/learning').length;
    assert.ok(
      afterBurst - beforeBurst <= 1,
      `expected throttled sync (<=1), got ${afterBurst - beforeBurst} requests`,
    );
    console.log('PASS 3.4 signed-in Home skips eager answer-books.json and throttles focus/visibility sync');
    await ctx.close();
  }
} finally {
  await browser.close();
}
