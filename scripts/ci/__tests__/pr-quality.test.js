'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const os = require('os');

const q = require('../pr-quality');

const CONFIG = JSON.parse(
  fs.readFileSync(path.join(__dirname, '../../../.github/pr-quality.json'), 'utf8')
);

/** Builds a fake diff object in the shape collectDiff returns. */
function fakeDiff({ files = [], numstat = {}, added = {}, base = {}, head = {}, sizes = {} } = {}) {
  return {
    files,
    numstat,
    added,
    readBase: (f) => base[f] ?? null,
    readHead: (f) => head[f] ?? null,
    size: (f) => sizes[f] ?? 10,
    exists: (f) => f in head || files.some((x) => x.path === f && x.status !== 'D'),
  };
}

const goodPr = {
  title: 'fix(loans): reject defaults before the due date',
  body: 'Closes #12\n\n## What does this PR do?\n\nAdds a due-date check to the manual default endpoint, with tests.',
  user: { login: 'contributor' },
  author_association: 'CONTRIBUTOR',
  labels: [],
};

function run(diff, pr = goodPr, config = CONFIG) {
  return q.runChecks({ pr, diff, config });
}

function findings(report, rule) {
  return report.results.find((r) => r.rule === rule)?.findings ?? [];
}

test('globToRegExp handles *, ** and literal dots', () => {
  assert.ok(q.matchesAny('backend/src/a/b.ts', ['backend/src/**/*.ts']));
  assert.ok(q.matchesAny('backend/src/b.ts', ['backend/src/**/*.ts']));
  assert.ok(!q.matchesAny('backend/srcXb.ts', ['backend/src/**/*.ts']));
  assert.ok(q.matchesAny('frontend/package-lock.json', ['**/package-lock.json']));
  assert.ok(q.matchesAny('package-lock.json', ['**/package-lock.json']));
  assert.ok(!q.matchesAny('a/b.ts', ['*.ts']));
});

test('parseNameStatus reads adds, modifies and renames', () => {
  const out = q.parseNameStatus('A\tnew.ts\nM\told.ts\nR100\ta.sql\tb.sql\n');
  assert.deepEqual(out, [
    { status: 'A', path: 'new.ts' },
    { status: 'M', path: 'old.ts' },
    { status: 'R', oldPath: 'a.sql', path: 'b.sql' },
  ]);
});

test('parseNumstat sums lines and resolves renames', () => {
  const out = q.parseNumstat('3\t2\ta.ts\n-\t-\timg.png\n1\t1\tdir/{old => new}.ts\n');
  assert.deepEqual(out, { 'a.ts': 5, 'img.png': 0, 'dir/new.ts': 2 });
});

test('parseAddedLines tracks line numbers per file', () => {
  const patch = [
    'diff --git a/x.ts b/x.ts',
    '--- a/x.ts',
    '+++ b/x.ts',
    '@@ -1,0 +2,2 @@',
    '+one',
    '+two',
    '@@ -10 +12 @@',
    '-gone',
    '+three',
  ].join('\n');
  assert.deepEqual(q.parseAddedLines(patch)['x.ts'], [
    { line: 2, text: 'one' },
    { line: 3, text: 'two' },
    { line: 12, text: 'three' },
  ]);
});

test('a clean PR passes every check', () => {
  const diff = fakeDiff({
    files: [
      { status: 'M', path: 'backend/src/api/routes/loans.ts' },
      { status: 'M', path: 'backend/src/api/routes/__tests__/loans.test.ts' },
    ],
    numstat: {
      'backend/src/api/routes/loans.ts': 20,
      'backend/src/api/routes/__tests__/loans.test.ts': 40,
    },
    added: { 'backend/src/api/routes/loans.ts': [{ line: 1, text: 'const ok = true;' }] },
  });
  const report = run(diff);
  assert.equal(report.errors, 0, q.summary(report));
  assert.equal(report.warnings, 0, q.summary(report));
});

