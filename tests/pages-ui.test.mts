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
import { checkByCheck, checkByCheckCap, checkCoverageLatestUnread, checkLegacyFrame, checkToggleWhileFiltering, checkCoverageEmpty, checkCoveragePage, checkFilePage, checkFilePageGaps, checkFindingsDeepLink, checkFindingsEmpty, checkFindingsNoTrend, checkFindingsPage, checkFrameFixes, checkKeyboard, checkNoHistory, checkNoReviewStates, checkQueueSurvivesFolding, checkReviewQueue, checkScoreCard } from './pages-browser-check.mjs';
import type { Finding, Report, SourceFile } from '../scripts/model.mts';

const directory = (i: number) => i <= 8 ? 'lib/core' : i <= 16 ? 'lib/ui' : 'lib';
const text = 'export function run() {\n  const a = 1;\n  return a;\n}\n';
const flog = { version: 'flog-ts/1' as const, score: 12.5, assignments: 2, branches: 8, calls: 4.5, contributions: [] };
const source = (i: number): SourceFile => {
  const path = `${directory(i)}/mod-${String(i).padStart(2, '0')}.ts`;
  return {
    path, role: 'source', source: text, sha256: String(i), mutation: null,
    coverage: i % 2 ? null : { path, lines: { '1': 4, '2': 4, '3': 0, '4': 4 }, metrics: { lines: { total: 10, covered: 10 - i / 2 }, branches: null, functions: null } },
    functions: [{ name: 'run', line: 1, endLine: 4, complexity: i, cognitive: i, tokens: 1, nloc: 1, parameters: 0, ...i === 20 ? { flog } : {} }], churn: { commits: i, added: 1, deleted: 0 },
    weekly: [0, i % 3, 1, i % 5, 2],
  };
};
const finding = (id: string, fingerprint: string, severity: Finding['severity'], title: string, path: string): Finding => ({ id, computed: fingerprint, fingerprint, title, severity, principle: 'Intent', observation: 'Synthetic.', consequence: 'Possible.', recommendation: 'Probe.', confidence: 'hypothesis', evidence: [{ path, line: 1 }], counterevidence: 'Fixture only.', verification: 'None.' });
const at = (day: number, covered: number | null, findings: { high: number; medium: number; low: number } | null) => ({ commit: `c${day}`, generatedAt: `2026-12-0${day}T10:00:00Z`, coverage: covered === null ? null : { covered, total: 100 }, peak: 10 + day, shortlisted: 2, findings });
const fixture: Report = {
  schemaVersion: 1, name: 'Pages fixture', generatedAt: '2026-12-03T00:00:00Z', root: '/pages-fixture', commit: 'abc123', branch: 'fixture', dirty: '', sourceDigest: 'pages', scope: 'Synthetic pages fixture.', limitations: [],
  files: [...Array.from({ length: 20 }, (_, i) => source(i + 1)),
    { path: 'index.ts', role: 'source', source: 'export {};', sha256: 'i', mutation: null, coverage: null, functions: [], churn: null }],
  tests: [{ id: 't1', name: 'a', type: 'unit', path: 'test/a.test.ts', line: 1, endLine: 2, classification: 'x' }, { id: 't2', name: 'b', type: 'unit', path: 'test/a.test.ts', line: 3, endLine: 4, classification: 'x' }, { id: 't3', name: 'c', type: 'browser', path: 'test/c.test.ts', line: 1, endLine: 2, classification: 'x' }],
  samples: [], sampleSeed: 'fixture',
  runs: [{ id: 'tests', command: ['true'], status: 'passed', exitCode: 0, startedAt: '', finishedAt: '', note: '', log: 'evidence/tests.log', logSha256: digest('ok\n'), artifacts: [] }],
  clones: [], tools: [], churnSince: '2026-09-01',
  activity: { folders: { lib: [1, 2], 'lib/core': [1, 1] }, editGroups: [
    { paths: ['lib/core/mod-01.ts', 'lib/mod-20.ts'], commits: [0, 1, 2] },
    { paths: ['lib/core/mod-02.ts', 'lib/mod-19.ts'], commits: [3, 4] },
  ] },
  review: { sourceDigest: 'pages', reviewedAt: '2026-12-03', scope: 'Synthetic.', limitations: [], principles: [finding('P1', 'fp_000000000001', 'high', 'Fixture high concern', 'lib/mod-20.ts'), finding('P2', 'fp_000000000002', 'medium', 'Fixture medium concern', 'lib/mod-19.ts')], patterns: [finding('PT1', 'fp_000000000003', 'medium', 'Fixture pattern', 'lib/mod-20.ts')], checklist: [], tests: [], resolved: [{ fingerprint: 'fp_0000000000aa', note: 'Extracted the parser.', evidence: [] }] },
  // The last point says 55 where the files carry 45: the page must describe the files.
  trend: { points: [at(1, 40, { high: 0, medium: 2, low: 0 }), at(2, 38, null), at(3, 55, { high: 1, medium: 1, low: 0 })], cleared: [{ fingerprint: 'fp_0000000000aa', computed: 'fp_0000000000aa', id: 'D9', title: 'Old concern', severity: 'medium', state: 'source-supported' }, { fingerprint: 'fp_0000000000bb', computed: 'fp_0000000000bb', id: 'D8', title: 'Vanished concern', severity: 'low', state: 'source-supported' }] },
};
const firstAudit: Report = { ...fixture, root: '/first-fixture', sourceDigest: 'first', review: null, trend: { points: [at(1, 45, null)], cleared: [] }, files: fixture.files.map(file => ({ ...file, weekly: undefined })) };
const noHistory: Report = { ...fixture, root: '/nohistory-fixture', sourceDigest: 'nohistory', review: { ...fixture.review!, sourceDigest: 'nohistory' }, trend: undefined, churnEnd: '2026-10-01T00:00:00Z' };
// Sixty source files with distinct complexity, so a check has more rows than its cap.
const wide: Report = { ...fixture, root: '/wide-fixture', sourceDigest: 'wide', review: { ...fixture.review!, sourceDigest: 'wide' }, files: Array.from({ length: 60 }, (_, i) => ({ ...source(i + 1), path: `lib/mod-${String(i + 1).padStart(2, '0')}.ts`, coverage: null })) };
// The files carry coverage but the latest audit on record has no reading.
const latestUnread: Report = { ...fixture, root: '/unread-fixture', sourceDigest: 'unread', review: { ...fixture.review!, sourceDigest: 'unread' }, trend: { ...fixture.trend!, points: [at(1, 80, null), at(2, 50, null), at(3, null, null)] } };

