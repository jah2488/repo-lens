import test from 'node:test';
import assert from 'node:assert/strict';
import { globSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createContext, runInContext } from 'node:vm';
import { chromium } from '@playwright/test';
import { render } from '../scripts/audit.mts';
import { digest } from '../scripts/core.mts';
import { inFragment } from './fragment.mts';
import { checkFilesSignal, checkOverview, checkThemeFollowsOs } from './signal-browser-check.mjs';
import type { Finding, Report, SourceFile } from '../scripts/model.mts';

const directory = (i: number) => i <= 8 ? 'lib/core' : i <= 16 ? 'lib/ui' : 'lib';
const source = (i: number): SourceFile => ({
  path: `${directory(i)}/mod-${String(i).padStart(2, '0')}.ts`, role: 'source', source: `export const v${i} = ${i};`, sha256: String(i), mutation: null,
  coverage: i % 2 ? null : { path: `${directory(i)}/mod-${String(i).padStart(2, '0')}.ts`, lines: {}, metrics: { lines: { total: 10, covered: 10 - i / 2 }, branches: null, functions: null } },
  functions: [{ name: 'f', line: 1, endLine: 1, complexity: i, cognitive: i, tokens: 1, nloc: 1, parameters: 0 }], churn: { commits: i, added: 1, deleted: 0 },
});
const finding: Finding = { id: 'P1', computed: 'fp_000000000001', fingerprint: 'fp_000000000001', title: 'Fixture concern', severity: 'high', principle: 'Intent', observation: 'Synthetic.', consequence: 'Possible.', recommendation: 'Probe.', confidence: 'hypothesis', evidence: [{ path: 'lib/mod-20.ts', line: 1 }, { path: 'lib/mod-19.ts', line: 1 }], counterevidence: 'Fixture only.', verification: 'None.' };
const fixture: Report = {
  schemaVersion: 1, name: 'Signal fixture', generatedAt: '2026-12-03T00:00:00Z', root: '/signal-fixture', commit: 'abc123', branch: 'fixture', dirty: '', sourceDigest: 'signal', scope: 'Synthetic signal fixture.', limitations: [],
  files: [...Array.from({ length: 20 }, (_, i) => source(i + 1)),
    { path: 'index.ts', role: 'source', source: 'export {};', sha256: 'i', mutation: null, coverage: null, functions: [], churn: null },
    { path: 'test/a.test.ts', role: 'test', source: 'test("a", () => {});', sha256: 't', mutation: null, coverage: null, functions: [], churn: null }],
  tests: [], samples: [], sampleSeed: 'fixture',
  runs: [{ id: 'tests', command: ['true'], status: 'passed', exitCode: 0, startedAt: '', finishedAt: '', note: '', log: 'evidence/tests.log', logSha256: digest('ok\n'), artifacts: [] }],
  clones: [], tools: [], churnSince: '2026-09-01',
  review: { sourceDigest: 'signal', reviewedAt: '2026-12-03', scope: 'Synthetic.', limitations: [], principles: [finding], patterns: [], checklist: [], tests: [] },
};

async function withReport(run: (context: { browser: import('@playwright/test').Browser; url: string; output: string }) => Promise<void>) {
  mkdirSync('.agents/screenshots/signal', { recursive: true });
  const output = mkdtempSync(resolve('.agents/screenshots/signal/run-'));
  mkdirSync(resolve(output, 'evidence'));
  writeFileSync(resolve(output, 'evidence/tests.log'), 'ok\n');
  render(fixture, output);
  const cached = globSync(`${process.env.HOME}/Library/Caches/ms-playwright/chromium_headless_shell-*/chrome-headless-shell-mac-*/chrome-headless-shell`).sort().at(-1);
  const browser = await chromium.launch({ headless: true, executablePath: process.env.REPO_LENS_BROWSER ?? cached });
  try { await run({ browser, url: pathToFileURL(resolve(output, 'index.html')).href, output }); } finally { await browser.close(); }
}

