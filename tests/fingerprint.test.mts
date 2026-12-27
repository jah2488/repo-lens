import test from 'node:test';
import assert from 'node:assert/strict';
import { digest } from '../scripts/core.mts';
import { validateReview } from '../scripts/collect.mts';
import { storyReport, storyReview } from './story-fixture.mts';

const path = 'app/routes.ts';
const span = (name: string, line: number, endLine: number) => ({ name, line, endLine, tokens: 1, complexity: 1, nloc: 1, parameters: 0 });
function computed(functions: readonly ReturnType<typeof span>[], lines: readonly number[], principle = 'Effects') {
  const file = { ...storyReport.files[0], path, source: '\n'.repeat(20), functions };
  const { id, title, severity, observation, consequence, recommendation, confidence, counterevidence, verification } = storyReview.principles[0];
  const finding = { id, title, severity, observation, consequence, recommendation, confidence, counterevidence, verification, principle, evidence: lines.map(line => ({ path, line })) };
  return validateReview({ ...storyReview, principles: [finding] }, { expectedDigest: 'digest', files: [file], tests: [] }).principles[0].computed;
}
const expected = (anchors: string) => 'fp_' + digest('Effects\n' + anchors).slice(0, 12);
test('line shifts preserve the innermost function anchor', () => {
  for (const offset of [0, 4]) assert.equal(computed([span('outer', 1, 18), span('inner', 3 + offset, 5 + offset)], [5 + offset]), expected(path + '#inner'));
});
test('changing function or principle changes identity', () => {
  const functions = [span('read', 1, 2), span('write', 3, 4)];
  assert.notEqual(computed(functions, [1]), computed(functions, [3]));
  assert.notEqual(computed(functions, [1]), computed(functions, [1], 'Clarity'));
});
test('anchor order and duplicate citations do not affect the hash', () => {
  const functions = [span('b', 1, 3), span('a', 5, 6)];
  assert.equal(computed(functions, [1, 5, 2]), expected(path + '#a\n' + path + '#b'));
});
test('unnamed nested functions contribute no name', () => {
  for (const n of [3, 9]) assert.equal(computed([span('outer', 1, 20), span('(anonymous at ' + n + ')', n, n)], [n]), expected(path + '#'));
});
test('citations outside measured functions hash by path alone', () => {
  assert.equal(computed([span('read', 2, 4)], [1]), expected(path + '#'));
});

test('same-named functions are numbered in line order', () => {
  const spans = [span('close', 7, 8), span('close', 1, 2), span('close', 4, 5)];
  for (const [line, suffix] of [[1, ''], [4, '~2'], [7, '~3']] as const) assert.equal(computed(spans, [line]), expected(path + '#close' + suffix));
});

test('same-named spans starting on one line retain distinct ordinals', () => {
  const spans = [span('close', 1, 1), span('close', 1, 3)];
  assert.equal(computed(spans, [1]), expected(path + '#close'));
  assert.equal(computed(spans, [2]), expected(path + '#close~2'));
});