type Reports = { browser: import('@playwright/test').Browser; url: string; first: string; noHistory: string; wide: string; latestUnread: string };
async function withReports(run: (context: Reports) => Promise<void>) {
  mkdirSync('.agents/screenshots/pages', { recursive: true });
  const output = mkdtempSync(resolve('.agents/screenshots/pages/run-'));
  const make = (name: string, report: Report) => {
    const target = resolve(output, name);
    mkdirSync(resolve(target, 'evidence'), { recursive: true });
    writeFileSync(resolve(target, 'evidence/tests.log'), 'ok\n');
    render(report, target);
    return pathToFileURL(resolve(target, 'index.html')).href;
  };
  const url = make('main', fixture), first = make('first', firstAudit), none = make('nohistory', noHistory);
  const cached = globSync(`${process.env.HOME}/Library/Caches/ms-playwright/chromium_headless_shell-*/chrome-headless-shell-mac-*/chrome-headless-shell`).sort().at(-1);
  const browser = await chromium.launch({ headless: true, executablePath: process.env.REPO_LENS_BROWSER ?? cached });
  try { await run({ browser, url, first, noHistory: none, wide: make('wide', wide), latestUnread: make('unread', latestUnread) }); } finally { await browser.close(); }
}

function views() {
  const stop = new Error('Browser bootstrap');
  const context = createContext({ document: { getElementById() { throw stop; }, addEventListener() {} }, setTimeout, window: { addEventListener() {} } });
  assert.throws(() => runInContext(readFileSync('assets/report.js', 'utf8'), context), error => error === stop);
  return context;
}
const escape = (value: unknown) => String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

const oneLine = (value: string) => value.replace(/\s+/g, ' ').trim();

