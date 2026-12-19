#!/usr/bin/env node
/**
 * Contributor PR quality checks.
 *
 * Runs on every pull request (see .github/workflows/pr-quality.yml) and looks
 * at the things lint, type-check and tests cannot see: is the PR linked to an
 * issue, is it a reviewable size, does new code come with tests, are new
 * migrations reversible, do the lockfiles match package.json, and did a
 * debugging leftover, a secret or a merge-conflict marker slip in.
 *
 * Every rule is configured in .github/pr-quality.json:
 *   - "level": "error" fails the check, "warn" only reports, "off" skips it.
 *   - "overrideLabel": a maintainer can add this label to a PR to accept a
 *     deliberate exception (contributors on forks cannot add labels).
 *
 * Usage:
 *   node scripts/ci/pr-quality.js --base <sha> --head <sha> [--event <path>]
 *                                 [--config <path>]
 *
 * Without --event (for example when run locally) the checks that need the
 * pull request's title, body or author are skipped.
 *
 * No dependencies, so it runs before `npm ci` and cannot be broken by one.
 */

'use strict';

const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const DEFAULT_CONFIG = '.github/pr-quality.json';

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

/** Converts a glob (`*`, `**`, `?`) into an anchored regular expression. */
function globToRegExp(glob) {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*') {
      if (glob[i + 1] === '*') {
        // `**/` matches zero or more directories; a trailing `**` matches anything.
        if (glob[i + 2] === '/') {
          re += '(?:.*/)?';
          i += 2;
        } else {
          re += '.*';
          i += 1;
        }
      } else {
        re += '[^/]*';
      }
    } else if (c === '?') {
      re += '[^/]';
    } else {
      re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
    }
  }
  return new RegExp(`^${re}$`);
}

function matchesAny(file, globs = []) {
  return globs.some((g) => globToRegExp(g).test(file));
}

/**
 * Drops `<!-- ... -->` template comments. An unclosed `<!--` drops the rest of
 * the text. A scan rather than a regex replace, so no partial marker survives.
 */
function stripComments(text) {
  let out = '';
  let i = 0;
  for (;;) {
    const start = text.indexOf('<!--', i);
    if (start === -1) return out + text.slice(i);
    out += text.slice(i, start);
    const end = text.indexOf('-->', start + 4);
    if (end === -1) return out;
    i = end + 3;
  }
}

/** Removes HTML comments, headings, checkbox lines and blank lines from a PR body. */
function meaningfulBody(body) {
  return stripComments(String(body || ''))
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(
      (l) => l && !l.startsWith('#') && !/^[-*]\s*\[[ xX]\]/.test(l) && !/^closes\s*#?\s*$/i.test(l)
    )
    .join('\n');
}

// ---------------------------------------------------------------------------
// Diff collection
// ---------------------------------------------------------------------------

function git(args, cwd) {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

/**
 * Parses `git diff --name-status -M` output into `{ status, path, oldPath }`.
 * Renames report the new path, with the old one kept in `oldPath`.
 */
function parseNameStatus(text) {
  return text
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const parts = line.split('\t');
      const status = parts[0][0];
      if (status === 'R' || status === 'C') return { status, oldPath: parts[1], path: parts[2] };
      return { status, path: parts[1] };
    });
}

/** Parses `git diff --numstat` into a map of path -> changed line count (binary = 0). */
function parseNumstat(text) {
  const out = {};
  for (const line of text.split('\n').filter(Boolean)) {
    const [add, del, ...rest] = line.split('\t');
    let file = rest.join('\t');
    // Renames look like `dir/{old => new}.ts` or `old => new`.
    const brace = file.match(/^(.*)\{(.*) => (.*)\}(.*)$/);
    if (brace) file = `${brace[1]}${brace[3]}${brace[4]}`.replace('//', '/');
    else if (file.includes(' => ')) file = file.split(' => ')[1];
    out[file] = add === '-' ? 0 : Number(add) + Number(del);
  }
  return out;
}

