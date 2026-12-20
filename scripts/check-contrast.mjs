function srgbToLinear(c) {
  const s = c / 255;
  return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

function luminance(hex) {
  const clean = hex.replace('#', '');
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return 0.2126 * srgbToLinear(r) + 0.7152 * srgbToLinear(g) + 0.0722 * srgbToLinear(b);
}

function contrastRatio(fg, bg) {
  const l1 = luminance(fg);
  const l2 = luminance(bg);
  const hi = Math.max(l1, l2);
  const lo = Math.min(l1, l2);
  return (hi + 0.05) / (lo + 0.05);
}

const PAIRS = [
  // Light theme
  { mode: 'light', name: 'Body text on bg', fg: '#0F172A', bg: '#F6F8FB' },
  { mode: 'light', name: 'Body text on surface', fg: '#0F172A', bg: '#FFFFFF' },
  { mode: 'light', name: 'Muted text on surface', fg: '#475569', bg: '#FFFFFF' },
  { mode: 'light', name: 'Primary button ink', fg: '#FFFFFF', bg: '#0F766E' },
  { mode: 'light', name: 'Primary hover ink', fg: '#FFFFFF', bg: '#115E59' },
  { mode: 'light', name: 'Accent soft ink', fg: '#115E59', bg: '#F0FDFA' },
  { mode: 'light', name: 'Danger button ink', fg: '#FFFFFF', bg: '#B91C1C' },
  { mode: 'light', name: 'Status: Waiting', fg: '#1D4ED8', bg: '#EFF6FF' },
  { mode: 'light', name: 'Status: Get ready', fg: '#92400E', bg: '#FEF3C7' },
  { mode: 'light', name: 'Status: Your turn', fg: '#166534', bg: '#DCFCE7' },
  { mode: 'light', name: 'Status: Missed', fg: '#991B1B', bg: '#FEE2E2' },
  { mode: 'light', name: 'Status: Closed/Paused/Done', fg: '#334155', bg: '#F1F5F9' },
  // Dark theme
  { mode: 'dark', name: 'Body text on bg', fg: '#F1F5F9', bg: '#0B1220' },
  { mode: 'dark', name: 'Body text on surface', fg: '#F1F5F9', bg: '#111A2E' },
  { mode: 'dark', name: 'Muted text on surface', fg: '#94A3B8', bg: '#111A2E' },
  { mode: 'dark', name: 'Primary button ink', fg: '#042F2E', bg: '#2DD4BF' },
  { mode: 'dark', name: 'Accent soft ink', fg: '#99F6E4', bg: '#0C2E2C' },
  { mode: 'dark', name: 'Danger button ink', fg: '#FFFFFF', bg: '#DC2626' },
  { mode: 'dark', name: 'Status: Waiting', fg: '#BFDBFE', bg: '#122344' },
  { mode: 'dark', name: 'Status: Get ready', fg: '#FDE68A', bg: '#2D2108' },
  { mode: 'dark', name: 'Status: Your turn', fg: '#BBF7D0', bg: '#092819' },
  { mode: 'dark', name: 'Status: Missed', fg: '#FECACA', bg: '#321318' },
  { mode: 'dark', name: 'Status: Closed/Paused/Done', fg: '#E2E8F0', bg: '#1E293B' },
];

let failed = false;
const rows = PAIRS.map((p) => {
  const ratio = contrastRatio(p.fg, p.bg);
  const pass = ratio >= 4.5;
  if (!pass) failed = true;
  return {
    mode: p.mode,
    pair: p.name,
    fg: p.fg,
    bg: p.bg,
    ratio: `${ratio.toFixed(2)}:1`,
    wcagAA: pass ? 'PASS' : 'FAIL',
  };
});

console.table(rows);
if (failed) {
  console.error('FAIL: One or more colour pairs are below WCAG AA (4.5:1).');
  process.exit(1);
}
console.log(`PASS: All ${rows.length} text/background pairs meet WCAG AA (>= 4.5:1).`);