test('severity tiles show four counts, mute a zero, split Resolved from No longer reported, and say Unmeasured when the report has no history', async () => {
  const v = views();
  const item = (severity: string) => ({ severity });
  const tiles = (findings: unknown[], split: { resolved: number; unreported: number } | null) => inFragment(v.severityTiles(findings, split), page => page.locator('.tile').evaluateAll(list => list.map(tile => ({ text: (tile as HTMLElement).innerText.replace(/\s+/g, ' ').trim(), figure: getComputedStyle(tile.querySelector('.kpi')!).color }))));
  const some = await tiles([item('high'), item('medium'), item('medium')], { resolved: 2, unreported: 1 });
  assert.equal(some.length, 4);
  assert.match(some[0].text, /^High ◆ High 1\b/i);
  assert.match(some[1].text, /^Medium ▲ Watch 2\b/i);
  assert.match(some[2].text, /^Low ○ None 0\b/i);
  assert.match(some[3].text, /^Resolved ● Good 2\b.*1 no longer reported/i);
  assert.notEqual(some[2].figure, some[0].figure, 'a zero count is muted');
  const empty = await tiles([], { resolved: 0, unreported: 0 });
  assert.match(empty[3].text, /^Resolved ○ None 0\b.*0 no longer reported/i);
  const unknown = await tiles([], null);
  assert.match(unknown[3].text, /^Resolved ○ Unmeasured ·/i);
  assert.doesNotMatch(unknown[3].text, /no longer reported/, 'with no history there is no count to state');
  assert.equal(unknown[3].figure, empty[3].figure, 'an unmeasured Resolved is muted like a zero, and reads as a dot');
});

test('the Findings page lists resolved findings with their note and the rest as No longer reported', async () => {
  const v = views();
  const helpers = { escape, crumb: () => '', badge: () => '', detail: () => '', locate: () => '', empty: (text: string) => `<div>${text}</div>`, status: (value: string) => value };
  const page = (filter: string, report: Report = fixture) => inFragment(v.findingsPage({ report, kind: 'principles', filter, helpers }), async browser => ({
    chips: (await browser.locator('#finding-chips .chip').allInnerTexts()).map(oneLine),
    tiles: (await browser.locator('.tile').allInnerTexts()).map(oneLine),
    cleared: await browser.locator('#cleared').count() ? oneLine(await browser.locator('#cleared').innerText()) : null,
  }));
  const open = await page('open');
  assert.deepEqual(open.chips, ['Open 2', '◆ High 1', '▲ Medium 1', '○ Low 0', '● Resolved 1', '○ No longer reported 1']);
  assert.match(open.tiles[3], /^Resolved ● Good 1\b.*1 no longer reported/i);
  assert.match(open.cleared!, /Resolved[^]*● Resolved D9 · fp_0000000000aa Old concern Extracted the parser\./);
  assert.match(open.cleared!, /No longer reported Absent from this audit\. No resolution was declared\.[^]*○ No longer reported D8 · fp_0000000000bb Vanished concern/);
  assert.ok((await page('unreported')).cleared, 'the card stays for the Resolved and No longer reported chips');
  assert.equal((await page('high')).cleared, null, 'a severity chip hides it');
  const bare = await page('open', { ...fixture, trend: { ...fixture.trend!, cleared: [fixture.trend!.cleared[1]] } });
  assert.match(bare.cleared!, /No finding has been resolved\./);
  const none = await page('open', { ...fixture, trend: undefined });
  assert.match(none.cleared!, /no earlier audits, so nothing can be marked resolved/);
});

test('source rows show hits, an uncovered mark or nothing by the file coverage, and the text stays text', async () => {
  const v = views();
  const read = (html: string) => inFragment(`<div class="code">${html}</div>`, async page => ({
    rows: await page.locator('[data-line]').evaluateAll(list => list.map(row => ({ text: (row as HTMLElement).innerText.replace(/\s+/g, ' ').trim(), edge: getComputedStyle(row.querySelector('i')!).backgroundColor }))),
    jumps: await page.getByRole('button', { name: 'Line 1' }).count(),
  }));
  const { rows } = await read(v.lineRows({ text: 'a<b>\nmiss\nskip\nnone', hits: { '1': 38, '2': 0 }, interactive: false, format: escape }));
  assert.deepEqual(rows.map(row => row.text), ['1 38x a<b>', '2 ◆ miss', '3 skip', '4 none']);
  assert.equal(new Set(rows.slice(0, 3).map(row => row.edge)).size, 3, 'run, uncovered and unmeasured lines wear different edges');
  const bare = await read(v.lineRows({ text: 'x\ny', hits: undefined, interactive: false, format: escape }));
  assert.deepEqual(bare.rows.map(row => row.text), ['1 x', '2 y'], 'a file with no coverage reading claims no line ran');
  assert.equal(new Set(bare.rows.map(row => row.edge)).size, 1);
  assert.equal(bare.jumps, 0);
  assert.equal((await read(v.lineRows({ text: 'x', hits: { '1': 1 }, interactive: true, format: escape }))).jumps, 1, 'an interactive row offers its line number as a control');
});

