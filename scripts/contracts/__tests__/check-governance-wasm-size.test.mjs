import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { evaluateWasmSize } from '../check-governance-wasm-size.mjs';

test('accepts an optimized contract at or below the committed budget', () => {
  assert.deepEqual(evaluateWasmSize(524_288, 524_288), {
    maxBytes: 524_288,
    passed: true,
    sizeBytes: 524_288,
  });
  assert.equal(evaluateWasmSize(400_000, 524_288).passed, true);
});

test('rejects an oversized artifact so CI catches size regressions', () => {
  assert.deepEqual(evaluateWasmSize(524_289, 524_288), {
    maxBytes: 524_288,
    passed: false,
    sizeBytes: 524_289,
  });
});

test('rejects invalid measurements and budgets', () => {
  assert.throws(() => evaluateWasmSize(-1, 524_288), /non-negative safe integer/);
  assert.throws(() => evaluateWasmSize(100, 0), /positive safe integer/);
});

test('the CLI fails for an oversized artifact', async () => {
  const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
  const scriptPath = join(repositoryRoot, 'scripts', 'contracts', 'check-governance-wasm-size.mjs');
  const directory = await mkdtemp(join(tmpdir(), 'cooplumen-wasm-budget-'));
  const artifactPath = join(directory, 'oversized.wasm');

  try {
    await writeFile(artifactPath, Buffer.alloc(524_289));
    const result = spawnSync(process.execPath, [scriptPath, artifactPath], {
      cwd: repositoryRoot,
      encoding: 'utf8',
    });

    assert.equal(result.status, 1);
    assert.match(result.stdout, /FAIL: optimized governance WASM/);
    assert.match(result.stdout, /Budget: 524288 bytes/);
  } finally {
    await rm(directory, { force: true, recursive: true });
  }
});
