import test from 'node:test';
import assert from 'node:assert/strict';
import { countBySeverity, filterFiles, isFiltering, nextMiss, readingExplain, severityRank, withCurrentCoverage, highInFamily, inScope, signalFamilies, splitCleared, withReview, auditedLabel, changesDays, changesExplain, complexityExplain, complexityRank, countShare, coverageDirection, coverageExplain, coverageHeadline, coveragePlot, directoryRollup, directoryTree, explainSignal, fileHealth, fileWhy, findingBars, findingsHeadline, findingsPlot, foldedFolders, headline, healthWords, highIn, hotspotsHeadline, inQueue, meterWidth, navPills, noHistoryNote, queueLabels, rankTicks, repoCoverage, scoreParts, signalHealth, sortFiles, sparkPoints, tally, trendLine, typeShares, windowDays, worstFirst } from '../scripts/health-core.mts';
import type { FileInsight, Signal } from '../scripts/insights.mts';
import type { TrendPoint } from '../scripts/model.mts';

const signal = (key: string, value: number, rank: number, high: boolean): Signal => ({ key, label: 'Peak cyclomatic', family: 'complexity', value, rank, population: 47, high });
const row = (path: string, fields: Partial<FileInsight> = {}): FileInsight => ({
  path, role: 'source', sourceAvailable: true, coverage: null, missed: null, cyclomatic: null, cognitive: null, flog: null, bflog: null, rubyFlog: null,
  commits: null, weekly: null, clones: null, diagnostics: null, findings: 0, tests: 0, clonesState: 'measured', diagnosticsState: 'measured',
  shortlisted: false, signals: [], highFamilies: [], ...fields,
});
const act = row('scripts/a.mts', { shortlisted: true, highFamilies: ['complexity'], signals: [signal('cyclomatic', 37, 2, true), signal('commits', 1, 30, false)] });
const watch = row('scripts/deep/b.mts', { highFamilies: ['complexity'], signals: [signal('cyclomatic', 30, 4, true)] });
const good = row('assets/c.ts', { signals: [signal('cyclomatic', 3, 40, false)] });
const unranked = row('tests/d.test.mts', { role: 'test' });

test('a source file is Act when shortlisted, Watch with any high signal, Good when ranked with none, otherwise Unmeasured; other roles are Not ranked', () => {
  const bare = row('assets/bare.ts');
  assert.deepEqual([act, watch, good, bare, unranked].map(fileHealth), ['act', 'watch', 'good', 'none', 'unranked']);
  assert.deepEqual(tally([act, watch, good, bare, unranked, good]), { act: 1, watch: 1, good: 2, none: 1, unranked: 1 });
  assert.equal(fileHealth(row('docs/x.md', { role: 'support', commits: 4 })), 'unranked', 'a commit count does not rank a support file');
});

const findingsOnly = (path: string, count: number) => row(path, { findings: count, signals: [{ ...signal('findings', count, 3, false), label: 'Agent finding mentions', family: 'review' }] });

test('the agent-findings signal ranks a source file only when the report has a review', () => {
  const files = [findingsOnly('assets/a.ts', 0), good];
  assert.deepEqual(withReview(files, false).map(fileHealth), ['none', 'good'], 'without a review the placeholder count is no reading');
  assert.deepEqual(withReview(files, true).map(fileHealth), ['good', 'good'], 'a review that cites nothing is a real zero');
  assert.equal(highIn(withReview(files, false)[0]), 'not measured');
  assert.equal(highIn(withReview(files, true)[0]), 'none');
  const real = row('assets/r.ts', { cyclomatic: 3, signals: [signal('cyclomatic', 3, 40, false), { ...signal('findings', 0, 3, false), family: 'review' }] });
  assert.deepEqual(withReview([real], false)[0].signals.map(item => item.key), ['cyclomatic'], 'real readings stay');
});

test('a number takes its file state only when its own signal is high', () => {
  assert.equal(signalHealth(act, 'cyclomatic'), 'act');
  assert.equal(signalHealth(act, 'commits'), 'good');
  assert.equal(signalHealth(watch, 'cyclomatic'), 'watch');
  assert.equal(signalHealth(good, 'missed'), 'none');
});

test('every state pairs a glyph with a word', () => {
  assert.deepEqual(healthWords, { act: '◆ Investigate', watch: '▲ Watch', good: '● Good', none: '○ Unmeasured', unranked: '○ Not ranked' });
});

test('the explainer states the measure and value, then the rank, then what high means here', () => {
  assert.deepEqual(explainSignal(signal('cyclomatic', 37, 2, true)), {
    head: 'Peak cyclomatic: 37',
    body: 'Rank 2 of 47 measured files. High means rank 5 or better with a value above zero, and this file qualifies.',
  });
  assert.equal(explainSignal(signal('flog', 12.345, 20, false)).head, 'Peak cyclomatic: 12.3');
  assert.match(explainSignal(signal('flog', 12.345, 20, false)).body, /above zero\.$/);
});

