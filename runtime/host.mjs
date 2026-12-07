import { createInterface } from 'node:readline';
import { dirname, delimiter } from 'node:path';
import { fileURLToPath } from 'node:url';

const control = createInterface({ input: process.stdin, crlfDelay: Infinity });
let stopRequested = false;
let shutdown;

function requestStop() {
  stopRequested = true;
  if (shutdown) {
    const controller = shutdown;
    shutdown = undefined;
    control.close();
    process.stdin.pause();
    void controller.shutdown(0);
  }
}

async function start() {
  try {
    const { runProfile } = await import('@deepseek-ai/dsh/profile-boot');
    const { loadLayeredEnv } = await import('@deepseek-ai/dsh-app-boot');
    if (stopRequested) return;

    const host = await runProfile({
      environment: loadLayeredEnv('dsh'),
      profile: 'web',
      patchFiles: [],
      args: ['--host', '127.0.0.1', '--port', '0', '--no-open'],
      packageManager: {
        command: process.execPath,
        args: ['--expose-internals', fileURLToPath(new URL('./node_modules/pnpm/bin/pnpm.mjs', import.meta.url))],
        env: { PATH: `${dirname(process.execPath)}${delimiter}${process.env.PATH ?? ''}` },
      },
    });
    shutdown = host.shutdown;
    if (stopRequested) requestStop();
  } catch (error) {
    control.close();
    process.stdin.pause();
    const name = error instanceof Error ? error.name : 'Error';
    process.stderr.write(`Harness startup failed (${name}).\n`);
    process.exit(1);
  }
}

control.once('line', (command) => {
  if (command === 'start') {
    void start();
  } else {
    control.close();
    process.stdin.pause();
  }
});
control.once('close', requestStop);
