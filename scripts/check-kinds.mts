import { sourceLineCount } from './source-lines.mts';
import { fileCountEvidence, mutationCount } from './measurement-state.mts';
import type { FixCheck, Location, Report } from './model.mts';

type Reading = Readonly<{ state: 'open' | 'met' | 'unmeasured'; value: string }>;
const unmeasured = (value: string): Reading => ({ state: 'unmeasured', value });
const within = (holds: boolean, value: string): Reading => ({ state: holds ? 'met' : 'open', value });
export const text = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;
const limit = (value: unknown, min = 0, max = Infinity) => typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
export const cited = (loc: Location | null, report?: Report) => {
  if (!loc || typeof loc !== 'object' || Array.isArray(loc) || typeof loc.path !== 'string' || !Number.isInteger(loc.line) || loc.line < 1) return false;
  const end = loc.endLine === undefined ? loc.line : loc.endLine;
  if (!Number.isInteger(end) || end < loc.line || !text(loc.path)) return false;
  if (!report) return true;
  const file = report.files.find(file => file.path === loc.path);
  return !!file && end <= sourceLineCount(file.source);
};
/** A count under its limit holds only when a completed scan declared the file; an observed count over the limit is certain either way. */
function counted(count: number, check: Readonly<{ atMost?: number }>, { complete, noun }: Readonly<{ complete: boolean; noun: string }>): Reading {
  if (count > (check.atMost ?? 0)) return within(false, `${count} ${noun}`);
  if (complete) return within(true,`${count} ${noun}`);
  const observed = count ? `${count} ${noun} recorded. ` : '';
  return unmeasured(observed+'No completed scan establishes the count for these files.');
}

type CheckKind<Check> = Readonly<{
  problem: (check: Check, report: Report) => string | null;
  read: (check: Check, report: Report, coverageRun?: string) => Reading;
  describe: (check: Check) => string;
}>;

const pathProblem = (path: string) => text(path) ? null : 'needs a path';
const maxProblem = (value: number) => limit(value) ? null : 'needs atMost of zero or more';

