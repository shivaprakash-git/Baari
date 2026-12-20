import { spawn } from 'node:child_process';
import fs from 'node:fs';
import lighthouse from 'lighthouse';
import { chromium } from '@playwright/test';

const PORT = 4177;
const BASE_URL = `http://127.0.0.1:${PORT}`;
const CDP_PORT = 9226;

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

const TARGETS = [
  { name: 'join', url: `${BASE_URL}/q/DEMO26/join?k=warm2026` },
  { name: 'token', url: `${BASE_URL}/t/demoTok047` },
];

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
      args: [
        `--remote-debugging-port=${CDP_PORT}`,
        '--no-first-run',
        '--no-default-browser-check',
        '--disable-gpu',
      ],
    });

    await waitForUrl(`http://127.0.0.1:${CDP_PORT}/json/version`);

    let failed = false;
    const summary = [];

    for (const target of TARGETS) {
      const runnerResult = await lighthouse(target.url, {
        port: CDP_PORT,
        output: 'json',
        logLevel: 'error',
        onlyCategories: ['performance', 'accessibility', 'best-practices'],
        formFactor: 'mobile',
        screenEmulation: {
          mobile: true,
          width: 360,
          height: 800,
          deviceScaleFactor: 2,
          disabled: false,
        },
        throttling: {
          rttMs: 150,
          throughputKbps: 1638.4, // Slow 4G
          cpuSlowdownMultiplier: 4, // 4x CPU throttle
          requestLatencyMs: 562.5,
          downloadThroughputKbps: 1474.56,
          uploadThroughputKbps: 675,
        },
      });

      const lhr = runnerResult.lhr;
      const perf = Math.round((lhr.categories.performance.score ?? 0) * 100);
      const a11y = Math.round((lhr.categories.accessibility.score ?? 0) * 100);
      const bp = Math.round((lhr.categories['best-practices'].score ?? 0) * 100);
      const cls = lhr.audits['cumulative-layout-shift']?.displayValue ?? 'n/a';
      const lcp = lhr.audits['largest-contentful-paint']?.displayValue ?? 'n/a';
      const fcp = lhr.audits['first-contentful-paint']?.displayValue ?? 'n/a';

      const row = { route: target.name, performance: perf, accessibility: a11y, bestPractices: bp, fcp, lcp, cls };
      summary.push(row);

      if (perf < 95 || a11y < 100 || bp < 100) {
        failed = true;
        console.log(`\nAudits below 100 for ${target.name}:`);
        for (const catKey of ['performance', 'accessibility', 'best-practices']) {
          const cat = lhr.categories[catKey];
          for (const ref of cat.auditRefs) {
            const audit = lhr.audits[ref.id];
            if (audit && audit.score !== null && audit.score < 1 && ref.weight > 0) {
              console.log(`  [${catKey}] ${audit.id}: score=${audit.score} — ${audit.title} (${audit.displayValue ?? ''})`);
            }
          }
        }
      }
    }

    console.log('\nLIGHTHOUSE SUMMARY (mobile, Slow 4G + 4x CPU throttle):');
    console.table(summary);

    if (failed) {
      console.error('FAIL: Lighthouse target (Perf >= 95, A11y = 100, BP = 100) not met.');
      process.exitCode = 1;
    } else {
      console.log('PASS: All Lighthouse targets met!');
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
