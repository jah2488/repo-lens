import { isDeepStrictEqual } from 'node:util';
import {mutationCount} from './measurement-state.mts';
import { understandingCounts } from './reads-core.mts';
import { isFingerprint } from './fingerprint.mts';
import { readState, writeState } from './state.mts';
import type { FileInsight } from './insights.mts';
import { scopedPaths } from './inventory.mts';
import { saveFixes } from './story.mts';
import { evidenceForFinding } from './tasks.mts';
import type { AuditConfig, AuditLog, AuditRecord, Report, SourceFile, Trend } from './model.mts';

const limit = 30;

function checkDependencyMeasurements(record:AuditRecord) {
  const deps = record.dependencies;
  if (deps == null) return;
  const valid = (d:NonNullable<typeof deps>[number]) => d && typeof d.name === 'string' && typeof d.ecosystem === 'string' && (d.version === null || typeof d.version === 'string');
  if (!Array.isArray(deps) || !deps.every(valid) || new Set(deps.map(d => JSON.stringify([d.ecosystem,d.name]))).size !== deps.length)
    throw Error('Invalid dependency snapshot in audit '+record.sourceDigest);
}
function checkMutationMeasurements(record:AuditRecord) {
  for (const file of record.files ?? []) {
    const m = file.mutation;
    if (m != null && (!Number.isSafeInteger(m.total) || !Number.isSafeInteger(m.killed) || m.total < 1 || m.killed < 0 || m.killed > m.total))
      throw Error('Invalid mutation counts in audit '+record.sourceDigest);
  }
}

function checkMeasurements(record: AuditRecord) {
  const rules = record.conventions;
  if (rules != null && (!Array.isArray(rules) || rules.some(r => !r || typeof r.id !== 'string' || !r.id || (r.unscanned !== undefined && (!Number.isSafeInteger(r.unscanned) || r.unscanned < 0)) || (r.deviants !== null && (!Number.isSafeInteger(r.deviants) || r.deviants < 0))) || new Set(rules.map(r => r.id)).size !== rules.length))
    throw Error(`Invalid convention measurements in audit ${record.sourceDigest}`);
  checkUnderstanding(record);
  checkDependencyMeasurements(record);
  checkMutationMeasurements(record);
  const {upkeep,orphanPaths} = record;
  const count = (n: number | null) => n === null || (Number.isSafeInteger(n) && n >= 0);
  if (upkeep !== undefined && (!upkeep || !count(upkeep.orphans) || !count(upkeep.unresolvedDocClaims)))
    throw Error(`Invalid upkeep counts in audit ${record.sourceDigest}`);
  if (orphanPaths !== undefined && (!Array.isArray(orphanPaths) || !orphanPaths.every(p => typeof p === 'string')))
    throw Error(`Invalid upkeep paths in audit ${record.sourceDigest}`);
}

function checkUnderstanding(record:AuditRecord) {
  const data = record.understanding;
  if (data == null) return;
  const count = (n:number) => Number.isSafeInteger(n) && n >= 0;
  const files = [data.current,data.partial,data.stale,data.none], lines = [data.agentLines,data.agentLinesRead];
  if (!files.every(count) || !lines.every(n => n === null || count(n))) throw Error('Invalid understanding counts in audit '+record.sourceDigest);
}

function checkLog(log: AuditLog) {
  if (log.version !== 1 || !Array.isArray(log.audits) || log.audits.length > limit) throw new Error('Audit log must be version 1 with at most 30 records');
  const seen = new Set<string>();
  for (const record of log.audits as readonly AuditRecord[]) {
    if (!record || ![record.sourceDigest, record.commit, record.generatedAt].every(value => typeof value === 'string' && value.length) || seen.has(record.sourceDigest)) throw new Error('Invalid or duplicate audit record');
    seen.add(record.sourceDigest);
    checkMeasurements(record);
    if (record.findings === null) continue;
    if (!Array.isArray(record.findings) || !record.findings.every(f => f && isFingerprint(f.fingerprint) && isFingerprint(f.computed) && typeof f.id === 'string' && typeof f.title === 'string' && (f.principle === undefined || typeof f.principle === 'string') && ['high', 'medium', 'low'].includes(f.severity) && ['measured', 'source-supported', 'needs-investigation', 'reproduced-defect'].includes(f.state)) || new Set(record.findings.map(f => f.fingerprint)).size !== record.findings.length) throw new Error(`Invalid findings in audit ${record.sourceDigest}`);
  }
}