export const checkKinds: { readonly [Kind in FixCheck['kind']]: CheckKind<Extract<FixCheck, { kind: Kind }>> } = {
  mutation: {
    problem: check => pathProblem(check.path) ?? (limit(check.atLeast,Number.MIN_VALUE,100) ? null : 'needs atLeast above 0 and at most 100'),
    read: (check,report) => {
      const count = mutationCount(report.files.find(f => f.path === check.path)?.mutation);
      if (!count || !report.runs.some(r => r.id === report.mutationRun && r.status === 'passed')) return unmeasured('No completed mutation measurement for this file.');
      const percent = 100 * count.killed / count.total;
      return within(percent >= check.atLeast,percent.toFixed(1)+'% killed ('+count.killed+'/'+count.total+')');
    },
    describe: check => 'Mutants killed in '+check.path+' at least '+check.atLeast+'%',
  },
  'dependency-imported': {
    problem: check => text(check.name) ? null : 'needs a package name',
    read: (check,report) => {
      const matches = report.dependencies?.direct.filter(d => d.name === check.name) ?? [];
      const used = matches.find(d => d.imported && d.imported.source > 0);
      if (used) return within(true,used.imported!.source+' source files');
      if (!matches.length || matches.some(d => !d.imported)) return unmeasured('Declaration or source imports unmeasured.');
      return within(false,'0 source files');
    },
    describe: check => 'A source file imports '+check.name,
  },
  coverage: {
    problem: check => pathProblem(check.path) ?? (limit(check.atLeast, Number.MIN_VALUE, 100) ? null : 'needs atLeast above 0 and at most 100'),
    read: (check, report, coverageRun) => {
      const file = report.files.find(file => file.path === check.path), lines = file?.coverage?.metrics.lines;
      if (!file) return unmeasured('The file is absent from this audit.');
      if (!lines?.total) return unmeasured('Coverage is unmeasured for this file.');
      const percent = 100 * lines.covered / lines.total, value = `${percent.toFixed(1)}% of lines (${lines.covered}/${lines.total})`;
      return report.runs.find(run => run.id === coverageRun)?.status === 'passed' ? within(percent >= check.atLeast, value) : unmeasured(`${value}, from a suite that did not pass; partial execution proves nothing either way`);
    },
    describe: check => `Line coverage of ${check.path} at least ${check.atLeast}%`,
  },
  complexity: {
    problem: check => pathProblem(check.path) ?? maxProblem(check.atMost),
    read: (check, report) => {
      const file = report.files.find(file => file.path === check.path);
      if (!file) return unmeasured('The file is absent from this audit.');
      if (!file.functions?.length) return unmeasured('No function measurements for this file.');
      const scores = file.functions.filter(fn => !check.function || fn.name === check.function).map(fn => fn.complexity);
      if (!scores.length) return unmeasured(`Function ${check.function} was not measured; it may have been renamed or removed.`);
      return within(Math.max(...scores) <= check.atMost, `cyclomatic ${Math.max(...scores)}`);
    },
    describe: check => `Cyclomatic complexity of ${check.function ? `${check.function} in ` : ''}${check.path} at most ${check.atMost}`,
  },
  clones: {
    problem: check => pathProblem(check.path) ?? (check.atMost === undefined ? null : maxProblem(check.atMost)),
    read: (check, report) => {
      const paths = [check.path, ...(check.other ? [check.other] : [])];
      const joins = (locations: readonly Location[]) => paths.every(path => locations.some(loc => loc.path === path));
      const count = report.duplicates?.filter(g=>joins(g.locations)).length ?? report.clones.filter(pair => joins([pair.first, pair.second])).length + (report.ruby?.flay.filter(item => joins(item.locations)).length ?? 0);
      return counted(count, check, { complete: paths.every(path => fileCountEvidence(report, path).duplication.state === 'measured'), noun: 'duplicate matches' });
    },
    describe: check => `At most ${check.atMost ?? 0} duplicate matches in ${check.path}${check.other ? ` shared with ${check.other}` : ''}`,
  },
  diagnostics: {
    problem: check => {
      if (!text(check.path)) return 'needs a path';
      if (check.rule !== undefined && !text(check.run)) return 'names a rule without the run that produces it';
      return check.atMost === undefined ? null : maxProblem(check.atMost);
    },
    read: (check, report) => {
      const count = (report.staticFindings ?? []).filter(item => (!check.run || item.runId === check.run) && (!check.rule || item.rule === check.rule) && item.locations.some(loc => loc.path === check.path)).length;
      // A named run answers only for itself: another tool scanning the file says nothing about this one's rules.
      const complete = check.run
        ? fileCountEvidence({...report,tools:report.tools.filter(t => t.name === check.run),
            staticFindings:report.staticFindings?.filter(f => f.runId === check.run)},check.path).diagnostics.state === 'measured'
        : fileCountEvidence(report, check.path).diagnostics.state === 'measured';
      return counted(count, check, { complete, noun: check.rule ? `${check.rule} diagnostics` : 'diagnostics' });
    },
    describe: check => `At most ${check.atMost ?? 0} ${check.rule ? `${check.rule} ` : ''}diagnostics in ${check.path}${check.run ? ` from ${check.run}` : ''}`,
  },
  command: {
    problem: check => text(check.run) ? null : 'needs a run id',
    read: (check, report) => {
      const run = report.runs.find(run => run.id === check.run);
      if (!run) return unmeasured(`Run ${check.run} is not in this audit.`);
      return ['passed', 'failed'].includes(run.status) ? within(run.status === 'passed', `${run.status} (exit ${run.exitCode ?? 'unavailable'})`) : unmeasured(`Run ${check.run} was ${run.status}.`);
    },
    describe: check => `Run ${check.run} passes`,
  },
  read: {
    problem: check => pathProblem(check.path),
    read: ({path}, report) => {
      const result = report.reads?.files[path];
      if (!result?.state) return unmeasured('No repository read measurement for this file.');
      return within(result.state === 'current',result.state === 'none' ? 'No recorded read' : result.state+' read');
    },
    describe: check => 'A current whole-file read of '+check.path,
  },
  imported: {
    problem: check => pathProblem(check.path),
    read: ({path}, report) => {
      const file = report.files.find(f => f.path === path), result = report.orphans;
      if (!result || !file || result.unscanned.includes(path)) return unmeasured('This file has no static import measurement.');
      if (file.role !== 'source' && !report.tools.some(t => t.family === 'imports' && t.paths?.includes(path))) return unmeasured('The skeleton did not scan this file.');
      const candidate = result.candidates.find(c => c.path === path);
      return within(!candidate,candidate?.reason ?? 'Scanned and outside the orphan candidate list.');
    },
    describe: check => `${check.path} is scanned and outside the orphan candidate list`,
  },
  'doc-claims': {
    problem: check => pathProblem(check.doc) ?? (check.atMost === undefined ? null : maxProblem(check.atMost)),
    read: (check, report) => {
      if (!report.docs?.files.includes(check.doc)) return unmeasured('This document was not checked.');
      const claims = report.docs.claims.filter(c => c.doc === check.doc);
      if (!claims.length) return unmeasured('No claims were checked in this document.');
      const count = claims.filter(c => !c.resolves).length;
      return within(count <= (check.atMost ?? 0),`${count} unresolved documentation claims`);
    },
    describe: check => `At most ${check.atMost ?? 0} unresolved claims in ${check.doc}`,
  },
  convention: {
    problem: (check, report) => report.conventions?.rules.some(rule => rule.id === check.rule && rule.status === 'confirmed' && !rule.retired)
      ? maxProblem(check.atMost) : `needs a confirmed, active convention: ${check.rule}. Withdraw this fix if the rule is retired or missing.`,
    read: (check, report) => {
      const result = report.conventions?.results.find(result => result.id === check.rule);
      if (!result) return unmeasured('Convention unmeasured.');
      const missed = result.unscanned.length;
      const gap = missed ? ` · ${missed} ${missed === 1 ? 'file' : 'files'} not scanned` : '';
      if (result.state === 'unmeasured') return unmeasured(result.note + gap);
      const value = `${result.deviants.length} deviants${gap}`;
      return missed && result.deviants.length <= check.atMost ? unmeasured(value) : within(result.deviants.length <= check.atMost,value);
    },
    describe: check => `At most ${check.atMost} deviants from convention ${check.rule}`,
  },
  review: {
    problem: (check, report) => {
      const verdict = check.verdict;
      if (!verdict) return null;
      if (!text(verdict.sourceDigest) || !['open', 'met'].includes(verdict.state) || !text(verdict.note) || !Array.isArray(verdict.evidence) || !verdict.evidence.length) return 'needs a verdict with a snapshot, a state, a note and cited lines';
      // A verdict for another snapshot is ignored when observed, so only the current one's lines can be checked.
      if (verdict.sourceDigest !== report.sourceDigest) return null;
      const index = verdict.evidence.findIndex((loc: Location | null) => !cited(loc, report));
      if (index < 0) return null;
      const loc = verdict.evidence[index];
      return `cites ${loc?.path}:${loc?.line}, which is not in this snapshot`;
    },
    read: (check, report) => check.verdict?.sourceDigest === report.sourceDigest ? within(check.verdict.state === 'met', check.verdict.note) : unmeasured('Needs re-review on this snapshot.'),
    describe: () => 'Agent re-review, bound to each snapshot',
  },
};

export function kindFor<Kind extends FixCheck['kind']>(check: Readonly<{ kind: Kind }>): CheckKind<Extract<FixCheck, { kind: Kind }>> {
  return checkKinds[check.kind];
}