// A report whose files carry the given line coverage, with or without audit history.
const filesWith = (covered: number | null): SourceFile[] => [{ ...source(2), coverage: covered === null ? null : { path: 'lib/a.ts', lines: {}, metrics: { lines: { total: 100, covered }, branches: null, functions: null } } }];
const history = (...values: (number | null)[]) => ({ points: values.map((value, i) => at(i + 1, value, null)), cleared: [] });
const coverageOf = (report: Report) => inFragment(views().coveragePage({ report, sourceFiles: report.files, failedRuns: 0, crumb: '', escape }), async page => ({ headline: await page.locator('h1').innerText(), card: oneLine(await page.locator('#coverage-chart').innerText()) }));

test('the Coverage page takes its current value from the files, not the trend', async () => {
  const none = await coverageOf({ ...fixture, files: filesWith(45), trend: undefined });
  assert.equal(none.headline, 'Coverage is 45.0%, with no audit history');
  assert.match(none.card, /45\.0%/, 'a report with no trend still shows the percentage the Overview shows');
  assert.match(none.card, /No history/);
  assert.match(none.card, /no earlier audits[^]*fresh audit adds/);
  assert.doesNotMatch(none.card, /No coverage reading/);

  const stale = await coverageOf({ ...fixture, files: filesWith(null), trend: history(50, 80, null) });
  assert.equal(stale.headline, 'The latest audit has no coverage reading');
  assert.match(stale.card, /^·/, 'the KPI is a dot');
  assert.match(stale.card, /○ Unmeasured/);
  assert.match(stale.card, /1 back Latest$/, 'the Latest mark carries no value: older audits appear only under their own "back" labels');

  // The files say 60 and the last trend point says 55: the files are the current reading, so the pill and headline compare 60 with the 50 before.
  const moved = await coverageOf({ ...fixture, files: filesWith(60), trend: history(80, 50, 55) });
  assert.equal(moved.headline, 'Coverage rose 10 points since the previous reading');
  assert.match(moved.card, /^60\.0% ● Rising \+10 pts/, 'the headline and the pill compare the same two readings');

  // The latest audit on record has no reading but the files do: the files still stand in for it.
  const unread = await coverageOf({ ...fixture, files: filesWith(60), trend: history(80, 50, null) });
  assert.equal(unread.headline, 'Coverage rose 10 points since the previous reading');
  assert.match(unread.card, /^60\.0% ● Rising \+10 pts/);
  assert.match(unread.card, /60\.0%[^]*Latest/, 'the chart ends on the current value, labelled Latest');

  const first = await coverageOf({ ...fixture, files: filesWith(45), trend: history(45) });
  assert.match(first.card, /○ First audit/, 'First audit names a single-audit history only');
});

const rowOf = (fields: Record<string, unknown> = {}) => ({ path: 'lib/a.ts', role: 'source', coverage: null, missed: null, cyclomatic: null, cognitive: null, flog: null, rubyFlog: null, commits: null, weekly: null, clones: null, diagnostics: null, findings: 0, tests: 0, clonesState: 'measured', diagnosticsState: 'measured', shortlisted: false, signals: [], highFamilies: [], ...fields });
const rowContext = { escape, days: 30, maxComplexity: 1, reviewed: true };
const overviewTiles = (report: Report) => inFragment(views().overviewPage(report, [], rowContext), page => page.locator('.tile').evaluateAll(list => list.map(tile => (tile as HTMLElement).innerText.replace(/\s+/g, ' ').trim())));

test('the Overview says a missing trend is a missing history, and calls only a one-audit history the first audit', async () => {
  const none = await overviewTiles({ ...fixture, files: filesWith(45), trend: undefined });
  assert.match(none[3], /45\.0%/);
  assert.match(none[3], /No history/);
  assert.doesNotMatch(none.join(' '), /First audit|first audit/);
  assert.match(none[2], /no earlier audits[^]*fresh audit adds/, 'the findings tile says the same');
  const one = await overviewTiles({ ...fixture, files: filesWith(45), trend: history(45) });
  assert.match(one[3], /○ First audit/);
  assert.match(one[2], /first audit with a review/);
});