test('the directory tree nests files, folds single-child chains and counts states per directory', () => {
  const root = directoryTree([act, watch, good, unranked, row('README.md', { role: 'support' })]);
  assert.deepEqual(root.files.map(file => file.path), ['README.md']);
  assert.deepEqual(root.dirs.map(dir => dir.name), ['assets', 'scripts', 'tests']);
  const scripts = root.dirs[1];
  assert.deepEqual(scripts.files.map(file => file.path), ['scripts/a.mts']);
  assert.deepEqual(scripts.dirs.map(dir => [dir.name, dir.path]), [['deep', 'scripts/deep']]);
  assert.deepEqual(scripts.tally, { act: 1, watch: 1, good: 0, none: 0, unranked: 0 });
  assert.deepEqual(root.dirs[2].tally, { act: 0, watch: 0, good: 0, none: 0, unranked: 1 }, 'a folder of tests is all Not ranked');
  const folded = directoryTree([row('a/b/c/x.ts'), row('a/b/c/y.ts')]);
  assert.deepEqual(folded.dirs.map(dir => [dir.name, dir.path, dir.files.length]), [['a/b/c', 'a/b/c', 2]]);
});

const point = (coverage: [number, number] | null, fields: Partial<TrendPoint> = {}): TrendPoint => ({
  commit: 'abc', generatedAt: '2026-12-01T00:00:00Z', coverage: coverage && { covered: coverage[0], total: coverage[1] }, peak: null, shortlisted: null, findings: null, ...fields,
});

test('worst state comes first, then peak complexity, then path', () => {
  const loud = row('z.ts', { cyclomatic: 50, signals: [signal('cyclomatic', 50, 1, false)] });
  const quiet = row('a.ts', { cyclomatic: 2, signals: [signal('cyclomatic', 2, 9, false)] });
  assert.deepEqual(worstFirst([quiet, loud, watch, act]).map(r => r.path), ['scripts/a.mts', 'scripts/deep/b.mts', 'z.ts', 'a.ts']);
  assert.deepEqual(worstFirst([unranked, row('m.ts'), quiet]).map(r => r.path), ['a.ts', 'm.ts', 'tests/d.test.mts'], 'Unmeasured before Not ranked');
});

test('a sparkline needs at least two weeks and is scaled to the highest week', () => {
  assert.equal(sparkPoints(null), null);
  assert.equal(sparkPoints([4]), null);
  assert.equal(sparkPoints([0, 4, 2], 64, 20), '2.0,18.0 32.0,3.0 62.0,10.5');
  assert.equal(sparkPoints([0, 0], 64, 20), '2.0,18.0 62.0,18.0');
});

test('a meter is the value against the repo maximum, with a visible floor, and nothing without a value', () => {
  assert.equal(meterWidth(null, 81), null);
  assert.equal(meterWidth(81, 81), 100);
  assert.equal(meterWidth(1, 81), 3);
  assert.equal(meterWidth(40, 80), 50);
  assert.equal(meterWidth(5, 0), 3);
});

test('the rank strip places one tick per measured file along the value axis and marks the high ones', () => {
  const ticks = rankTicks([act, watch, good, unranked].map(r => ({ ...r, cyclomatic: r === act ? 40 : r === watch ? 20 : r === good ? 4 : null })));
  assert.deepEqual(ticks, [{ left: '99.0', high: true }, { left: '49.5', high: true }, { left: '9.9', high: false }]);
  assert.deepEqual(rankTicks([unranked]), []);
});

test('a directory rolls up peak complexity, commits and average coverage, leaving out what was not measured', () => {
  const rows = [row('d/a.ts', { cyclomatic: 9, commits: 3, coverage: 80 }), row('d/b.ts', { cyclomatic: 4, commits: 2, coverage: 60 }), row('d/sub/c.ts', { cyclomatic: 12 }), row('d/n.ts')];
  const node = directoryTree(rows).dirs[0];
  assert.deepEqual(directoryRollup(node), { files: 4, peak: 12, commits: 5, coverage: 70 });
  assert.deepEqual(directoryRollup(directoryTree([row('e/x.ts')]).dirs[0]), { files: 1, peak: null, commits: null, coverage: null });
});

test('the changes window is whole days between the churn start and the audit time', () => {
  assert.equal(windowDays('2026-09-05T00:00:00.000Z', '2026-12-04T00:00:00.000Z'), 90);
  assert.equal(windowDays('2026-09-05T12:00:00.000Z', '2026-12-04T00:00:00.000Z'), 89);
});

test('the changes window ends where the churn window ends, never at the render time', () => {
  const dates = { churnSince: '2026-09-01T00:00:00.000Z', generatedAt: '2026-12-04T00:00:00.000Z' };
  assert.equal(changesDays({ ...dates, churnEnd: '2026-10-01T00:00:00.000Z', asOf: '2026-11-01T00:00:00.000Z' }), 30, 'churnEnd wins');
  assert.equal(changesDays({ ...dates, asOf: '2026-11-01T00:00:00.000Z' }), 61, 'asOf is next');
  assert.equal(changesDays(dates), 94, 'the render time is the last resort');
});