/** Parses a `git diff -U0` patch into a map of path -> [{ line, text }] for added lines. */
function parseAddedLines(patch) {
  const out = {};
  let file = null;
  let line = 0;
  for (const raw of patch.split('\n')) {
    if (raw.startsWith('+++ ')) {
      file = raw === '+++ /dev/null' ? null : raw.slice(6);
      if (file && !out[file]) out[file] = [];
      continue;
    }
    if (raw.startsWith('--- ')) continue;
    const hunk = raw.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
    if (hunk) {
      line = Number(hunk[1]);
      continue;
    }
    if (!file) continue;
    if (raw.startsWith('+')) {
      out[file].push({ line, text: raw.slice(1) });
      line += 1;
    } else if (!raw.startsWith('-') && !raw.startsWith('\\')) {
      line += 1;
    }
  }
  return out;
}

function collectDiff(base, head, cwd) {
  const range = `${base}...${head}`;
  const files = parseNameStatus(git(['diff', '--name-status', '-M', range], cwd));
  const numstat = parseNumstat(git(['diff', '--numstat', '-M', range], cwd));
  const added = parseAddedLines(git(['diff', '-U0', '--no-color', '-M', range], cwd));
  const show = (rev, file) => {
    try {
      return git(['show', `${rev}:${file}`], cwd);
    } catch {
      return null;
    }
  };
  const size = (file) => {
    try {
      return Number(git(['cat-file', '-s', `${head}:${file}`], cwd).trim());
    } catch {
      return 0;
    }
  };
  const exists = (file) => show(head, file) !== null;
  return {
    files,
    numstat,
    added,
    readBase: (f) => show(base, f),
    readHead: (f) => show(head, f),
    size,
    exists,
  };
}

// ---------------------------------------------------------------------------
// Rules. Each returns a list of findings: { message, file?, line?, hint? }.
// ---------------------------------------------------------------------------