test('conventional-title rejects free-form titles and accepts scoped ones', () => {
  const bad = run(fakeDiff(), { ...goodPr, title: 'Fixed the loans thing' });
  assert.equal(findings(bad, 'conventional-title').length, 1);
  const ok = run(fakeDiff(), { ...goodPr, title: 'feat!: drop v0 api' });
  assert.equal(findings(ok, 'conventional-title').length, 0);
});

test('linked-issue requires a closing keyword, except for maintainers', () => {
  const missing = run(fakeDiff(), { ...goodPr, body: 'Related to #12, adds a check for loans.' });
  assert.equal(findings(missing, 'linked-issue').length, 1);
  const url = run(fakeDiff(), {
    ...goodPr,
    body: 'Fixes https://github.com/o/r/issues/9 and more text here.',
  });
  assert.equal(findings(url, 'linked-issue').length, 0);
  const owner = run(fakeDiff(), { ...goodPr, body: 'quick fix', author_association: 'OWNER' });
  assert.equal(findings(owner, 'linked-issue').length, 0);
});

test('the override label downgrades a rule to a warning', () => {
  const pr = {
    ...goodPr,
    body: 'no link here but a long enough description of the change',
    labels: [{ name: 'no-issue-needed' }],
  };
  const report = run(fakeDiff(), pr);
  const f = findings(report, 'linked-issue');
  assert.equal(f.length, 1);
  assert.equal(f[0].level, 'warn');
  assert.equal(report.errors, 0);
});

test('bots skip metadata rules but not lockfile-sync', () => {
  const diff = fakeDiff({
    files: [{ status: 'M', path: 'frontend/package.json' }],
    base: { 'frontend/package.json': '{"dependencies":{"a":"1"}}' },
    head: { 'frontend/package.json': '{"dependencies":{"a":"2"}}' },
  });
  const report = run(diff, {
    title: 'chore(deps): bump a',
    body: '',
    user: { login: 'dependabot[bot]' },
    labels: [],
  });
  assert.equal(findings(report, 'linked-issue').length, 0);
  assert.equal(findings(report, 'lockfile-sync').length, 1);
});

test('description ignores template boilerplate', () => {
  const body =
    'Closes #3\n## What does this PR do?\n<!-- 2-3 sentences -->\n- [ ] Bug fix\n- [x] Tests only';
  const report = run(fakeDiff(), { ...goodPr, body });
  assert.equal(findings(report, 'description').length, 1);
});

test('pr-size warns, then fails, and ignores lockfiles', () => {
  const big = (n) => fakeDiff({ numstat: { 'a.ts': n, 'package-lock.json': 50000 } });
  assert.equal(findings(run(big(100)), 'pr-size').length, 0);
  assert.equal(findings(run(big(700)), 'pr-size')[0].level, 'warn');
  assert.equal(findings(run(big(2000)), 'pr-size')[0].level, 'error');
});

test('tests-with-source flags source changes without tests', () => {
  const src = { status: 'M', path: 'frontend/src/components/loans/LoanCard.tsx' };
  assert.equal(findings(run(fakeDiff({ files: [src] })), 'tests-with-source').length, 1);
  const withTest = fakeDiff({
    files: [
      src,
      { status: 'A', path: 'frontend/src/components/loans/__tests__/LoanCard.test.tsx' },
    ],
  });
  assert.equal(findings(run(withTest), 'tests-with-source').length, 0);
  const css = fakeDiff({
    files: [{ status: 'M', path: 'frontend/src/components/loans/LoanCard.module.css' }],
  });
  assert.equal(findings(run(css), 'tests-with-source').length, 0);
});

test('tests-with-source accepts inline Rust tests', () => {
  const diff = fakeDiff({
    files: [{ status: 'M', path: 'contracts/governance/src/lib.rs' }],
    added: { 'contracts/governance/src/lib.rs': [{ line: 9, text: '    #[test]' }] },
  });
  assert.equal(findings(run(diff), 'tests-with-source').length, 0);
});

test('migration-pairs requires a .down.sql for new migrations', () => {
  const up = { status: 'A', path: 'backend/src/db/migrations/032_add_x.sql' };
  assert.equal(findings(run(fakeDiff({ files: [up] })), 'migration-pairs').length, 1);
  const both = fakeDiff({
    files: [up, { status: 'A', path: 'backend/src/db/migrations/032_add_x.down.sql' }],
  });
  assert.equal(findings(run(both), 'migration-pairs').length, 0);
});