test('the audited label reads in UTC', () => {
  assert.equal(auditedLabel('2026-12-02T18:43:10.000Z'), 'Audited 2 Dec 2026, 18:43 UTC');
});

test('headlines come from the real counts and name nothing that was not counted', () => {
  assert.equal(headline({ act: 5, open: 2, ranked: 40 }), 'Five files need attention, two findings are open');
  assert.equal(headline({ act: 1, open: 1, ranked: 3 }), 'One file needs attention, one finding is open');
  assert.equal(headline({ act: 0, open: 0, ranked: 12 }), 'No files need attention, no findings are open');
  assert.equal(headline({ act: 3, open: null, ranked: 9 }), 'Three files need attention');
  assert.equal(headline({ act: 14, open: null, ranked: 60 }), '14 files need attention');
  assert.equal(headline({ act: 0, open: 2, ranked: 0 }), 'The audit ranked no files, two findings are open', 'with nothing ranked, no file is cleared');
  assert.equal(headline({ act: 0, open: null, ranked: 0 }), 'The audit ranked no files');
  assert.equal(hotspotsHeadline(5), 'Five files carry most of the risk');
  assert.equal(hotspotsHeadline(0), 'No file is on the shortlist');
});

test('coverage direction compares the last two readings and says so when there is no earlier one', () => {
  assert.deepEqual(coverageDirection([point([84, 100])]), { health: 'none', word: '○ First audit', delta: null });
  assert.deepEqual(coverageDirection([point([80, 100]), point(null), point([84, 100])]), { health: 'good', word: '● Rising', delta: 4 });
  assert.deepEqual(coverageDirection([point([84, 100]), point([81, 100])]), { health: 'act', word: '◆ Falling', delta: -3 });
  assert.deepEqual(coverageDirection([point([84, 100]), point([84, 100])]), { health: 'none', word: '○ Flat', delta: 0 });
  assert.deepEqual(coverageDirection([point([84, 100]), point(null)]), { health: 'none', word: '○ Unmeasured', delta: null });
  assert.deepEqual(coverageDirection([]), { health: 'none', word: '○ Unmeasured', delta: null });
  assert.deepEqual(coverageDirection([point(null), point([84, 100])]), { health: 'none', word: '○ No earlier reading', delta: null }, 'First audit names a single-audit history only');
  assert.deepEqual(coverageDirection(undefined), { health: 'none', word: '○ No history', delta: null }, 'a report with no trend is not its own first audit');
  assert.match(noHistoryNote, /no earlier audits[^]*fresh audit adds/);
});

test('repo coverage sums the source files that have line counts and leaves the rest out', () => {
  const file = (role: 'source' | 'test', lines: [number, number] | null) => ({ role, coverage: lines && { path: 'x', lines: {}, metrics: { lines: { covered: lines[0], total: lines[1] }, branches: null, functions: null } } });
  const reading = repoCoverage([file('source', [3, 10]), file('source', [5, 10]), file('source', null), file('test', [10, 10])]);
  assert.deepEqual([reading.covered, reading.total, reading.share], [8, 20, 40]);
  assert.equal(repoCoverage([file('source', null)]).share, null, 'no counts is unmeasured, not 0%');
  assert.equal(countShare({ covered: 0, total: 0 }), null);
  assert.equal(countShare({ covered: 1, total: 4 }), 25);
});

test('a trend line breaks at audits with no reading and needs two readings to draw', () => {
  assert.equal(trendLine([null, 5], 88, 30), null);
  assert.deepEqual(trendLine([1, null, 3], 88, 30), ['2.0,25.0', '86.0,5.0'], 'an audit with no reading breaks the line');
  assert.deepEqual(trendLine([1, 2, null, 4, 5], 88, 30), ['2.0,25.0 23.0,20.0', '65.0,10.0 86.0,5.0']);
  assert.deepEqual(trendLine([2, 2], 88, 30), ['2.0,15.0 86.0,15.0']);
});

test('finding bars scale to the busiest audit and leave audits without a review empty', () => {
  assert.equal(findingBars([point(null), point(null, { findings: { high: 0, medium: 0, low: 0 } })], 88, 30), null);
  const bars = findingBars([point(null, { findings: { high: 1, medium: 1, low: 0 } }), point(null), point(null, { findings: { high: 0, medium: 0, low: 0 } }), point(null, { findings: { high: 0, medium: 1, low: 0 } })], 88, 30)!;
  assert.deepEqual(bars.map(bar => bar.total), [2, null, 0, 1]);
  assert.deepEqual(bars.map(bar => bar.height), [22, 0, 2, 11]);
  assert.equal(bars.every((bar, i) => bar.y === 28 - bar.height && (i === 0 || bar.x > bars[i - 1].x)), true);
});

