import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
await fs.mkdir(new URL('./artifacts/', import.meta.url), { recursive: true });
import { fileURLToPath } from 'node:url';

const require = createRequire(
  process.env.PLAYWRIGHT_PACKAGE || new URL('../package.json', import.meta.url).href,
);
const { chromium } = require('playwright');
const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.CHROMIUM_EXECUTABLE || undefined,
});
const base = new URL(process.env.TEST_URL || 'http://127.0.0.1:4174');
base.hash = 'home';
const report = { cases: [], errors: [], physicalDevice: false };
const reportPath =
  process.argv.find((arg) => arg.startsWith('--report='))?.slice(9) ||
  fileURLToPath(new URL('./artifacts/paper-layout-browser.json', import.meta.url));
async function check(name, run) {
  const result = { name, passed: false };
  report.cases.push(result);
  try {
    await run(result);
    result.passed = true;
  } catch (error) {
    result.failure = error.stack;
    process.exitCode = 1;
  }
}
try {
  await check(
    'navigation labels stay inside their actual buttons at desktop, iPad and phone widths',
    async (result) => {
      result.viewports = [];
      for (const [width, height] of [
        [1280, 900],
        [810, 1080],
        [390, 844],
      ]) {
        const context = await browser.newContext({
          viewport: { width, height },
          reducedMotion: 'reduce',
          hasTouch: width < 1000,
        });
        const page = await context.newPage();
        page.on('pageerror', (error) => report.errors.push(error.message));
        await page.goto(base.href);
        await page.locator('#home-panel').waitFor();
        await page.evaluate(async () => {
          await document.fonts.ready;
          await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        });
        const labels = await page.locator('.main-navigation').evaluate((track) => {
          return [...track.querySelectorAll('a')].map((link) => {
            const title = link.querySelector('.home-link-title');
            const range = document.createRange();
            range.selectNodeContents(title);
            const text = range.getBoundingClientRect(),
              button = link.getBoundingClientRect();
            return {
              label: title.textContent,
              text: { left: text.left, right: text.right },
              button: { left: button.left, right: button.right },
            };
          });
        });
        result.viewports.push({ width, labels });
        await context.close();
        assert.deepEqual(
          labels.map((item) => item.label),
          ['听力练习', '阅读练习', '写句与复习', '原卷资料库', '我的答卷', '训练计划'],
        );
        for (const label of labels)
          assert.ok(
            label.text.left >= label.button.left - 1 && label.text.right <= label.button.right + 1,
            JSON.stringify({ width, ...label }),
          );
      }
    },
  );
  await check(
    'Tab focus stays below the visible sticky audio controls after a dictation submission',
    async (result) => {
      result.viewports = [];
      for (const [width, height] of [
        [1280, 900],
        [810, 1080],
        [390, 844],
      ]) {
        const context = await browser.newContext({
          viewport: { width, height },
          reducedMotion: 'reduce',
          hasTouch: width < 1000,
        });
        const page = await context.newPage();
        page.on('pageerror', (error) => report.errors.push(error.message));
        await page.goto(new URL('#library', base).href);
        await page.waitForFunction(
          () =>
            document.querySelector('#paper-drill-play') &&
            !document.querySelector('#paper-drill-play').disabled,
        );
        await page.locator('#paper-drill summary').click();
        await page.locator('#paper-drill-play').click();
        await page.waitForFunction(() => !document.querySelector('#paper-audio').paused);
        await page.locator('#paper-drill-answer').fill("I don't know.");
        await page.locator('#paper-drill-submit').click();
        await page.locator('#paper-drill-feedback').waitFor({ state: 'visible' });
        await page.locator('#paper-drill-sentence').focus();
        await page.keyboard.press('Tab');
        await page.evaluate(
          () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
        );
        const geometry = await page.evaluate(() => {
          const active = document.activeElement,
            target = active.getBoundingClientRect();
          const panel = document.querySelector('#paper-audio-panel').getBoundingClientRect();
          const hit = document.elementFromPoint(
            target.left + target.width / 2,
            target.top + target.height / 2,
          );
          return {
            id: active.id,
            top: target.top,
            bottom: target.bottom,
            panelBottom: panel.bottom,
            viewportHeight: innerHeight,
            centerVisible: active.contains(hit),
            focusVisible: active.matches(':focus-visible'),
          };
        });
        result.viewports.push({ width, geometry });
        await context.close();
        assert.equal(geometry.id, 'paper-drill-play');
        assert.ok(
          geometry.focusVisible &&
            geometry.centerVisible &&
            geometry.top >= geometry.panelBottom &&
            geometry.bottom <= geometry.viewportHeight,
          JSON.stringify({ width, geometry }),
        );
      }
    },
  );
  await check(
    'library sidebar metadata fits its column and floating transcript stays above the fixed player',
    async (result) => {
      const context = await browser.newContext({
        viewport: { width: 1005, height: 1048 },
        reducedMotion: 'reduce',
      });
      const page = await context.newPage();
      page.on('pageerror', (error) => report.errors.push(error.message));
      await page.goto(new URL('#library', base).href);
      await page.waitForFunction(() => document.querySelector('#paper-year')?.options.length > 3);
      const library = await page.evaluate(() => {
        const count = document.querySelector('.paper-count').getBoundingClientRect();
        const docs = document.querySelector('.library-documents').getBoundingClientRect();
        return { countRight: count.right, docsLeft: docs.left };
      });
      assert.ok(library.countRight <= library.docsLeft + 1, JSON.stringify(library));
      await page.goto(new URL('#listening', base).href);
      await page.waitForFunction(() => !document.querySelector('#play-pause').disabled);
      await page.locator('#play-pause').click();
      await page.waitForFunction(() => document.querySelector('#audio').currentTime > 0.05);
      await page.locator('#submit-answers').click();
      if (await page.getByRole('dialog', { name: '交整份 Task？' }).isVisible()) {
        await page.getByRole('dialog').getByRole('button', { name: '确认交卷', exact: true }).click();
      }
      await page.locator('#review-paper-panel').waitFor();
      const floatToggle = page.locator('#paper-float-transcript');
      if ((await floatToggle.getAttribute('aria-expanded')) !== 'true') await floatToggle.click();
      const grip = await page.locator('.caption-grip').boundingBox();
      await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
      await page.mouse.down();
      await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2 + 500, { steps: 8 });
      await page.mouse.up();
      const bounds = await page.evaluate(() => {
        const panel = document.querySelector('.transcript-panel.is-floating').getBoundingClientRect();
        const player = document.querySelector('.player').getBoundingClientRect();
        return { floatBottom: panel.bottom, playerTop: player.top };
      });
      result.library = library;
      result.floatingTranscript = bounds;
      assert.ok(bounds.floatBottom <= bounds.playerTop + 1, JSON.stringify(bounds));
      await page.setViewportSize({ width: 834, height: 1194 });
      const gripPortrait = await page.locator('.caption-grip').boundingBox();
      await page.mouse.move(
        gripPortrait.x + gripPortrait.width / 2,
        gripPortrait.y + gripPortrait.height / 2,
      );
      await page.mouse.down();
      await page.mouse.move(
        gripPortrait.x + gripPortrait.width / 2,
        gripPortrait.y + gripPortrait.height / 2 + 700,
        { steps: 8 },
      );
      await page.mouse.up();
      const portraitBounds = await page.evaluate(() => {
        const panel = document.querySelector('.transcript-panel.is-floating').getBoundingClientRect();
        const player = document.querySelector('.player').getBoundingClientRect();
        return { floatBottom: panel.bottom, playerTop: player.top };
      });
      result.floatingTranscriptPortrait = portraitBounds;
      await context.close();
      assert.ok(portraitBounds.floatBottom <= portraitBounds.playerTop + 1, JSON.stringify(portraitBounds));
    },
  );
  assert.deepEqual(report.errors, []);
} finally {
  await fs.writeFile(reportPath, JSON.stringify(report, null, 2));
  await browser.close();
}
console.log(JSON.stringify(report));
