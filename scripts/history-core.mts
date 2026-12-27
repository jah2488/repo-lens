import type { AuditConfig, Count, Report, Run } from './model.mts';
import { fileCountEvidence } from './measurement-state.mts';

export type HistoricalCommit = Readonly<{ commit: string; committedAt: string }>;
export type HistorySample = Readonly<{ commit: string | null; committedAt: string | null; sampledAt: string }>;
export const historyMetrics = {
  coverage: 'Line coverage %', unmeasured: 'Unmeasured source files', cyclomatic: 'Cyclomatic p95', cognitive: 'Cognitive p95',
  flog: 'Flog TS p95', bflog: 'bflog p95', clones: 'Duplicate groups', diagnostics: 'Static diagnostics', churn: 'Changed lines', rubyFlog: 'Ruby Flog p95', flay: 'Ruby Flay groups',
} as const;
export type HistoryMetricKey = keyof typeof historyMetrics;
export type HistoryMetric = Readonly<{ value: number | null; state: 'measured' | 'partial' | 'unmeasured'; basis: string }>;
export type HistoryMetrics = Readonly<Record<HistoryMetricKey, HistoryMetric>>;
export type HistoryFile = Readonly<{ path: string; sha256: string; lines: Count | null; metrics: HistoryMetrics }>;
export type HistorySnapshot = Readonly<{
  id: string; commit: string; committedAt: string; sampledAt: string; capturedAt: string; root: string; sourceDigest: string;
  reportDirectory: string; reportHref: string; elapsedMs: number; limitations: readonly string[]; runs: readonly Run[];
  status: 'captured' | 'partial'; metrics: HistoryMetrics; files: readonly HistoryFile[];
  coverage: Readonly<{ covered: number; total: number; measuredFiles: number; sourceFiles: number }>;
  functions: number | null; policies: Readonly<Record<string, string>>;
}>;
export type HistoryPoint = Readonly<{ sample: HistorySample; snapshot: HistorySnapshot | null; reason: string; attempt?: string }>;
export type HistoryDocument = Readonly<{
  schemaVersion: 1; name: string; repository: string; ref: string; tip: string; from: string; to: string; stepDays: number;
  pilot: boolean; generatedAt: string; recipe: string; points: readonly HistoryPoint[];
}>;
export type HistoryDelta = Readonly<{ value: number | null; reason: string }>;
export type HistoryFileDelta = Readonly<{ path: string; change: 'added' | 'removed' | 'changed' | 'unchanged'; before: HistoryFile | null; after: HistoryFile | null; deltas: Readonly<Record<HistoryMetricKey, HistoryDelta>> }>;

export function dateBoundary(date: string): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date) throw new Error(`Invalid history date: ${date}`);
  return Date.parse(date) + 86400000 - 1;
}

export function selectSamples(commits: readonly HistoricalCommit[], { from, to, stepDays = 7 }: Readonly<{ from: string; to: string; stepDays?: number }>): HistorySample[] {
  const start = dateBoundary(from), end = dateBoundary(to);
  if (start > end) throw new Error('Invalid history range');
  if (!Number.isInteger(stepDays) || stepDays < 1) throw new Error('History cadence must be a positive number of days');
  const boundaries = Array.from({ length: Math.floor((end - start) / (stepDays * 86400000)) + 1 }, (_, index) => start + index * stepDays * 86400000);
  if (boundaries.at(-1) !== end) boundaries.push(end);
  const samples = boundaries.map(time => {
    const commit = commits.find(commit => Date.parse(commit.committedAt) <= time);
    return { sampledAt: new Date(time).toISOString(), commit: commit?.commit ?? null, committedAt: commit?.committedAt ?? null };
  });
  return samples.filter((sample, index) => !sample.commit || (sample.commit === samples.at(-1)?.commit ? index === samples.length - 1 : samples.findIndex(other => other.commit === sample.commit) === index));
}

export function pilotSamples(samples: readonly HistorySample[]): HistorySample[] {
  const available = samples.filter(sample => sample.commit);
  const selected = new Set([available[0], available[Math.floor((available.length - 1) / 2)], available.at(-1)]);
  return samples.filter(sample => !sample.commit || selected.has(sample));
}

const percentile = (values: readonly number[]) => values.length ? [...values].sort((a, b) => a - b)[Math.ceil(values.length * 0.95) - 1] : null;
const peak = (values: readonly number[]) => values.length ? Math.max(...values) : null;
const keys = Object.keys(historyMetrics) as HistoryMetricKey[];
const family = (key: HistoryMetricKey) => ['coverage', 'unmeasured'].includes(key) ? 'coverage' : ['cyclomatic', 'cognitive', 'flog', 'bflog'].includes(key) ? 'complexity' : ['rubyFlog', 'flay'].includes(key) ? 'ruby' : key;

