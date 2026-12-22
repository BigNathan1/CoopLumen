#!/usr/bin/env node

/**
 * Generates `frontend/src/lib/api-types.ts` from `docs/openapi.yaml` using
 * `openapi-typescript`, or verifies (`--check`) that the committed file is
 * byte-for-byte up to date with the OpenAPI specification.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import openapiTS from 'openapi-typescript';
import ts from 'typescript';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const FRONTEND_DIR = path.resolve(__dirname, '..');
const REPO_ROOT = path.resolve(FRONTEND_DIR, '..');

export const DEFAULT_SPEC_PATH = path.join(REPO_ROOT, 'docs/openapi.yaml');
export const DEFAULT_OUT_PATH = path.join(FRONTEND_DIR, 'src/lib/api-types.ts');

const HEADER = [
  '/**',
  ' * Auto-generated from docs/openapi.yaml via openapi-typescript.',
  ' * Do not edit manually — run `npm run generate:api-types` in `frontend/`.',
  ' */',
  '',
].join('\n');

/**
 * Collapses inter-token whitespace and newlines in a printed TypeScript node
 * into single spaces using TypeScript's own lexical scanner, preserving string
 * literals verbatim.
 */
function collapseNodeToSingleLine(text) {
  const scanner = ts.createScanner(
    ts.ScriptTarget.Latest,
    false,
    ts.LanguageVariant.Standard,
    text
  );
  const parts = [];
  let pendingSpace = false;

  for (let token = scanner.scan(); token !== ts.SyntaxKind.EndOfFileToken; token = scanner.scan()) {
    if (token === ts.SyntaxKind.WhitespaceTrivia || token === ts.SyntaxKind.NewLineTrivia) {
      if (parts.length > 0) pendingSpace = true;
      continue;
    }
    if (
      token === ts.SyntaxKind.SingleLineCommentTrivia ||
      token === ts.SyntaxKind.MultiLineCommentTrivia
    ) {
      continue;
    }
    const tokenText = scanner.getTokenText();
    if (pendingSpace) {
      const prev = parts[parts.length - 1];
      const noSpaceBefore = /^[,;)\]}>?:]$/.test(tokenText) || tokenText === '[';
      const noSpaceAfter = /^[(\[{<]$/.test(prev);
      if (!noSpaceBefore && !noSpaceAfter) {
        parts.push(' ');
      }
      pendingSpace = false;
    }
    parts.push(tokenText);
  }

  return parts.join('').trim();
}

function formatAstNodes(nodes) {
  const sourceFile = ts.createSourceFile(
    'api-types.ts',
    '',
    ts.ScriptTarget.Latest,
    false,
    ts.ScriptKind.TS
  );
  const printer = ts.createPrinter({
    removeComments: true,
    newLine: ts.NewLineKind.LineFeed,
  });

  const printOneLine = (node) =>
    collapseNodeToSingleLine(printer.printNode(ts.EmitHint.Unspecified, node, sourceFile));

  const lines = [HEADER];

  for (const node of nodes) {
    if (ts.isInterfaceDeclaration(node) && node.name.text === 'paths') {
      if (node.members.length === 0) {
        lines.push('export type paths = Record<string, never>;');
      } else {
        lines.push('export interface paths {');
        for (const member of node.members) {
          lines.push(`  ${printOneLine(member)}`);
        }
        lines.push('}');
      }
      continue;
    }

    if (ts.isInterfaceDeclaration(node) && node.name.text === 'components') {
      lines.push('export interface components {');
      for (const section of node.members) {
        if (
          ts.isPropertySignature(section) &&
          section.type &&
          ts.isTypeLiteralNode(section.type) &&
          section.type.members.length > 0
        ) {
          const sectionName = printer
            .printNode(ts.EmitHint.Unspecified, section.name, sourceFile)
            .trim();
          const q = section.questionToken ? '?' : '';
          lines.push(`  ${sectionName}${q}: {`);
          for (const entry of section.type.members) {
            lines.push(`    ${printOneLine(entry)}`);
          }
          lines.push('  };');
        } else {
          lines.push(`  ${printOneLine(section)}`);
        }
      }
      lines.push('}');
      continue;
    }

    lines.push(printOneLine(node));
  }

  return `${lines.join('\n')}\n`;
}

export async function renderApiTypesFromSpec(specInput) {
  const source =
    typeof specInput === 'string' && fs.existsSync(specInput)
      ? pathToFileURL(path.resolve(specInput))
      : specInput;
  const ast = await openapiTS(source);
  return formatAstNodes(ast);
}

export function parseArgs(argv = process.argv.slice(2)) {
  const options = {
    specPath: DEFAULT_SPEC_PATH,
    outPath: DEFAULT_OUT_PATH,
    checkOnly: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--check') {
      options.checkOnly = true;
    } else if (arg === '--spec' && argv[i + 1]) {
      options.specPath = path.resolve(argv[++i]);
    } else if (arg === '--out' && argv[i + 1]) {
      options.outPath = path.resolve(argv[++i]);
    }
  }

  return options;
}

export async function runCli(argv = process.argv.slice(2), io = console) {
  const options = parseArgs(argv);
  const expected = await renderApiTypesFromSpec(options.specPath);

  if (options.checkOnly) {
    if (!fs.existsSync(options.outPath)) {
      io.error(
        `Missing generated API types at ${options.outPath}. Run "npm run generate:api-types".`
      );
      return 1;
    }
    const current = fs.readFileSync(options.outPath, 'utf8').replace(/\r\n/g, '\n');
    if (current !== expected) {
      io.error(
        `${path.relative(REPO_ROOT, options.outPath)} is out of date with ${path.relative(REPO_ROOT, options.specPath)}. Run "npm run generate:api-types --prefix frontend".`
      );
      return 1;
    }
    io.log(`${path.relative(REPO_ROOT, options.outPath)} is up to date.`);
    return 0;
  }

  fs.mkdirSync(path.dirname(options.outPath), { recursive: true });
  fs.writeFileSync(options.outPath, expected, 'utf8');
  io.log(
    `Generated ${path.relative(REPO_ROOT, options.outPath)} from ${path.relative(REPO_ROOT, options.specPath)}.`
  );
  return 0;
}

const isMain =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMain) {
  runCli().then(
    (code) => process.exit(code),
    (err) => {
      console.error(err);
      process.exit(1);
    }
  );
}
