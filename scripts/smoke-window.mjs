import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const [executable] = process.argv.slice(2);
const work = mkdtempSync(join(tmpdir(), 'harness-spark-window-'));
const policyPort = Number(process.env.HARNESS_SPARK_CDP_PORT);
const port = policyPort || await freePort();
const env = { ...process.env, HARNESS_SPARK_DATA_DIR: work };
if (policyPort) {
  delete env.WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS;
} else {
  env.WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = `--remote-debugging-port=${port} --remote-debugging-address=127.0.0.1`;
}
const child = spawn(executable, [], {
  cwd: dirname(executable),
  env,
  stdio: 'ignore',
});
let exited;
child.once('error', (error) => { exited = { error }; });
child.once('exit', (code) => { exited = { code }; });

function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close((error) => error ? reject(error) : resolve(port));
    });
  });
}

async function evaluate(wsUrl, expression) {
  const ws = new WebSocket(wsUrl);
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => finish(new Error('WebView2 CDP timed out')), 4000);
    function finish(error, value) {
      clearTimeout(timer);
      ws.close();
      if (error) reject(error);
      else resolve(value);
    }
    ws.addEventListener('open', () => {
      ws.send(JSON.stringify({
        id: 1,
        method: 'Runtime.evaluate',
        params: { expression, returnByValue: true, awaitPromise: true },
      }));
    });
    ws.addEventListener('error', () => finish(new Error('WebView2 CDP connection failed')));
    ws.addEventListener('message', ({ data }) => {
      const reply = JSON.parse(data);
      if (reply.id !== 1) return;
      finish(reply.error || reply.result?.exceptionDetails ? new Error('WebView2 page evaluation failed') : null,
        reply.result?.result?.value);
    });
  });
}

async function waitForPage() {
  const deadline = Date.now() + 150_000;
  let sawCdp = false;
  let sawHarness = false;
  while (!exited && Date.now() < deadline) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(1500) });
      const targets = await response.json();
      sawCdp = true;
      const target = targets.find(({ type, url }) => type === 'page' && url.startsWith('http://127.0.0.1:'));
      if (target) {
        sawHarness = true;
        const ready = await evaluate(target.webSocketDebuggerUrl, `(async () => {
          const root = document.getElementById('root');
          if (document.readyState !== 'complete' || !root?.childElementCount) return false;
          if (new URL(location.href).searchParams.has('token')) return false;
          const response = await fetch('/', {credentials: 'same-origin'});
          return response.ok && (await response.text()).includes('__DSH_BOOT__');
        })()`);
        if (ready) return new URL(target.url).origin;
      }
    } catch {
      // The browser listener and renderer come up asynchronously.
    }
    await delay(500);
  }
  let hostError = '';
  try { hostError = readFileSync(join(work, 'host-error.txt'), 'utf8'); } catch {}
  throw new Error(`Harness did not reach the signed-in WebView2 page. CDP available: ${sawCdp}; Harness target: ${sawHarness}. ${hostError}`);
}

try {
  const origin = await waitForPage();
  console.log('PASS Tauri launches the packaged Host and renders the authenticated Harness UI in WebView2');

  const close = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    `if (-not (Get-Process -Id ${child.pid}).CloseMainWindow()) { exit 1 }`], { timeout: 15_000 });
  assert.ifError(close.error);
  assert.equal(close.status, 0, 'Send normal window close');
  const deadline = Date.now() + 18_000;
  while (!exited && Date.now() < deadline) await delay(100);
  assert.equal(exited?.code, 0, 'Tauri and its Host complete normal shutdown');
  await assert.rejects(fetch(origin, { signal: AbortSignal.timeout(2500) }), 'Owned Host listener stopped');

  const leftovers = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    `Get-CimInstance Win32_Process -Filter "Name = 'node.exe' AND ProcessId <> ${process.pid}" | ForEach-Object ExecutablePath`], {
    timeout: 15_000,
    encoding: 'utf8',
  });
  assert.ifError(leftovers.error);
  assert.equal(leftovers.status, 0);
  const ownedNode = join(dirname(executable), 'runtime', 'node.exe').toLowerCase();
  assert(!leftovers.stdout.toLowerCase().split(/\r?\n/).map((path) => path.trim()).includes(ownedNode),
    'No Node process owned by the packaged application is left running');
  console.log('PASS normal window close stops the Host, releases the port and leaves no packaged Node process');
} finally {
  if (!exited) {
    child.kill();
    const deadline = Date.now() + 5000;
    while (!exited && Date.now() < deadline) await delay(100);
  }
  rmSync(work, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 });
}
