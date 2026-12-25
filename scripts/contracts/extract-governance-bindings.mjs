import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HEADER = `/**
 * GENERATED FILE - DO NOT EDIT.
 *
 * Produced from the governance contract WASM by
 * scripts/contracts/generate-governance-bindings.sh. The Stellar CLI's full
 * TypeScript package targets the SDK bundled with the CLI, which is newer than
 * this backend's pinned @stellar/stellar-sdk, so this module keeps only the
 * SDK-free ABI types and function signatures the backend can compile against.
 */
`;

const PRIMITIVE_ALIASES = `export type u32 = number;
export type i32 = number;
export type u64 = bigint;
export type i64 = bigint;
export type u128 = bigint;
export type i128 = bigint;
export type u256 = bigint;
export type i256 = bigint;
export type Option<T> = T | null;
export type Timepoint = bigint;
export type Duration = bigint;
export type Result<T, E = unknown> = { unwrap(): T } | { unwrapErr(): E };
`;

function matchingIndex(source, start, open, close) {
  let depth = 0;
  for (let index = start; index < source.length; index += 1) {
    const character = source[index];
    if (character === open) depth += 1;
    if (character === close) {
      depth -= 1;
      if (depth === 0) return index;
    }
  }
  throw new Error(`Unbalanced ${open} starting at offset ${start}`);
}

function declarationEnd(source, start) {
  let braceDepth = 0;
  let bracketDepth = 0;
  let parenDepth = 0;
  for (let index = start; index < source.length; index += 1) {
    const character = source[index];
    if (character === '{') braceDepth += 1;
    if (character === '}') braceDepth -= 1;
    if (character === '[') bracketDepth += 1;
    if (character === ']') bracketDepth -= 1;
    if (character === '(') parenDepth += 1;
    if (character === ')') parenDepth -= 1;
    if (character === ';' && braceDepth === 0 && bracketDepth === 0 && parenDepth === 0) {
      return index;
    }
  }
  throw new Error(`Unterminated declaration starting at offset ${start}`);
}

function extractTypeDeclarations(source) {
  const clientInterfaceStart = source.indexOf('export interface Client {');
  const region = clientInterfaceStart === -1 ? source : source.slice(0, clientInterfaceStart);
  const declarations = [];
  const pattern = /^export (?:interface|type|enum|const) (\w+)/gm;
  let match;
  while ((match = pattern.exec(region)) !== null) {
    const start = match.index;
    const end =
      region.startsWith('export interface', start) ||
      region.startsWith('export enum', start) ||
      region.startsWith('export const', start)
        ? matchingIndex(region, region.indexOf('{', start), '{', '}')
        : declarationEnd(region, start);
    declarations.push({ name: match[1], text: region.slice(start, end + 1) });
    pattern.lastIndex = end + 1;
  }
  return declarations;
}

function parseMethod(line) {
  const match = line.match(/^\s{2}(\w+): \((.*)\) => Promise<AssembledTransaction<(.*)>>;?$/);
  if (!match) return null;
  const [, name, rawParameters, returnType] = match;
  const parameters = rawParameters.replace(/, options\?: MethodOptions$/, '');
  if (parameters === 'options?: MethodOptions' || parameters === '') {
    return { name, signature: `  ${name}: (args: Record<string, never>) => ${returnType};` };
  }
  const argsMatch = parameters.match(/^\{[^}]*\}: \{(.*)\}$/);
  if (!argsMatch) {
    return { name, signature: `  ${name}: (args: ${parameters}) => ${returnType};` };
  }
  const fields = argsMatch[1]
    .split(',')
    .map((field) => field.trim())
    .filter(Boolean)
    .map((field) => {
      const [fieldName, fieldType] = field.split(/:\s*/, 2);
      return `${fieldName}: ${fieldType}`;
    });
  return {
    name,
    signature: `  ${name}: (args: { ${fields.join('; ')} }) => ${returnType};`,
  };
}

function extractFunctionSignatures(source) {
  const interfaceStart = source.indexOf('export interface Client {');
  if (interfaceStart === -1) throw new Error('Generated Client interface not found');
  const open = source.indexOf('{', interfaceStart);
  const close = matchingIndex(source, open, '{', '}');
  const body = source.slice(open + 1, close);
  const methods = body
    .split('\n')
    .map(parseMethod)
    .filter((method) => method !== null);
  if (methods.length === 0) throw new Error('No contract functions found in the generated Client');
  return methods;
}

async function main() {
  const [generatedIndex, outputPath] = process.argv.slice(2);
  if (!generatedIndex || !outputPath) {
    console.error(
      'Usage: node extract-governance-bindings.mjs <generated index.ts> <output governance.ts>'
    );
    process.exitCode = 2;
    return;
  }

  const source = await readFile(generatedIndex, 'utf8');
  const declarations = extractTypeDeclarations(source);
  const functions = extractFunctionSignatures(source);

  const output = [
    HEADER,
    PRIMITIVE_ALIASES,
    declarations.map((declaration) => declaration.text).join('\n\n'),
    '',
    '/** Every public governance contract function with its ABI argument and return types. */',
    'export interface GovernanceContractFunctions {',
    functions.map((fn) => fn.signature).join('\n'),
    '}',
    '',
  ].join('\n');

  await writeFile(outputPath, output, 'utf8');
  console.log(
    `Wrote ${declarations.length} ABI types and ${functions.length} functions to ${outputPath}`
  );
}

const scriptPath = fileURLToPath(import.meta.url);
if (process.argv[1] && resolve(process.argv[1]) === scriptPath) {
  await main();
}

export { extractFunctionSignatures, extractTypeDeclarations, parseMethod };