test('each number explains itself, and an unmeasured one says it was never counted as zero', () => {
  const cyclo = row('x.ts', { cyclomatic: 37, cognitive: 20, flog: 12.34, signals: [signal('cyclomatic', 37, 2, true)] });
  assert.deepEqual(complexityExplain(cyclo), { head: 'Complexity: 37', body: 'Rank 2 of 47 measured files. High means rank 5 or better with a value above zero, and this file qualifies. Cognitive peak 20. Flog TS peak 12.3.' });
  assert.deepEqual(complexityExplain(row('y.ts')), { head: 'Complexity: unmeasured', body: 'No reading was recorded. It is never counted as zero.' });
  const changed = row('x.ts', { commits: 12, signals: [{ ...signal('commits', 12, 3, false), label: 'Commits' }] });
  assert.deepEqual(changesExplain(changed, 90), { head: '12 commits in 90 days', body: 'Rank 3 of 47 measured files. High means rank 5 or better with a value above zero.' });
  assert.deepEqual(changesExplain(row('y.ts'), 90), { head: 'Changes: unmeasured', body: 'No reading was recorded. It is never counted as zero.' });
  const covered = row('x.ts', { coverage: 66.4, missed: 12, signals: [{ ...signal('missed', 12, 4, true), label: 'Uncovered lines' }] });
  assert.equal(coverageExplain(covered).head, 'Coverage: 66%');
  assert.match(coverageExplain(covered).body, /^34% of lines never ran under test\. Rank 4 of 47 measured files\./);
  assert.equal(coverageExplain(row('y.ts')).head, 'Coverage: unmeasured');
});

test('the High in column names the families, or says why there are none', () => {
  assert.equal(highIn(act), 'complexity');
  assert.equal(highIn(good), 'none');
  assert.equal(highIn(row('assets/bare.ts')), 'not measured');
  assert.equal(highIn(unranked), 'not ranked');
  assert.equal(highIn(row('m.ts', { highFamilies: ['complexity', 'change'], signals: [signal('cyclomatic', 5, 1, true)] })), 'complexity, change');
});

test('sidebar pills count only what the report holds, and a zero shows nothing', () => {
  const finding = (severity: string) => ({ severity });
  assert.deepEqual(navPills({ act: 5, principles: [finding('medium')], fixes: [{ withdrawn: undefined, history: [{ state: 'met' }] }, { withdrawn: undefined, history: [{ state: 'open' }] }, { withdrawn: 'x', history: [{ state: 'met' }] }] }),
    { hotspots: { count: 5, health: 'act' }, principles: { count: 1, health: 'watch' }, fixes: { count: 1, health: 'good' } });
  assert.deepEqual(navPills({ act: 0, principles: [finding('high'), finding('low')], fixes: null }), { principles: { count: 2, health: 'act' } });
  assert.deepEqual(navPills({ act: 0, principles: null, fixes: [] }), {});
});

test('files sort by the clicked column, put unmeasured values last when descending, and break ties by path', () => {
  const rows = [
    row('b.ts', { cyclomatic: 5, coverage: 90, commits: 2, findings: 0 }), row('a.ts', { cyclomatic: 5, coverage: 40, commits: 9, findings: 3 }),
    row('c.ts'), watch, act,
  ];
  const paths = (key: Parameters<typeof sortFiles>[1], descending: boolean) => sortFiles(rows, key, descending).map(r => r.path);
  assert.deepEqual(paths('complexity', true), ['a.ts', 'b.ts', 'c.ts', 'scripts/a.mts', 'scripts/deep/b.mts']);
  assert.deepEqual(paths('coverage', true).slice(0, 2), ['b.ts', 'a.ts']);
  assert.deepEqual(paths('coverage', false).at(-1), 'b.ts');
  assert.deepEqual(paths('changes', true).slice(0, 2), ['a.ts', 'b.ts']);
  assert.deepEqual(paths('findings', true)[0], 'a.ts');
  assert.deepEqual(paths('status', true).slice(0, 2), ['scripts/a.mts', 'scripts/deep/b.mts']);
  assert.deepEqual(paths('path', false), ['a.ts', 'b.ts', 'c.ts', 'scripts/a.mts', 'scripts/deep/b.mts']);
  assert.deepEqual(sortFiles([row('z.ts'), row('y.ts')], 'coverage', true).map(r => r.path), ['y.ts', 'z.ts']);
});

test('the selected-file sentence says why a file is where it is', () => {
  assert.equal(fileWhy(act), 'On the shortlist. High in: complexity.');
  assert.equal(fileWhy(watch), 'High in: complexity.');
  assert.equal(fileWhy(row('g.ts', { cyclomatic: 3, signals: [signal('cyclomatic', 3, 40, false)] })), 'Nothing ranks high.');
  assert.equal(fileWhy(row('n.ts')), 'No complexity reading for this file.');
  assert.equal(fileWhy(unranked), 'Not ranked. Test and support files are shown for reference.');
});

