import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { collectAudit, inventory, snapshot, writeJson } from '../scripts/collect.mts';
import * as audits from '../scripts/audits.mts';
import { runAudit } from '../scripts/audit.mts';
import type { AuditConfig, AuditLog } from '../scripts/model.mts';
import { buildFileIndex } from '../scripts/insights.mts';
import { singleFunctionAnalyzer } from './history-fixture.mts';
import { fix, storyReport, storyReview } from './story-fixture.mts';

const authored = { id: 'P1', title: 'Queue grows', severity: 'high', confidence: 'verified', principle: 'Effects', observation: 'Queue grows.', consequence: 'Memory grows.', recommendation: 'Bound it.', counterevidence: 'Small inputs.', verification: 'Read source.', evidence: [{ path: 'a.ts', line: 1 }] };
function fixture(t: TestContext, asOf?: string, scope: Pick<AuditConfig, 'support' | 'exclude' | 'docs'> = {}) {
  const root = mkdtempSync(resolve(tmpdir(), 'repo-lens-audits-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args: string[]) => execFileSync('git', ['-C', root, '-c', 'user.name=Test', '-c', 'user.email=test@example.test', ...args]);
  git('init', '-q');
  const dir = resolve(root, '.repo-lens'), log = resolve(dir, 'audits.json'), fixes = resolve(dir, 'fixes.json');
  const bflog = singleFunctionAnalyzer(root,'a.ts');
  const audit = async (revision: string, name: string, findings: readonly object[] | null, resolved?: readonly object[], compareTo?: string) => {
    const config: AuditConfig = { root, bflog, name: 'Audit', output: resolve(root, revision), source: ['a.ts'], tests: [], commands: [], sampleSeed: 'test', churnDays: 7, scope: 'fixture', limitations: [], review: 'review.json', asOf, compareTo, ...scope };
    writeFileSync(resolve(root, 'a.ts'), `export function ${name}() { return '${revision}' }\n`);
    const review = resolve(root, 'review.json');
    if (findings) writeJson(review, { ...storyReview, sourceDigest: snapshot(config, inventory(config)).sourceDigest, principles: findings, resolved });
    else rmSync(review, { force: true });
    writeJson(resolve(root, 'config.json'), config);
    if (existsSync(config.output)) {
      execFileSync(process.execPath, ['scripts/audit.mts', 'collect', resolve(root, 'config.json')], { stdio: 'pipe' });
      return;
    }
    return runAudit(config);
  };
  return { audit, git, dir, log, fixes, records: () => (JSON.parse(readFileSync(log, 'utf8')) as AuditLog).audits };
}

test('audit history rejects impossible killed counts and malformed dependency snapshots',async t => {
  const f = fixture(t);
  await f.audit('first','one',null);
  const records = f.records(), first = records[0], config = JSON.parse(readFileSync(resolve(f.dir,'../first/config.json'),'utf8'));
  for (const change of [{files:first.files?.map(row => ({...row,mutation:{killed:5,total:1}}))},{dependencies:[{name:'x',ecosystem:'npm',version:7}]}]) {
    writeJson(f.log,{version:1,audits:[{...first,...change}]});
    assert.throws(() => audits.loadAudits(config,inventory(config),'next'),/Invalid (mutation|dependency)/);
  }
});

test('collection measures upkeep against tracked paths outside inventory and persists the counts', async t => {
  const f = fixture(t,undefined,{docs:['guides/**','README.md']}), root = resolve(f.dir,'..');
  mkdirSync(resolve(root,'guides'));
  writeFileSync(resolve(root,'guides','notes.md'),'text');
  writeFileSync(resolve(root,'guide.txt'),'tracked');
  writeFileSync(resolve(root,'local.txt'),'untracked');
  writeFileSync(resolve(root,'README.md'),'`guide.txt` `local.txt` `npm run build` `make check`');
  writeJson(resolve(root,'package.json'),{ scripts:{build:'node other.js'} });
  writeFileSync(resolve(root,'Makefile'),'build check: other\n\t@echo ok\n');
  f.git('add','guide.txt');
  const report = (await f.audit('one','read',null))!;
  assert.deepEqual(report.orphans?.candidates.map(c => c.path),['a.ts']);
  assert.deepEqual(report.docs?.files,['README.md','guides/notes.md']);
  assert.deepEqual(report.docs?.claims.map(c => c.resolves),[true,false,true,true]);
  const [record] = f.records();
  assert.deepEqual(record.upkeep,{orphans:1,unresolvedDocClaims:1});
  assert.deepEqual(record.orphanPaths,['a.ts']);
  writeFileSync(resolve(root,'package.json'),'{');
  const next = (await f.audit('two','read',null))!;
  assert.match(next.limitations.join(' '),/package\.json/i);
  assert.equal(next.docs?.claims.some(c => c.kind === 'npm-script'),false);
});

test('an empty failed unused-export artifact leaves the measurement unmeasured', async t => {
  const f = fixture(t), root = resolve(f.dir,'..');
  writeFileSync(resolve(root,'code.js'),'export default 1');
  const config: AuditConfig = {root,output:resolve(root,'out'),source:['code.js'],tests:[],sampleSeed:'s',churnDays:1,scope:'fixture',limitations:[],name:'test',
    commands:[{id:'exports',argv:[process.execPath,'-e','console.log(JSON.stringify({findings:[]}));process.exit(1)'],note:'Incomplete export scan.'}],
    staticAnalysis:[{run:'exports',format:'unused-exports'}]};
  const report = await runAudit(config);
  const tool = report.tools.find(t => t.format === 'unused-exports')!;
  assert.equal(tool.status,'failed');
  assert.doesNotMatch(tool.detail,/0 diagnostics/);
});

test('missing manifest and unscanned source leave explicit limits and null audit readings', async t => {
  const f = fixture(t), root = resolve(f.dir,'..');
  writeFileSync(resolve(root,'bad.py'),'value = 1');
  const config: AuditConfig = {root,output:resolve(root,'out'),source:['*.py'],tests:[],commands:[],sampleSeed:'s',churnDays:1,scope:'test',limitations:[],name:'test'};
  const report = await runAudit(config);
  assert.equal(report.orphans,null);
  assert.match(report.limitations.join(' '),/package\.json/i);
  assert.match(report.limitations.join(' '),/no source files.*scanned/i);
  assert.deepEqual(f.records()[0].upkeep,{orphans:null,unresolvedDocClaims:null});
  assert.equal(f.records()[0].orphanPaths,undefined);
});

test('audits append per snapshot and recollection replaces its record', async t => {
  const f = fixture(t);
  await f.audit('one', 'read', [authored]);
  assert.equal(f.records()[0].findings![0].state, 'source-supported');
  await f.audit('two', 'write', [authored]);
  const [first, second] = f.records();
  assert.notEqual(first.findings![0].fingerprint, second.findings![0].fingerprint);
  await f.audit('two', 'write', [{ ...authored, continues: first.findings![0].fingerprint }]);
  assert.deepEqual(f.records().map(r => r.findings![0].fingerprint), Array(2).fill(first.findings![0].fingerprint));
  await f.audit('three', 'write', null);
  assert.equal(f.records()[2].findings, null);
  await f.audit('four', 'write', [authored]);
  assert.equal(f.records()[3].findings![0].fingerprint, first.findings![0].fingerprint);
});

for (const [reason, findings, message] of [
  ['continues without a previous review', [{ ...authored, continues: 'fp_123456789abc' }], /P1.*continues/],
  ['colliding findings', [authored, { ...authored, id: 'P2' }], /P1.*P2.*same functions.*same principle.*merge/i],
  ['authored fingerprint', [{ ...authored, fingerprint: 'fp_123456789abc' }], /P1.*fingerprint/],
  ['authored computed', [{ ...authored, computed: 'fp_123456789abc' }], /P1.*computed/],
  ['a non-string principle', [{ ...authored, principle: 7 }], /P1.*principle|principle.*P1/i],
  ['reserved id', [{ ...authored, id: 'fp_x' }], /fp_x/],
] as const) test(`collect rejects ${reason}`, async t => {
  await assert.rejects(fixture(t).audit('one', 'read', findings), message);
});

test('an unknown continuation is refused even when the computed hash matches', async t => {
  const f = fixture(t);
  await f.audit('one', 'read', [authored]);
  await assert.rejects(f.audit('two', 'read', [{ ...authored, continues: 'fp_123456789abc' }]), /P1.*continues/);
});

test('ledger links survive review renumbering', async t => {
  const f = fixture(t);
  mkdirSync(f.dir);
  writeJson(f.fixes, { version: 1, fixes: [fix('F1', { kind: 'review' }, { findings: ['P1'] })] });
  await f.audit('one', 'read', [authored]);
  const link = JSON.parse(readFileSync(f.fixes, 'utf8')).fixes[0].findings[0];
  assert.match(link, /^fp_[0-9a-f]{12}$/);
  const second = await f.audit('two', 'read', [{ ...authored, id: 'P7' }]);
  assert.deepEqual(second?.fixes?.untracked, []);
  assert.equal(second?.review?.principles[0].fingerprint, link);
});

test('a ledger link must be a current id or a fingerprint', async t => {
  const f = fixture(t);
  mkdirSync(f.dir);
  writeJson(f.fixes, { version: 1, fixes: [fix('F1', { kind: 'review' }, { findings: ['P9'] })] });
  await assert.rejects(f.audit('one', 'read', [authored]), /F1.*P9/);
});

test('an unchanged recollection of a committed audit permits the next snapshot', async t => {
  const f = fixture(t);
  await f.audit('one', 'read', []);
  await f.audit('two', 'write', []);
  f.git('add', '.repo-lens/audits.json'); f.git('commit', '-qm', 'audit');
  await f.audit('one', 'read', []);
  await f.audit('three', 'check', []);
  assert.equal(f.records().length, 3);
});

test('committed audit records survive later snapshots', async t => {
  const f = fixture(t);
  await f.audit('one', 'read', []);
  const [first] = f.records();
  const older = Array.from({ length: 29 }, (_, i) => ({ ...first, sourceDigest: 'older-' + i }));
  writeJson(f.log, { version: 1, audits: [...older, first] });
  f.git('add', '.repo-lens/audits.json'); f.git('commit', '-qm', 'audit');
  await f.audit('two', 'write', []);
  assert.deepEqual(f.records().slice(0, -1), [...older.slice(1), first]);
  await f.audit('three', 'write', []);
  assert.deepEqual(f.records().slice(0, -2), [...older.slice(2), first]);
  rmSync(f.log);
  await assert.rejects(f.audit('four', 'write', []), /audits.json.*deleted.*restore/i);
});

test('first audit refuses to create a file in the configured source scope', async t => {
  const f = fixture(t, undefined, { support: ['.repo-lens/*.json'] });
  await assert.rejects(f.audit('one', 'read', []), /audits.json.*inside the audited source/);
  assert.equal(existsSync(f.log), false);
});

test('a history backfill ignores all state', async t => {
  const f = fixture(t, '2025-01-01');
  mkdirSync(f.dir);
  writeFileSync(f.log, 'unreadable');
  assert.equal((await f.audit('one', 'read', [authored]))?.changes, undefined);
  assert.equal(readFileSync(f.log, 'utf8'), 'unreadable');
  await assert.rejects(f.audit('two', 'read', [{ ...authored, continues: 'fp_123456789abc' }]), /P1.*continues/);
});

test('attaching a review preserves the committed order on the next collect', async t => {
  const f = fixture(t);
  await f.audit('one', 'read', null);
  await f.audit('two', 'write', []);
  f.git('add', '.repo-lens'); f.git('commit', '-qm', 'audit');
  await f.audit('one', 'read', [authored]);
  await f.audit('three', 'write', []);
  assert.equal(f.records()[0].findings?.[0].principle, 'Effects');
});

test('recollecting an evicted committed digest permits the next audit', async t => {
  const f = fixture(t);
  await f.audit('one', 'read', []);
  const [first] = f.records();
  writeJson(f.log, { version: 1, audits: [first, ...Array.from({ length: 29 }, (_, i) => ({ ...first, sourceDigest: String(i) }))] });
  f.git('add', '.repo-lens'); f.git('commit', '-qm', 'audit');
  await f.audit('two', 'write', []);
  await f.audit('one', 'read', []);
  await f.audit('three', 'write', []);
  assert.equal(f.records().length, 30);
});

test('a continuation requires the previous principle', async t => {
  const f = fixture(t);
  await f.audit('one', 'read', [authored]);
  const [record] = f.records(), [previous] = record.findings!;
  const moved = { ...authored, principle: 'Clarity', continues: previous.fingerprint };
  await assert.rejects(f.audit('two', 'write', [moved]), /Effects.*Clarity|Clarity.*Effects/);
  const { principle, ...legacy } = previous;
  writeJson(f.log, { version: 1, audits: [{ ...record, findings: [legacy] }] });
  await assert.rejects(f.audit('three', 'write', [moved]), /previous record predates principle tracking/i);
});

test('computed and explicit identities cannot name different prior findings', async t => {
  const f = fixture(t);
  await f.audit('one', 'read', [authored, { ...authored, id: 'P2', principle: 'Clarity' }]);
  const [a, b] = f.records()[0].findings!;
  await assert.rejects(f.audit('two', 'read', [{ ...authored, continues: b.fingerprint }]), error => String(error).includes(a.fingerprint) && String(error).includes(b.fingerprint));
});

test('committed comparison permits only an intact ordered suffix followed by new records', () => {
  const record = (sourceDigest: string) => ({ sourceDigest, commit: 'a', generatedAt: 'now', findings: null });
  const [a,b,c,x] = ['a','b','c','x'].map(record);
  const before = [a,b,c];
  const intact = (after: AuditLog['audits'], current = 'next') => audits.intactAudits(before, after, current);
  assert.equal(intact([{...a,upkeep:{orphans:1,unresolvedDocClaims:0}},b,c]),false,'edited prior measurements accepted');
  assert.ok(intact([{ ...a, findings: [] },b,c,x]));
  assert.ok(intact([{ ...a, commit: 'changed', generatedAt: 'later' },b,c]));
  assert.equal(intact([a,x,b,c]), false);
  assert.equal(intact([b,c]), false);
  assert.equal(intact([b,a,c]), false);
  const added = Array.from({length: 28}, (_, i) => record(String(i)));
  assert.ok(intact([b,c,...added]));
  assert.equal(intact([a,c,...added]), false);
  const finding = { ...storyReview.principles[0], state: 'source-supported' as const };
  const reviewed = { ...a, findings: [finding] };
  assert.equal(audits.intactAudits([reviewed], [{ ...a, findings: [{ ...finding, title: 'changed' }] }], 'next'), false);
  assert.equal(audits.intactAudits([reviewed], [a], 'next'), false);
  assert.ok(audits.intactAudits([{ ...a, findings: [] }], [a], 'a'));
});

test('a conflicting audit write leaves the ledger behind until a retry', async t => {
  const f = fixture(t);
  await f.audit('one', 'read', []);
  writeJson(f.fixes, { version: 1, fixes: [fix('F', { kind: 'review' })] });
  const config = JSON.parse(readFileSync(resolve(f.dir, '../config.json'), 'utf8'));
  const pending = collectAudit(config);
  const before = readFileSync(f.fixes, 'utf8');
  writeFileSync(f.log, readFileSync(f.log, 'utf8') + '\n');
  assert.throws(() => audits.saveAuditState(config, pending.report, { audits: pending.audits, fixes: pending.fixes }), /state changed during collection/);
  assert.equal(readFileSync(f.fixes, 'utf8'), before);
});

test('replaying a committed legacy review permits collection of the next snapshot', async t => {
  const f = fixture(t);
  await f.audit('one', 'read', [authored]);
  const [record] = f.records();
  const { principle, ...legacy } = record.findings![0];
  writeJson(f.log, { version: 1, audits: [{ ...record, findings: [legacy] }] });
  f.git('add', '.repo-lens'); f.git('commit', '-qm', 'legacy');
  await f.audit('one', 'read', [authored]);
  await f.audit('two', 'write', [authored]);
  assert.equal(f.records()[1].findings![0].principle, 'Effects');
});

test('a conflicting ledger save keeps the audit and a retry repairs the ledger', async t => {
  const f = fixture(t);
  await f.audit('one', 'read', []);
  writeJson(f.fixes, { version: 1, fixes: [fix('F', { kind: 'review' })] });
  const config = JSON.parse(readFileSync(resolve(f.dir, '../config.json'), 'utf8'));
  // Start from a first collection with an authored ledger and no audit log.
  rmSync(f.log);
  const pending = collectAudit(config);
  writeFileSync(f.fixes, readFileSync(f.fixes, 'utf8') + '\n');
  assert.throws(() => audits.saveAuditState(config, pending.report, { audits: pending.audits, fixes: pending.fixes }), /state changed during collection/);
  assert.equal(f.records()[0].sourceDigest, pending.report.sourceDigest);
  assert.deepEqual(JSON.parse(readFileSync(f.fixes, 'utf8')).fixes[0].history, []);
  await f.audit('one', 'read', []);
  assert.equal(JSON.parse(readFileSync(f.fixes, 'utf8')).fixes[0].history[0].sourceDigest, pending.report.sourceDigest);
});

test('Changes uses the latest different digest or a named commit', async t => {
  const f = fixture(t);
  f.git('commit','--allow-empty','-qm','first');
  const first = await f.audit('one','read',[authored]);
  assert.equal(first?.changes, null);
  f.git('commit','--allow-empty','-qm','second');
  const second = await f.audit('two','read',[]);
  assert.equal(second?.changes?.previous.commit, first!.commit);
  const third = await f.audit('three','read',[], undefined, first!.commit.slice(0,9));
  assert.equal(third?.changes?.previous.sourceDigest, first!.sourceDigest);
  assert.equal(third?.changes?.findings?.unreported[0].id, 'P1');
  await assert.rejects(f.audit('four','read',[], undefined, 'deadbeef'), /compareTo/);
});

test('legacy audit compares findings while the other sections stay unavailable', async t => {
  const f = fixture(t);
  await f.audit('one','read',[authored]);
  const { files, map, fixes, ...legacy } = f.records()[0];
  assert.deepEqual(files?.map(f => [f.path,f.complexity,f.lines]), [['a.ts',1,null]]);
  assert.equal(map,null); assert.equal(fixes,null);
  writeJson(f.log,{ version: 1, audits: [legacy] });
  const resolution = { fingerprint: legacy.findings![0].fingerprint, note: 'Guard added', evidence: [{ path: 'a.ts', line: 1 }] };
  const changes = (await f.audit('two','read',[],[resolution]))!.changes!;
  assert.deepEqual(changes.findings!.resolved[0].evidence, resolution.evidence);
  assert.deepEqual([changes.files,changes.map,changes.fixes],[null,null,null]);
});

for (const reason of ['no previous record','unknown fingerprint','still reported','missing note','empty evidence','fractional start','fractional end','missing path','outside source']) test('resolution rejected for ' + reason, async t => {
  const f = fixture(t);
  if (reason !== 'no previous record') await f.audit('one','read',[authored]);
  const fingerprint = reason === 'unknown fingerprint' || reason === 'no previous record' ? 'fp_123456789abc' : f.records()[0].findings![0].fingerprint;
  const evidence = reason === 'empty evidence' ? [] : [{ path: reason === 'missing path' ? 'missing' : 'a.ts', line: reason === 'fractional start' ? 1.5 : 1, endLine: reason === 'fractional end' ? 1.5 : reason === 'outside source' ? 999 : 1 }];
  await assert.rejects(f.audit('two','read',reason === 'still reported' ? [authored] : [],[{ fingerprint, note: reason === 'missing note' ? ' ' : 'Guard added', evidence }]), /resolution|resolved/i);
});

test('audit snapshots retain current source measurements, map members and fix readings', () => {
  const { doc } = storyReport.map!;
  const removed = { ...doc.nodes[0], id: 'formerly', delta: 'removed' as const };
  const report = { ...storyReport, files: [...storyReport.files, { ...storyReport.files[0], role: 'support' as const, path: 'support.ts' }],
    map: { ...storyReport.map!, doc: { ...doc, nodes: [...doc.nodes,removed] } },
    fixes: { path: 'fixes.json', committed: false, untracked: [], fixes: [
      { ...fix('retired',{ kind: 'review' },{ withdrawn: 'No longer needed' }), sinceCommit: [] },
      { ...fix('live',{ kind: 'review' },{ history: [{ sourceDigest: storyReport.sourceDigest, commit: 'c', observedAt: 'today', state: 'met', value: 'verified' }] }), sinceCommit: [] },
    ] } };
  const index = buildFileIndex(report);
  const snapshot = audits.auditRecord(report,index,{coverageRun:'unit'});
  assert.deepEqual(snapshot.files?.find(f => f.path === 'app/routes.ts'), { path: 'app/routes.ts', sha256: 'app/routes.ts', mutation:null, lines: { covered: 1, total: 2 }, complexity: 7, shortlisted: true });
  assert.ok(!snapshot.files?.some(f => f.path === 'support.ts'));
  assert.deepEqual(snapshot.map, { nodes: ['routes','queue','worker','mailer'], edges: ['routes-queue','worker-mailer'], tables: ['jobs'] });
  assert.deepEqual(snapshot.fixes, [{ id: 'retired', state: 'withdrawn' },{ id: 'live', state: 'met' }]);
  assert.equal(audits.auditRecord(report,index,{coverageRun:'regression'}).files?.[0].lines,null);
});

test('collection rejects invalid recorded upkeep counts and candidate paths', async t => {
  const f = fixture(t);
  await f.audit('one','read',null);
  const [record] = f.records();
  for (const patch of [{upkeep:{orphans:'0',unresolvedDocClaims:null}},{orphanPaths:'old.ts'},{orphanPaths:[42]}]) {
    writeJson(f.log,{version:1,audits:[{...record,...patch}]});
    await assert.rejects(f.audit('two','read',null),/invalid upkeep/i);
  }
});

test('a prefix must identify one recorded commit', () => {
  const record = { sourceDigest: 'base', generatedAt: 'date', commit: 'abcd1', findings: null };
  const other = { ...record, sourceDigest: 'next', commit: 'abcd2' };
  assert.throws(() => audits.comparisonRecord([record,other],'current','abcd'), /compareTo.*multiple/);
  assert.equal(audits.comparisonRecord([record,other],'current','abcd1'),record);
});

test('restoring a renamed function persists in the selected audit', async t => {
  const f = fixture(t);
  f.git('commit','--allow-empty','-qm','original');
  const first = (await f.audit('one','read',[authored]))!;
  const fingerprint = first.review!.principles[0].fingerprint;
  f.git('commit','--allow-empty','-qm','first rename');
  const renamed = (await f.audit('two','parse',[{...authored,continues:fingerprint}]))!;
  f.git('commit','--allow-empty','-qm','second rename');
  await f.audit('three','decode',[{...authored,continues:fingerprint}]);
  const restored = (await f.audit('four','parse',[authored],undefined,renamed.commit))!;
  assert.deepEqual(restored.changes!.findings!.persisting.map(r => r.now.fingerprint),[fingerprint]);
  const resolution = {fingerprint,note:'Fixed',evidence:authored.evidence};
  await assert.rejects(f.audit('four','parse',[authored],[resolution],renamed.commit),/also reported/);
});
test('explicit comparison excludes the snapshot being collected', () => {
  const record = {sourceDigest:'old',generatedAt:'date',commit:'abc123',findings:null};
  const current = {...record,sourceDigest:'current'};
  assert.equal(audits.comparisonRecord([record,current],'current','abc'),record);
  assert.throws(() => audits.comparisonRecord([current],'current','abc'),/matches no recorded commit/);
});
test('incomplete finding takes precedence over a missing principle', async t => {
  for (const fields of [{title:'',principle:''},{observation:'',principle:''},{principle:''}])
    await assert.rejects(fixture(t).audit('one','read',[{...authored,...fields}]),{message:'Incomplete finding: P1'});
});
