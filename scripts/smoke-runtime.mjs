import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, openSync, closeSync, readSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const [runtime, expectedArch] = process.argv.slice(2);
assert.equal(process.platform, 'win32');
assert.equal(process.arch, expectedArch);

function machine(file) {
  const fd = openSync(file, 'r');
  try {
    const header = Buffer.alloc(64);
    assert.equal(readSync(fd, header, 0, header.length, 0), header.length);
    assert.equal(header.readUInt16LE(0), 0x5a4d);
    const pe = Buffer.alloc(6);
    assert.equal(readSync(fd, pe, 0, pe.length, header.readUInt32LE(60)), pe.length);
    assert.equal(pe.readUInt32LE(0), 0x4550);
    return pe.readUInt16LE(4);
  } finally {
    closeSync(fd);
  }
}

const expectedMachine = expectedArch === 'arm64' ? 0xaa64 : 0x8664;
assert.equal(machine(process.execPath), expectedMachine, 'Packaged Node architecture');
assert.equal(machine(join(runtime, '..', 'Harness for RTX Spark.exe')), expectedMachine, 'Tauri executable architecture');
const runtimeRequire = createRequire(join(runtime, 'host.mjs'));
const subprocessRequire = createRequire(runtimeRequire.resolve('@deepseek-ai/dsh-subprocess-local'));
const pty = subprocessRequire('node-pty');
const koffi = subprocessRequire('koffi');
const getCurrentProcessId = koffi.load('kernel32.dll').func('uint32_t __stdcall GetCurrentProcessId()');
assert.equal(getCurrentProcessId(), process.pid, 'Koffi calls into Win32');

const searchRequire = createRequire(runtimeRequire.resolve('@deepseek-ai/dsh-tool-fs-search'));
const { resolveRgPath } = await import(pathToFileURL(searchRequire.resolve('@deepseek-ai/dsh-util-ripgrep')));
const rg = await resolveRgPath();
assert.equal(machine(rg), expectedMachine, 'Harness ripgrep architecture');

const workspace = mkdtempSync(join(tmpdir(), 'harness spark search '));
try {
  writeFileSync(join(workspace, 'sample.txt'), 'spark-arm64-search-probe\n');
  writeFileSync(join(workspace, 'unmatched.txt'), 'another line\n');

  const runSearch = (args) => {
    const result = spawnSync(rg, args, { cwd: workspace, encoding: 'utf8', timeout: 15_000 });
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim().split(/\r?\n/).map((file) => file.replace(/^\.[/\\]/, ''));
  };
  assert.deepEqual(runSearch(['--files-with-matches', '--fixed-strings', 'spark-arm64-search-probe', '.']), ['sample.txt']);
  assert(runSearch(['--files']).includes('sample.txt'));
  console.log(`PASS packaged ${expectedArch} architecture, Koffi, and Harness ripgrep search and file enumeration`);

  await new Promise((resolve, reject) => {
    const shell = pty.spawn(join(process.env.SystemRoot, 'System32', 'cmd.exe'), ['/d', '/q'], {
      cwd: workspace,
      env: process.env,
      cols: 80,
      rows: 24,
      useConptyDll: true,
    });
    let output = '';
    let sentExit = false;
    const timeout = setTimeout(() => {
      shell.kill();
      reject(new Error('ConPTY did not return the expected command output'));
    }, 15_000);
    shell.onData((data) => {
      output += data;
      if (!sentExit && output.includes('53086')) {
        sentExit = true;
        shell.write('exit\r');
      }
    });
    shell.onExit(({ exitCode }) => {
      clearTimeout(timeout);
      if (sentExit && exitCode === 0) resolve();
      else reject(new Error(`ConPTY closed before the command completed (exit ${exitCode})`));
    });
    shell.write('set /a 43210+9876\r');
  });
  console.log('PASS packaged ConPTY terminal command and exit');
} finally {
  rmSync(workspace, { force: true, recursive: true });
}

// The native terminal's shell has exited. A node-pty worker may still hold this
// standalone probe open, so flush the result before ending the probe process.
await new Promise((resolve) => process.stdout.write('', resolve));
process.exit(0);
