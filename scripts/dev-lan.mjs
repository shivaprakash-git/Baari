import { spawn } from 'node:child_process';
import os from 'node:os';

const WEB_PORT = Number(process.env.WEB_PORT || '5173');
const API_PORT = Number(process.env.API_PORT || '3001');

function detectLanIp() {
  const nets = os.networkInterfaces();
  const candidates = [];
  for (const [name, list] of Object.entries(nets)) {
    if (!list) continue;
    for (const addr of list) {
      if (addr.family !== 'IPv4' || addr.internal) continue;
      if (/^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[0-1])\.)/.test(addr.address)) {
        candidates.push({ name, address: addr.address });
      }
    }
  }
  const preferred =
    candidates.find((c) => /wi-?fi|wlan|ethernet/i.test(c.name)) ??
    candidates.find((c) => c.address.startsWith('192.168.')) ??
    candidates[0];
  return preferred?.address ?? '127.0.0.1';
}

const lanIp = detectLanIp();
const lanWebUrl = `http://${lanIp}:${WEB_PORT}`;
const lanApiUrl = `http://${lanIp}:${API_PORT}`;

console.log('\n============================================================');
console.log('  BAARI — LAN DEV MODE (Real API + Shared Across Phones)');
console.log('============================================================');
console.log(`  Open on your computer : http://localhost:${WEB_PORT}`);
console.log(`  Open on phones        : ${lanWebUrl}`);
console.log(`  API (LAN)             : ${lanApiUrl}`);
console.log(`  QR base URL           : ${lanWebUrl}`);
if (lanIp === '127.0.0.1') {
  console.log('  WARNING: No private LAN IPv4 detected. Connect to Wi-Fi/hotspot.');
} else {
  console.log('  Tip: If phones cannot connect, allow ports 5173 & 3001 in');
  console.log('       Windows Firewall (see docs/PHONE_TESTING.md).');
}
console.log('============================================================\n');

const sharedEnv = { ...process.env };

const apiBuild = spawn('npm', ['run', 'build:api'], {
  stdio: 'inherit',
  shell: true,
  env: sharedEnv,
});

apiBuild.on('exit', (code) => {
  if (code !== 0) {
    process.exit(code ?? 1);
  }

  const apiProc = spawn('node', ['api/dist/localServer.js'], {
    stdio: 'inherit',
    env: {
      ...sharedEnv,
      HOST: '0.0.0.0',
      PORT: String(API_PORT),
      ALLOW_LAN_CORS: 'true',
      PUBLIC_BASE_URL: lanWebUrl,
    },
  });

  const webProc = spawn(
    'npm',
    ['run', 'dev', '--workspace=web', '--', '--host', '0.0.0.0', '--port', String(WEB_PORT), '--strictPort'],
    {
      stdio: 'inherit',
      shell: true,
      env: {
        ...sharedEnv,
        VITE_API_MODE: 'real',
        VITE_API_URL: lanApiUrl,
        VITE_PUBLIC_BASE_URL: lanWebUrl,
      },
    }
  );

  const shutdown = () => {
    try {
      apiProc.kill('SIGTERM');
    } catch {
      /* ignore */
    }
    try {
      webProc.kill('SIGTERM');
    } catch {
      /* ignore */
    }
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
});
