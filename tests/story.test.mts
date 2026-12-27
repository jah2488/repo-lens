import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, renameSync, symlinkSync, writeFileSync } from 'node:fs';
import { validateConfig } from '../scripts/audit.mts';
import { readState, writeState } from '../scripts/state.mts';
import { linkSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { checkLedger, observeFixes } from '../scripts/fixes-core.mts';
import { buildTour } from '../scripts/tour-core.mts';
import { loadFixes, loadTour, saveFixes } from '../scripts/story.mts';
import type { Fix, FixCheck, FixLedger, Report, Tour } from '../scripts/model.mts';
import { fix, storyReport as report, storyTour as tour } from './story-fixture.mts';

test('imported and doc-claims checks preserve open, met and unmeasured readings', () => {
  const doc = 'README.md', path = report.files[0].path;
  const orphans = {candidates:[{path,reason:'No inbound import'}],entries:0,unscanned:[report.files[2].path]};
  const docs = {excluded:0,files:[doc,'empty.md'],claims:[{doc,line:1,kind:'path' as const,text:'old.ts',resolves:false}]};
  const state = (check: Parameters<typeof fix>[1], data: typeof report = {...report,orphans,docs}) =>
    observeFixes({version:1,fixes:[fix('F',check)]},data,{ path: 'fixes.json' }).fixes[0].history.at(-1)?.state;
  assert.equal(state({kind:'imported',path}),'open');
  assert.equal(state({kind:'imported',path:report.files[1].path}),'met');
  for (const p of ['absent.ts',orphans.unscanned[0]]) assert.equal(state({kind:'imported',path:p}),'unmeasured');
  assert.equal(state({kind:'imported',path},report),'unmeasured');
  assert.equal(state({kind:'doc-claims',doc}),'open');
  assert.equal(state({kind:'doc-claims',doc,atMost:1}),'met');
  assert.equal(state({kind:'doc-claims',doc:'empty.md'}),'unmeasured');
  assert.equal(state({kind:'doc-claims',doc:'other.md'}),'unmeasured');
  assert.equal(state({kind:'doc-claims',doc},report),'unmeasured');
});

const ledger = (...fixes: Fix[]): FixLedger => ({ version: 1, fixes });

test('state reads, authenticates and records fixes in the selected directory', () => {
  mkdirSync('.agents/screenshots/fixtures', { recursive: true });
  const root = mkdtempSync(resolve('.agents/screenshots/fixtures/state-git-'));
  const git = (...args: string[]) => execFileSync('git', ['-C', root, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', ...args]);
  git('init', '-q');
  for (const state of ['.repo-lens', 'custom']) {
    const config = { root, state }, dir = resolve(root, state), path = resolve(dir, 'fixes.json');
    assert.equal(loadFixes(config, report), null);
    writeState(config, 'fixes.json', { value: { ...ledger(fix('F-1', { kind: 'review' })), owner: 'fixture' }, expected: undefined });
    const first = loadFixes(config, report);
    assert.equal(first?.data.path, state + '/fixes.json');
    assert.equal(first.data.committed, false);
    saveFixes(config, first);
    const saved = JSON.parse(readFileSync(path, 'utf8'));
    assert.deepEqual([saved.owner, saved.fixes[0].history.length], ['fixture', 1]);
    git('add', state); git('commit', '-qm', state);
    assert.equal(loadFixes(config, report)?.data.committed, true);
    if (state === '.repo-lens') assert.equal(loadFixes({ root }, report)?.data.committed, true);
    renameSync(dir, dir + '-previous');
    assert.throws(() => loadFixes(config, report), /fixes.json.*deleted.*restore.*withdraw/i);
    assert.throws(() => saveFixes(config, first), /state changed during collection; run collect again/i);
  }
});

test('state and the fixes alias are mutually exclusive', () => {
  assert.throws(() => validateConfig({ name: 'state', root: '.', scope: 'all', limitations: [], sampleSeed: 'seed', output: '.', commands: [], tests: [], source: [], churnDays: 1, state: 'state', fixes: 'ledger.json' }), /state.*fixes/i);
});

test('state excludes every audited file under its directory without case', () => {
  const config = { root: '.', state: '.repo-lens' };
  for (const path of ['.repo-lens/nested/source.ts', '.REPO-LENS/OTHER.ts']) {
    assert.throws(() => loadFixes(config, { ...report, files: [{ ...report.files[0], path }] }), /inside the audited source/);
  }
});

test('state must resolve inside the audited root', () => {
  for (const state of ['../x', resolve('absolute')]) {
    assert.throws(() => loadFixes({ root: '.', state }, report), /relative path inside the audited root/);
  }
});

test('state cannot follow a directory link outside the audited root', () => {
  mkdirSync('.agents/screenshots/fixtures', { recursive: true });
  const root = mkdtempSync(resolve('.agents/screenshots/fixtures/state-link-'));
  symlinkSync('..', resolve(root, 'state'));
  assert.throws(() => loadFixes({ root, state: 'state' }, report), /relative path inside the audited root/);
});

test('every registered check validates, reads and describes its Fixes page target', async () => {
  const { checkKinds, kindFor } = await import('../scripts/check-kinds.mts');
  const cases: readonly (readonly [FixCheck, string])[] = [
    [{ kind:'mutation',path:'a.ts',atLeast:50 }, 'Mutants killed in a.ts at least 50%'],
    [{ kind:'dependency-imported',name:'pkg' }, 'A source file imports pkg'],
    [{ kind: 'coverage', path: 'a.ts', atLeast: 80 }, 'Line coverage of a.ts at least 80%'],
    [{ kind: 'complexity', path: 'a.ts', function: 'post', atMost: 5 }, 'Cyclomatic complexity of post in a.ts at most 5'],
    [{ kind: 'clones', path: 'a.ts', other: 'b.ts' }, 'At most 0 duplicate matches in a.ts shared with b.ts'],
    [{ kind: 'diagnostics', path: 'a.ts', atMost: 2, rule: 'unused', run: 'lint' }, 'At most 2 unused diagnostics in a.ts from lint'],
    [{ kind: 'read', path: 'a.ts' }, 'A current whole-file read of a.ts'],
    [{ kind: 'imported', path: 'a.ts' }, 'a.ts is scanned and outside the orphan candidate list'],
    [{ kind: 'doc-claims', doc: 'README.md' }, 'At most 0 unresolved claims in README.md'],
    [{ kind: 'command', run: 'unit' }, 'Run unit passes'],
    [{ kind: 'convention', rule: 'http', atMost: 0 }, 'At most 0 deviants from convention http'],
    [{ kind: 'review' }, 'Agent re-review, bound to each snapshot'],
  ];
  const target: Report = { ...report, conventions: { path:'conventions.json', committed:false, rules:[{ id:'http', concern:'HTTP', statement:'Use the client.', example:{path:'app/routes.ts',line:1}, status:'confirmed', confirmedBy:'Engineer', confirmedAt:report.generatedAt, detector:{kind:'judged'} }],
    results:[{id:'http',state:'unmeasured',conforming:null,deviants:null,unscanned:[],note:'Needs re-review on this snapshot.'}] } };
  for (const kind of Object.keys(checkKinds)) {
    const example = cases.find(([check]) => check.kind === kind);
    assert.ok(example, kind);
    const [check, expected] = example, entry = kindFor(check);
    assert.equal(entry.problem(check, target), null);
    assert.equal(entry.read(check, target).state, kind === 'command' ? 'met' : 'unmeasured');
    assert.equal(entry.describe(check), expected);
  }
  assert.equal(Object.keys(checkKinds).length, cases.length);
});
const observe = (check: FixCheck, audit: Report = report, coverageRun = 'unit') => observeFixes(ledger(fix('F', check)), audit, { path: 'fixes.json', coverageRun }).fixes[0].history.at(-1)!;
const states = (audit: Report, ...fixes: Fix[]) => observeFixes(ledger(...fixes), audit, { path: 'fixes.json', coverageRun: 'unit' }).fixes.map(item => item.history.at(-1)?.state);

test('each measured check reads open or met from the audit, with the value it measured', () => {
  assert.deepEqual([observe({ kind: 'coverage', path: 'app/routes.ts', atLeast: 80 }).state, observe({ kind: 'coverage', path: 'app/routes.ts', atLeast: 50 }).state], ['open', 'met']);
  assert.equal(observe({ kind: 'coverage', path: 'app/routes.ts', atLeast: 80 }).value, '50.0% of lines (1/2)');
  assert.deepEqual([observe({ kind: 'complexity', path: 'app/routes.ts', function: 'post', atMost: 5 }).state, observe({ kind: 'complexity', path: 'app/routes.ts', atMost: 7 }).state], ['open', 'met']);
  assert.equal(observe({ kind: 'complexity', path: 'app/routes.ts', atMost: 5 }).value, 'cyclomatic 7');
  assert.deepEqual([observe({ kind: 'command', run: 'unit' }).state, observe({ kind: 'command', run: 'regression' }).state], ['met', 'open']);
  assert.equal(observe({ kind: 'diagnostics', path: 'app/routes.ts' }).state, 'met', 'a completed scan that declared this file reported nothing');
  const flagged = { ...report, staticFindings: [{ tool: 'tsc', runId: 'tsc', rule: 'TS2322', severity: 'error', message: 'm', locations: [{ path: 'app/routes.ts', line: 1 }] }] };
  assert.deepEqual([observe({ kind: 'diagnostics', path: 'app/routes.ts' }, flagged).state, observe({ kind: 'diagnostics', path: 'app/routes.ts', rule: 'TS9999', run: 'tsc' }, flagged).state], ['open', 'met']);
  assert.equal(observe({ kind: 'diagnostics', path: 'app/routes.ts', rule: 'no-unused-vars', run: 'eslint' }, flagged).state, 'unmeasured', 'another tool scanning the file says nothing about a rule its own tool never ran');
  assert.equal(observe({ kind: 'diagnostics', path: 'app/routes.ts', rule: 'TS2322', run: 'tsc' }, flagged).state, 'open');
  const cloned = { ...report, clones: [{ first: { path: 'app/routes.ts', line: 1 }, second: { path: 'lib/queue.ts', line: 1 }, lines: 5, tokens: 50 }] };
  assert.deepEqual([observe({ kind: 'clones', path: 'app/routes.ts', other: 'lib/queue.ts' }, cloned).state, observe({ kind: 'clones', path: 'app/routes.ts', other: 'lib/worker.ts' }, cloned).state], ['open', 'unmeasured']);
});

test('a check the audit could not measure never reads as met', () => {
  assert.equal(observe({ kind: 'coverage', path: 'lib/queue.ts', atLeast: 1 }).state, 'unmeasured', 'no coverage for the file');
  assert.equal(observe({ kind: 'coverage', path: 'app/routes.ts', atLeast: 10 }, report, 'regression').state, 'unmeasured', 'coverage from a failed suite is partial');
  assert.equal(observe({ kind: 'coverage', path: 'gone.ts', atLeast: 10 }).state, 'unmeasured');
  assert.equal(observe({ kind: 'complexity', path: 'lib/queue.ts', atMost: 99 }).state, 'unmeasured');
  assert.match(observe({ kind: 'complexity', path: 'app/routes.ts', function: 'renamed', atMost: 99 }).value, /renamed was not measured/);
  assert.equal(observe({ kind: 'diagnostics', path: 'lib/queue.ts' }).state, 'unmeasured', 'no scan declared this file');
  assert.equal(observe({ kind: 'clones', path: 'app/routes.ts' }).state, 'unmeasured', 'no duplicate scan ran');
  assert.equal(observe({ kind: 'command', run: 'absent' }).state, 'unmeasured');
  assert.equal(observe({ kind: 'command', run: 'unit' }, { ...report, runs: report.runs.map(run => ({ ...run, status: 'blocked' as const })) }).state, 'unmeasured');
});

test('an agent verdict counts only on the snapshot it was written for, and must cite real lines', () => {
  const verdict = { sourceDigest: 'digest', state: 'met' as const, note: 'The effect is named.', evidence: [{ path: 'app/routes.ts', line: 2 }] };
  assert.deepEqual(observe({ kind: 'review', verdict }), { sourceDigest: 'digest', commit: 'abc1234', observedAt: report.generatedAt, state: 'met', value: 'The effect is named.' });
  assert.equal(observe({ kind: 'review', verdict: { ...verdict, sourceDigest: 'older' } }).state, 'unmeasured');
  assert.match(observe({ kind: 'review' }).value, /re-review/);
  assert.throws(() => checkLedger(ledger(fix('F', { kind: 'review', verdict: { ...verdict, evidence: [{ path: 'app/routes.ts', line: 99 }] } })), report), /F cites app\/routes\.ts:99/);
  assert.throws(() => checkLedger(ledger(fix('F', { kind: 'review', verdict: { ...verdict, evidence: [] } })), report), /F.*verdict/);
});

test('history keeps one observation per snapshot and a failing fix that once held reads regressed', () => {
  const held = fix('F', { kind: 'command', run: 'regression' }, { history: [{ sourceDigest: 'older', commit: 'aaa', observedAt: '2026-11-01T00:00:00.000Z', state: 'met', value: 'passed (exit 0)' }] });
  const [again] = observeFixes(ledger(held), report, { path: 'fixes.json' }).fixes;
  assert.deepEqual(again.history.map(item => [item.sourceDigest, item.state]), [['older', 'met'], ['digest', 'regressed']]);
  const later = { ...report, generatedAt: '2026-12-02T00:00:00.000Z' };
  assert.deepEqual(observeFixes(ledger(again), later, { path: 'fixes.json' }).fixes[0], again, 'an unchanged reading keeps its first observation, so a second collect changes nothing');
  const [passing] = observeFixes(ledger(again), { ...later, runs: later.runs.map(run => ({ ...run, status: 'passed' as const, exitCode: 0 })) }, { path: 'fixes.json' }).fixes;
  assert.deepEqual(passing.history.map(item => [item.sourceDigest, item.state, item.observedAt]), [['older', 'met', '2026-11-01T00:00:00.000Z'], ['digest', 'met', '2026-12-02T00:00:00.000Z']], 'a changed reading on one snapshot replaces its observation');
  assert.deepEqual(states(report, fix('new', { kind: 'command', run: 'regression' })), ['open']);
});

test('a withdrawn fix keeps its record and is not observed, and findings with no live fix are listed', () => {
  const tracked = observeFixes(ledger(fix('F-1', { kind: 'command', run: 'unit' }, { findings: ['P1'] }), fix('F-2', { kind: 'command', run: 'unit' }, { findings: ['P2'], withdrawn: 'The queue was deleted.' })), report, { path: 'fixes.json' });
  assert.deepEqual(tracked.fixes.map(item => item.history.length), [1, 0]);
  assert.deepEqual(tracked.untracked, ['P2', 'P3']);
  assert.equal(observeFixes(ledger(), { ...report, review: null }, { path: 'fixes.json' }).untracked, null, 'no review is not zero untracked findings');
});

test('a malformed ledger, a dropped fix and rewritten history are rejected', () => {
  const valid = fix('F-1', { kind: 'coverage', path: 'app/routes.ts', atLeast: 80 });
  const bad = (input: unknown, pattern: RegExp, prior?: FixLedger) => assert.throws(() => checkLedger(input as FixLedger, report, prior), pattern);
  assert.doesNotThrow(() => checkLedger(ledger(valid), report));
  bad({ version: 2, fixes: [] }, /version 1/);
  bad(ledger(valid, valid), /Duplicate fix F-1/);
  bad(ledger({ ...valid, id: 'has space' }), /fix id/i);
  bad(ledger({ ...valid, why: '' }), /F-1 needs a title, a reason/);
  bad(ledger({ ...valid, check: { kind: 'coverage', path: 'app/routes.ts', atLeast: 120 } }), /F-1.*atLeast/);
  bad(ledger({ ...valid, check: { kind: 'complexity', path: 'app/routes.ts', atMost: -1 } }), /F-1.*atMost/);
  bad(ledger({ ...valid, check: { kind: 'vibes' } as unknown as FixCheck }), /F-1 has an unknown check kind: vibes/);
  bad(ledger({ ...valid, withdrawn: '' }), /withdrawn without a reason/);
  bad(ledger({ ...valid, check: { kind: 'toString' } as unknown as FixCheck }), /unknown check kind: toString/);
  bad(ledger({ ...valid, check: { kind: ['review'], verdict: { sourceDigest: 'digest', state: 'met', note: 'n' } } as unknown as FixCheck }), /unknown check kind/);
  bad(ledger({ ...valid, check: { kind: 'review', verdict: { sourceDigest: 'digest', state: 'met', note: 'n', evidence: [null] } } as unknown as FixCheck }), /F-1 cites/);
  for (const id of [7, ['F-1'], '__proto__']) bad(ledger({ ...valid, id: id as unknown as string }), /Invalid fix id/);
  bad(ledger({ ...valid, check: { kind: 'coverage', path: 'app/routes.ts', atLeast: 0 } }), /F-1.*atLeast/);
  bad(ledger({ ...valid, check: { kind: 'diagnostics', path: 'app/routes.ts', rule: 'TS2322' } }), /F-1 names a rule without the run that produces it/);
  const prior = ledger({ ...valid, history: [{ sourceDigest: 'older', commit: 'aaa', observedAt: 'then', state: 'regressed', value: '10.0% of lines (1/10)' }] }, fix('F-2', { kind: 'command', run: 'unit' }));
  bad(ledger(prior.fixes[0]), /F-2 was removed from the ledger/, prior);
  bad(ledger(valid, prior.fixes[1]), /F-1 lost a recorded observation/, prior);
  bad(ledger({ ...prior.fixes[0], history: [{ ...prior.fixes[0].history[0], state: 'met' }] }, prior.fixes[1]), /F-1 lost a recorded observation/, prior);
  assert.doesNotThrow(() => checkLedger(ledger(prior.fixes[0], { ...prior.fixes[1], withdrawn: 'Superseded by F-1.' }), report, prior));
  const seen = prior.fixes[0].history[0];
  assert.doesNotThrow(() => checkLedger(ledger({ ...prior.fixes[0], history: [{ value: seen.value, state: seen.state, observedAt: seen.observedAt, commit: seen.commit, sourceDigest: seen.sourceDigest }] }, prior.fixes[1]), report, prior), 'key order is not a change');
  bad(ledger({ ...prior.fixes[0], check: { kind: 'coverage', path: 'app/routes.ts', atLeast: 10 } }, prior.fixes[1]), /F-1 changed its acceptance check/, prior);
  assert.doesNotThrow(() => checkLedger(ledger(...prior.fixes, { ...valid, id: 'F-9', history: [seen] }), report, prior));
  bad(ledger({ ...valid, history: [{ ...seen, state: '<img src=x onerror=1>' as 'met' }] }), /F-1 has a malformed observation/);
  bad(ledger({ ...valid, history: [null as unknown as typeof seen] }), /F-1 has a malformed observation/);
  bad(ledger({ ...valid, history: [{ ...seen, commit: undefined as unknown as string }] }), /F-1 has a malformed observation/);
  bad(ledger({ ...valid, history: [seen, { ...seen, state: 'met' }] }), /F-1 records snapshot older twice/);
  const judged = (note: string) => fix('F-3', { kind: 'review', verdict: { sourceDigest: 'digest', state: 'open', note, evidence: [{ path: 'app/routes.ts', line: 1 }] } });
  assert.doesNotThrow(() => checkLedger(ledger(judged('Second reading.')), report, ledger(judged('First reading.'))), 'a new verdict is not a changed check');
});

test('a tour resolves every anchor and lists the findings it leaves out', () => {
  const audited = { ...report, fixes: observeFixes(ledger(fix('F-1', { kind: 'coverage', path: 'app/routes.ts', atLeast: 80 }, { findings: ['P2'] })), report, { path: 'fixes.json' }) };
  const built = buildTour(tour, audited);
  assert.equal(built.tour.chapters.flatMap(chapter => chapter.steps).length, 4);
  assert.deepEqual(built.omitted, ['P3'], 'P1 has its own stop and P2 is reached through its fix');
  const withdrawn = { ...audited, fixes: { ...audited.fixes, fixes: audited.fixes.fixes.map(item => ({ ...item, withdrawn: 'Dropped.' })) } };
  assert.deepEqual(buildTour(tour, withdrawn).omitted, ['P2', 'P3'], 'a withdrawn fix answers nothing');
  const unreviewed = { ...tour, chapters: [tour.chapters[0]] };
  assert.equal(buildTour(unreviewed, { ...audited, review: null }).omitted, null);
});

test('a tour for another snapshot or with a dangling anchor is rejected', () => {
  const audited = { ...report, fixes: observeFixes(ledger(fix('F-1', { kind: 'command', run: 'unit' })), report, { path: 'fixes.json' }) };
  const withAnchor = (anchor: unknown): Tour => ({ ...tour, chapters: [{ id: 'c', title: 'C', steps: [{ id: 's', title: 'S', body: 'B', anchor: anchor as Tour['chapters'][number]['steps'][number]['anchor'] }] }] });
  const bad = (input: Tour, pattern: RegExp, audit: Report = audited) => assert.throws(() => buildTour(input, audit), pattern);
  bad({ ...tour, sourceDigest: 'older' }, /Agent tour belongs to a different source snapshot/);
  bad(withAnchor({ kind: 'finding', id: 'P9' }), /Step s cites unknown finding P9/);
  bad(withAnchor({ kind: 'finding', id: 'P1' }), /Step s cites finding P1 but this snapshot has no review/, { ...audited, review: null });
  bad(withAnchor({ kind: 'fix', id: 'F-9' }), /Step s cites unknown fix F-9/);
  bad(withAnchor({ kind: 'source', path: 'app/routes.ts', line: 40 }), /Step s cites app\/routes\.ts:40/);
  bad(withAnchor({ kind: 'source', path: 'nope.ts', line: 1 }), /Step s cites nope\.ts:1/);
  bad(withAnchor({ kind: 'source', path: 'app/routes.ts', line: 1, endLine: null }), /Step s cites app\/routes\.ts:1/);
  bad({ ...tour, chapters: [{ id: 'c', title: 'C', steps: [{ ...tour.chapters[0].steps[0], id: 5 as unknown as string }] }] }, /Invalid tour step: 5/);
  bad(withAnchor({ kind: 'map', node: 'nowhere' }), /Step s cites unknown map node nowhere/);
  bad(withAnchor({ kind: 'map', flow: 'intake', step: 'nope' }), /Step s cites unknown map step nope/);
  bad(withAnchor({ kind: 'map', step: 'enqueue' }), /Step s names a map step without its flow/);
  bad(withAnchor({ kind: 'map', node: 'routes', edge: 'routes-queue' }), /Step s names more than one map element/);
  bad(withAnchor({ kind: 'map', node: 'routes' }), /Step s cites the map but none was authored/, { ...audited, map: null });
  bad(withAnchor({ kind: 'poem' }), /Step s has an unknown anchor kind: poem/);
  bad({ ...tour, chapters: [...tour.chapters, { id: 'again', title: 'Again', steps: [tour.chapters[0].steps[0]] }] }, /Duplicate tour step the-route/);
  bad({ ...tour, briefing: { ...tour.briefing, points: [] } }, /briefing needs a summary and one to five points/);
  bad({ ...tour, chapters: [{ id: 'empty', title: 'Empty', steps: [] }] }, /Chapter empty has no steps/);
});

test('the ledger is read from the repository, checked against HEAD, observed and written back', () => {
  mkdirSync('.agents/screenshots/fixtures', { recursive: true });
  const root = mkdtempSync(resolve('.agents/screenshots/fixtures/story-git-'));
  const git = (...args: string[]) => execFileSync('git', ['-C', root, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', ...args], { encoding: 'utf8' });
  const save = (value: unknown) => writeFileSync(resolve(root, 'fixes.json'), JSON.stringify(value));
  const config = { root, fixes: 'fixes.json', tour: 'tour.json', coverage: { format: 'lcov' as const, path: 'lcov.info', run: 'unit' } };
  const audit = { ...report, root };
  assert.equal(loadFixes(config, audit), null, 'no ledger file yet');
  git('init', '-q', '-b', 'main');
  save(ledger(fix('F-1', { kind: 'coverage', path: 'app/routes.ts', atLeast: 80 }, { findings: ['P1'] }), fix('F-2', { kind: 'command', run: 'unit' })));
  const loaded = loadFixes(config, audit)!;
  const first = loaded.data;
  assert.deepEqual((JSON.parse(readFileSync(resolve(root, 'fixes.json'), 'utf8')) as FixLedger).fixes.map(item => item.history.length), [0, 0], 'reading and observing writes nothing');
  saveFixes(config, loaded);
  const written = readFileSync(resolve(root, 'fixes.json'), 'utf8');
  saveFixes(config, loadFixes(config, { ...audit, generatedAt: '2026-12-09T00:00:00.000Z' }));
  assert.equal(readFileSync(resolve(root, 'fixes.json'), 'utf8'), written, 'a second collect on the same snapshot leaves the ledger byte-identical');
  assert.deepEqual([first.path, first.fixes.map(item => item.history.at(-1)!.state)], ['fixes.json', ['open', 'met']]);
  assert.deepEqual((JSON.parse(readFileSync(resolve(root, 'fixes.json'), 'utf8')) as FixLedger).fixes.map(item => item.history.length), [1, 1], 'the observation is recorded in the ledger file');
  git('add', '-A'); git('commit', '-q', '-m', 'ledger');
  save(ledger(first.fixes[0]));
  assert.throws(() => loadFixes(config, audit), /F-2 was removed from the ledger/);
  save(ledger(...first.fixes));
  assert.throws(() => loadFixes(config, { ...audit, files: [...audit.files, { ...audit.files[0], path: 'fixes.json' }] }), /inside the audited source/);

  writeFileSync(resolve(root, 'outside.json'), '{}');
  assert.throws(() => loadFixes({ ...config, fixes: '../outside.json' }, audit), /relative path inside the audited root/);
  assert.throws(() => loadFixes({ ...config, fixes: resolve(root, 'fixes.json') }, audit), /relative path inside the audited root/);
  assert.throws(() => loadFixes(config, { ...audit, files: [...audit.files, { ...audit.files[0], path: 'FIXES.json' }] }), /inside the audited source/, 'a case-insensitive file system would rewrite that audited file');
  writeFileSync(resolve(root, 'fixes.json'), '{ broken'); git('add', '-A'); git('commit', '-q', '-m', 'broken');
  save(ledger(...first.fixes));
  assert.throws(() => loadFixes(config, audit), /committed fix ledger.*not valid JSON/i, 'an unreadable earlier copy is not the same as none');
  git('rm', '-q', '--cached', 'fixes.json'); git('commit', '-q', '-m', 'untrack');

  assert.equal(loadTour(config, audit), null);
  writeFileSync(resolve(root, 'tour.json'), JSON.stringify(tour));
  assert.equal(loadTour(config, { ...audit, fixes: first })!.tour.title, 'Job intake in four stops');
  assert.equal(loadTour({ root }, audit), null);
});

for (const entry of [false, { path: 'app/routes.ts', line: 1, endLine: 1.5 }, { path: 'app/routes.ts', line: 1, endLine: null }]) test('rejects invalid current citation ' + JSON.stringify(entry), () => {
  const verdict = { sourceDigest: report.sourceDigest, state: 'met', note: 'Checked', evidence: [entry] };
  assert.throws(() => observe({ kind: 'review', verdict } as unknown as FixCheck), /Fix F cites/);
});

test('a stale state save preserves the intervening write', t => {
  const config = { root: mkdtempSync(resolve(tmpdir(), 'state-race-')) };
  t.after(() => rmSync(config.root, { force: true, recursive: true }));
  const state = readState(config, report, 'audits.json');
  writeState(config, 'audits.json', { value: { audits: ['B'] }, expected: state.raw });
  assert.throws(() => writeState(config, 'audits.json', { value: { audits: ['C'] }, expected: state.raw }), /state changed during collection; run collect again/i);
  assert.deepEqual(readState(config, report, 'audits.json').working, { audits: ['B'] });
});

test('state refuses a hard link to an audited file', t => {
  const root = mkdtempSync(resolve(tmpdir(), 'state-hardlink-'));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  writeFileSync(resolve(root, 'source'), JSON.stringify(ledger()));
  linkSync(resolve(root, 'source'), resolve(root, 'alias'));
  assert.throws(() => loadFixes({ root, fixes: 'alias' }, report), /inside the audited root/);
});

test('observations absent from HEAD are marked individually for each fix', () => {
  const f = fix('F1', { kind: 'review' });
  const older = { sourceDigest: 'old', commit: 'a', observedAt: 'then', state: 'unmeasured' as const, value: 'Needs review' };
  const accepted = { ...older, sourceDigest: 'committed' };
  const prior = ledger({ ...f, history: [accepted] });
  const working = ledger({ ...f, history: [older, accepted] }, { ...f, id: 'F2', history: [older] });
  const observed = observeFixes(working, report, { path: 'fixes.json', prior });
  assert.deepEqual(observed.fixes.map(fix => fix.sinceCommit), [['old', report.sourceDigest], ['old', report.sourceDigest]]);
});

test('failure reading an existing committed state file identifies the file',t => {
  const root = mkdtempSync(resolve(tmpdir(),'lens-committed-'));
  t.after(() => rmSync(root,{recursive:true,force:true}));
  const read = (_cwd:unknown,cmd:string) => {
    if (cmd === 'cat-file') return '';
    throw Error('fixture read failure');
  };
  assert.throws(() => readState({root},report,'reads.json',read),/reads\.json.*fixture read failure/);
});
