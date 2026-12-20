import fs from 'node:fs';
import path from 'node:path';
import { gzipSync } from 'node:zlib';

const SHELL_BUDGET_KB = 50;
const PATIENT_TOTAL_BUDGET_KB = 80;

const distDir = path.resolve('web/dist');
const indexHtmlPath = path.join(distDir, 'index.html');

if (!fs.existsSync(indexHtmlPath)) {
  console.error('web/dist/index.html not found. Run `npm run build:web` first.');
  process.exit(1);
}

const html = fs.readFileSync(indexHtmlPath, 'utf8');

function gzipKb(filePath) {
  const raw = fs.readFileSync(filePath);
  return gzipSync(raw).length / 1024;
}

// Collect entry <script type="module" src="..."> and <link rel="modulepreload" href="...">
const entryFiles = new Set();
const scriptRe = /<script[^>]+type="module"[^>]+src="([^"]+)"/g;
const preloadRe = /<link[^>]+rel="modulepreload"[^>]+href="([^"]+)"/g;
let m;
while ((m = scriptRe.exec(html))) entryFiles.add(m[1].replace(/^\//, ''));
while ((m = preloadRe.exec(html))) entryFiles.add(m[1].replace(/^\//, ''));

let shellKb = 0;
console.log('Shell entry JS chunks (gzipped):');
for (const rel of entryFiles) {
  const kb = gzipKb(path.join(distDir, rel));
  shellKb += kb;
  console.log(`  ${kb.toFixed(2).padStart(6)} KB  ${rel}`);
}

// Find Join + Token route chunks (when built in Phases 3-4)
const assetsDir = path.join(distDir, 'assets');
const allJs = fs.readdirSync(assetsDir).filter((f) => f.endsWith('.js'));
const patientChunks = allJs.filter((f) => /^(Join|Token)/i.test(f));

let patientExtraKb = 0;
if (patientChunks.length > 0) {
  console.log('\nPatient route JS chunks (gzipped):');
  for (const file of patientChunks) {
    const kb = gzipKb(path.join(assetsDir, file));
    patientExtraKb += kb;
    console.log(`  ${kb.toFixed(2).padStart(6)} KB  assets/${file}`);
  }
}

console.log('\nLazy/other JS chunks (gzipped):');
for (const file of allJs) {
  const rel = `assets/${file}`;
  if (entryFiles.has(rel) || patientChunks.includes(file)) continue;
  const kb = gzipKb(path.join(assetsDir, file));
  console.log(`  ${kb.toFixed(2).padStart(6)} KB  ${rel}`);
}

const patientTotalKb = shellKb + patientExtraKb;

console.log('\nBundle Budget Summary:');
console.log(`  Shell JS       : ${shellKb.toFixed(2)} KB gz (limit: ${SHELL_BUDGET_KB} KB gz)`);
console.log(
  `  Join+Token tot : ${patientTotalKb.toFixed(2)} KB gz (limit: ${PATIENT_TOTAL_BUDGET_KB} KB gz)`
);

let failed = false;
if (shellKb > SHELL_BUDGET_KB) {
  console.error(`FAIL: Shell JS (${shellKb.toFixed(2)} KB) exceeds ${SHELL_BUDGET_KB} KB gz!`);
  failed = true;
}
if (patientTotalKb > PATIENT_TOTAL_BUDGET_KB) {
  console.error(
    `FAIL: Join+Token total (${patientTotalKb.toFixed(2)} KB) exceeds ${PATIENT_TOTAL_BUDGET_KB} KB gz!`
  );
  failed = true;
}
if (failed) process.exit(1);
console.log('PASS: All bundle budgets satisfied.');