test('a tile trend line breaks at an audit with no reading', async () => {
  const report = { ...fixture, files: filesWith(60), trend: history(50, 60, null, 70, 60) };
  const lines = await inFragment(views().overviewPage(report, [], rowContext), page => page.getByRole('img', { name: 'Line coverage across recorded audits' }).locator('polyline').count());
  assert.equal(lines, 2, 'one line before the gap and one after, none across it');
});

test('the Overview counts resolved findings apart from the ones no longer reported', async () => {
  const read = (report: Report) => inFragment(views().overviewPage(report, [], rowContext), async page => ({ tile: oneLine(await page.locator('.tile').nth(2).innerText()), list: oneLine(await page.locator('.card', { hasText: 'All findings' }).innerText()) }));
  const both = await read(fixture);
  assert.match(both.tile, /1 resolved/);
  assert.match(both.tile, /1 no longer reported/);
  assert.doesNotMatch(both.tile, /cleared/i);
  assert.match(both.list, /● Resolved D9, earlier audit Old concern Extracted the parser\./);
  assert.match(both.list, /○ No longer reported D8, earlier audit Vanished concern Absent from this audit\. No resolution was declared\./);
  const resolvedOnly = await read({ ...fixture, trend: { ...fixture.trend!, cleared: [fixture.trend!.cleared[0]] } });
  assert.match(resolvedOnly.tile, /1 resolved/);
  assert.doesNotMatch(resolvedOnly.tile, /no longer reported/, 'a zero is not mentioned');
});

test('with no ranked source file the Overview says the audit ranked nothing and the Shortlist tile is Unmeasured', async () => {
  const v = views();
  const bare = [rowOf({ path: 'lib/a.ts' }), rowOf({ path: 'lib/b.ts' }), rowOf({ path: 'test/t.ts', role: 'test', commits: 4 })];
  const read = (rows: unknown[]) => inFragment(v.overviewPage(fixture, rows, rowContext), async page => ({
    headline: oneLine(await page.locator('h1').innerText()), tile: oneLine(await page.locator('.tile').first().innerText()),
    legend: oneLine(await page.locator('.rowx', { hasText: 'How to read' }).innerText()), pills: await page.locator('#look-first .grow .pill').allInnerTexts(),
  }));
  const none = await read(bare);
  assert.match(none.headline, /^The audit ranked no files, three findings are open$/);
  assert.match(none.tile, /^SHORTLIST ○ Unmeasured ·/i);
  assert.match(none.tile, /0 shortlisted[^]*0 watch[^]*0 good[^]*2 unmeasured[^]*1 not ranked/);
  assert.deepEqual(none.pills, ['○ Unmeasured', '○ Unmeasured', '○ Not ranked']);
  assert.match(none.legend, /○ Unmeasured no reading yet/);
  assert.match(none.legend, /○ Not ranked test and support files, shown for reference/);
  const ranked = await read([rowOf({ path: 'lib/a.ts', cyclomatic: 3, signals: [{ key: 'cyclomatic', label: 'Peak cyclomatic', family: 'complexity', value: 3, rank: 5, population: 9, high: false }] })]);
  assert.match(ranked.headline, /^No files need attention/);
  assert.match(ranked.tile, /^SHORTLIST ● Good 0/i);
});

test('Other signals adds uncovered lines, the high families and the Ruby Flog peak, with a dot for what is missing', async () => {
  const signals = (fields: Record<string, unknown>, ruby: boolean) => inFragment(views().signalsCard(rowOf(fields), { ...rowContext, ruby }, { escape, commit: 'abc', reviewLabel: 'Unreviewed', agent: null }), async page => oneLine(await page.locator('.card').innerText()));
  const full = await signals({ missed: 12, rubyFlog: 31.4, highFamilies: ['complexity', 'coverage'], signals: [{ key: 'cyclomatic', label: 'Peak cyclomatic', family: 'complexity', value: 9, rank: 1, population: 9, high: true }] }, true);
  assert.match(full, /Uncovered lines 12/);
  assert.match(full, /High families 2 complexity, coverage/);
  assert.match(full, /Ruby Flog peak 31\.4/);
  const bare = await signals({}, true);
  assert.match(bare, /Uncovered lines ·/);
  assert.match(bare, /High families ·/, 'a file with no reading names no families');
  assert.match(bare, /Ruby Flog peak ·/);
  const ranked = await signals({ signals: [{ key: 'cyclomatic', label: 'Peak cyclomatic', family: 'complexity', value: 2, rank: 5, population: 9, high: false }] }, false);
  assert.match(ranked, /High families 0 none/);
  assert.doesNotMatch(ranked, /Ruby Flog/, 'the Ruby row appears only when the report has Ruby metrics');
});

