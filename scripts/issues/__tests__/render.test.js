'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { renderTitle, renderBody } = require('../render');

const issue = {
  number: 7,
  done: false,
  labels: ['backend'],
  title: 'Add a thing',
  phase: 1,
  category: 1,
};

test('renderTitle returns the plain title with no backlog number', () => {
  assert.equal(renderTitle(issue), 'Add a thing');
  assert.doesNotMatch(renderTitle(issue), /\[#?\d+\]/);
});

test('renderBody still carries the backlog reference', () => {
  assert.match(renderBody(issue), /\*\*Backlog reference:\*\* #007/);
});