function changedAudit(before: AuditLog['audits'], working: AuditLog['audits'], current: string) {
  const committed = before.filter(record => record.sourceDigest !== current);
  const actual = working.filter(record => record?.sourceDigest !== current);
  const present = new Set(actual.map(record => record?.sourceDigest));
  const first = committed.findIndex(record => present.has(record.sourceDigest));
  const dropped = first < 0 ? committed.length : first;
  if (dropped && working.length !== limit) return committed[0];
  return committed.slice(dropped).find((record,index) => {
    const next = actual[index];
    if (!next) return true;
    const findings = record.findings === null && Array.isArray(next.findings) ? next.findings : record.findings;
    return !isDeepStrictEqual(next,{...record,findings,commit:next.commit,generatedAt:next.generatedAt});
  });
}

export const intactAudits = (...args:Parameters<typeof changedAudit>) => !changedAudit(...args);

export function loadAudits(config: AuditConfig, files: readonly SourceFile[], sourceDigest: string) {
  const { local, raw, working, committed } = readState<AuditLog>(config, { files }, 'audits.json');
  if (scopedPaths(config, [local]).length) throw new Error(`State file ${local} is inside the audited source. Exclude the state from the source scope.`);
  const log = working ?? { version: 1, audits: [] };
  if (committed) {
    checkLog(committed);
    if (Array.isArray(log.audits)) {
      const changed = changedAudit(committed.audits,log.audits,sourceDigest);
      if (changed) throw Error('Audit '+changed.sourceDigest+' changed. Restore the committed record with Git.');
    }
  }
  checkLog(log);
  return { audits: log.audits, raw, committed: committed?.audits ?? [] };
}

export function comparisonRecord(records: readonly AuditRecord[], digest: string, compareTo?: string) {
  if (compareTo === undefined) return records.findLast(record => record.sourceDigest !== digest);
  const matches = typeof compareTo === 'string' && /^[0-9a-f]+$/i.test(compareTo) ? records.filter(r => r.sourceDigest !== digest && r.commit.toLowerCase().startsWith(compareTo.toLowerCase())) : [];
  if (!matches.length) throw new Error(`compareTo ${compareTo} matches no recorded commit`);
  if (new Set(matches.map(r => r.commit)).size > 1) throw new Error(`compareTo ${compareTo} matches multiple commits`);
  return matches.at(-1);
}

function upkeepRecord(report: Report) {
  const orphanPaths = report.orphans?.candidates.map(c => c.path);
  const upkeep = { orphans: orphanPaths?.length ?? null, unresolvedDocClaims: report.docs?.claims.length ? report.docs.claims.filter(c => !c.resolves).length : null };
  return { upkeep, ...(orphanPaths && { orphanPaths }) };
}

// The series ends at the current audit: recollecting an older snapshot must not read later audits as its past.
export function auditSeries(log: readonly AuditRecord[], current: AuditRecord): readonly AuditRecord[] {
  const at = log.findIndex(r => r.sourceDigest === current.sourceDigest);
  return [...(at < 0 ? log : log.slice(0, at)), current];
}

export function auditTrend(records: readonly AuditRecord[]): Trend {
  const points = records.map(({ commit, generatedAt, files, findings }) => {
    const lines = (files ?? []).flatMap(f => f.lines ? [f.lines] : []);
    const complexity = (files ?? []).flatMap(f => f.complexity == null ? [] : [f.complexity]);
    const count = (severity: string) => findings!.filter(f => f.severity === severity).length;
    return { commit, generatedAt,
      coverage: lines.length ? { covered: lines.reduce((n, l) => n + l.covered, 0), total: lines.reduce((n, l) => n + l.total, 0) } : null,
      peak: complexity.length ? Math.max(...complexity) : null,
      shortlisted: files?.some(f => f.shortlisted !== undefined) ? files.filter(f => f.shortlisted).length : null,
      findings: findings ? { high: count('high'), medium: count('medium'), low: count('low') } : null };
  });
  const open = records.at(-1)?.findings;
  if (!open) return { points, cleared: [] };
  // The latest recording of each fingerprint wins; one still open today is not cleared.
  const earlier = new Map(records.slice(0, -1).flatMap(r => r.findings ?? []).map(f => [f.fingerprint, f]));
  for (const f of open) earlier.delete(f.fingerprint);
  return { points, cleared: [...earlier.values()] };
}