test('every ranked number in Other signals carries the explainer, and Agent lines joins them', async () => {
  const read = (fields: Record<string, unknown>, agent: unknown) => inFragment(views().signalsCard(rowOf(fields), { ...rowContext, ruby: true }, { escape, commit: 'abc', reviewLabel: 'Unreviewed', agent }), page =>
    page.locator('.meter').evaluateAll(list => Object.fromEntries(list.map(row => [row.querySelector('.sub')?.textContent, { tips: row.querySelectorAll('.has-tip').length, text: (row as HTMLElement).innerText.replace(/\s+/g, ' ').trim() }]))));
  const signals = ['missed', 'findings', 'cognitive', 'flog', 'rubyFlog', 'clones', 'diagnostics'].map(key => ({ key, label: `Peak ${key}`, family: 'complexity', value: 4, rank: 1, population: 9, high: true }));
  const full = await read({ missed: 12, findings: 2, cognitive: 4, flog: 4, rubyFlog: 4, clones: 4, diagnostics: 4, signals, highFamilies: ['complexity'] }, { agent: 8, human: 2, unknown: 0, uncommitted: 0 });
  for (const label of ['Uncovered lines', 'Findings', 'Cognitive', 'Flog TS', 'Ruby Flog peak', 'Clones', 'Diagnostics']) assert.equal(full[label].tips, 1, `${label} carries its explainer`);
  assert.match(full['Agent lines'].text, /Agent lines 80\.0%/, 'Agent lines reads the share of attributed lines');
  const bare = await read({}, null);
  for (const label of ['Uncovered lines', 'Cognitive', 'Flog TS', 'Clones', 'Diagnostics']) assert.equal(bare[label].tips, 1, `${label} explains itself when unmeasured`);
  assert.match(bare['Agent lines'].text, /Agent lines ·/, 'no attribution reads as a dot');
});

test('the coverage and by-check grids announce a table, header cells and cells in their own markup', async () => {
  const v = views();
  const counts = (page: import('@playwright/test').Page) => page.evaluate(() => ({ tables: document.querySelectorAll('[role="table"]').length, rows: document.querySelectorAll('[role="row"]').length, heads: document.querySelectorAll('[role="columnheader"]').length, cells: document.querySelectorAll('[role="cell"]').length }));
  const rows = new Map<string, unknown>([['lib/core/mod-02.ts', rowOf({ path: 'lib/core/mod-02.ts' })]]);
  const html = v.coveragePage({ report: fixture, sourceFiles: fixture.files.filter(file => file.role === 'source'), failedRuns: 0, crumb: '', escape });
  const { html: body } = v.coverageFileRows({ files: fixture.files.slice(0, 2), rows, context: rowContext, view: { query: '', filter: 'all', sort: 'uncovered' } });
  const coverage = await inFragment(html, async page => {
    await page.locator('#file-rows').evaluate((node, markup) => { node.innerHTML = markup; }, body);
    return { ...await counts(page), named: await page.getByRole('table', { name: 'Coverage by file' }).count(), backed: await page.locator('#file-rows [data-col="1"] .meter').count() };
  });
  assert.deepEqual(coverage, { tables: 1, rows: 3, heads: 7, cells: 14, named: 1, backed: 1 }, 'the row-backed Lines cell renders for the one file the map names');
  const spec = { note: '', none: 'none', columns: [{ label: 'A', wide: true }, { label: 'B', numeric: true }], rows: [
    { cells: ['<span>x</span>', '<span>1</span>'], sort: ['x', 1], text: 'x' }, { cells: ['<span>y</span>', '<span>3</span>'], sort: ['y', 3], text: 'y' },
    { cells: ['<span>z</span>', '<span>·</span>'], sort: ['z', null], text: 'z' }, { cells: ['<span>w</span>', '<span>2</span>'], sort: ['w', 2], text: 'w' }] };
  const order = (column: number, descending: boolean) => inFragment(v.checkGrid({ spec, sort: { column, descending }, filter: '', escape }), async page => ({ ...await counts(page), sorted: await page.getByRole('columnheader', { name: new RegExp(column ? 'B' : 'A') }).getAttribute('aria-sort'), names: await page.locator('[data-col="0"]').allInnerTexts() }));
  assert.deepEqual(await order(1, true), { tables: 1, rows: 5, heads: 2, cells: 8, sorted: 'descending', names: ['y', 'w', 'x', 'z'] }, 'distinct values sort largest first and the missing one goes last');
  assert.deepEqual((await order(1, false)).names, ['x', 'w', 'y', 'z'], 'ascending reverses them and the missing one still goes last');
  assert.deepEqual((await order(0, false)).names, ['w', 'x', 'y', 'z'], 'text sorts by its own order');
});