const recorded = (fingerprint: string) => ({ fingerprint, computed: fingerprint, id: fingerprint.toUpperCase(), title: `Finding ${fingerprint}`, severity: 'medium' as const, state: 'source-supported' as const });
const resolution = (fingerprint: string, note: string) => ({ fingerprint, note, evidence: [] });

test('a cleared finding is Resolved only when a declared resolution names it, otherwise No longer reported', () => {
  const cleared = [recorded('a'), recorded('b'), recorded('c')];
  const split = splitCleared(cleared, { review: { resolved: [resolution('a', 'Extracted the parser.')] }, changes: { findings: { resolved: [resolution('c', 'Deleted the module.'), resolution('a', 'Second note.')] } } });
  assert.deepEqual(split.resolved.map(item => [item.fingerprint, item.note]), [['a', 'Extracted the parser.'], ['c', 'Deleted the module.']], 'the review note wins, then the comparison note');
  assert.deepEqual(split.unreported.map(item => item.fingerprint), ['b']);
  const none = splitCleared(cleared, { review: null, changes: null });
  assert.deepEqual([none.resolved.length, none.unreported.length], [0, 3], 'with no declaration nothing is called resolved');
  assert.deepEqual(splitCleared([], { review: { resolved: [resolution('z', 'Stale.')] } }), { resolved: [], unreported: [] }, 'a resolution of a finding that never cleared adds nothing');
});

test('the Files scope and signal filters keep a role or the files high in one signal family', () => {
  const rows = [act, watch, good, unranked, row('docs/r.md', { role: 'support' }), row('x.ts', { role: 'referenced' }),
    row('c.ts', { highFamilies: ['coverage'], signals: [{ ...signal('missed', 9, 1, true), family: 'coverage' }] })];
  const keep = (scope: string, family: string) => rows.filter(item => inScope(item, scope) && highInFamily(item, family)).map(item => item.path);
  assert.deepEqual(keep('all', 'all'), rows.map(item => item.path));
  assert.deepEqual(keep('test', 'all'), ['tests/d.test.mts']);
  assert.deepEqual(keep('support', 'all'), ['docs/r.md']);
  assert.deepEqual(keep('referenced', 'all'), ['x.ts']);
  assert.deepEqual(keep('source', 'complexity'), ['scripts/a.mts', 'scripts/deep/b.mts']);
  assert.deepEqual(keep('all', 'coverage'), ['c.ts']);
  assert.deepEqual(signalFamilies([act, good, row('c.ts', { signals: [{ ...signal('missed', 9, 1, false), family: 'coverage' }, { ...signal('findings', 0, 1, false), family: 'review' }] })]), ['complexity', 'coverage', 'review'], 'families present, in the fixed order');
  assert.deepEqual(signalFamilies([unranked]), []);
});

test('past 150 files only the top-level folders stay open', () => {
  const repo = (extra: number) => [...Array.from({ length: extra }, (_, i) => row(`src/deep/f${i}.ts`)), row('lib/a/x.ts'), row('lib/b/y.ts')];
  assert.deepEqual([...foldedFolders(repo(148))], [], 'exactly 150 files open everything');
  assert.deepEqual([...foldedFolders(repo(149))].toSorted(), ['lib/a', 'lib/b'], '151 files close every folder below the top level');
});

test('a fully covered file says so instead of reporting zero percent uncovered', () => {
  const full = row('x.ts', { coverage: 100, missed: 0, signals: [] });
  assert.equal(coverageExplain(full).body, 'Every counted line ran under test.');
  assert.match(coverageExplain(row('y.ts', { coverage: 99.7, missed: 1 })).body, /^Under 1% of lines never ran under test\./);
  assert.match(coverageExplain(row('z.ts', { coverage: 80, missed: 20 })).body, /^20% of lines never ran under test\./);
});

const series = (...values: (number | null)[]) => values.map(value => point(value === null ? null : [value, 100]));

test('the coverage headline compares the current reading with the previous one, as the pill does', () => {
  assert.equal(coverageHeadline(84.2, series(76, 77, 76.5, 79, 84.2)), 'Coverage rose 5.2 points since the previous reading');
  assert.equal(coverageHeadline(70, series(80, null, 70)), 'Coverage fell 10 points since the previous reading');
  assert.equal(coverageHeadline(80, series(80, 80)), 'Coverage held at 80.0% since the previous reading');
  assert.equal(coverageHeadline(83.4, series(null, 83.4)), 'Coverage is 83.4%, the only reading on record');
  assert.equal(coverageHeadline(null, series(null)), 'No coverage reading is on record');
  assert.equal(coverageHeadline(83.4, undefined), 'Coverage is 83.4%, with no audit history');
  const rising = series(80, 50, 60);
  assert.equal(coverageDirection(rising).word, '● Rising');
  assert.equal(coverageHeadline(60, rising), 'Coverage rose 10 points since the previous reading', 'the headline never contradicts the pill');
  assert.equal(coverageHeadline(null, series(50, 80, null)), 'The latest audit has no coverage reading', 'an older audit never stands in for the current one');
});

