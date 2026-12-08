import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, writeFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..'), port = 4189;
const server = spawn(process.execPath, ['scripts/serve.mjs'], { cwd: root, env: { ...process.env, PORT: String(port) }, stdio: ['ignore', 'pipe', 'pipe'] });
let browser;
try {
  await Promise.race([once(server.stdout, 'data'), once(server, 'exit').then(() => { throw new Error('Сервер завершился до запуска браузера'); })]);
  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1080 } });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(`http://127.0.0.1:${port}/`);
  await page.locator('#process .metric').first().waitFor();
  assert.equal(await page.locator('#process .metric').count(), 10);
  assert.match(await page.locator('#process').innerText(), /25:25/);
  assert.match(await page.locator('#process').innerText(), /Нет данных/);
  mkdirSync(resolve(root, 'evidence'), { recursive: true });
  await page.screenshot({ path: resolve(root, 'evidence/dashboard-desktop.png'), fullPage: true });
  for (const [dataset, cycle, cost] of [['reschedule', '18:00', '115'], ['reminder', '42:00', '260']]) {
    await page.selectOption('#dataset', dataset);
    assert.match(await page.locator('#notice').innerText(), /Сценарные данные/);
    assert.ok((await page.locator('#process').innerText()).includes(cycle));
    assert.ok((await page.locator('#process').innerText()).includes(cost));
    const source = page.locator('#process a[href^="sources/scenario-"]').first();
    assert.equal((await page.request.get(new URL(await source.getAttribute('href'), page.url()).href)).status(), 200);
  }
  await page.click('[data-tab="incidents"]');
  assert.match(await page.locator('#incidents').innerText(), /notification:duplicate-delivery/);
  await page.selectOption('#dataset', 'drill');
  assert.match(await page.locator('#notice').innerText(), /Сценарные данные/);
  await page.click('[data-tab="incidents"]');
  assert.match(await page.locator('#incidents').innerText(), /42,9%/);
  assert.equal(await page.locator('#incidents details.detail').count(), 6);
  await page.selectOption('#role-filter', 'tester');
  assert.equal(await page.locator('#incidents details.detail').count(), 4);
  await page.screenshot({ path: resolve(root, 'evidence/dashboard-incidents.png'), fullPage: true });
  await page.click('[data-tab="process"]');
  await page.fill('#from', '2030-01-01'); await page.fill('#to', '2030-01-02');
  await page.locator('#to').dispatchEvent('change');
  assert.match(await page.locator('#process').innerText(), /нет задач/);
  await page.click('#reset');
  await page.click('[data-tab="economy"]');
  assert.match(await page.locator('#economic-results').innerText(), /1.355.000/);
  assert.match(await page.locator('#economic-results').innerText(), /15.660.000/);
  await page.click('#no-demand');
  assert.match(await page.locator('#economic-results').innerText(), /-100.000/);
  assert.match(await page.locator('#economic-results').innerText(), /-1.800.000/);
  await page.locator('#econ-demand').fill('0'); await page.locator('#econ-demand').dispatchEvent('input');
  assert.match(await page.locator('#economic-results').innerText(), /Нет данных/);
  await page.click('#reset-economy');
  await page.screenshot({ path: resolve(root, 'evidence/dashboard-economics.png'), fullPage: true });
  await page.click('[data-tab="method"]');
  assert.equal(await page.locator('.method-card').count(), 16);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.click('[data-tab="process"]');
  await page.selectOption('#dataset', 'observed');
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'Мобильный экран имеет горизонтальный скролл страницы');
  assert.ok(await page.evaluate(() => parseFloat(getComputedStyle(document.body).fontSize) >= 17));
  for (const tab of ['process', 'incidents', 'economy', 'method']) {
    await page.click(`[data-tab="${tab}"]`);
    assert.doesNotMatch(await page.locator('body').innerText(), /ДЗ\s*3|учебный проект|тестовый прогон/i);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `Горизонтальный скролл: ${tab}`);
  }
  await page.click('[data-tab="process"]');
  await page.screenshot({ path: resolve(root, 'evidence/dashboard-mobile.png'), fullPage: true });
  for (const width of [320, 720]) {
    await page.setViewportSize({ width, height: 900 });
    for (const tab of ['process', 'incidents', 'economy', 'method']) {
      await page.click(`[data-tab="${tab}"]`);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `Ширина ${width}, раздел ${tab}`);
    }
  }
  assert.deepEqual(errors, []);
  const note = `Браузер Chromium: три сценария и их источники, инциденты и фильтры, пустой период, экономика базового и отрицательного сценария, нулевой спрос, методика. Ширины экрана: 320, 390, 720 и 1440 px. Ошибок JS: ${errors.length}.\n`;
  writeFileSync(resolve(root, 'evidence/browser-check.txt'), note);
  console.log(note);
} finally {
  await browser?.close();
  server.kill('SIGTERM');
  await once(server, 'exit');
}