test('migration-pairs rejects placeholder migration names', () => {
  const diff = fakeDiff({
    files: [
      { status: 'A', path: 'backend/src/db/migrations/00X_activate_multisig.sql' },
      { status: 'A', path: 'backend/src/db/migrations/00X_activate_multisig.down.sql' },
    ],
  });
  const f = findings(run(diff), 'migration-pairs');
  assert.equal(f.length, 2);
  assert.match(f[0].message, /does not match/);
});

test('migration-immutable blocks edits, deletes and renames of existing migrations', () => {
  const diff = fakeDiff({
    files: [
      { status: 'M', path: 'backend/src/db/migrations/012_create_notifications.sql' },
      { status: 'D', path: 'backend/src/db/migrations/013_create_audit_log.sql' },
      {
        status: 'R',
        oldPath: 'backend/src/db/migrations/014_a.sql',
        path: 'backend/src/db/migrations/015_a.sql',
      },
    ],
  });
  assert.equal(findings(run(diff), 'migration-immutable').length, 3);
});

test('lockfile-sync: dependency change needs the lockfile; lockfile-only change warns', () => {
  const pkgOnly = fakeDiff({
    files: [{ status: 'M', path: 'backend/package.json' }],
    base: { 'backend/package.json': '{"dependencies":{"a":"1"},"scripts":{}}' },
    head: { 'backend/package.json': '{"dependencies":{"a":"1","b":"1"},"scripts":{}}' },
  });
  assert.equal(findings(run(pkgOnly), 'lockfile-sync')[0].level, 'error');

  const scriptsOnly = fakeDiff({
    files: [{ status: 'M', path: 'backend/package.json' }],
    base: { 'backend/package.json': '{"scripts":{"a":"x"}}' },
    head: { 'backend/package.json': '{"scripts":{"a":"y"}}' },
  });
  assert.equal(findings(run(scriptsOnly), 'lockfile-sync').length, 0);

  const lockOnly = fakeDiff({ files: [{ status: 'M', path: 'frontend/package-lock.json' }] });
  assert.equal(findings(run(lockOnly), 'lockfile-sync')[0].level, 'warn');
});

test('forbidden-patterns catches leftovers with file and line', () => {
  const seed = `S${'A'.repeat(55)}`;
  const diff = fakeDiff({
    added: {
      'backend/src/api/x.ts': [
        { line: 3, text: '  console.log(user);' },
        { line: 4, text: '  // @ts-ignore' },
        { line: 5, text: '  debugger;' },
        { line: 6, text: `const k = '${seed}';` },
      ],
      'backend/src/api/__tests__/x.test.ts': [
        // Built at runtime so this file does not trip its own rule.
        { line: 1, text: `${['it', 'only'].join('.')}('works', () => {});` },
        { line: 2, text: `const k = '${seed}';` },
      ],
      'docs/a.md': [{ line: 7, text: '=======' }],
      'backend/src/b.ts': [{ line: 1, text: '<<<<<<< HEAD' }],
      'contracts/governance/src/lib.rs': [{ line: 1, text: '        dbg!(x);' }],
    },
  });
  const f = findings(run(diff), 'forbidden-patterns');
  const errs = f.filter((x) => x.level === 'error').map((x) => `${x.file}:${x.line}`);
  const warns = f.filter((x) => x.level === 'warn').map((x) => `${x.file}:${x.line}`);
  assert.deepEqual(errs.sort(), [
    'backend/src/api/__tests__/x.test.ts:1',
    'backend/src/api/x.ts:3',
    'backend/src/api/x.ts:4',
    'backend/src/api/x.ts:5',
    'backend/src/api/x.ts:6',
    'backend/src/b.ts:1',
    'contracts/governance/src/lib.rs:1',
  ]);
  assert.deepEqual(warns.sort(), ['backend/src/api/__tests__/x.test.ts:2', 'docs/a.md:7']);
});

