// Optional browser regression. Run with Playwright and Chrome available locally.
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const { chromium } = createRequire(import.meta.url)('playwright');
const repo = fileURLToPath(new URL('../../', import.meta.url));

test('review navigation preserves the document, scroll, unsaved notes and browser history', async t => {
  const root = mkdtempSync(join(tmpdir(), 'lp-navigation-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const privateDir = join(root, 'private');
  mkdirSync(privateDir, { mode: 0o700 });
  const pixel = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l+0AAAAASUVORK5CYII=', 'base64');
  const image = join(privateDir, 'pixel.png');
  writeFileSync(image, pixel);
  const asset = {path: 'private/pixel.png', sha256: createHash('sha256').update(pixel).digest('hex')};
  const catalog = join(root, 'pilot-manifest.json');
  writeFileSync(catalog, JSON.stringify({schema_version: 1, paintings: [{
    id: 'LP04', name: 'Synthetic painting', active_revision: 'r1', variations_allowed: true, personas: [],
    revisions: [{id: 'r1', original: asset, reference: asset}],
  }]}));
  for (const position of ['1', '2']) {
    execFileSync('python3', ['-B', '-m', 'preparation', '--catalog', catalog, '--private-dir', privateDir, 'import',
      image, '--painting', 'LP04', '--revision', 'r1', '--prompt-version', 'synthetic', '--model', 'synthetic',
      '--chapter', 'fixture-story', '--position', position], {cwd: repo});
  }
  const server = spawn(process.execPath, ['admin/server.ts', '--catalog', catalog, '--private-dir', privateDir, '--port', '0'],
    {cwd: repo, stdio: ['ignore', 'pipe', 'inherit']});
  t.after(() => { server.kill(); });
  const origin = await new Promise<string>((resolve, reject) => {
    server.stdout.on('data', data => {
      const match = String(data).match(/http:\/\/127\.0\.0\.1:\d+/);
      if (match) resolve(match[0]);
    });
    server.once('error', reject);
    server.once('exit', code => reject(new Error('Server stopped: ' + code)));
  });
  const browser = await chromium.launch({channel: 'chrome', headless: true});
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: {width: 1080, height: 540} });
  const errors: string[] = [];
  page.on('pageerror', (error: Error) => errors.push(error.message));
  await page.goto(origin);
  await page.waitForFunction(() => history.state?.studioEntry);
  const timeOrigin = await page.evaluate(() => performance.timeOrigin);
  const field = page.locator('form.decision-form textarea');
  await field.fill('Keep the stripes');
  await page.getByRole('link', { name: 'Source photograph', exact: true }).click();
  await page.waitForURL(/source=photo/);
  assert.equal(await field.inputValue(), 'Keep the stripes');
  await page.goBack();
  await page.waitForFunction(() => !location.search.includes('source=photo') &&
    document.querySelector('.source-tabs a[aria-current=page]')?.textContent === 'Reference');
  assert.equal(await field.inputValue(), 'Keep the stripes');
  const secondMoment = page.locator('.queue-item').filter({hasText: 'Moment 2'});
  await secondMoment.scrollIntoViewIfNeeded();
  const comparisonScroll = await page.evaluate(() => window.scrollY);
  await secondMoment.click();
  await page.waitForURL(/#selected-painting$/, {timeout: 5000});
  const comparison = await page.locator('#selected-painting').boundingBox();
  assert.ok(comparison && comparison.y < 540 && comparison.y + comparison.height > 0);
  assert.ok(Math.abs(await page.evaluate(() => window.scrollY) - comparisonScroll) <= 2);
  assert.equal(await field.inputValue(), '');
  await page.goBack();
  await page.waitForFunction(() => document.querySelector('.detail-title h3')?.textContent?.includes('Moment 1'));
  assert.equal(await field.inputValue(), 'Keep the stripes');
  const save = page.locator('form.decision-form button[value=approve]');
  await save.scrollIntoViewIfNeeded();
  const before = await page.evaluate(() => window.scrollY);
  assert.ok(before > 50);
  await save.click();
  await page.waitForURL(/saved=approved/);
  assert.equal(await page.locator('textarea:visible').count(), 0);
  assert.equal(await page.locator('button[value=approve]:visible').count(), 0);
  assert.ok(await page.getByText('Keep the stripes', {exact: true}).first().isVisible());
  const savedPosition = await page.evaluate(() => window.scrollY);
  assert.ok(savedPosition > 40);
  await page.locator('.skip-link').evaluate((link: HTMLAnchorElement) => link.click());
  await page.waitForURL(/#content$/);
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'content');
  await page.goBack();
  await page.waitForFunction(y => Math.abs(window.scrollY - y) <= 2, savedPosition);
  await page.getByRole('link', { name: 'Whole story', exact: true }).click();
  const addFeedback = page.getByRole('link', { name: 'Add story feedback' });
  await addFeedback.click();
  const storyNote = page.getByLabel('Feedback on the whole story');
  await storyNote.fill('Discard this');
  await page.getByRole('link', { name: 'Cancel', exact: true }).click();
  await addFeedback.click();
  assert.equal(await storyNote.inputValue(), '');
  await storyNote.fill('Keep the story');
  await page.getByRole('button', { name: 'Save story feedback' }).click();
  await page.waitForURL(/story-saved=1/);
  assert.equal(await storyNote.count(), 0);
  assert.ok(await page.getByText('Keep the story', {exact: true}).isVisible());
  await page.getByRole('link', {name: 'Schedule', exact: true}).click();
  await page.locator('#schedule-date').fill('2026-12-25');
  await page.getByRole('button', {name: 'Show date'}).click();
  await page.waitForURL(/date=2026-12-25/);
  await page.getByRole('link', {name: 'Change only this day'}).click();
  const rows = page.locator('[data-schedule-slot]');
  const addSlot = page.getByRole('button', {name: 'Add slot'});
  await addSlot.click();
  assert.equal(await rows.count(), 4);
  const hour = rows.last().locator('select[name=hour]');
  const minute = rows.last().locator('select[name=minute]');
  assert.equal(await hour.inputValue(), '21');
  assert.equal(await minute.inputValue(), '00');
  await hour.selectOption('22');
  await minute.selectOption('17');
  await rows.last().locator('select[name=image]').selectOption({index: 1});
  await rows.last().locator('img:visible').evaluate((img: HTMLImageElement) => img.decode());
  await addSlot.click();
  assert.equal(await hour.inputValue(), '23');
  assert.equal(await minute.inputValue(), '17');
  await rows.last().getByRole('button', {name: 'Remove', exact: true}).click();
  assert.equal(await rows.count(), 4);
  assert.equal(await minute.inputValue(), '17');
  await page.getByRole('button', {name: 'Save this day'}).click();
  await page.waitForURL(/saved=day/);
  assert.equal(await page.locator('time[datetime="22:17"]').count(), 1);
  await page.getByRole('button', {name: 'Prepare frame library'}).click();
  await page.waitForURL(/prepared=[a-f0-9]{64}/);
  await page.setViewportSize({width: 390, height: 840});
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.getByRole('button', {name: 'Restore default'}).click();
  await page.waitForURL(/saved=reset/);
  assert.equal(await page.locator('time[datetime="08:00"]').count(), 1);
  assert.equal(await page.evaluate(() => performance.timeOrigin), timeOrigin);
  assert.deepEqual(errors, []);
});