const rules = {
  'conventional-title'({ pr, config }) {
    if (!pr) return [];
    const types = config.conventionalTypes.join('|');
    const re = new RegExp(`^(${types})(\\([a-z0-9._/ -]+\\))?!?: \\S`);
    const title = pr.title.trim();
    const out = [];
    if (!re.test(title)) {
      out.push({
        message: `PR title "${title}" does not follow Conventional Commits.`,
        hint: `Use "<type>(<optional scope>): <summary>", e.g. "fix(loans): reject defaults before the due date". Allowed types: ${config.conventionalTypes.join(', ')}. The title becomes the squash-merge commit message.`,
      });
    }
    if (title.length > config.titleMaxLength) {
      out.push({
        message: `PR title is ${title.length} characters; the limit is ${config.titleMaxLength}.`,
      });
    }
    return out;
  },

  'linked-issue'({ pr, config }) {
    if (!pr) return [];
    const re =
      /\b(close[sd]?|fix(?:e[sd])?|resolve[sd]?)\b\s*:?\s+(#\d+|https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/issues\/\d+)/i;
    if (re.test(pr.body || '')) return [];
    return [
      {
        message: 'The PR description does not link the issue it resolves.',
        hint: 'Add a line such as "Closes #123" to the description. Every contribution should start from an issue so scope and acceptance criteria are agreed before code is written.',
      },
    ];
  },

  description({ pr, config }) {
    if (!pr) return [];
    const text = meaningfulBody(pr.body);
    if (text.length >= config.minDescriptionLength) return [];
    return [
      {
        message: `The PR description is too short (${text.length} characters of real content).`,
        hint: 'Fill in "What does this PR do?" and "How was this tested?" in the template, so a reviewer knows what to look for.',
      },
    ];
  },

  'pr-size'({ diff, config }) {
    const counted = Object.entries(diff.numstat).filter(
      ([f]) => !matchesAny(f, config.size.ignore)
    );
    const total = counted.reduce((n, [, c]) => n + c, 0);
    if (total > config.size.maxLines) {
      return [
        {
          message: `This PR changes ${total} lines (excluding lockfiles and generated files); the limit is ${config.size.maxLines}.`,
          hint: 'Split it into smaller PRs that each stand on their own. Large PRs are slow to review and hide bugs.',
        },
      ];
    }
    if (total > config.size.warnLines) {
      return [
        {
          level: 'warn',
          message: `This PR changes ${total} lines; PRs under ${config.size.warnLines} lines get reviewed much faster.`,
          hint: 'Consider whether part of it can land separately.',
        },
      ];
    }
    return [];
  },

  'tests-with-source'({ diff, config }) {
    const changed = diff.files.filter((f) => f.status !== 'D').map((f) => f.path);
    const source = changed.filter(
      (f) =>
        matchesAny(f, config.tests.source) &&
        !matchesAny(f, config.tests.tests) &&
        !matchesAny(f, config.tests.exempt)
    );
    if (source.length === 0) return [];
    if (changed.some((f) => matchesAny(f, config.tests.tests))) return [];
    // Rust keeps unit tests next to the code, so an added `#[test]` counts too.
    const inline = config.tests.inlinePattern && new RegExp(config.tests.inlinePattern);
    if (inline && Object.values(diff.added).some((ls) => ls.some((l) => inline.test(l.text))))
      return [];
    return [
      {
        message: `Source files changed without any test changes: ${source.slice(0, 5).join(', ')}${source.length > 5 ? ', …' : ''}.`,
        hint: 'Add or update tests that would fail without your change. If the change truly needs none (pure refactor, copy change), say so in the description and a maintainer can add the override label.',
      },
    ];
  },

  'migration-pairs'({ diff, config }) {
    const out = [];
    for (const f of diff.files) {
      if (f.status !== 'A' || !matchesAny(f.path, [config.migrations.glob])) continue;
      const name = path.basename(f.path);
      if (!new RegExp(config.migrations.namePattern).test(name)) {
        out.push({
          file: f.path,
          message: `Migration file name "${name}" does not match ${config.migrations.namePattern}.`,
          hint: 'Name it <next three-digit number>_<snake_case_description>.sql, numbered after the highest existing migration.',
        });
      }
      if (f.path.endsWith('.down.sql')) continue;
      const down = f.path.replace(/\.sql$/, '.down.sql');
      if (!diff.exists(down)) {
        out.push({
          file: f.path,
          message: `New migration ${path.basename(f.path)} has no rollback file.`,
          hint: `Add ${path.basename(down)} that reverses it exactly, and test both directions locally.`,
        });
      }
    }
    return out;
  },

  'migration-immutable'({ diff, config }) {
    return diff.files
      .filter((f) => f.status !== 'A' && matchesAny(f.oldPath || f.path, [config.migrations.glob]))
      .map((f) => ({
        file: f.path,
        message: `Existing migration ${f.oldPath || f.path} was ${{ M: 'modified', D: 'deleted', R: 'renamed' }[f.status] || 'changed'}.`,
        hint: 'Applied migrations are checksummed; editing one causes drift in every environment that already ran it. Add a new migration instead.',
      }));
  },

  'lockfile-sync'({ diff, config }) {
    const out = [];
    const changed = new Set(diff.files.map((f) => f.path));
    const SECTIONS = [
      'dependencies',
      'devDependencies',
      'optionalDependencies',
      'peerDependencies',
      'overrides',
    ];
    for (const dir of config.packageDirs) {
      const pkg = dir === '.' ? 'package.json' : `${dir}/package.json`;
      const lock = dir === '.' ? 'package-lock.json' : `${dir}/package-lock.json`;
      let depsChanged = false;
      if (changed.has(pkg)) {
        const parse = (t) => {
          try {
            return JSON.parse(t || '{}');
          } catch {
            return {};
          }
        };
        const a = parse(diff.readBase(pkg));
        const b = parse(diff.readHead(pkg));
        depsChanged = SECTIONS.some(
          (s) => JSON.stringify(a[s] || {}) !== JSON.stringify(b[s] || {})
        );
      }
      if (depsChanged && !changed.has(lock)) {
        out.push({
          file: pkg,
          message: `${pkg} changes dependencies but ${lock} was not updated.`,
          hint: `Run "npm install" in ${dir} and commit the lockfile, or "npm ci" fails in CI.`,
        });
      }
      if (!depsChanged && changed.has(lock)) {
        out.push({
          file: lock,
          level: 'warn',
          message: `${lock} changed without a dependency change in ${pkg}.`,
          hint: 'Lockfile-only changes are usually accidental (a different npm version rewrote it). Revert it unless the PR is specifically about the lockfile, and explain why in the description.',
        });
      }
    }
    return out;
  },

  'forbidden-patterns'({ diff, config }) {
    const out = [];
    for (const p of config.patterns) {
      const re = new RegExp(p.regex, p.flags || '');
      for (const [file, lines] of Object.entries(diff.added)) {
        if (!matchesAny(file, p.paths)) continue;
        if (p.exclude && matchesAny(file, p.exclude)) continue;
        for (const { line, text } of lines) {
          if (re.test(text)) {
            out.push({ file, line, level: p.level, message: p.message, hint: p.hint });
          }
        }
      }
    }
    return out;
  },

  'large-files'({ diff, config }) {
    const limit = config.largeFileKb * 1024;
    return diff.files
      .filter((f) => f.status === 'A' || f.status === 'M' || f.status === 'R')
      .filter((f) => !matchesAny(f.path, config.size.ignore))
      .map((f) => ({ f, bytes: diff.size(f.path) }))
      .filter(({ bytes }) => bytes > limit)
      .map(({ f, bytes }) => ({
        file: f.path,
        message: `${f.path} is ${Math.round(bytes / 1024)} KB; files over ${config.largeFileKb} KB are not accepted.`,
        hint: 'Do not commit build output, recordings or large binaries. Compress images or host them elsewhere.',
      }));
  },

  'env-files'({ diff, config }) {
    return diff.files
      .filter(
        (f) =>
          f.status !== 'D' &&
          /(^|\/)\.env(\.[^/]*)?$/.test(f.path) &&
          !matchesAny(f.path, config.envAllow)
      )
      .map((f) => ({
        file: f.path,
        message: `${f.path} looks like an environment file with real configuration.`,
        hint: 'Never commit .env files. Put new variables in the matching .env.example with a placeholder value.',
      }));
  },
};

// ---------------------------------------------------------------------------
// Runner
// ---------------------------------------------------------------------------

function loadConfig(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

/**
 * Runs every enabled rule and returns `{ results, errors, warnings }` where
 * each result is `{ rule, level, findings, overridden }`.
 */
function runChecks({ pr, diff, config }) {
  const labels = new Set((pr?.labels || []).map((l) => (typeof l === 'string' ? l : l.name)));
  const author = pr?.user?.login || '';
  const association = pr?.author_association || '';
  const isBot = config.exemptAuthors.includes(author) || /\[bot\]$/.test(author);
  const isTrusted = config.trustedAssociations.includes(association);

  const results = [];
  for (const [name, rule] of Object.entries(config.rules)) {
    const fn = rules[name];
    if (!fn) throw new Error(`Unknown rule "${name}" in config`);
    const level = rule.level;
    if (level === 'off') continue;
    if (isBot && rule.skipForBots !== false) {
      results.push({ rule: name, level, findings: [], skipped: 'bot author' });
      continue;
    }
    if (isTrusted && rule.skipForTrusted) {
      results.push({ rule: name, level, findings: [], skipped: 'maintainer' });
      continue;
    }
    const overridden = Boolean(rule.overrideLabel && labels.has(rule.overrideLabel));
    const findings = fn({ pr, diff, config }).map((f) => ({
      ...f,
      level: overridden ? 'warn' : f.level || level,
    }));
    results.push({ rule: name, level, findings, overridden, overrideLabel: rule.overrideLabel });
  }

  const all = results.flatMap((r) => r.findings);
  return {
    results,
    errors: all.filter((f) => f.level === 'error').length,
    warnings: all.filter((f) => f.level === 'warn').length,
  };
}

function escapeData(s) {
  return String(s).replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
}

function escapeProp(s) {
  return escapeData(s).replace(/:/g, '%3A').replace(/,/g, '%2C');
}

/** GitHub workflow commands, so findings show inline on the PR's Files tab. */
function annotations(report) {
  const lines = [];
  for (const r of report.results) {
    for (const f of r.findings) {
      const cmd = f.level === 'error' ? 'error' : 'warning';
      const props = [`title=${escapeProp(r.rule)}`];
      if (f.file) props.push(`file=${escapeProp(f.file)}`);
      if (f.line) props.push(`line=${f.line}`);
      lines.push(
        `::${cmd} ${props.join(',')}::${escapeData(f.message + (f.hint ? ` ${f.hint}` : ''))}`
      );
    }
  }
  return lines;
}

/** A Markdown report for the job summary. */
function summary(report) {
  const icon = (r) => {
    if (r.skipped) return 'skipped';
    if (r.findings.some((f) => f.level === 'error')) return 'FAIL';
    if (r.findings.length) return r.overridden ? `accepted (\`${r.overrideLabel}\`)` : 'warn';
    return 'pass';
  };
  const out = ['## PR quality', '', '| Check | Result | Findings |', '| --- | --- | --- |'];
  for (const r of report.results) {
    out.push(
      `| \`${r.rule}\` | ${icon(r)}${r.skipped ? ` (${r.skipped})` : ''} | ${r.findings.length} |`
    );
  }
  const details = report.results.filter((r) => r.findings.length);
  if (details.length) {
    out.push('', '### What to fix', '');
    for (const r of details) {
      out.push(
        `**\`${r.rule}\`**${r.overrideLabel ? ` (maintainers can accept with the \`${r.overrideLabel}\` label)` : ''}`,
        ''
      );
      const seen = new Set();
      for (const f of r.findings.slice(0, 20)) {
        const where = f.file ? ` (\`${f.file}${f.line ? `:${f.line}` : ''}\`)` : '';
        out.push(`- ${f.level === 'error' ? 'Error' : 'Warning'}: ${f.message}${where}`);
        if (f.hint && !seen.has(f.hint)) {
          seen.add(f.hint);
          out.push(`  - How to fix: ${f.hint}`);
        }
      }
      if (r.findings.length > 20) out.push(`- …and ${r.findings.length - 20} more`);
      out.push('');
    }
  }
  out.push(
    '',
    `**${report.errors} error(s), ${report.warnings} warning(s).** Rules and thresholds live in \`.github/pr-quality.json\`.`
  );
  return out.join('\n');
}

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith('--'))
      args[argv[i].slice(2)] = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : true;
  }
  return args;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const cwd = process.cwd();
  const config = loadConfig(path.resolve(cwd, args.config || DEFAULT_CONFIG));
  const event = args.event ? JSON.parse(fs.readFileSync(args.event, 'utf8')) : null;
  const pr = event?.pull_request || null;
  const base = args.base || pr?.base?.sha;
  const head = args.head || pr?.head?.sha || 'HEAD';
  if (!base) {
    console.error('Missing --base <sha> (or --event with a pull_request payload).');
    process.exit(2);
  }

  const diff = collectDiff(base, head, cwd);
  const report = runChecks({ pr, diff, config });

  for (const line of annotations(report)) console.log(line);
  const md = summary(report);
  console.log(`\n${md}`);
  if (process.env.GITHUB_STEP_SUMMARY)
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${md}\n`);
  process.exit(report.errors > 0 ? 1 : 0);
}

if (require.main === module) main();

module.exports = {
  globToRegExp,
  matchesAny,
  meaningfulBody,
  parseNameStatus,
  parseNumstat,
  parseAddedLines,
  rules,
  runChecks,
  summary,
  annotations,
};