test('forbidden-patterns ignores console.log in tests and the migration runner', () => {
  const diff = fakeDiff({
    added: {
      'backend/src/db/migrate.ts': [{ line: 1, text: 'console.log("applied");' }],
      'frontend/src/a/__tests__/a.test.tsx': [{ line: 1, text: 'console.log(1);' }],
    },
  });
  assert.equal(findings(run(diff), 'forbidden-patterns').length, 0);
});

test('large-files and env-files', () => {
  const diff = fakeDiff({
    files: [
      { status: 'A', path: 'frontend/public/video.mp4' },
      { status: 'A', path: 'backend/.env' },
      { status: 'A', path: 'backend/.env.example' },
      { status: 'A', path: 'frontend/.env.local' },
    ],
    sizes: { 'frontend/public/video.mp4': 5 * 1024 * 1024 },
  });
  const report = run(diff);
  assert.equal(findings(report, 'large-files').length, 1);
  assert.deepEqual(
    findings(report, 'env-files').map((f) => f.file),
    ['backend/.env', 'frontend/.env.local']
  );
});

test('a rule set to off does not run', () => {
  const config = { ...CONFIG, rules: { ...CONFIG.rules, 'conventional-title': { level: 'off' } } };
  const report = run(fakeDiff(), { ...goodPr, title: 'whatever' }, config);
  assert.equal(
    report.results.some((r) => r.rule === 'conventional-title'),
    false
  );
});

test('annotations escape newlines and include file and line', () => {
  const report = {
    results: [
      { rule: 'r', findings: [{ level: 'error', file: 'a,b.ts', line: 3, message: 'x\ny' }] },
    ],
  };
  assert.deepEqual(q.annotations(report), ['::error title=r,file=a%2Cb.ts,line=3::x%0Ay']);
});

test('end to end against a real git repository', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prq-'));
  const sh = (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' });
  sh('init', '-q', '-b', 'main');
  sh('config', 'user.email', 't@example.com');
  sh('config', 'user.name', 't');
  sh('config', 'core.autocrlf', 'false');
  fs.mkdirSync(path.join(dir, 'backend/src/db/migrations'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'backend/src/db/migrations/001_a.sql'), 'select 1;\n');
  sh('add', '.');
  sh('commit', '-qm', 'base');
  const base = sh('rev-parse', 'HEAD').trim();
  fs.writeFileSync(path.join(dir, 'backend/src/db/migrations/001_a.sql'), 'select 2;\n');
  fs.writeFileSync(path.join(dir, 'backend/src/db/migrations/002_b.sql'), 'select 3;\n');
  sh('add', '.');
  sh('commit', '-qm', 'change');

  const script = path.join(__dirname, '..', 'pr-quality.js');
  const config = path.join(__dirname, '../../../.github/pr-quality.json');
  let out = '';
  let code = 0;
  try {
    out = execFileSync(
      process.execPath,
      [script, '--base', base, '--head', 'HEAD', '--config', config],
      {
        cwd: dir,
        encoding: 'utf8',
        env: { ...process.env, GITHUB_STEP_SUMMARY: '' },
      }
    );
  } catch (e) {
    out = e.stdout;
    code = e.status;
  }
  fs.rmSync(dir, { recursive: true, force: true });
  assert.equal(code, 1);
  assert.match(
    out,
    /::error title=migration-immutable,file=backend\/src\/db\/migrations\/001_a.sql/
  );
  assert.match(out, /::error title=migration-pairs,file=backend\/src\/db\/migrations\/002_b.sql/);
});

test('meaningfulBody strips template comments, including malformed ones', () => {
  assert.equal(q.meaningfulBody('a <!-- x --> b'), 'a  b');
  assert.equal(q.meaningfulBody('<!--<!-- -->-->keep'), '-->keep');
  assert.equal(q.meaningfulBody('keep <!-- never closed\nmore'), 'keep');
  assert.equal(q.meaningfulBody('<<!---->!-- x'), '<!-- x');
  assert.equal(q.meaningfulBody('line1\n<!--\nmulti\n-->\nline2'), 'line1\nline2');
});