test('the theme follows the OS until a choice is saved', async () => {
  await withReport(({ browser, url }) => checkThemeFollowsOs(browser, url));
});

function views() {
  const stop = new Error('Browser bootstrap');
  const context = createContext({ document: { getElementById() { throw stop; }, addEventListener() {} }, setTimeout, window: { addEventListener() {} } });
  assert.throws(() => runInContext(readFileSync('assets/report.js', 'utf8'), context), error => error === stop);
  return context;
}
const escape = (value: unknown) => String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const signal = (key: string, value: number, rank: number, high: boolean) => ({ key, label: 'Peak cyclomatic', family: 'complexity', value, rank, population: 20, high });
const row = (path: string, fields: Record<string, unknown> = {}) => ({ path, role: 'source', coverage: null, missed: null, cyclomatic: null, cognitive: null, flog: null, commits: null, weekly: null, findings: 0, shortlisted: false, signals: [], highFamilies: [], ...fields });
const actRow = row('lib/hot.ts', { shortlisted: true, cyclomatic: 20, highFamilies: ['complexity'], signals: [signal('cyclomatic', 20, 1, true)] });

test('a state pill pairs the glyph with the word and a tip carries escaped text', () => {
  const v = views();
  assert.equal(v.statePill('act'), '<span class="pill b-act">◆ Investigate</span>');
  assert.equal(v.statePill('none'), '<span class="pill b-none">○ Unmeasured</span>');
  assert.equal(v.tipHtml({ head: 'a<b', body: 'c&d' }, escape, true), '<span class="tip end"><b>a&lt;b</b>c&amp;d</span>');
  assert.equal(v.tipHtml({ head: 'h', body: 'b' }, escape), '<span class="tip"><b>h</b>b</span>');
});

test('a value cell shows its figure to the places asked for, or a dot when nothing was measured', async () => {
  const v = views();
  const cells = await inFragment(`<table><tr>${v.valueCell(7)}${v.valueCell(null)}${v.valueCell(2.5, 2)}</tr></table>`, page => page.locator('td').allInnerTexts());
  assert.deepEqual(cells, ['7', '·', '2.50']);
});

const context = (fields: Record<string, unknown> = {}) => ({ escape, days: 90, maxComplexity: 20, reviewed: true, ...fields });
const measured = (path: string, cyclomatic: number, fields: Record<string, unknown> = {}) => row(path, { cyclomatic, commits: 3, coverage: 80, signals: [signal('cyclomatic', cyclomatic, 9, false)], ...fields });

test('the file tree lists folders before files with their rollups, and marks the selected file', async () => {
  const v = views();
  const rows = [actRow, measured('lib/ok.ts', 4), row('lib/deep/x.ts'), row('README.md', { role: 'support' })];
  const html = v.fileTree(rows, { visible: new Set(rows.map(r => r.path)), closed: new Set(), selected: 'lib/ok.ts', filtering: false }, context());
  await inFragment(`<div id="tree">${html}</div>`, async page => {
    const names = await page.locator('.grow').evaluateAll(list => list.map(item => (item.querySelector('button, a') as HTMLElement).innerText.replace(/[▼▶]/, '').trim()));
    assert.deepEqual(names, ['lib 3', 'deep 1', 'x.ts', 'hot.ts', 'ok.ts', 'README.md'], 'folders come before files at every level');
    const lib = page.locator('.grow.folder').first();
    assert.match(await lib.innerText(), /peak 20\s+3 file touches\s+avg 80%/, 'legacy totals identify each file touch');
    assert.equal(await lib.getByRole('img', { name: '1 shortlisted, 0 watch, 1 good, 1 unmeasured, 0 not ranked' }).count(), 1, 'the share bar states its counts');
    const readme = page.locator('.grow:not(.folder)').filter({ hasText: 'README.md' });
    assert.match(await readme.innerText(), /○ Not ranked/, 'a support file is Not ranked, not Unmeasured');
    assert.equal(await lib.getByRole('button').getAttribute('aria-expanded'), 'true');
    assert.match(await page.locator('[aria-current="true"]').innerText(), /ok\.ts/, 'the selected row announces itself');
    assert.equal(await page.locator('[aria-current="true"]').count(), 1);
    assert.equal(await page.getByRole('button', { name: 'hot.ts' }).count(), 1, 'a file row is a control that picks the file');
  });
});

