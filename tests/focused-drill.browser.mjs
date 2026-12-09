import { allowBeforeUnload, answerConfirmation, confirmIncompleteTask } from './confirmation-helpers.mjs';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';

const require = createRequire(
  process.env.PLAYWRIGHT_PACKAGE || new URL('../package.json', import.meta.url).href,
);
const { chromium, webkit } = require('playwright');
const useWebKit = process.env.TEST_ENGINE !== 'chromium';
const engine = useWebKit ? webkit : chromium;
const executablePath = useWebKit ? process.env.WEBKIT_EXECUTABLE : process.env.CHROMIUM_EXECUTABLE;
const browser = await engine.launch({ headless: true, executablePath: executablePath || undefined });
const base = (process.env.TEST_URL || 'http://127.0.0.1:4173').replace(/\/$/, '');

try {
  const context = await browser.newContext({
    viewport: { width: 820, height: 1180 },
    hasTouch: true,
    isMobile: true,
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  allowBeforeUnload(page);
  await page.goto(base + '/#listening');
  await page.waitForFunction(() => !document.getElementById('play-pause').disabled, { timeout: 30000 });
  await page.locator('#play-pause').tap();
  await page.waitForFunction(() => !document.getElementById('audio').paused, { timeout: 10000 });
  await page.locator('#submit-answers').tap();
  await confirmIncompleteTask(page);
  await page.locator('#session-save').tap();
  await answerConfirmation(page, '确认保存');
  await page.waitForFunction(() => !!localStorage.getItem('english30-records-v1'));

  // Reload to get a cold <audio> element with no prior gesture activation in this document.
  await page.reload();
  await page.waitForFunction(() => !document.getElementById('play-pause').disabled, { timeout: 30000 });
  await page.locator('#loop-more > summary').tap();
  await page.locator('#open-review-marks').tap();
  await page.getByRole('button', { name: '恢复这份记录，继续复盘' }).tap();
  await page.locator('[data-question-id="q1"] .question-review-tools > summary').tap();
  await page.locator('[data-question-id="q1"] [data-practice-drill]').tap();
  await page.locator('#focused-drill-dialog').waitFor({ state: 'visible' });
  await page.locator('#focus-paper-drill-play').tap();
  await page.waitForFunction(() => !document.getElementById('audio').paused, undefined, { timeout: 6000 });
  const msg = await page.locator('#focus-paper-drill-message').textContent();
  assert.match(msg, /听完后写下/, `expected playback status, got: ${msg}`);
  const startTime = await page.evaluate(() => document.getElementById('audio').currentTime);
  await page.waitForTimeout(350);
  const laterTime = await page.evaluate(() => document.getElementById('audio').currentTime);
  assert.ok(laterTime > startTime + 0.05, `audio time did not advance: ${startTime} -> ${laterTime}`);
  assert.deepEqual(errors, []);
  console.log(`PASS cold-audio focused drill touch playback (${useWebKit ? 'webkit' : 'chromium'})`);
  await context.close();
} finally {
  await browser.close();
}
