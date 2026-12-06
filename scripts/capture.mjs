import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const outDir = path.resolve(process.cwd(), 'screenshots');
fs.mkdirSync(outDir, { recursive: true });

const mode = process.argv[2] || 'm1';

async function waitForServer(url, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

const server = spawn('npx', ['vite', '--port', '5179', '--strictPort'], {
  stdio: ['ignore', 'pipe', 'pipe'],
});

const url = 'http://localhost:5179/';
try {
  await waitForServer(url);
  const browser = await chromium.launch({
    headless: true,
    args: [
      '--enable-unsafe-swiftshader',
      '--use-gl=angle',
      '--use-angle=swiftshader',
      '--enable-webgl',
      '--ignore-gpu-blocklist',
    ],
  });
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(`PAGEERROR: ${e.message}`));
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(`CONSOLE_ERROR: ${msg.text()}`);
  });

  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__DIALED__?.ready === true, { timeout: 25000 });
  // Give a moment for loader fade-out and a few frames to settle
  await page.waitForTimeout(900);

  if (mode === 'm1') {
    await page.screenshot({ path: path.join(outDir, 'm1-static.png') });
  } else if (mode === 'm2') {
    await page.evaluate(() => window.__DIALED__.debugSetState?.('pull-mid'));
    await page.waitForTimeout(500);
    await page.screenshot({ path: path.join(outDir, 'm2-pull-mid.png') });
  } else if (mode === 'm3') {
    for (const step of ['dose', 'grind', 'distribute', 'tamp']) {
      await page.evaluate((s) => window.__DIALED__.debugSetState?.(s), step);
      await page.waitForTimeout(550);
      await page.screenshot({ path: path.join(outDir, `m3-${step}.png`) });
    }
  } else if (mode === 'm4' || mode === 'final') {
    const prefix = mode === 'final' ? 'final' : 'm4';
    const states = ['dose', 'tamp', 'pull-good', 'pull-channeling', 'result-good', 'result-channeling'];
    for (const st of states) {
      await page.evaluate((s) => window.__DIALED__.debugSetState?.(s), st);
      await page.waitForTimeout(600);
      await page.screenshot({ path: path.join(outDir, `${prefix}-${st}.png`) });
    }
  }

  console.log('Captured screenshots for mode:', mode);
  if (errors.length) {
    console.log('Errors:', errors.join('\n'));
  }
  await browser.close();
} finally {
  server.kill('SIGTERM');
}
