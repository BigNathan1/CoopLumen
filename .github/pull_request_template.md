<!--
Title: use Conventional Commits, e.g. "fix(loans): reject defaults before the due date".
The "PR quality" check verifies the title, the linked issue and this description.
Run it locally first: node scripts/ci/pr-quality.js --base upstream/main --head HEAD
-->

## What does this PR do?

<!-- 2-3 sentences. Link to the issue it closes. -->

Closes #

## Type of change

- [ ] Bug fix
- [ ] New feature
- [ ] Refactor
- [ ] Documentation
- [ ] Tests only
- [ ] Infrastructure / CI

## How was this tested?

<!-- Describe what you tested and how. Include commands if relevant. -->

## Screenshots (if frontend change)

<!-- Before / after, or just "after" for new UI -->

## Checklist

- [ ] Every acceptance criterion in the linked issue is met
- [ ] Tests added or updated
- [ ] Docs updated if public API changed
- [ ] No secrets or credentials in the diff
- [ ] Rebased on `upstream/main`
- [ ] `make check` passes locally (lint + type-check + format)
