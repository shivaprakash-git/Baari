import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { chromium } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

const PORT = 4176;
const BASE_URL = `http://127.0.0.1:${PORT}`;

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

const ROUTES = [
  { name: 'home', path: '/' },
  { name: 'new', path: '/new' },
  { name: 'hub', path: '/q/DEMO26' },
  { name: 'join', path: '/q/DEMO26/join?k=warm2026' },
  { name: 'token', path: '/t/demoTok047' },
  { name: 'operator-pin', path: '/q/DEMO26/operator' },
  { name: 'operator-live', path: '/q/DEMO26/operator', login: true },
  { name: 'poster', path: '/q/DEMO26/poster' },
  { name: 'board', path: '/q/DEMO26/board' },
];

const LANGS = ['en', 'hi'];
const THEMES = ['light', 'dark'];

async function run() {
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

    const context = await browser.newContext({ viewport: { width: 360, height: 800 } });
    const page = await context.newPage();

    const violations = [];
    const consoleErrors = [];
    let checks = 0;

    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => consoleErrors.push(err.message));

    for (const route of ROUTES) {
      for (const lang of LANGS) {
        for (const theme of THEMES) {
          await page.goto(`${BASE_URL}/`, { waitUntil: 'domcontentloaded' });
          await page.evaluate(
            ([l, th, shouldLogin]) => {
              localStorage.setItem('baari:lang', l);
              localStorage.setItem('baari:theme', th);
              localStorage.setItem('baari:op-joinkey:DEMO26', 'warm2026');
              if (shouldLogin) {
                localStorage.setItem('baari:op-session:DEMO26', 'mock-op-DEMO26-axe');
              } else {
                localStorage.removeItem('baari:op-session:DEMO26');
              }
            },
            [lang, theme, Boolean(route.login)]
          );

          await page.goto(`${BASE_URL}${route.path}`, { waitUntil: 'networkidle' });
          await page.waitForTimeout(450);

          const results = await new AxeBuilder({ page })
            .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
            .analyze();

          checks += 1;
          if (results.violations.length > 0) {
            violations.push({
              route: route.name,
              lang,
              theme,
              violations: results.violations.map((v) => ({
                id: v.id,
                impact: v.impact,
                description: v.description,
                nodes: v.nodes.map((n) => ({
                  target: n.target,
                  html: n.html.slice(0, 140),
                  failureSummary: n.failureSummary,
                })),
              })),
            });
          } else {
            console.log(`PASS ${route.name} (${lang}/${theme})`);
          }
        }
      }
    }

    console.log(`\nAxe audit completed: ${checks} combinations checked.`);
    console.log(`Console errors: ${consoleErrors.length}`);
    if (consoleErrors.length > 0) {
      console.log(consoleErrors);
    }

    if (violations.length > 0) {
      console.error(`\nFAIL: ${violations.length} combinations had axe violations:`);
      console.error(JSON.stringify(violations, null, 2));
      process.exitCode = 1;
    } else {
      console.log(`ZERO axe violations across all ${ROUTES.length} screens x en/hi x light/dark!`);
    }
  } finally {
    if (browser) await browser.close();
    try {
      server.kill('SIGKILL');
    } catch {
      /* ignore */
    }
    process.exit(process.exitCode ?? 0);
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