export function summarizeHistory(report: Report, config: AuditConfig, identity: Readonly<{
  id: string; committedAt: string; sampledAt: string; reportDirectory: string; reportHref: string; elapsedMs: number; policies: Readonly<Record<string, string>>;
}>): HistorySnapshot {
  const files = report.files.filter(file => file.role === 'source');
  const tool = (name: string) => report.tools.find(tool => tool.name === name);
  const coverageRun = report.runs.find(run => run.id === config.coverage?.run);
  const complete = (name:string) => {
    const readings = report.tools.filter(t => t.name === name);
    return readings.length > 0 && readings.every(t => !t.incomplete && ['measured','passed'].includes(t.status));
  };
  const diagnostics = [...new Set([...(config.staticAnalysis ?? []).map(a=>a.run), ...report.tools.filter(t=>t.family==='static').map(t=>t.name)])];
  const coverage = { covered: files.reduce((n, file) => n + (file.coverage?.metrics.lines.covered ?? 0), 0), total: files.reduce((n, file) => n + (file.coverage?.metrics.lines.total ?? 0), 0), measuredFiles: files.filter(file => file.coverage).length, sourceFiles: files.length };
  const metric = (key: HistoryMetricKey, value: number | null, scope = files): HistoryMetric => {
    const names = report.duplicates && (family(key)==='complexity' || key==='clones') ? ['bflog-code',...key==='flog'?['Flog TS']:[]] : key === 'cyclomatic' ? [...(scope.some(file => /\.[cm]?[jt]sx?$/.test(file.path)) ? ['ESLint + SonarJS'] : []), ...(scope.some(file => !/\.[cm]?[jt]sx?$/.test(file.path)) ? ['Lizard'] : [])] : key === 'cognitive' ? ['ESLint + SonarJS'] : key === 'flog' ? ['ESLint + SonarJS', 'Flog TS'] : key === 'rubyFlog' ? ['Flog'] : key === 'flay' ? ['Flay'] : key === 'clones' ? ['jscpd'] : key === 'churn' ? ['Git churn'] : key === 'diagnostics' ? diagnostics : [];
    let state: HistoryMetric['state'] = value === null ? 'unmeasured' : 'measured';
    if (family(key) === 'coverage' && coverageRun?.status !== 'passed' && state === 'measured') state = 'partial';
    // A recorded function proves its own file was read, even if another file was skipped.
    const localFunction = report.duplicates && scope !== files && family(key)==='complexity';
    if (!localFunction && names.some(name => !complete(name)) && state === 'measured') state = 'partial';
    const basis = JSON.stringify([family(key), config.source, config.exclude ?? [], identity.policies[family(key)] ?? '', names.map(name => [name, tool(name)?.version ?? null]), family(key) === 'coverage' ? [config.coverage, config.tests, config.commands.find(command => command.id === config.coverage?.run)?.argv] : key === 'churn' ? config.churnDays : key === 'diagnostics' ? [config.staticAnalysis, config.commands.filter(command => names.includes(command.id)).map(command => command.argv)] : null]);
    return { value, state, basis };
  };
  const diagnosticMeasured = diagnostics.length > 0 && diagnostics.every(complete);
  const diagnosticCount = report.staticFindings?.length ?? 0;
  const clonesMeasured = complete(report.duplicates?'bflog-code':'jscpd');
  const fileMetrics = files.map(file => {
    const counts = file.coverage?.metrics.lines;
    const evidence = fileCountEvidence(report, file.path);
    const values: Record<HistoryMetricKey, number | null> = {
      coverage: counts && counts.total > 0 ? 100 * counts.covered / counts.total : null,
      unmeasured: file.coverage ? 0 : 1,
      cyclomatic: peak((file.functions ?? []).map(fn => fn.complexity)), cognitive: peak((file.functions ?? []).flatMap(fn => fn.cognitive === undefined ? [] : [fn.cognitive])), flog: peak((file.functions ?? []).flatMap(fn => fn.flog ? [fn.flog.score] : [])),
      bflog: peak((file.functions ?? []).flatMap(fn=>fn.bflog?[fn.bflog.score]:[])),
      clones: evidence.clones.value,
      diagnostics: evidence.diagnostics.value,
      churn: file.churn ? file.churn.added + file.churn.deleted : null,
      rubyFlog: peak(report.ruby?.flog.filter(item => item.location.path === file.path).map(item => item.score) ?? []),
      flay: evidence.flay.value,
    };
    return { path: file.path, sha256: file.sha256, lines: counts ?? null, metrics: Object.fromEntries(keys.map(key => [key, { ...metric(key, values[key], [file]), ...(key === 'clones' || key === 'diagnostics' || key === 'flay' ? evidence[key] : {}) }])) as HistoryMetrics };
  });
  const functions = files.flatMap(file => file.functions ?? []);
  const values: Record<HistoryMetricKey, number | null> = {
    coverage: coverage.total ? 100 * coverage.covered / coverage.total : null, unmeasured: files.length - coverage.measuredFiles,
    cyclomatic: percentile(functions.map(fn => fn.complexity)), cognitive: percentile(functions.flatMap(fn => fn.cognitive === undefined ? [] : [fn.cognitive])), flog: percentile(functions.flatMap(fn => fn.flog ? [fn.flog.score] : [])),
    bflog: percentile(functions.flatMap(fn=>fn.bflog?[fn.bflog.score]:[])),
    clones: report.duplicates ? (clonesMeasured || report.duplicates.length ? report.duplicates.length : null) : clonesMeasured ? report.clones.length : null, diagnostics: diagnosticMeasured || diagnosticCount ? diagnosticCount : null,
    churn: files.some(file => file.churn) ? files.reduce((n, file) => n + (file.churn ? file.churn.added + file.churn.deleted : 0), 0) : null,
    rubyFlog: percentile(report.ruby?.flog.map(item => item.score) ?? []), flay: report.ruby?.flay.length ?? null,
  };
  return { ...identity, commit: report.commit, capturedAt: report.generatedAt, root: report.root, sourceDigest: report.sourceDigest, limitations: report.limitations, runs: report.runs,
    status: report.runs.some(run => run.status !== 'passed' && !(run.status === 'skipped' && run.id.startsWith('bflog-'))) ? 'partial' : 'captured',
    metrics: Object.fromEntries(keys.map(key => [key, metric(key, values[key])])) as HistoryMetrics, coverage, functions: files.some(file => file.functions) ? functions.length : null, files: fileMetrics };
}

