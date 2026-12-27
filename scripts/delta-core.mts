import type { AuditConvention, AuditFile, AuditFix, AuditRecord, Changes, RecordedDependency, RecordedFinding, Resolution } from './model.mts';

function membership(before: readonly string[], after: readonly string[]) {
  const then = new Set(before), now = new Set(after);
  return { added: after.filter(id => !then.has(id)), removed: before.filter(id => !now.has(id)) };
}

function findings(before: readonly RecordedFinding[], after: readonly RecordedFinding[], resolutions: readonly Resolution[]) {
  const then = new Map(before.map(f => [f.fingerprint, f])), now = new Set(after.map(f => f.fingerprint));
  const declared = new Map(resolutions.map(r => [r.fingerprint, r]));
  const absent = before.filter(f => !now.has(f.fingerprint));
  return {
    fresh: after.filter(f => !then.has(f.fingerprint)),
    persisting: after.flatMap(f => { const prior = then.get(f.fingerprint); return prior ? [{ then: prior, now: f }] : []; }),
    resolved: absent.flatMap(f => { const r = declared.get(f.fingerprint); return r ? [{ ...f, note: r.note, evidence: r.evidence }] : []; }),
    unreported: absent.filter(f => !declared.has(f.fingerprint)),
  };
}

function files(before: readonly AuditFile[], after: readonly AuditFile[]) {
  const byPath = new Map(before.map(file => [file.path, file]));
  const paths = (rows: readonly AuditFile[]) => rows.map(file => file.path);
  const unknown = new Set([...before,...after].filter(f => typeof f.shortlisted !== 'boolean').map(f => f.path));
  const shortlisted = (rows: readonly AuditFile[]) => paths(rows.filter(f => f.shortlisted && !unknown.has(f.path)));
  const shortlist = membership(shortlisted(before),shortlisted(after));
  const movement = (value: (file: AuditFile) => number | null) => {
    const readings = after.flatMap(file => {
      const prior = byPath.get(file.path);
      if (!prior) return [];
      const then = value(prior), now = value(file);
      const delta = then === null || now === null ? null : now - then;
      return [{ path: file.path, then, now, delta }];
    });
    const rows = readings.filter(r => r.delta !== 0 && (r.then !== null || r.now !== null)).toSorted((a,b) => Math.abs(b.delta ?? 0) - Math.abs(a.delta ?? 0) || a.path.localeCompare(b.path));
    return { rows, bothUnmeasured: readings.filter(r => r.then === null && r.now === null).length, comparable: readings.filter(r => r.delta !== null).length };
  };
  const coverage = movement(f => f.lines?.total ? 100 * f.lines.covered / f.lines.total : null), complexity = movement(f => f.complexity ?? null);
  const mutation = movement(f => f.mutation?.total ? 100 * f.mutation.killed / f.mutation.total : null);
  return { ...membership(paths(before), paths(after)), shortlistEntered: shortlist.added, shortlistLeft: shortlist.removed,
    mutation:mutation.rows, coverage: coverage.rows, complexity: complexity.rows, comparable: { mutation:mutation.comparable, coverage: coverage.comparable, complexity: complexity.comparable }, bothUnmeasured: { mutation:mutation.bothUnmeasured, coverage: coverage.bothUnmeasured, complexity: complexity.bothUnmeasured } };
}

function fixes(before: readonly AuditFix[], after: readonly AuditFix[]) {
  const then = new Map(before.map(f => [f.id, f.state])), now = new Set(after.map(f => f.id));
  return { added: after.filter(f => !then.has(f.id)), removed: before.filter(f => !now.has(f.id)),
    changed: after.flatMap(f => { const state = then.get(f.id); return state && state !== f.state ? [{ id: f.id, then: state, now: f.state }] : []; }) };
}

function conventions(before: readonly AuditConvention[], after: readonly AuditConvention[]) {
  const prior = new Map(before.map(rule => [rule.id,rule]));
  const { added, removed } = membership([...prior.keys()],after.map(rule => rule.id));
  return { thenOnly:removed, nowOnly:added,
    shared: after.flatMap(rule => { const old = prior.get(rule.id); return old ? [{ id:rule.id, then:old.deviants, now:rule.deviants, thenUnscanned:old.unscanned, nowUnscanned:rule.unscanned }] : []; }) };
}

function upkeepComparison(previous:AuditRecord,current:AuditRecord) {
  return previous.upkeep && current.upkeep ? { then:previous.upkeep, now:current.upkeep,
    paths:previous.orphanPaths && current.orphanPaths ? membership(previous.orphanPaths,current.orphanPaths) : null } : null;
}

function dependencyChanges(before:readonly RecordedDependency[],after:readonly RecordedDependency[]) {
  const key = (d:RecordedDependency) => JSON.stringify([d.ecosystem,d.name]);
  const prior = new Map(before.map(d => [key(d),d])), current = new Set(after.map(key));
  const changed = after.flatMap(d => {
    const then = prior.get(key(d))?.version;
    return then && d.version && then !== d.version ? [{name:d.name,ecosystem:d.ecosystem,then,now:d.version}] : [];
  });
  return {added:after.filter(d => !prior.has(key(d))),removed:before.filter(d => !current.has(key(d))),changed};
}

export function compareAudits(previous: AuditRecord, current: AuditRecord, resolved: readonly Resolution[]): Changes {
  const { commit, generatedAt, sourceDigest } = previous;
  const missing = (key: keyof Changes['missing']) => previous[key] == null ? current[key] == null ? 'both' : 'previous' : current[key] == null ? 'current' : null;
  const a = previous.map, b = current.map;
  return { previous: { commit, generatedAt, sourceDigest },
    missing: { findings: missing('findings'), files: missing('files'), map: missing('map'), fixes: missing('fixes'), conventions: missing('conventions'), upkeep: missing('upkeep'), understanding: missing('understanding'), dependencies:missing('dependencies') },
    dependencies: previous.dependencies && current.dependencies ? dependencyChanges(previous.dependencies,current.dependencies) : null,
    understanding: previous.understanding && current.understanding ? {then:previous.understanding,now:current.understanding} : null,
    upkeep: upkeepComparison(previous,current),
    findings: previous.findings && current.findings ? findings(previous.findings, current.findings, resolved) : null,
    files: previous.files && current.files ? files(previous.files, current.files) : null,
    map: a && b ? { nodes: membership(a.nodes,b.nodes), edges: membership(a.edges,b.edges), tables: membership(a.tables,b.tables) } : null,
    conventions: previous.conventions && current.conventions ? conventions(previous.conventions,current.conventions) : null,
    fixes: previous.fixes && current.fixes ? fixes(previous.fixes,current.fixes) : null };
}
