import { appendFile, readFile, stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export function evaluateWasmSize(sizeBytes, maxBytes) {
  if (!Number.isSafeInteger(sizeBytes) || sizeBytes < 0) {
    throw new TypeError('WASM size must be a non-negative safe integer');
  }
  if (!Number.isSafeInteger(maxBytes) || maxBytes <= 0) {
    throw new TypeError('WASM size budget must be a positive safe integer');
  }

  return {
    maxBytes,
    passed: sizeBytes <= maxBytes,
    sizeBytes,
  };
}

async function checkWasmSize(wasmPath) {
  const budgetPath = resolve('contracts/governance/wasm-size-budget.json');
  const budget = JSON.parse(await readFile(budgetPath, 'utf8'));
  const { size } = await stat(wasmPath);
  const result = evaluateWasmSize(size, budget.maxBytes);
  const sizeKiB = (size / 1024).toFixed(1);
  const budgetKiB = (result.maxBytes / 1024).toFixed(1);
  const status = result.passed ? 'PASS' : 'FAIL';

  console.log(`${status}: optimized governance WASM is ${size} bytes (${sizeKiB} KiB)`);
  console.log(`Budget: ${result.maxBytes} bytes (${budgetKiB} KiB)`);

  if (process.env.GITHUB_STEP_SUMMARY) {
    const summary = [
      '### Governance contract WASM size',
      '',
      '| Artifact | Size | Budget | Result |',
      '| --- | ---: | ---: | --- |',
      `| ${wasmPath} | ${size} bytes (${sizeKiB} KiB) | ${result.maxBytes} bytes (${budgetKiB} KiB) | ${status} |`,
      '',
    ].join('\n');
    await appendFile(process.env.GITHUB_STEP_SUMMARY, summary, 'utf8');
  }

  if (!result.passed) {
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const wasmPath = process.argv[2];
  if (!wasmPath) {
    console.error('Usage: node scripts/contracts/check-governance-wasm-size.mjs <optimized-wasm-path>');
    process.exitCode = 2;
  } else {
    await checkWasmSize(wasmPath);
  }
}