test('a closed folder hides its files unless a filter is active, and a filter hides folders with no match', async () => {
  const v = views();
  const rows = [actRow, measured('lib/ok.ts', 4), measured('src/z.ts', 2)];
  const view = (fields: Record<string, unknown>) => v.fileTree(rows, { visible: new Set(rows.map(r => r.path)), closed: new Set(['lib']), selected: null, filtering: false, ...fields }, context());
  const shown = (html: string) => inFragment(html, async page => ({ files: await page.getByRole('button', { name: /^(hot|z)\.ts$/ }).allInnerTexts(), folders: await page.locator('[aria-expanded]').evaluateAll(list => list.map(item => `${(item as HTMLElement).innerText.replace(/[▼▶\d]/g, '').trim()}:${item.getAttribute('aria-expanded')}`)) }));
  assert.deepEqual(await shown(view({})), { files: ['z.ts'], folders: ['lib:false', 'src:true'] });
  assert.deepEqual((await shown(view({ filtering: true }))).files, ['hot.ts', 'z.ts']);
  assert.deepEqual(await shown(view({ filtering: true, visible: new Set(['src/z.ts']) })), { files: ['z.ts'], folders: ['src:true'] });
});

test('the heat grid groups source files by directory, worst state first, and counts Unmeasured in its legend', () => {
  const v = views();
  const rows = [row('b/none.ts'), measured('a/good.ts', 3), actRow, row('docs/guide.md', { role: 'support' })];
  const html = v.heatGrid(rows, { escape });
  assert.deepEqual([...html.matchAll(/<b>([^<]*)\/<\/b>/g)].map(m => m[1]), ['a', 'b', 'lib']);
  const cells = [...html.matchAll(/<a class="cell c-(\w+)" data-file="([^"]+)" href="#file\/([^"]+)" title="([^"]+)" style="flex:(\d+) 1 (\d+)px">/g)];
  assert.deepEqual(cells.map(m => [m[1], m[2]]), [['good', 'a/good.ts'], ['none', 'b/none.ts'], ['act', 'lib/hot.ts']]);
  const hot = cells[2];
  assert.equal(hot[3], 'lib%2Fhot.ts');
  assert.equal(hot[4], 'lib/hot.ts: complexity 20, Investigate');
  assert.deepEqual([hot[5], hot[6]], ['20', '94']);
  assert.match(html, /<span>hot<\/span><b>20<\/b>/);
  assert.match(html, /<span>none<\/span><b>·<\/b>/);
  assert.match(html, /◆ 1 shortlisted[^]*▲ 0 watch[^]*● 1 good[^]*○ 1 unmeasured[^]*○ 1 not ranked/);
  assert.doesNotMatch(html, /guide/);
});

test('the state chips count five states and the Not ranked chip filters like the rest', async () => {
  const v = views();
  const tally = { act: 1, watch: 0, good: 2, none: 3, unranked: 4 };
  const chips = await inFragment(`<div>${v.fileChips({ tally, total: 10, active: 'unranked', queue: null })}</div>`, async page => ({
    text: (await page.locator('.chip').allInnerTexts()).map(text => text.replace(/\s+/g, ' ')),
    pressed: await page.locator('.chip[aria-pressed="true"]').innerText().then(text => text.replace(/\s+/g, ' ')),
    key: await page.locator('.chip[aria-pressed="true"]').getAttribute('data-file-state'),
  }));
  assert.deepEqual(chips.text, ['All 10', '◆ Investigate 1', '▲ Watch 0', '● Good 2', '○ Unmeasured 3', '○ Not ranked 4']);
  assert.equal(chips.pressed, '○ Not ranked 4');
  assert.equal(chips.key, 'unranked');
});

