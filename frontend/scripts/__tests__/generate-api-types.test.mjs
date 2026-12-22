import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { runCli } from '../generate-api-types.mjs';

const quiet = { log() {}, error() {} };

test('api-types.ts is up to date with docs/openapi.yaml', async () => {
  const lines = [];
  const code = await runCli(['--check'], {
    log: (m) => lines.push(m),
    error: (m) => lines.push(m),
  });
  assert.equal(code, 0, lines.join('\n'));
  assert.match(lines.join('\n'), /is up to date/);
});

test('the check fails when the spec changes without regenerating api-types.ts', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cooplumen-api-types-'));
  try {
    const specPath = path.join(tmpDir, 'openapi.yaml');
    const outPath = path.join(tmpDir, 'api-types.ts');
    const baseSpec = [
      'openapi: 3.0.3',
      'info:',
      '  title: Test',
      '  version: 1.0.0',
      'paths: {}',
      'components:',
      '  schemas:',
      '    Community:',
      '      type: object',
      '      required: [id, name]',
      '      properties:',
      '        id: { type: string }',
      '        name: { type: string }',
    ].join('\n');

    fs.writeFileSync(specPath, baseSpec, 'utf8');
    assert.equal(await runCli(['--spec', specPath, '--out', outPath], quiet), 0);
    assert.equal(await runCli(['--check', '--spec', specPath, '--out', outPath], quiet), 0);

    // Remove `name` from the spec without regenerating api-types.ts.
    const driftedSpec = baseSpec
      .replace('      required: [id, name]', '      required: [id]')
      .replace('\n        name: { type: string }', '');
    fs.writeFileSync(specPath, driftedSpec, 'utf8');

    assert.equal(await runCli(['--check', '--spec', specPath, '--out', outPath], quiet), 1);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