test('the coverage plot places readings on the board axes, colours each segment by direction and leaves gaps open', () => {
  const plot = coveragePlot(series(70, 80, 75))!;
  assert.deepEqual(plot.grid.map(line => [line.y, line.label, line.base]), [[40, '90%', false], [113.3, '80%', false], [186.7, '70%', false], [260, '60%', true]]);
  assert.deepEqual(plot.runs.map(run => run.line), ['60,186.7 480,113.3 900,150']);
  assert.equal(plot.runs[0].area, '60,186.7 480,113.3 900,150 900,260 60,260');
  assert.deepEqual(plot.segments.map(segment => segment.health), ['good', 'act']);
  assert.deepEqual(plot.marks.map(mark => [mark.kind, mark.x, mark.y, mark.note]), [['first', 60, 186.7, null], ['gain', 480, 113.3, '● Largest gain, +10'], ['last', 900, 150, null]]);
  assert.deepEqual(plot.xLabels.map(label => label.text), ['2 back', '1 back', 'Latest']);
  const gap = coveragePlot(series(70, null, 80))!;
  assert.deepEqual(gap.runs.map(run => run.line), ['60,186.7', '900,113.3']);
  assert.deepEqual(gap.segments, [], 'no line crosses an audit with no reading');
  assert.equal(coveragePlot(series(null, 80)), null, 'one reading draws no chart');
});

test('the coverage plot names the only dip and thins its x labels past six audits', () => {
  const plot = coveragePlot(series(76, 77, 76.5, 79, 80, 81, 82, 84.2))!;
  assert.equal(plot.marks.find(mark => mark.kind === 'dip')?.note, '◆ Only dip, -0.5');
  assert.deepEqual(plot.xLabels.map(label => label.text), ['6 back', '4 back', '2 back', 'Latest']);
});

test('a move that rounds to zero is flat: no gain mark and no coloured segment', () => {
  const plot = coveragePlot(series(89.2, 89.24, 89.1))!;
  assert.equal(plot.marks.some(mark => mark.kind === 'gain'), false);
  assert.deepEqual(plot.segments.map(segment => segment.health), ['none', 'act']);
});

test('findings per audit scale to the busiest audit, tone by worst severity and leave unreviewed audits empty', () => {
  const at = (hour: number, findings: TrendPoint['findings']) => point(null, { generatedAt: `2026-12-02T${String(hour).padStart(2, '0')}:00:00Z`, findings });
  const plot = findingsPlot([at(17, { high: 0, medium: 2, low: 0 }), at(18, { high: 0, medium: 0, low: 0 }), at(19, null), at(20, { high: 1, medium: 0, low: 0 })])!;
  assert.deepEqual(plot.ticks.map(tick => [tick.y, tick.label]), [[140, '0'], [80, '1'], [20, '2']]);
  assert.deepEqual(plot.bars.map(bar => [bar.tone, bar.total, bar.height]), [['watch', 2, 120], ['good', 0, 3], ['none', null, 0], ['act', 1, 60]]);
  assert.deepEqual(plot.bars.map(bar => bar.label), ['17:00', '18:00', '19:00', '20:00']);
  assert.equal(findingsPlot([at(17, null), at(18, null)]), null);
  assert.equal(findingsPlot([at(17, { high: 0, medium: 1, low: 0 })]), null);
  assert.deepEqual(findingsPlot([at(17, { high: 0, medium: 1, low: 0 }), { ...at(18, { high: 0, medium: 0, low: 1 }), generatedAt: '2026-12-03T18:00:00Z' }])!.bars.map(bar => bar.label), ['2 Dec', '3 Dec']);
});

test('test types are counted by share, largest first', () => {
  assert.deepEqual(typeShares(['unit', 'unit', 'browser', 'unit']), [{ type: 'unit', count: 3, share: 75 }, { type: 'browser', count: 1, share: 25 }]);
  assert.deepEqual(typeShares([]), []);
});

test('a file ranks by peak complexity among measured files and names its peak function', () => {
  const rows = [row('a.ts', { cyclomatic: 81 }), row('b.ts', { cyclomatic: 37 }), row('c.ts'), row('d.ts', { cyclomatic: 4 })];
  assert.deepEqual(complexityRank(rows, rows[1]), { rank: 2, of: 3, next: 4 });
  assert.deepEqual(complexityRank(rows, rows[0]), { rank: 1, of: 3, next: 37 });
  assert.equal(complexityRank(rows, rows[2]), null);
});