test('a test file reads Not ranked in a table row even with commits, and a source file with no reading reads Unmeasured', async () => {
  const v = views();
  const html = v.fileTableRows([row('test/a.test.ts', { role: 'test', commits: 4 }), row('lib/bare.ts')], context());
  await inFragment(`<div>${html}</div>`, async page => {
    const [test, bare] = [page.locator('.grow').nth(0), page.locator('.grow').nth(1)];
    assert.match(await test.innerText(), /○ Not ranked/);
    assert.match(await test.innerText(), /\b4\b/, 'the commit count still shows');
    assert.doesNotMatch(await test.innerText(), /Unmeasured/);
    assert.match(await bare.innerText(), /○ Unmeasured/);
  });
});

test('Not ranked wears the Unmeasured colours with a solid border where Unmeasured is dashed', async () => {
  const v = views();
  const html = `<span id="a" class="pill b-none">x</span><span id="b" class="pill b-unranked">x</span><a id="c" class="cell c-none">x</a><a id="d" class="cell c-unranked">x</a><i id="e" class="f-none" style="display:block;height:4px"></i><i id="f" class="f-unranked" style="display:block;height:4px"></i>${v.statePill('unranked')}`;
  await inFragment(html, async page => {
    const style = (id: string, property: string) => page.locator(`#${id}`).evaluate((node, name) => getComputedStyle(node).getPropertyValue(name), property);
    assert.equal(await style('b', 'background-color'), await style('a', 'background-color'));
    assert.equal(await style('b', 'color'), await style('a', 'color'));
    assert.equal(await style('f', 'background-color'), await style('e', 'background-color'));
    assert.equal(await style('d', 'background-color'), await style('c', 'background-color'));
    assert.equal(await style('c', 'border-top-style'), 'dashed');
    assert.equal(await style('d', 'border-top-style'), 'solid');
    assert.equal(await page.locator('.pill').last().innerText(), '○ Not ranked');
  });
});

test('every grid names its table, header cells and cells in its own markup', async () => {
  const v = views();
  const files = [measured('lib/a.ts', 5, { weekly: [1, 2] }), row('test/t.ts', { role: 'test' })];
  const counts = (page: import('@playwright/test').Page) => page.evaluate(() => ({
    tables: document.querySelectorAll('[role="table"]').length, rows: document.querySelectorAll('[role="row"]').length,
    heads: document.querySelectorAll('[role="columnheader"]').length, cells: document.querySelectorAll('[role="cell"]').length,
  }));
  const none = '<div id="files-none" class="empty-row" hidden>none</div>';
  const table = await inFragment(v.fileTableGrid({ rows: files, sort: { column: v.fileColumnOf('status'), descending: true }, context: context(), none }), async page => ({ ...await counts(page), sorted: await page.getByRole('columnheader', { name: /Status/ }).getAttribute('aria-sort'), unsorted: await page.getByRole('columnheader', { name: /Complexity/ }).getAttribute('aria-sort'), named: await page.getByRole('table', { name: 'Files' }).count() }));
  assert.deepEqual(table, { tables: 1, rows: 3, heads: 7, cells: 14, sorted: 'descending', unsorted: null, named: 1 });
  const tree = await inFragment(v.fileTreeGrid({ rows: files, view: { visible: new Set(files.map(item => item.path)), closed: new Set(), selected: null, filtering: false }, context: context(), none }), async page => ({ ...await counts(page), named: await page.getByRole('table', { name: 'File tree' }).count() }));
  assert.deepEqual(tree, { tables: 1, rows: 5, heads: 5, cells: 20, named: 1 }, 'a header row, two folders and two files, five cells each');
  const look = await inFragment(v.overviewPage(fixture, files, context()), async page => ({ ...await counts(page), named: await page.getByRole('table', { name: 'Where to look first' }).count() }));
  assert.deepEqual(look, { tables: 1, rows: 3, heads: 6, cells: 12, named: 1 });
  const hot = await inFragment(v.hotspotsPage({ report: fixture, rows: [measured('lib/hot.ts', 9, { shortlisted: true, highFamilies: ['complexity'], signals: [signal('cyclomatic', 9, 1, true)] }), ...files], context: context(), byCheck: '' }), async page => ({ ...await counts(page), named: await page.getByRole('table', { name: 'The shortlist' }).count() }));
  assert.deepEqual(hot, { tables: 1, rows: 2, heads: 6, cells: 6, named: 1 }, 'the watch list has no header, so it is not announced as a table');
});

