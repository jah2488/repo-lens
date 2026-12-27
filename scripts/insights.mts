import { reviewedGuidance } from './tasks.mts';
import type { Report } from './model.mts';
import { fileCountEvidence, type MeasurementState } from './measurement-state.mts';

export type Signal = Readonly<{ key: string; label: string; family: string; value: number; rank: number; population: number; high: boolean }>;
export type FileInsight = Readonly<{
  path: string; role: string; sourceAvailable: boolean; coverage: number | null; missed: number | null;
  cyclomatic: number | null; cognitive: number | null; flog: number | null; bflog: number | null; rubyFlog: number | null;
  commits: number | null; weekly: readonly number[] | null; clones: number | null; diagnostics: number | null; findings: number; tests: number;
  clonesState: MeasurementState; diagnosticsState: MeasurementState;
  actionable?: boolean; shortlisted: boolean; signals: readonly Signal[]; highFamilies: readonly string[];
}>;

const peak = (values: readonly number[]): number | null => values.length ? Math.max(...values) : null;
const order = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;

export function buildFileIndex(report: Report): FileInsight[] {
  const findings = [...report.review?.principles ?? [], ...report.review?.patterns ?? []];
  const diagnostics = report.staticFindings ?? [];
  const tests = [...report.tests, ...report.samples];
  const paths = [...new Set([
    ...report.files.map(file => file.path), ...tests.map(test => test.path),
    ...findings.flatMap(item => item.evidence.map(loc => loc.path)),
    ...diagnostics.flatMap(item => item.locations.map(loc => loc.path)),
    ...report.clones.flatMap(pair => [pair.first.path, pair.second.path]),
    ...report.ruby?.flog.map(item => item.location.path) ?? [],
    ...report.ruby?.flay.flatMap(item => item.locations.map(loc => loc.path)) ?? [],
  ])].sort(order);
  const actionablePaths = new Set(findings.filter(f => reviewedGuidance(f,report.runs)).flatMap(f => f.evidence.map(loc => loc.path)));
  const rows = paths.map(path => {
    const file = report.files.find(file => file.path === path);
    const coverage = file?.coverage?.metrics.lines;
    const counts = fileCountEvidence(report, path);
    return {
      path, role: file?.role ?? 'referenced', sourceAvailable: !!file,
      coverage: coverage && coverage.total > 0 ? 100 * coverage.covered / coverage.total : null,
      missed: coverage ? coverage.total - coverage.covered : null,
      cyclomatic: peak(file?.functions?.map(fn => fn.complexity) ?? []),
      cognitive: peak(file?.functions?.flatMap(fn => fn.cognitive === undefined ? [] : [fn.cognitive]) ?? []),
      flog: peak(file?.functions?.flatMap(fn => fn.flog ? [fn.flog.score] : []) ?? []),
      bflog: peak(file?.functions?.flatMap(fn=>fn.bflog?[fn.bflog.score]:[]) ?? []),
      rubyFlog: peak(report.ruby?.flog.filter(item => item.location.path === path).map(item => item.score) ?? []),
      commits: file?.churn?.commits ?? null, weekly: file?.weekly ?? null,
      clones: counts.duplication.value, clonesState: counts.duplication.state,
      diagnostics: counts.diagnostics.value, diagnosticsState: counts.diagnostics.state,
      actionable: actionablePaths.has(path),
      findings: findings.filter(item => item.evidence.some(loc => loc.path === path)).length,
      tests: new Set(tests.filter(test => test.path === path).map(test => test.id)).size,
    };
  });
  const definitions = [
    ['cyclomatic', 'Peak cyclomatic', 'complexity'], ['cognitive', 'Peak cognitive', 'complexity'],
    ['flog', 'Peak Flog TS', 'complexity'], ['bflog','Peak bflog','complexity'], ['rubyFlog', 'Peak Ruby Flog', 'complexity'],
    ['commits', 'Commits', 'change'], ['missed', 'Uncovered lines', 'coverage'],
    ['clones', 'Duplicate matches', 'duplication'], ['diagnostics', 'Diagnostic mentions', 'static'], ['findings', 'Agent finding mentions', 'review'],
  ] as const;
  const rankValue = (row: typeof rows[number], key: typeof definitions[number][0]) => (key === 'clones' && row.clonesState !== 'measured' || key === 'diagnostics' && row.diagnosticsState !== 'measured') ? null : row[key];
  return rows.map(row => {
    const signals = row.role !== 'source' ? [] : definitions.flatMap(([key, label, family]): Signal[] => {
      const value = rankValue(row, key);
      if (value === null) return [];
      const values = rows.filter(item => item.role === 'source').flatMap(item => { const value = rankValue(item, key); return value === null ? [] : [value]; });
      const rank = 1 + values.filter(other => other > value).length;
      return [{ key, label, family, value, rank, population: values.length, high: value > 0 && rank <= Math.ceil(values.length / 10) }];
    });
    return { ...row, signals, highFamilies: [...new Set(signals.filter(signal => signal.high).map(signal => signal.family))] };
  }).toSorted((a, b) => b.highFamilies.length - a.highFamilies.length || b.signals.filter(s => s.high).length - a.signals.filter(s => s.high).length || order(a.path, b.path))
    .map((row, index) => ({ ...row, shortlisted: index < 5 && row.highFamilies.length > 0 }));
}