export function auditRecord(report: Report, fileIndex: readonly FileInsight[], { baseline, coverageRun }: Readonly<{ baseline?: AuditRecord; coverageRun?: string }> = {}): AuditRecord {
  const { sourceDigest, generatedAt, commit, review } = report;
  const findings = review && [...review.principles, ...review.patterns].map(f => {
    const fields = { fingerprint: f.fingerprint, computed: f.computed, id: f.id, title: f.title, severity: f.severity, state: evidenceForFinding(f, report.runs).state };
    // Replaying a committed legacy finding preserves its bytes until a new snapshot records its principle.
    const legacy = baseline?.findings?.find(item => item.fingerprint === f.fingerprint && item.principle === undefined);
    return legacy && isDeepStrictEqual(legacy, fields) ? legacy : { ...fields, principle: f.principle };
  });
  const index = new Map(fileIndex.map(row => [row.path, row]));
  const coveragePassed = report.runs.some(run => run.id === coverageRun && run.status === 'passed');
  const mutationPassed = report.runs.some(run => run.id === report.mutationRun && run.status === 'passed');
  const files = report.files.filter(f => f.role === 'source').map(f => {
    const row = index.get(f.path)!;
    return { path: f.path, sha256: f.sha256, mutation:mutationPassed ? mutationCount(f.mutation) : null, lines: coveragePassed ? f.coverage?.metrics.lines ?? null : null, complexity: row.cyclomatic, shortlisted: row.shortlisted };
  });
  const ids = (items: readonly { id: string; delta?: string }[]) => items.filter(item => item.delta !== 'removed').map(item => item.id);
  const doc = report.map?.doc;
  const map = doc ? { nodes: ids(doc.nodes), edges: ids(doc.edges), tables: ids(doc.dataModel?.tables ?? []) } : null;
  const fixes = report.fixes?.fixes.map(f => ({ id: f.id, state: f.withdrawn ? 'withdrawn' as const : f.history.find(h => h.sourceDigest === sourceDigest)?.state ?? 'unmeasured' })) ?? null;
  const conventions = report.conventions?.rules.filter(r => r.status === 'confirmed' && !r.retired).map(rule => {
    const result = report.conventions!.results.find(r => r.id === rule.id);
    return { id:rule.id, deviants:result?.deviants?.length ?? null, unscanned:result?.unscanned.length ?? 0 };
  }) ?? null;
  const dependencies = report.dependencies?.direct.map(d => ({name:d.name,ecosystem:d.ecosystem,version:d.resolved})) ?? null;
  return { sourceDigest, generatedAt, commit, findings, dependencies, files, map, fixes, conventions, understanding:report.reads ? understandingCounts(report) : null, ...upkeepRecord(report) };
}

export function saveAuditState(config: AuditConfig, report: Report, { audits: log, fixes }: Readonly<{ audits: (ReturnType<typeof loadAudits> & { record: AuditRecord }) | null; fixes: Parameters<typeof saveFixes>[1] }>): void {
  if (!log) return;
  const { sourceDigest } = report;
  const recorded = log.audits.find(r => r.sourceDigest === sourceDigest);
  const record = recorded && isDeepStrictEqual(recorded, { ...log.record, generatedAt: recorded.generatedAt }) ? recorded : log.record;
  const order = log.committed.map(r => r.sourceDigest);
  const index = order.indexOf(sourceDigest);
  let audits: AuditLog['audits'];
  if (index < 0) {
    audits = recorded ? log.audits.map(r => r === recorded ? record : r) : [...log.audits, record].slice(-limit);
  } else {
    // Recollecting an evicted snapshot does not make it newer than the retained window.
    const others = log.audits.filter(r => r !== recorded);
    const position = others.findIndex(r => !order.includes(r.sourceDigest) || order.indexOf(r.sourceDigest) > index);
    const at = position < 0 ? others.length : position;
    audits = [...others.slice(0, at), record, ...others.slice(at)].slice(-limit);
  }
  writeState(config, 'audits.json', { value: { version: 1, audits }, expected: log.raw });
  saveFixes(config, fixes);
}