test('flog contributions rank from largest to smallest and need a Flog reading', () => {
  const flog = (score: number, assignments: number, branches: number, calls: number) => ({ version: 'flog-ts/1' as const, score, assignments, branches, calls, contributions: [] });
  const fn = (name: string, complexity: number, score?: ReturnType<typeof flog>) => ({ name, line: 1, endLine: 2, complexity, tokens: 1, nloc: 1, parameters: 0, ...score ? { flog: score } : {} });
  const parts = scoreParts([fn('small', 3, flog(2, 1, 1, 1)), fn('big', 9, flog(9, 2, 8, 4.5))])!;
  assert.equal(parts.name, 'big');
  assert.deepEqual(parts.parts.map(part => [part.label, part.value, part.width]), [['Branches', 8, 100], ['Calls', 4.5, 56], ['Assignments', 2, 25]]);
  assert.equal(parts.parts.some(part => 'health' in part), false, 'bar length carries the comparison, so no rank colour');
  assert.equal(scoreParts([fn('plain', 3)]), null);
  assert.equal(scoreParts([fn('ts',3,flog(2,1,1,1)),{...fn('py',3),bflog:{score:100,branches:100,calls:0,assignments:0}}]),null);
});

test('the review queues keep the choices the table had before', () => {
  const hot = row('lib/hot.ts', { highFamilies: ['complexity'], commits: 2, missed: 3 });
  const calm = row('lib/calm.ts', { commits: 0, missed: 0 });
  const patterns = new Set(['lib/calm.ts']);
  assert.deepEqual(queueLabels, { 'unreviewed-hotspots': 'High in a check, unreviewed or stale', 'changed-uncovered': 'Changed with missed lines', recurring: 'Recurring concerns' });
  const queued = (kind: Parameters<typeof inQueue>[0]['kind'], file: FileInsight, reviewState: Parameters<typeof inQueue>[0]['reviewState']) => inQueue({ kind, row: file, reviewState, patternPaths: patterns });
  assert.equal(queued('unreviewed-hotspots', hot, 'unreviewed'), true);
  assert.equal(queued('unreviewed-hotspots', hot, 'stale'), true);
  assert.equal(queued('unreviewed-hotspots', hot, 'reviewed'), false);
  assert.equal(queued('unreviewed-hotspots', calm, 'unreviewed'), false);
  assert.equal(queued('changed-uncovered', hot, 'reviewed'), true);
  assert.equal(queued('changed-uncovered', calm, 'unreviewed'), false);
  assert.equal(queued('recurring', calm, 'reviewed'), true);
  assert.equal(queued('recurring', hot, 'reviewed'), false);
});

test('filterFiles keeps a file only when every clause holds, and each clause alone narrows the list', () => {
  const hot = row('lib/hot.ts', { highFamilies: ['complexity'], shortlisted: true, signals: [signal('cyclomatic', 9, 1, true)] });
  const calm = row('lib/calm.ts', { signals: [signal('cyclomatic', 2, 40, false)] });
  const spec = row('test/hot.test.ts', { role: 'test' });
  const rows = [hot, calm, spec];
  const all: import('../scripts/health-core.mts').FileCriteria = { query: '', state: 'all', queued: null, review: 'all', reviewOf: () => 'unreviewed', scope: 'all', family: 'all' };
  const keep = (over: Partial<typeof all>) => filterFiles(rows, { ...all, ...over }).map(item => item.path);
  assert.deepEqual(keep({}), ['lib/hot.ts', 'lib/calm.ts', 'test/hot.test.ts']);
  assert.deepEqual(keep({ query: 'HOT' }), ['lib/hot.ts', 'test/hot.test.ts'], 'the search is a case-insensitive path match');
  assert.deepEqual(keep({ state: 'good' }), ['lib/calm.ts']);
  assert.deepEqual(keep({ queued: new Set(['lib/calm.ts', 'test/hot.test.ts']) }), ['lib/calm.ts', 'test/hot.test.ts']);
  assert.deepEqual(keep({ queued: new Set() }), [], 'an empty queue keeps nothing, where null means no queue');
  assert.deepEqual(keep({ review: 'reviewed', reviewOf: path => path === 'lib/calm.ts' ? 'reviewed' : 'unreviewed' }), ['lib/calm.ts']);
  assert.deepEqual(keep({ scope: 'test' }), ['test/hot.test.ts']);
  assert.deepEqual(keep({ family: 'complexity' }), ['lib/hot.ts']);
  assert.deepEqual(keep({ query: 'hot', scope: 'source', state: 'act' }), ['lib/hot.ts'], 'clauses combine');
  assert.deepEqual(keep({ query: 'calm', family: 'complexity' }), [], 'one failing clause removes the file');
});

test('isFiltering is true when any clause narrows the list and false for the defaults', () => {
  const all: import('../scripts/health-core.mts').FileCriteria = { query: '', state: 'all', queued: null, review: 'all', reviewOf: () => 'unreviewed', scope: 'all', family: 'all' };
  assert.equal(isFiltering(all), false);
  for (const over of [{ query: 'a' }, { state: 'act' }, { scope: 'source' }, { family: 'change' }, { review: 'reviewed' }, { queued: new Set<string>() }]) assert.equal(isFiltering({ ...all, ...over }), true, JSON.stringify([...Object.keys(over)]));
});

