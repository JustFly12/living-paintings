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
  execFileSync('python3', ['-B', '-m', 'preparation', '--catalog', catalog, '--private-dir', privateDir, 'import',
    image, '--painting', 'LP04', '--revision', 'r1', '--prompt-version', 'synthetic', '--model', 'synthetic'], {cwd: repo});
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
  const save = page.locator('form.decision-form button[value=approve]');
  await save.scrollIntoViewIfNeeded();
  const before = await page.evaluate(() => window.scrollY);
  assert.ok(before > 50);
  await save.click();
  await page.waitForURL(/saved=approved/);
  assert.equal(await page.locator('textarea:visible').count(), 0);
  assert.equal(await page.locator('button[value=approve]:visible').count(), 0);
  assert.ok(await page.getByText('Keep the stripes', {exact: true}).first().isVisible());
  assert.ok(await page.evaluate(() => window.scrollY) > 40);
  assert.equal(await page.evaluate(() => performance.timeOrigin), timeOrigin);
  assert.deepEqual(errors, []);
});
