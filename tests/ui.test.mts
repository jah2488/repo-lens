import test from 'node:test';
import assert from 'node:assert/strict';
import { globSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from '@playwright/test';
import { render } from '../scripts/audit.mts';
import { digest } from '../scripts/core.mts';
import { checkBrowser } from './browser-check.mjs';
import { checkFlogBrowser } from './flog-browser-check.mjs';
import { checkDashboard } from './dashboard-browser-check.mjs';
import { checkTasks } from './tasks-browser-check.mjs';
import { checkWorkspace, checkWorkspaceTabs, checkWorkspaceRecovery, checkWorkspaceImport, checkWorkspaceViewport } from './workspace-browser-check.mjs';
import { checkHistory, checkHistorySourceRace } from './history-browser-check.mjs';
import { historyFixture } from './history-fixture.mts';
import { runHistory } from '../scripts/history.mts';
import { analyzeJavaScript } from '../scripts/js-metrics.mts';
import type { Finding, Report } from '../scripts/model.mts';

const taskFinding: Finding = { id: 'P1', computed: 'fp_000000000001', fingerprint: 'fp_000000000001', title: 'Fixture concern', severity: 'medium', principle: 'Intent', observation: 'Synthetic source observation.', consequence: 'Possible incorrect result.', recommendation: 'Probe the intended behavior.', confidence: 'hypothesis', evidence: [{ path: 'lib/a.ts', line: 1 }, { path: 'lib/b.ts', line: 1 }], counterevidence: 'Synthetic fixture only.', verification: 'No real application defect claimed.' };

const fixture: Report = {
  gate:{failedCommands:true}, schemaVersion: 1, name: 'Fixture audit', generatedAt: '2026-11-06T00:00:00Z', root: '/fixture', commit: 'abc123', branch: 'fixture', dirty: '', sourceDigest: 'fixture', scope: 'Synthetic UI fixture.', limitations: ['Partial suite.'],
  files: [
    { path: 'lib/a.ts', source: 'export function add(a, b) {\n  return a + b;\n}', sha256: 'a', role: 'source', mutation: null, coverage: { path: 'lib/a.ts', lines: { '1': 1, '2': 0 }, metrics: { lines: { total: 2, covered: 1 }, branches: null, functions: { total: 1, covered: 1 } } }, functions: analyzeJavaScript('a.ts', 'export function add(a, b) {\n  return a + b;\n}').map(fn=>({...fn,complexity:1,cognitive:0,tokens:14,nloc:3,parameters:2})), churn: { commits: 3, added: 4, deleted: 1 } },
    { path: 'lib/b.ts', source: 'export const x = 2;', sha256: 'b', role: 'source', mutation: null, coverage: null, functions: [], churn: { commits: 0, added: 0, deleted: 0 } },
    { path: 'test/a.ts', source: 'test("adds", () => {\n  assert.equal(add(1, 2), 3);\n});', sha256: 't', role: 'test', mutation: null, coverage: null, functions: [], churn: { commits: 1, added: 3, deleted: 0 } },
  ],
  tests: [{ id: 'test-1', name: 'adds', type: 'unit', path: 'test/a.ts', line: 1, endLine: 3, classification: 'Pure function fixture.' }],
  samples: [{ id: 'test-1', name: 'adds', type: 'unit', path: 'test/a.ts', line: 1, endLine: 3, classification: 'Pure function fixture.' }], sampleSeed: 'fixture',
  runs: [{ id: 'tests', command: ['false'], status: 'failed', exitCode: 1, startedAt: '', finishedAt: '', note: 'Fixture failure.', log: 'evidence/tests.log', logSha256: digest('fixture actual result\n'), artifacts: [] }],
  clones: [], tools: [], churnSince: '2026-08-08',
  review: { sourceDigest: 'fixture', reviewedAt: '2026-11-06', scope: 'One synthetic test.', limitations: [], principles: [{ ...taskFinding, id: 'D1', confidence: 'verified' }, { ...taskFinding, id: 'D2', assessment: { state: 'reproduced-defect', note: 'Synthetic reproduction metadata for UI verification.', reproduction: { runId: 'tests', artifact: 'evidence/tests.log', expected: 'fixture expected result', actual: 'fixture actual result' } } }], patterns: [taskFinding], checklist: [], tests: [{ id: 'test-1', verdict: 'sound', intent: 'Addition', assertions: 'Exact output', isolation: 'Pure values', failureSensitivity: 'Mutation not run', recommendation: 'Keep' }] },
};

test('report supports coverage inspection, test review, source jumps and narrow screens', async () => {
  mkdirSync('.agents/screenshots/ui', { recursive: true });
  const output = mkdtempSync(resolve('.agents/screenshots/ui/run-'));
  mkdirSync(resolve(output, 'evidence'));
  writeFileSync(resolve(output, 'evidence/tests.log'), 'fixture actual result\n');
  render(fixture, output);
  const tableOutput = resolve(output, 'large'); mkdirSync(tableOutput);
  render({ ...fixture, root: '/large-fixture', sourceDigest: 'large', review: null, tests: [], samples: [], files: Array.from({ length: 100 }, (_, i) => ({ ...fixture.files[0], path: `lib/file-${String(i).padStart(3, '0')}.ts`, churn: { commits: i, added: 1, deleted: 0 } })) }, tableOutput, { reportDirectory: output });
  assert.match(readFileSync(resolve(output, 'index.html'), 'utf8'), /Fixture audit/);
  const cached = globSync(`${process.env.HOME}/Library/Caches/ms-playwright/chromium_headless_shell-*/chrome-headless-shell-mac-*/chrome-headless-shell`).sort().at(-1);
  const browser = await chromium.launch({ headless: true, executablePath: process.env.REPO_LENS_BROWSER ?? cached });
  try {
    // An explicit context: the tabs check opens a second page that must share this one's storage.
    const page = await (await browser.newContext({ viewport: { width: 1440, height: 1000 } })).newPage();
    await checkBrowser(page, pathToFileURL(resolve(output, 'index.html')).href, resolve(output, 'mobile.png'));
    await checkFlogBrowser(page, pathToFileURL(resolve(output, 'index.html')).href, resolve(output, 'flog.png'));
    await checkDashboard(page, pathToFileURL(resolve(output, 'index.html')).href, resolve(output, 'dashboard.png'));
    await checkTasks(page, pathToFileURL(resolve(output, 'index.html')).href, resolve(output, 'tasks.png'));
    await checkWorkspace(page, pathToFileURL(resolve(output, 'index.html')).href);
    await checkWorkspaceTabs(page, pathToFileURL(resolve(output, 'index.html')).href);
    await checkWorkspaceRecovery(page, pathToFileURL(resolve(output, 'index.html')).href);
    await checkWorkspaceImport(page, pathToFileURL(resolve(output, 'index.html')).href);
    await checkWorkspaceViewport(page, pathToFileURL(resolve(tableOutput, 'index.html')).href);
    const historyConfig = historyFixture();
    await runHistory(historyConfig);
    await page.route('http://127.0.0.1:9361/**', route => {
      const path = new URL(route.request().url()).pathname;
      return route.fulfill({ path: resolve(historyConfig.output, path === '/' ? 'index.html' : path.slice(1)), contentType: path.endsWith('.json') ? 'application/json' : 'text/html' });
    });
    await checkHistory(page, 'http://127.0.0.1:9361/', resolve(output, 'history.png'));
    await checkHistorySourceRace(page, 'http://127.0.0.1:9361/');
  } finally { await browser.close(); }
});
