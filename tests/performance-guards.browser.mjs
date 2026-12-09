import { allowBeforeUnload, answerConfirmation } from './confirmation-helpers.mjs';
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

  // 3.6: mountPaperZoom must not leak document capture pointerdown listeners across Task switches
  {
    const ctx = await browser.newContext({ viewport: { width: 1180, height: 820 } });
    const page = await ctx.newPage();
    allowBeforeUnload(page);
    const cdp = await ctx.newCDPSession(page);
    const countDocPointerDown = async () => {
      const { result } = await cdp.send('Runtime.evaluate', { expression: 'document' });
      const { listeners } = await cdp.send('DOMDebugger.getEventListeners', { objectId: result.objectId });
      return listeners.filter((l) => l.type === 'pointerdown' && l.useCapture).length;
    };
    await page.goto(base + '/#listening');
    await page.waitForFunction(() => !document.getElementById('play-pause').disabled);
    const openZoom = async () => {
      const inkBtn = page.getByRole('button', { name: '手写作答', exact: true });
      if (await inkBtn.isVisible().catch(() => false)) await inkBtn.click();
      if (
        await page
          .getByRole('button', { name: '退出全屏' })
          .isVisible()
          .catch(() => false)
      )
        await page.keyboard.press('Escape');
      await page.getByRole('button', { name: '调整纸面缩放' }).click();
    };
    await openZoom();
    const baseline = await countDocPointerDown();
    for (const task of ['2', '3', '1']) {
      await page.locator('#practice-task').selectOption(task, { force: true });
      if (
        await page
          .getByRole('dialog')
          .isVisible()
          .catch(() => false)
      )
        await answerConfirmation(page, '切换材料');
      await page.waitForFunction(() => !document.getElementById('play-pause').disabled);
      await openZoom();
    }
    const after = await countDocPointerDown();
    assert.ok(
      after <= baseline,
      `paper-zoom leaked document pointerdown listeners: baseline=${baseline}, after=${after}`,
    );
    console.log(`PASS 3.6 paper-zoom listeners stayed bounded (${baseline} -> ${after})`);
    await ctx.close();
  }

  // 3.7 & 3.8: closed drawer skips hashchange work; ui-motion does not observe html[style]
  {
    const { readFileSync } = await import('node:fs');
    const drawerSrc = readFileSync(new URL('../web/site-drawer.mjs', import.meta.url), 'utf8');
    assert.match(drawerSrc, /addEventListener\('hashchange'[\s\S]{0,80}if\s*\(!dialog\.open\)\s*return/);
    const motionSrc = readFileSync(new URL('../web/ui-motion.mjs', import.meta.url), 'utf8');
    assert.doesNotMatch(motionSrc, /attributeFilter:\s*\[[^\]]*'style'/);
    const accountViewSrc = readFileSync(new URL('../web/account-view.mjs', import.meta.url), 'utf8');
    assert.match(accountViewSrc, /img\.decoding\s*=\s*'async'/);
    console.log('PASS 3.7, 3.8, 3.12 drawer guard, ui-motion observer filter, account image decoding');
  }

  // 3.10: Library transcript playback must not hammer host.querySelectorAll every rAF frame
  {
    const ctx = await browser.newContext({ viewport: { width: 1180, height: 820 } });
    const page = await ctx.newPage();
    allowBeforeUnload(page);
    await page.goto(base + '/#library');
    await page.waitForFunction(() => document.querySelector('#paper-year')?.options.length > 3);
    await page.locator('#paper-review').click();
    await page.waitForFunction(() => document.querySelectorAll('#paper-transcript .paper-word').length > 20);
    await page.evaluate(() => {
      const host = document.getElementById('paper-host');
      const orig = host.querySelectorAll.bind(host);
      window.__qsaCount = 0;
      host.querySelectorAll = (sel) => {
        window.__qsaCount++;
        return orig(sel);
      };
    });
    await page.locator('#paper-play').click();
    await page.waitForFunction(() => !document.getElementById('paper-audio').paused);
    await page.waitForTimeout(1000);
    const count = await page.evaluate(() => window.__qsaCount);
    await page.locator('#paper-play').click();
    assert.ok(count <= 5, `expected <=5 querySelectorAll calls during 1s playback, got ${count}`);
    console.log(`PASS 3.10 library 1s playback used ${count} querySelectorAll calls`);
    await ctx.close();
  }

  // 3.11: Reading paper prefetches page 2 after page 1 loads
  {
    const ctx = await browser.newContext({ viewport: { width: 1180, height: 820 } });
    const page = await ctx.newPage();
    const imgs = [];
    page.on('request', (req) => {
      if (req.url().includes('/papers/pages/')) imgs.push(req.url());
    });
    await page.goto(base + '/#reading-paper');
    await page.waitForFunction(() => {
      const img = document.querySelector('.reading-paper-document[data-kind="text"] img');
      return img && img.complete && img.naturalWidth > 0;
    });
    await page.waitForTimeout(400);
    const nextUrl = await page.evaluate(() => {
      const select = document.querySelector('.reading-paper-document[data-kind="text"] select[data-page]');
      return select?.options.length > 1;
    });
    if (nextUrl) {
      assert.ok(
        imgs.length >= 3,
        `expected next-page prefetch on reading paper, saw only ${imgs.length} page requests`,
      );
    }
    console.log(`PASS 3.11 reading paper prefetched next scan (${imgs.length} page requests)`);
    await ctx.close();
  }
} finally {
  await browser.close();
}
