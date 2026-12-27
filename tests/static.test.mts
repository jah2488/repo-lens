import test from 'node:test';
import assert from 'node:assert/strict';
import { parseStatic } from '../scripts/static.mts';

test('SARIF diagnostics retain tool, rule, severity and exact source anchors', () => {
  const result = parseStatic({ runs: [{ tool: { driver: { name: 'Example lint' } }, results: [{ ruleId: 'unsafe-eval', level: 'error', message: { text: 'Dynamic evaluation' }, locations: [{ physicalLocation: { artifactLocation: { uri: 'file:///project/lib/a.ts' }, region: { startLine: 7, endLine: 9 } } }] }] }] }, 'sarif', '/project');
  assert.deepEqual(result, [{ tool: 'Example lint', rule: 'unsafe-eval', severity: 'error', message: 'Dynamic evaluation', locations: [{ path: 'lib/a.ts', line: 7, endLine: 9 }] }]);
});

test('repository unused-export diagnostics retain declarations and reject escaping paths', () => {
  const input = { findings: [{ class: 'unused-export', symbol: 'orphan', evidence: 'lib/a.mts:12' }] };
  assert.equal(parseStatic(input, 'unused-exports', '/project')[0].locations[0].line, 12);
  assert.throws(() => parseStatic({ findings: [{ class: 'unused-export', symbol: 'x', evidence: '../outside.mts:1' }] }, 'unused-exports', '/project'), /escape|outside|Unsafe/);
});

test('SARIF base-relative and indexed artifacts cannot silently point at a different file', () => {
  for (const artifactLocation of [{ uri: 'a.ts', uriBaseId: 'SRC' }, { index: 0 }]) {
    const input = { runs: [{ tool: { driver: { name: 'lint' } }, originalUriBaseIds: { SRC: { uri: 'file:///project/src/' } }, results: [{ message: { text: 'problem' }, locations: [{ physicalLocation: { artifactLocation, region: { startLine: 1 } } }] }] }] };
    assert.throws(() => parseStatic(input, 'sarif', '/project'), /base-relative|indexed/);
  }
});
