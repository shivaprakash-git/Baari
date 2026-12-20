import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from '@playwright/test';

const PORT = 4178;
const BASE_URL = `http://127.0.0.1:${PORT}`;
const OUT_DIR = path.resolve('docs/screenshots');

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

const CAPTURES = [
  { name: 'home', path: '/' },
  { name: 'new', path: '/new' },
  { name: 'join', path: '/q/DEMO26/join?k=warm2026' },
  { name: 'poster', path: '/q/DEMO26/poster' },
  { name: 'board', path: '/q/DEMO26/board' },
  { name: 'operator-pin', path: '/q/DEMO26/operator', login: false },
  { name: 'operator-live', path: '/q/DEMO26/operator', login: true },
];

const TOKEN_STATES = ['waiting', 'get_ready', 'your_turn', 'served', 'missed', 'paused', 'closed'];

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

    const context = await browser.newContext({
      viewport: { width: 360, height: 800 },
      deviceScaleFactor: 2,
    });
    const page = await context.newPage();

    const savedFiles = [];

    for (const theme of ['light', 'dark']) {
      for (const cap of CAPTURES) {
        await page.goto(`${BASE_URL}/`, { waitUntil: 'domcontentloaded' });
        await page.evaluate(
          ([th, shouldLogin]) => {
            localStorage.clear();
            localStorage.setItem('baari:lang', 'en');
            localStorage.setItem('baari:theme', th);
            if (shouldLogin) {
              localStorage.setItem('baari:op-session:DEMO26', 'mock-op-DEMO26-shot');
            }
          },
          [theme, Boolean(cap.login)]
        );
        await page.goto(`${BASE_URL}${cap.path}`, { waitUntil: 'networkidle' });
        await page.waitForTimeout(450);

        const file = `${cap.name}-${theme}.png`;
        await page.screenshot({ path: path.join(OUT_DIR, file), fullPage: true });
        savedFiles.push({ label: `${cap.name} (${theme})`, file });
        console.log(`Saved ${file}`);
      }

      // All 7 token states via Scenario Panel
      await page.goto(`${BASE_URL}/`, { waitUntil: 'domcontentloaded' });
      await page.evaluate((th) => {
        localStorage.clear();
        localStorage.setItem('baari:lang', 'en');
        localStorage.setItem('baari:theme', th);
      }, theme);
      await page.goto(`${BASE_URL}/t/demoTok047?demo=1`, { waitUntil: 'networkidle' });
      await page.waitForTimeout(400);

      for (const state of TOKEN_STATES) {
        await page.getByRole('button', { name: 'Demo Panel' }).click();
        await page.waitForTimeout(150);
        await page.locator('aside button', { hasText: new RegExp(`^${state}$`) }).click();
        await page.waitForTimeout(350);
        await page.getByRole('button', { name: 'Hide' }).click();
        await page.waitForTimeout(200);

        const file = `token-${state}-${theme}.png`;
        await page.screenshot({ path: path.join(OUT_DIR, file), fullPage: true });
        savedFiles.push({ label: `token:${state} (${theme})`, file });
        console.log(`Saved ${file}`);
      }
    }

    // Build a quick visual contact sheet in HTML rendered by Chromium
    const tilesHtml = savedFiles
      .map(({ label, file }) => {
        const b64 = fs.readFileSync(path.join(OUT_DIR, file)).toString('base64');
        return `<figure style="margin:0;background:#141C33;border:1px solid #314066;border-radius:10px;padding:8px;display:flex;flex-direction:column;gap:6px;">
          <figcaption style="font:600 12px/1.2 system-ui,sans-serif;color:#FDE68A;text-align:center;">${label}</figcaption>
          <img src="data:image/png;base64,${b64}" style="width:100%;height:340px;object-fit:contain;background:#0B1020;border-radius:6px;" />
        </figure>`;
      })
      .join('');

    const sheetHtml = `<!doctype html><html><body style="margin:0;padding:24px;background:#0B1020;color:#F5F2EB;font-family:system-ui,sans-serif;">
      <h1 style="margin:0 0 16px;font-size:22px;">Baari — Part 1 Closeout Contact Sheet (360×800, English, Light &amp; Dark)</h1>
      <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:14px;">${tilesHtml}</div>
    </body></html>`;

    const sheetPage = await browser.newPage({ viewport: { width: 1400, height: 900 } });
    await sheetPage.setContent(sheetHtml, { waitUntil: 'load' });
    await sheetPage.screenshot({ path: path.join(OUT_DIR, 'contact-sheet.png'), fullPage: true });
    console.log('Saved contact-sheet.png');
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