test('table rows show a dot for a missing reading, draw a sparkline only from weekly counts, and keep text escaped', async () => {
  const v = views();
  const html = v.fileTableRows([measured('lib/a<b>.ts', 5, { weekly: [0, 2, 1] }), row('lib/none.ts', { findings: 4 })], context({ reviewed: false }));
  await inFragment(`<div>${html}</div>`, async page => {
    const [first, second] = [page.locator('.grow').nth(0), page.locator('.grow').nth(1)];
    assert.equal(await first.locator('.fname').innerText(), 'a<b>.ts', 'a path with markup characters shows as text');
    assert.equal(await first.locator('svg').count(), 1, 'weekly counts draw a line');
    assert.equal(await second.locator('svg').count(), 0, 'no weekly counts, no line');
    assert.match(await first.innerText(), /\b3\b/, 'the commit count is shown');
    assert.match(await second.innerText(), /^[^]*·[^]*·[^]*○ Unmeasured/, 'missing readings show dots, and with no review recorded findings read as a dot, not zero');
    assert.doesNotMatch(await second.innerText(), /\b4\b/);
    const number = first.locator('.has-tip').first();
    await number.focus();
    assert.equal(await number.locator('.tip').isVisible(), true, 'a keyboard user reaches the explainer');
    assert.match(await number.locator('.tip').innerText(), /^Complexity: 5/);
  });
  await inFragment(`<div>${v.fileTableRows([row('lib/x.ts', { findings: 2 })], context())}</div>`, async page => assert.match(await page.locator('.grow').innerText(), /\b2\b/));
});

test('the selected-file panel says why, shows each measure and hides the sparkline without weekly counts', async () => {
  const v = views();
  const panel = (fields: Record<string, unknown>) => inFragment(v.treeAside(measured('lib/ok.ts', 4, fields), context(), { review: 'Unreviewed' }), async page => {
    const aside = page.getByRole('complementary', { name: 'Selected file' });
    return { text: await aside.innerText(), lines: await aside.locator('svg').count(), open: await aside.getByRole('link', { name: 'Open source' }).getAttribute('href'), task: await aside.getByRole('button', { name: 'Create file task' }).count() };
  });
  const full = await panel({ weekly: [1, 2, 3], sourceAvailable: true });
  assert.match(full.text, /Nothing ranks high\./);
  assert.match(full.text, /Review\s+Unreviewed/);
  assert.equal(full.lines, 1);
  assert.equal(full.open, '#file/lib%2Fok.ts');
  assert.equal(full.task, 1);
  const bare = await panel({ weekly: null, sourceAvailable: false });
  assert.equal(bare.task, 0, 'a file with no captured source offers no task');
  assert.equal(bare.lines, 0);
  assert.match(bare.text, /Weekly counts are not recorded in this report\./);
});

test('the Overview opens first with its headline, gate, five tiles and look-first list', async () => {
  await withReport(({ browser, url }) => checkOverview(browser, url));
});

test('the Files page shows a tree, a table, explainers, state filters and an empty state, and links to the heat grid', async () => {
  await withReport(({ browser, url }) => checkFilesSignal(browser, url));
});
