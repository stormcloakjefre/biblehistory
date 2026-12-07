/**
 * End-to-end: two devices on one account (a laptop and an iPad-sized screen).
 * The laptop writes a sermon; the iPad receives it, goes offline, reloads (the
 * app must still open, with the sermon), and keeps writing while the laptop
 * edits the same sermon. After reconnecting, both must hold the same merged text.
 *
 * Needs the API and the built web app running (`vite preview` on E2E_URL) and
 * an account (E2E_EMAIL / E2E_PASSWORD). Screenshots go to the given directory.
 *
 *   node e2e/offline-sync.mjs [screenshot-dir]
 */
import assert from 'node:assert';
import { mkdirSync } from 'node:fs';
import { chromium, devices } from 'playwright';

const URL = process.env.E2E_URL ?? 'http://localhost:5173/';
const EMAIL = process.env.E2E_EMAIL ?? 'owner@example.org';
const PASSWORD = process.env.E2E_PASSWORD ?? 'a sufficiently long password';
const out = process.argv[2] ?? 'e2e-results';
mkdirSync(out, { recursive: true });
const log = (...a) => console.log('·', ...a);

async function device(browser, opts, name) {
  const ctx = await browser.newContext(opts);
  const page = await ctx.newPage();
  page.on('console', (m) => {
    if (m.type() === 'error' || m.type() === 'warning')
      console.log(`  [${name} console.${m.type()}]`, m.text());
  });
  page.on('pageerror', (e) => console.log(`  [${name} pageerror]`, e.message));
  await page.goto(URL);
  await page.fill('input[name=email]', EMAIL);
  await page.fill('input[name=password]', PASSWORD);
  await page.click('button[type=submit]');
  await page.waitForSelector('.topbar');
  return { ctx, page };
}
const synced = (page) =>
  page.waitForSelector('.sync[data-state="idle"] >> text=All changes synced', { timeout: 15000 });
const bodyText = (page) => page.locator('.prose').innerText();

(async () => {
  const browser = await chromium.launch(
    process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {},
  );
  const laptop = await device(browser, { viewport: { width: 1440, height: 900 } }, 'laptop');
  const L = laptop.page;
  await L.getByRole('button', { name: 'New', exact: true }).click();
  await L.click('text=New sermon');
  await L.fill('input.title', 'The Word Became Flesh');
  await L.click('.prose');
  await L.keyboard.type('In the beginning was the Word.');
  await L.waitForTimeout(500);
  await L.locator('.sync-badge').click();
  await synced(L);
  log('laptop: sermon written and synced');

  const ipad = await device(browser, { ...devices['iPad Pro 11 landscape'] }, 'ipad');
  const I = ipad.page;
  await I.waitForSelector('text=The Word Became Flesh', { timeout: 15000 });
  await I.click('text=The Word Became Flesh');
  await I.waitForFunction(
    () => document.querySelector('.prose')?.innerText.includes('In the beginning'),
    null,
    { timeout: 15000 },
  );
  log('ipad: received it ->', JSON.stringify(await bodyText(I)));
  log(
    'ipad: local storage =',
    await I.evaluate(async () => ((await navigator.storage.getDirectory()) ? 'opfs' : 'none')),
  );
  await I.evaluate(() => navigator.serviceWorker.ready);

  // iPad loses its connection and reloads: the app must still open, with the sermon.
  await ipad.ctx.setOffline(true);
  await I.reload();
  await I.waitForSelector('.prose', { timeout: 15000 });
  await I.waitForFunction(() =>
    document.querySelector('.prose')?.innerText.includes('In the beginning'),
  );
  await I.waitForSelector('.sync[data-state="offline"]', { timeout: 15000 });
  log(
    'ipad offline after reload: opens with',
    JSON.stringify(await bodyText(I)),
    '| badge:',
    await I.locator('.sync-badge').innerText(),
  );
  await I.screenshot({ path: `${out}/ipad-offline.png` });

  await I.click('.prose >> p >> nth=0', { position: { x: 1, y: 10 } });

  await I.keyboard.type('Introduction from the iPad. ');
  await I.fill('input.title', 'The Word Became Flesh (John 1)');
  await I.waitForTimeout(800);
  log('ipad offline edit badge:', await I.locator('.sync-badge').innerText());

  // Meanwhile the laptop keeps working on the same sermon.
  await L.click('.prose');
  await L.keyboard.press('Control+End');
  await L.keyboard.press('Enter');
  await L.keyboard.type('And the Word was with God.');
  await L.waitForTimeout(500);
  await L.locator('.sync-badge').click();
  await synced(L);
  log('laptop: second paragraph synced');

  // iPad reconnects.
  await ipad.ctx.setOffline(false);
  await synced(I);
  await I.waitForFunction(
    () => document.querySelector('.prose')?.innerText.includes('And the Word was with God'),
    null,
    { timeout: 15000 },
  );
  await L.locator('.sync-badge').click();
  await synced(L);
  await L.waitForFunction(
    () => document.querySelector('.prose')?.innerText.includes('Introduction from the iPad'),
    null,
    { timeout: 15000 },
  );
  await L.waitForFunction(
    () => document.querySelector('input.title')?.value === 'The Word Became Flesh (John 1)',
    null,
    { timeout: 15000 },
  );

  const l = await bodyText(L),
    i = await bodyText(I);
  log('laptop now:', JSON.stringify(l));
  log('ipad now:  ', JSON.stringify(i));
  assert.strictEqual(l, i, 'devices disagree');
  assert.ok(
    l.includes('Introduction from the iPad. In the beginning was the Word.') &&
      l.includes('And the Word was with God.'),
  );

  // Survives a reload on the laptop.
  await L.reload();
  await L.waitForFunction(
    () => document.querySelector('.prose')?.innerText.includes('Introduction from the iPad'),
    null,
    { timeout: 15000 },
  );
  log('laptop: still there after reload');
  await L.screenshot({ path: `${out}/laptop-merged.png` });
  await I.screenshot({ path: `${out}/ipad-merged.png` });

  // Device check opens.
  await I.getByRole('button', { name: 'Account' }).click();
  await I.click('text=Storage & offline');
  await I.waitForSelector('dialog.device-check');
  log(
    'device check:',
    (await I.locator('dialog.device-check li strong').allInnerTexts()).join(' | '),
  );
  log(
    'device check marks:',
    (
      await I.locator('dialog.device-check li').evaluateAll((ls) => ls.map((l) => l.dataset.ok))
    ).join(','),
  );
  await I.screenshot({ path: `${out}/device-check.png` });
  await browser.close();
  console.log('E2E PASSED');
})().catch((e) => {
  console.error('E2E FAILED', e);
  process.exit(1);
});
