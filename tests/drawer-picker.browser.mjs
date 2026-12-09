import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdir } from 'node:fs/promises';
import { allowBeforeUnload } from './confirmation-helpers.mjs';

const require = createRequire(process.env.PLAYWRIGHT_PACKAGE || import.meta.url);
const engines = require('playwright');
const engine = process.env.TEST_ENGINE || 'chromium';
const browser = await engines[engine].launch({
  ...(engine === 'chromium' && { executablePath: process.env.CHROMIUM_EXECUTABLE || undefined }),
});
const artifacts = 'tests/artifacts/drawer-picker-20261209';
await mkdir(artifacts, { recursive: true });

try {
  for (const [width, height] of [
    [916, 961],
    [1194, 834],
    [834, 1194],
  ]) {
    const context = await browser.newContext({
      viewport: { width, height },
      hasTouch: true,
      reducedMotion: 'reduce',
    });
    const page = await context.newPage();
    allowBeforeUnload(page);
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto((process.env.TEST_URL || 'http://127.0.0.1:4173') + '/#listening');
    await page.waitForFunction(() => !document.querySelector('#play-pause').disabled);
    const picker = page.locator('#practice-picker');
    assert.equal(await picker.isVisible(), false);
    await page.locator('#site-settings-open').click();
    const drawer = page.locator('#site-settings-dialog');
    const select = (field) => drawer.locator(`[data-drawer-paper="${field}"]`);
    await select('year').selectOption('2024');
    await page.waitForFunction(() => document.querySelector('#practice-year').value === '2024');
    await select('part').selectOption('B1');
    await page.waitForFunction(() => document.querySelector('#practice-part').value === 'B1');
    await select('task').selectOption('6');
    await page.waitForFunction(() => document.querySelector('#practice-task').value === '6');
    assert.equal(await select('variant').inputValue(), 'exam');
    await drawer.getByRole('button', { name: '关闭', exact: true }).click();
    assert.match(await page.locator('#lesson-title').textContent(), /2024.*B1.*Task 6/);
    assert.equal(await picker.isVisible(), false);
    await page.locator('.question-input').first().fill('keep this draft');
    await page.locator('#site-settings-open').click();
    assert.equal(await select('task').inputValue(), '6');
    await select('task').selectOption('7');
    await page
      .locator('dialog[aria-labelledby="confirmation-title"]')
      .getByRole('button', { name: '取消', exact: true })
      .click();
    await page.waitForFunction(() => document.querySelector('[data-drawer-paper="task"]').value === '6');
    await drawer.getByRole('button', { name: '关闭', exact: true }).click();
    assert.equal(await page.locator('.question-input').first().inputValue(), 'keep this draft');
    await page.getByRole('button', { name: '手写作答', exact: true }).click();
    await page.getByRole('button', { name: '退出全屏', exact: true }).click();
    assert.equal(await picker.isVisible(), false);
    assert.ok((await page.locator('.paper-writing-sheet .practice-page-wrap').boundingBox()).height > 160);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);
    await page.screenshot({ path: `${artifacts}/${engine}-${width}.png` });
    assert.deepEqual(errors, []);
    console.log(
      `PASS ${engine} ${width}x${height}: drawer selection, cancel keeps draft, no duplicate row after handwriting`,
    );
    await context.close();
  }

  const context = await browser.newContext({
    viewport: { width: 1194, height: 834 },
    hasTouch: true,
    reducedMotion: 'reduce',
  });
  const page = await context.newPage();
  allowBeforeUnload(page);
  const base = process.env.TEST_URL || 'http://127.0.0.1:4173';
  const drawer = page.locator('#site-settings-dialog');
  const select = (field) => drawer.locator(`[data-drawer-paper="${field}"]`);
  const openDrawer = () => page.locator('#site-settings-open').click();
  const closeDrawer = () => drawer.getByRole('button', { name: '关闭', exact: true }).click();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));

  await page.goto(base + '/#reading-paper');
  const reading = page.locator('#reading-paper-host');
  await reading.locator('[data-choice="year"]').selectOption('2024');
  await reading.locator('[data-choice="part"]').selectOption('B1');
  await openDrawer();
  await drawer.getByRole('heading', { name: '选择听力真题', exact: true }).waitFor();
  await select('year').selectOption('2012');
  await select('variant').selectOption('sample');
  assert.match(await select('variant').locator('option:checked').textContent(), /只读/);
  assert.equal(await select('part').locator('option[value="B2"]').count(), 0);
  assert.equal(await reading.locator('[data-choice="year"]').inputValue(), '2024');
  assert.equal(await reading.locator('[data-choice="part"]').inputValue(), 'B1');
  await drawer.getByRole('button', { name: '查看听力原卷（只读）', exact: true }).click();
  await page.waitForFunction(() => document.querySelector('#mode-label').textContent === '只读原卷');
  assert.equal(new URL(page.url()).hash, '#listening');
  assert.equal(await page.locator('#play-pause').isDisabled(), true);
  assert.equal(await page.locator('#submit-answers').isDisabled(), true);
  assert.equal(await page.locator('#audio').getAttribute('src'), null);
  await page.locator('#practice-image').waitFor();
  await openDrawer();
  for (const part of ['A', 'B1']) {
    await select('part').selectOption(part);
    await page.waitForFunction((value) => document.querySelector('#practice-part').value === value, part);
    assert.equal(await select('task').locator('option').count(), part === 'A' ? 4 : 3);
  }
  await select('variant').selectOption('exam');
  await page.waitForFunction(() => !document.querySelector('#play-pause').disabled);
  await closeDrawer();

  await page.goto(base + '/#library');
  await page.locator('#paper-year').selectOption('2012');
  await page.locator('#paper-variant').selectOption('sample');
  await openDrawer();
  await select('year').selectOption('2024');
  assert.equal(await page.locator('#paper-year').inputValue(), '2012');
  assert.equal(await page.locator('#paper-variant').inputValue(), 'sample');
  await drawer.getByRole('button', { name: '进入听力练习', exact: true }).waitFor();
  await closeDrawer();

  await page.goto(base + '/#reading-paper');
  await reading.getByRole('link', { name: '证据专项练习', exact: true }).waitFor();
  await openDrawer();
  assert.equal(await drawer.getByRole('button', { name: '文本精读', exact: true }).count(), 0);
  await drawer.getByRole('button', { name: '证据专项练习', exact: true }).click();
  await page.waitForURL('**/#reading');

  await page.goto(base + '/#account');
  const username = page.locator('#account-host input[name="username"]');
  await username.fill('kept-form-input');
  await openDrawer();
  assert.equal(await drawer.locator('form.site-drawer-form').isVisible(), false);
  assert.equal(await drawer.getByRole('button', { name: '登录', exact: true }).isVisible(), false);
  await drawer.getByRole('button', { name: '返回账号页面', exact: true }).click();
  assert.equal(await username.inputValue(), 'kept-form-input');
  assert.equal(await username.evaluate((node) => node === document.activeElement), true);

  await page.goto(base + '/#writing');
  await openDrawer();
  await drawer.getByRole('button', { name: '登录', exact: true }).click();
  await drawer.locator('form.site-drawer-form').waitFor();
  await drawer.getByRole('button', { name: '我的答卷', exact: true }).click();
  await page.waitForURL('**/#account');
  await page.waitForFunction(() => document.querySelector('.site-drawer-form').hidden);
  assert.equal(await drawer.locator('input[name="username"]').isVisible(), false);
  await drawer.getByRole('button', { name: '返回账号页面', exact: true }).click();
  await page.locator('#account-host').getByRole('button', { name: '注册账号', exact: true }).click();
  await page.locator('#account-host h1').filter({ hasText: '注册账号' }).waitFor();
  await page.screenshot({ path: `${artifacts}/${engine}-account-entry.png` });
  assert.deepEqual(errors, []);
  await context.close();
  console.log(
    `PASS ${engine}: read-only Sample, independent reading/library filters, consistent reading entry and one account form`,
  );
} finally {
  await browser.close();
}