test('the gate pills count gate conditions by outcome and show zero as plain text', async () => {
  const v = views();
  const run = (id: string, status: 'passed' | 'failed') => ({ ...fixture.runs[0], id, status });
  const read = (report: Report) => inFragment(`<div class="rowx">${v.gateSummary(report)}</div>`, async page => ({ text: oneLine(await page.locator('main').innerText()), pills: await page.locator('.pill').allInnerTexts() }));
  const failing = await read({ ...fixture, gate: { failedCommands: true }, runs: [run('tests', 'passed'), run('lint', 'failed')] });
  assert.match(failing.text, /^Gate\b/);
  assert.deepEqual(failing.pills, ['◆ 1 failed'], 'only a non-zero count wears a pill');
  assert.match(failing.text, /0 passed/);
  assert.match(failing.text, /0 skipped/);
  const skipped = await read({ ...fixture, gate: { regressedFixes: true } });
  assert.deepEqual(skipped.pills, ['○ 1 skipped'], 'a condition the report cannot evaluate is skipped, not passed');
  const ungated = await read({ ...fixture, runs: [run('tests', 'passed')] });
  assert.match(ungated.text, /^Commands\b/, 'with no gate configured the summary is about commands');
  assert.doesNotMatch(ungated.text, /Gate/);
  assert.deepEqual(ungated.pills, ['● 1 passed']);
});

test('clones and diagnostics from a partial scan say so', async () => {
  const v = views();
  const signals = (fields: Record<string, unknown>) => inFragment(v.signalsCard(rowOf(fields), rowContext, { escape, commit: 'abc', reviewLabel: 'Unreviewed', agent: null }), async page => oneLine(await page.locator('.card').innerText()));
  const partial = await signals({ clones: 3, clonesState: 'partial', diagnostics: 2 });
  assert.match(partial, /Clones 3 partial/);
  assert.match(partial, /Diagnostics 2(?! partial)/);
  assert.match(await signals({ clones: null, clonesState: 'partial' }), /Clones · partial/);
  assert.match(await signals({ clones: null, clonesState: 'unmeasured' }), /Clones ·(?! partial)/);
});

test('the pages follow the board', async () => {
  await withReports(async ({ browser, url, first, noHistory, wide, latestUnread }) => {
    await checkFrameFixes(browser, url);
    await checkLegacyFrame(browser, url);
    await checkByCheckCap(browser, wide);
    await checkToggleWhileFiltering(browser, url);
    await checkCoverageLatestUnread(browser, latestUnread);
    await checkReviewQueue(browser, url);
    await checkQueueSurvivesFolding(browser, url);
    await checkKeyboard(browser, url);
    await checkByCheck(browser, url);
    await checkCoveragePage(browser, url);
    await checkCoverageEmpty(browser, first);
    await checkNoReviewStates(browser, first);
    await checkFindingsPage(browser, url);
    await checkFindingsDeepLink(browser, url);
    await checkFindingsEmpty(browser, first);
    await checkFindingsNoTrend(browser, noHistory);
    await checkNoHistory(browser, noHistory);
    await checkFilePage(browser, url, 'lib/mod-20.ts');
    await checkFilePageGaps(browser, url, 'lib/mod-19.ts');
    await checkScoreCard(browser, url, 'lib/mod-20.ts');
  });
});