test('nextMiss moves to the first miss after the cursor and wraps at the end', () => {
  assert.equal(nextMiss([40, 7, 22], 0), 7);
  assert.equal(nextMiss([40, 7, 22], 7), 22);
  assert.equal(nextMiss([40, 7, 22], 40), 7, 'past the last miss it wraps to the first');
  assert.equal(nextMiss([], 3), undefined);
});

test('readingExplain gives the rank for a ranked key and says so for one the file never ranked', () => {
  const ranked = row('lib/a.ts', { signals: [signal('missed', 12, 3, true)] });
  assert.match(readingExplain(ranked, 'missed', 'Uncovered lines').body, /Rank 3 of/);
  assert.match(readingExplain(ranked, 'clones', 'Clones').body, /no ranked reading/);
  assert.equal(readingExplain(ranked, 'clones', 'Clones').head, 'Clones');
  assert.match(readingExplain(row('test/a.test.ts', { role: 'test' }), 'clones', 'Clones').body, /Only source files are ranked/);
});

test('severities share one rank and one count', () => {
  assert.ok(severityRank.high > severityRank.medium && severityRank.medium > severityRank.low);
  assert.deepEqual(countBySeverity([{ severity: 'high' }, { severity: 'low' }, { severity: 'low' }]), { high: 1, medium: 0, low: 2 });
  assert.deepEqual(countBySeverity([]), { high: 0, medium: 0, low: 0 });
});

test('the current reading comes from the files, so the trend ends on the audit the page describes', () => {
  const trend = series(80, 50, null);
  const now = withCurrentCoverage(trend, { covered: 60, total: 100 })!;
  assert.deepEqual(now.map(item => item.coverage), [{ covered: 80, total: 100 }, { covered: 50, total: 100 }, { covered: 60, total: 100 }]);
  assert.equal(coverageDirection(now).word, '● Rising');
  assert.equal(coverageHeadline(60, now), 'Coverage rose 10 points since the previous reading');
  assert.equal(coveragePlot(now)!.marks.at(-1)!.value, 60, 'the bold last label is the current value');
  assert.equal(withCurrentCoverage(series(80, 55), { covered: 60, total: 100 })!.at(-1)!.coverage!.covered, 60, 'the files win over a trend that disagrees');
  const none = withCurrentCoverage(series(80, 50, 70), { covered: 0, total: 0 })!;
  assert.equal(none.at(-1)!.coverage, null, 'files with no lines leave the latest audit unmeasured');
  assert.equal(coveragePlot(none)!.xLabels.at(-1)!.latest, false, 'the last labelled point is not styled as Latest when the latest has no reading');
  assert.equal(withCurrentCoverage(undefined, { covered: 60, total: 100 }), undefined);
});

test('the plots hand back the frame they drew in, so no caller repeats its numbers', () => {
  const cover = coveragePlot(series(70, 80))!;
  assert.deepEqual([cover.frame.width, cover.frame.height], [960, 300]);
  assert.deepEqual(cover.grid.map(line => line.y).at(-1), cover.frame.base);
  assert.equal(cover.runs[0].line.split(' ')[0].split(',')[0], String(cover.frame.left));
  const at = (hour: number) => point(null, { generatedAt: `2026-12-02T${hour}:00:00Z`, findings: { high: 0, medium: 1, low: 0 } });
  const found = findingsPlot([at(10), at(11)])!;
  assert.deepEqual([found.frame.width, found.frame.height], [400, 176]);
  assert.equal(found.ticks[0].y, found.frame.base);
});

test('findings per audit are labelled by time wherever two audits share a day', () => {
  const at = (day: string, hour: string) => point(null, { generatedAt: `2026-12-${day}T${hour}:00:00Z`, findings: { high: 0, medium: 1, low: 0 } });
  assert.deepEqual(findingsPlot([at('02', '10'), at('02', '11'), at('04', '10')])!.bars.map(bar => bar.label), ['10:00', '11:00', '4 Dec'], 'the two on one day get times, the lone day keeps its date');
});

test('the findings headline counts what is open and names the severity only when it is plain', () => {
  assert.equal(findingsHeadline({ high: 0, medium: 2, low: 0 }), 'Two findings are open, both medium');
  assert.equal(findingsHeadline({ high: 0, medium: 0, low: 1 }), 'One finding is open, low');
  assert.equal(findingsHeadline({ high: 3, medium: 0, low: 0 }), 'Three findings are open, all high');
  assert.equal(findingsHeadline({ high: 1, medium: 2, low: 0 }), 'Three findings are open, one high');
  assert.equal(findingsHeadline({ high: 0, medium: 2, low: 1 }), 'Three findings are open, two medium');
  assert.equal(findingsHeadline({ high: 0, medium: 0, low: 0 }), 'No findings are open');
});
