import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from '@playwright/test';

const PORT = 4179;
const BASE_URL = `http://127.0.0.1:${PORT}`;
const OUT_DIR = path.resolve('docs/screenshots/after');

function findBrowser() {
  const candidates = [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  ];
  return candidates.find((p) => fs.existsSync(p));
}

async function waitForUrl(url, timeoutMs = 20_000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      /* retry */
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

const MOBILE_CAPTURES = [
  { name: 'home', path: '/' },
  { name: 'new', path: '/new' },
  { name: 'hub', path: '/q/DEMO26' },
  { name: 'join', path: '/q/DEMO26/join?k=warm2026' },
  { name: 'poster', path: '/q/DEMO26/poster' },
  { name: 'board', path: '/q/DEMO26/board' },
  { name: 'operator-pin', path: '/q/DEMO26/operator', login: false },
  { name: 'operator-live', path: '/q/DEMO26/operator', login: true },
];

const DESKTOP_CAPTURES = [
  { name: 'desktop-home', path: '/' },
  { name: 'desktop-hub', path: '/q/DEMO26' },
  { name: 'desktop-operator', path: '/q/DEMO26/operator', login: true },
  { name: 'desktop-poster', path: '/q/DEMO26/poster' },
  { name: 'desktop-board', path: '/q/DEMO26/board' },
];

async function run() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const server = spawn(
    'npm',
    ['run', 'preview', '--workspace=web', '--', '--host', '127.0.0.1', '--port', String(PORT), '--strictPort'],
    { shell: true, stdio: 'pipe' }
  );

  let browser;
  try {
    await waitForUrl(`${BASE_URL}/`);
    const executablePath = findBrowser();
    browser = await chromium.launch({
      headless: true,
      ...(executablePath ? { executablePath } : {}),
    });

    const saved = [];

    // Mobile 360x800 light & dark (en) + Hindi spot checks
    const mobileCtx = await browser.newContext({
      viewport: { width: 360, height: 800 },
      deviceScaleFactor: 2,
    });
    const page = await mobileCtx.newPage();

    for (const theme of ['light', 'dark']) {
      for (const cap of MOBILE_CAPTURES) {
        await page.goto(`${BASE_URL}/`, { waitUntil: 'domcontentloaded' });
        await page.evaluate(
          ([th, shouldLogin]) => {
            localStorage.clear();
            localStorage.setItem('baari:lang', 'en');
            localStorage.setItem('baari:theme', th);
            localStorage.setItem('baari:op-joinkey:DEMO26', 'warm2026');
            if (shouldLogin) {
              localStorage.setItem('baari:op-session:DEMO26', 'mock-op-DEMO26-shot');
            }
          },
          [theme, Boolean(cap.login)]
        );
        await page.goto(`${BASE_URL}${cap.path}`, { waitUntil: 'networkidle' });
        await page.waitForTimeout(400);
        const file = `${cap.name}-${theme}.png`;
        await page.screenshot({ path: path.join(OUT_DIR, file), fullPage: true });
        saved.push({ label: `${cap.name} (${theme})`, file });
      }
    }

    // Token states (en light + dark) via ?demo=1
    for (const theme of ['light', 'dark']) {
      await page.goto(`${BASE_URL}/`, { waitUntil: 'domcontentloaded' });
      await page.evaluate((th) => {
        localStorage.clear();
        localStorage.setItem('baari:lang', 'en');
        localStorage.setItem('baari:theme', th);
      }, theme);
      await page.goto(`${BASE_URL}/t/demoTok047?demo=1`, { waitUntil: 'networkidle' });
      await page.waitForTimeout(350);
      for (const state of ['waiting', 'get_ready', 'your_turn', 'missed', 'paused']) {
        await page.getByRole('button', { name: 'Demo Panel' }).click();
        await page.waitForTimeout(100);
        await page.locator('aside button', { hasText: new RegExp(`^${state}$`) }).click();
        await page.waitForTimeout(300);
        await page.getByRole('button', { name: 'Hide' }).click();
        await page.waitForTimeout(150);
        const file = `token-${state}-${theme}.png`;
        await page.screenshot({ path: path.join(OUT_DIR, file), fullPage: true });
        saved.push({ label: `token:${state} (${theme})`, file });
      }
    }

    // Hindi mobile spot checks
    await page.goto(`${BASE_URL}/`, { waitUntil: 'domcontentloaded' });
    await page.evaluate(() => {
      localStorage.clear();
      localStorage.setItem('baari:lang', 'hi');
      localStorage.setItem('baari:theme', 'light');
    });
    await page.goto(`${BASE_URL}/`, { waitUntil: 'networkidle' });
    await page.waitForTimeout(350);
    await page.screenshot({ path: path.join(OUT_DIR, 'home-hi-light.png'), fullPage: true });
    saved.push({ label: 'home (hi light)', file: 'home-hi-light.png' });

    // Desktop 1280x800
    const deskCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const dPage = await deskCtx.newPage();
    for (const cap of DESKTOP_CAPTURES) {
      await dPage.goto(`${BASE_URL}/`, { waitUntil: 'domcontentloaded' });
      await dPage.evaluate((shouldLogin) => {
        localStorage.clear();
        localStorage.setItem('baari:lang', 'en');
        localStorage.setItem('baari:theme', 'light');
        localStorage.setItem('baari:op-joinkey:DEMO26', 'warm2026');
        if (shouldLogin) {
          localStorage.setItem('baari:op-session:DEMO26', 'mock-op-DEMO26-desk');
        }
      }, Boolean(cap.login));
      await dPage.goto(`${BASE_URL}${cap.path}`, { waitUntil: 'networkidle' });
      await dPage.waitForTimeout(450);
      const file = `${cap.name}.png`;
      await dPage.screenshot({ path: path.join(OUT_DIR, file), fullPage: true });
      saved.push({ label: cap.name, file });
    }

    // Build visual contact sheet
    const tilesHtml = saved
      .map(({ label, file }) => {
        const b64 = fs.readFileSync(path.join(OUT_DIR, file)).toString('base64');
        return `<figure style="margin:0;background:#111A2E;border:1px solid #1E293B;border-radius:12px;padding:8px;display:flex;flex-direction:column;gap:6px;">
          <figcaption style="font:600 12px/1.2 system-ui,sans-serif;color:#99F6E4;text-align:center;">${label}</figcaption>
          <img src="data:image/png;base64,${b64}" style="width:100%;height:320px;object-fit:contain;background:#0B1220;border-radius:8px;" />
        </figure>`;
      })
      .join('');
    const sheetHtml = `<!doctype html><html><body style="margin:0;padding:24px;background:#0B1220;color:#F1F5F9;font-family:system-ui,sans-serif;">
      <h1 style="margin:0 0 16px;font-size:22px;">Baari — Redesigned UI Contact Sheet (Deep Teal System, After)</h1>
      <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:14px;">${tilesHtml}</div>
    </body></html>`;
    const sheetPage = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await sheetPage.setContent(sheetHtml, { waitUntil: 'load' });
    await sheetPage.screenshot({ path: path.join(OUT_DIR, 'contact-sheet.png'), fullPage: true });
    console.log(`Captured ${saved.length} screenshots + contact-sheet.png in docs/screenshots/after/`);
  } finally {
    if (browser) await browser.close();
    try {
      server.kill('SIGKILL');
    } catch {
      /* ignore */
    }
    process.exit(0);
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