export function metricDelta(before: HistoryMetric | undefined, after: HistoryMetric | undefined): HistoryDelta {
  if (!before || !after) return { value: null, reason: 'File absent from one snapshot' };
  if (before.state !== 'measured' || after.state !== 'measured' || before.value === null || after.value === null) return { value: null, reason: `Evidence ${before.state} / ${after.state}` };
  if (before.basis !== after.basis) return { value: null, reason: 'Measurement policy or tool version changed' };
  return { value: after.value - before.value, reason: '' };
}

export function compareFiles(before: HistorySnapshot, after: HistorySnapshot): HistoryFileDelta[] {
  return [...new Set([...before.files, ...after.files].map(file => file.path))].sort().map(path => {
    const a = before.files.find(file => file.path === path) ?? null, b = after.files.find(file => file.path === path) ?? null;
    return { path, before: a, after: b, change: !a ? 'added' : !b ? 'removed' : a.sha256 === b.sha256 ? 'unchanged' : 'changed',
      deltas: Object.fromEntries(keys.map(key => [key, metricDelta(a?.metrics[key], b?.metrics[key])])) as HistoryFileDelta['deltas'] };
  });
}

export function trendSegments(points: readonly (HistorySnapshot | null)[], key: HistoryMetricKey): number[][] {
  const result: number[][] = [];
  points.forEach((point, index) => {
    if (!point || point.metrics[key]?.state !== 'measured' || point.metrics[key].value === null) return;
    const previous = points[index - 1];
    if (previous && metricDelta(previous.metrics[key], point.metrics[key]).value !== null && result.at(-1)?.at(-1) === index - 1) result.at(-1)!.push(index);
    else result.push([index]);
  });
  return result;
}

export function changedRegion(before: string, after: string): Readonly<{ prefix: string[]; removed: string[]; added: string[]; suffix: string[] }> {
  const a = before === '' ? [] : before.split('\n'), b = after === '' ? [] : after.split('\n');
  let prefix = 0, suffix = 0;
  while (prefix < Math.min(a.length, b.length) && a[prefix] === b[prefix]) prefix++;
  while (suffix < Math.min(a.length, b.length) - prefix && a[a.length - 1 - suffix] === b[b.length - 1 - suffix]) suffix++;
  // A bounded region comparison preserves exact text without a quadratic line-alignment algorithm.
  return { prefix: a.slice(0, prefix), removed: a.slice(prefix, a.length - suffix), added: b.slice(prefix, b.length - suffix), suffix: suffix ? a.slice(-suffix) : [] };
}
