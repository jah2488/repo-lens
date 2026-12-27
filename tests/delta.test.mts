import test from 'node:test';
import assert from 'node:assert/strict';
import { compareAudits } from '../scripts/delta-core.mts';
import type { AuditRecord } from '../scripts/model.mts';
const finding = (id: string) => ({ id, fingerprint: id, computed: id, title: id, severity: 'high' as const, state: 'source-supported' as const });
const file = (path: string, covered: number | null, complexity: number | null, shortlisted = false, total = 10) => ({ path, sha256: path, lines: covered === null ? null : { covered, total }, complexity, shortlisted });
const record: AuditRecord = { sourceDigest: 'digest', generatedAt: 'date', commit: 'commit', findings: [] };
test('findings follow fingerprints and only declared resolutions carry current evidence', () => {
  const [a,b,c,d] = ['a','b','c','d'].map(finding);
  const current = { ...a, id: 'renumbered', severity: 'low' as const, state: 'measured' as const };
  const resolution = { fingerprint: b.fingerprint, note: 'Guard added', evidence: [{ path: 'a.ts', line: 2 }] };
  const authored = { ...resolution, id: 'untrusted', title: 'wrong title' };
  const delta = compareAudits({ ...record, findings: [a,b,c] }, { ...record, findings: [current,d] }, [authored]);
  assert.deepEqual(delta.previous, { sourceDigest: 'digest', generatedAt: 'date', commit: 'commit' });
  assert.deepEqual(delta.findings, { fresh: [d], persisting: [{ then: a, now: current }], resolved: [{ ...b, ...resolution }], unreported: [c] });
});
test('file movements rank by magnitude and retain missing readings on either side', () => {
  const then = [file('a',5,8,true),file('b',9,1),file('c',null,4),file('d',0,null,false,0),file('e',1,null),file('gone',2,1,true)];
  const now = [file('a',6,7),file('b',4,7,true),file('c',2,null),file('d',2,3),file('e',null,null),file('new',4,1,true)];
  const files = compareAudits({ ...record, files: then }, { ...record, files: now }, []).files!;
  assert.deepEqual(files.coverage.map(row => [row.path,row.then,row.now,row.delta]), [['b',90,40,-50],['a',50,60,10],['c',null,20,null],['d',null,20,null],['e',10,null,null]]);
  assert.deepEqual(files.complexity.map(row => [row.path,row.then,row.now,row.delta]), [['b',1,7,6],['a',8,7,-1],['c',4,null,null],['d',null,3,null]]);
  assert.deepEqual(files.bothUnmeasured,{coverage:0,complexity:1,mutation:5});
  assert.deepEqual([files.added, files.removed, files.shortlistEntered, files.shortlistLeft], [['new'],['gone'],['b','new'],['a','gone']]);
});
test('map membership and tracked state changes compare recorded values', () => {
  const before = { nodes: ['N'], edges: ['E'], tables: ['T'] }, after = { nodes: ['N2'], edges: ['E2'], tables: ['T2'] };
  const fixes = [{ id: 'F', state: 'met' }, { id: 'old', state: 'open' }] as const;
  const next = [{ id: 'F', state: 'withdrawn' }, { id: 'new', state: 'unmeasured' }] as const;
  const delta = compareAudits({ ...record, map: before, fixes }, { ...record, map: after, fixes: next }, []);
  for (const key of ['nodes','edges','tables'] as const) assert.deepEqual(delta.map![key], { added: after[key], removed: before[key] });
  assert.deepEqual(delta.fixes, { changed: [{ id: 'F', then: 'met', now: 'withdrawn' }], added: [next[1]], removed: [fixes[1]] });
});
test('legacy and unreviewed audits identify each unavailable comparison side', () => {
  const measured = { ...record, files: [], map: { nodes: [], edges: [], tables: [] }, fixes: [] };
  const absent = { ...record, findings: null };
  for (const [then, now, side] of [[absent,measured,'previous'],[measured,absent,'current'],[absent,absent,'both']] as const) {
    const changes = compareAudits(then, now, []);
    for (const key of ['findings','files','map','fixes'] as const) {
      assert.equal(changes[key], null);
      assert.equal(changes.missing[key], side);
    }
  }
});

test('upkeep compares both counts and candidate membership only when recorded on both sides', () => {
  const then = {...record,upkeep:{orphans:2,unresolvedDocClaims:null},orphanPaths:['a','b']};
  const now = {...record,upkeep:{orphans:1,unresolvedDocClaims:0},orphanPaths:['c']};
  assert.deepEqual(compareAudits(then,now,[]).upkeep,{then:then.upkeep,now:now.upkeep,paths:{added:['c'],removed:['a','b']}});
  const pathless = {...then,orphanPaths:undefined};
  assert.equal(compareAudits(pathless,now,[]).upkeep?.paths,null);
  assert.equal(compareAudits(now,pathless,[]).upkeep?.paths,null);
  for (const [a,b,side] of [[record,now,'previous'],[then,record,'current'],[record,record,'both']] as const) {
    const c = compareAudits(a,b,[]);
    assert.equal(c.upkeep,null);
    assert.equal(c.missing.upkeep,side);
  }
});
test('a missing shortlist reading yields no transition for that path', () => {
  const row = file('shared',5,1,true), {shortlisted,...legacy} = row;
  const changes = compareAudits({...record,files:[legacy]}, {...record,files:[row]},[]);
  assert.deepEqual(changes.files!.shortlistEntered,[]);
  assert.deepEqual(compareAudits({...record,files:[row]},{...record,files:[legacy]},[]).files!.shortlistLeft,[]);
});
