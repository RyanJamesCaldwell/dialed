import { mkdirSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { webkit } from 'playwright';

const PORT = 4179;
const URL = `http://127.0.0.1:${PORT}/`;
const CAPTURE_DIR = process.env.CAPTURE_DIR || '';

function assert(cond, msg) {
  if (!cond) throw new Error(`E2E assertion failed: ${msg}`);
}

const server = spawn(
  'npx',
  ['vite', 'preview', '--host', '127.0.0.1', '--port', String(PORT), '--strictPort'],
  { stdio: ['ignore', 'pipe', 'pipe'] },
);

async function waitForServer(url, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Preview server did not start at ${url}`);
}

try {
  await waitForServer(URL);
  if (CAPTURE_DIR) mkdirSync(CAPTURE_DIR, { recursive: true });

  const browser = await webkit.launch();
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
  });

  const errors = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`);
  });
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));

  await page.goto(URL, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => Boolean(window.__DIALED__?.ready), { timeout: 20000 });
  await page.waitForTimeout(350);

  // 1. Dose view (opaque matte-black canister)
  await page.evaluate(() => window.__DIALED__.debugSetState('dose', 'linea-mini'));
  await page.waitForTimeout(300);
  if (CAPTURE_DIR) await page.screenshot({ path: `${CAPTURE_DIR}/01-dose-opaque-canister.png` });

  // 2. Overview on Linea Mini (wider paddle + coaxial steam wand) & E61 (coaxial steam wand)
  await page.evaluate(() => window.__DIALED__.debugSetState('overview', 'linea-mini'));
  await page.waitForTimeout(350);
  if (CAPTURE_DIR) await page.screenshot({ path: `${CAPTURE_DIR}/02-overview-linea.png` });

  await page.evaluate(() => window.__DIALED__.debugSetState('overview', 'e61-bianca'));
  await page.waitForTimeout(350);
  if (CAPTURE_DIR) await page.screenshot({ path: `${CAPTURE_DIR}/03-overview-e61.png` });

  // 2b. Verify High Quality (HQ) mode renders cleanly with 0 errors
  await page.evaluate(() => window.__DIALED__.scene.setQuality('high'));
  await page.waitForTimeout(350);
  if (CAPTURE_DIR) await page.screenshot({ path: `${CAPTURE_DIR}/04-overview-e61-hq.png` });
  await page.evaluate(() => window.__DIALED__.scene.setQuality('balanced'));
  await page.waitForTimeout(200);

  // 3. Complete a shot on Linea Mini, verify telemetry is non-zero, then grade & check idle sleep
  await page.evaluate(() => window.__DIALED__.debugSetState('pull-good', 'linea-mini'));
  await page.waitForTimeout(300);
  const pulledTele = await page.evaluate(() => ({
    time: document.getElementById('tele-time')?.textContent?.trim(),
    weight: document.getElementById('tele-weight')?.textContent?.trim(),
  }));
  assert(pulledTele.time !== '00.0s', `expected non-zero pulled time, got ${pulledTele.time}`);
  assert(pulledTele.weight !== '00.0g', `expected non-zero pulled weight, got ${pulledTele.weight}`);

  await page.evaluate(() => window.__DIALED__.debugSetState('result-good', 'linea-mini'));
  await page.waitForTimeout(2350);
  const r0 = await page.evaluate(() => window.__DIALED__.getRenderCount());
  await page.waitForTimeout(700);
  const r1 = await page.evaluate(() => window.__DIALED__.getRenderCount());
  assert(r1 - r0 === 0, `expected result idle sleep delta=0, got ${r1 - r0}`);

  // 4. Click "Pull Another Shot" and enter pull phase before pulling -> timer & weight must be 00.0
  const againBtn = page.locator('#result-overlay button', { hasText: /pull/i }).first();
  await againBtn.click();
  await page.waitForTimeout(250);
  await page.evaluate(() => window.__DIALED__.debugSetState('pull-ready', 'linea-mini'));
  await page.waitForTimeout(250);
  if (CAPTURE_DIR) await page.screenshot({ path: `${CAPTURE_DIR}/05-pull-ready-linea.png` });

  const resetTele = await page.evaluate(() => ({
    time: document.getElementById('tele-time')?.textContent?.trim(),
    weight: document.getElementById('tele-weight')?.textContent?.trim(),
    flow: document.getElementById('tele-flow')?.textContent?.trim(),
  }));
  assert(resetTele.time === '00.0s', `expected reset time 00.0s before pull, got ${resetTele.time}`);
  assert(
    resetTele.weight === '00.0g',
    `expected reset weight 00.0g before pull, got ${resetTele.weight}`,
  );
  assert(resetTele.flow === '0.0g/s', `expected reset flow 0.0g/s before pull, got ${resetTele.flow}`);

  assert(errors.length === 0, `unexpected runtime errors:\n${errors.join('\n')}`);
  console.log('E2E PASS:', { pulledTele, sleepDelta: r1 - r0, resetTele, errors: 0 });
  await browser.close();
} finally {
  server.kill();
}
