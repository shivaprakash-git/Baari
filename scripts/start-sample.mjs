import { spawn } from 'node:child_process';
import { openSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const root = fileURLToPath(new URL('../', import.meta.url));
const env = {
  ...process.env,
  STORAGE_ADAPTER: 'memory',
  BAARI_SAMPLE_DATA: 'true',
  HOST: '127.0.0.1',
  PORT: '3001',
  VITE_API_MODE: 'real',
  VITE_API_URL: 'http://127.0.0.1:3001',
  VITE_PUBLIC_BASE_URL: 'http://127.0.0.1:5173',
  PUBLIC_BASE_URL: 'http://127.0.0.1:5173',
};
function start(name, args, cwd) {
  const log = openSync(join(tmpdir(), `baari-sample-${name}.log`), 'a');
  const child = spawn(process.execPath, args, {
    cwd, env, detached: true, windowsHide: true, stdio: ['ignore', log, log],
  });
  child.unref();
  console.log(`${name}: PID ${child.pid}`);
}
start('api', [join(root, 'api/dist/localServer.js')], root);
start('web', [join(root, 'node_modules/vite/bin/vite.js'), '--host', '127.0.0.1', '--port', '5173', '--strictPort'], join(root, 'web'));
console.log('Baari sample: http://127.0.0.1:5173');

