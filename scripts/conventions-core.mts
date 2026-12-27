import { cited, text } from './check-kinds.mts';
import type { Convention, ConventionFile, ConventionResult, Detector, ImportInventory, Location, Report, SourceFile, StaticImport } from './model.mts';

type MatchLines = (pattern: string, lines: readonly (readonly string[])[]) => readonly (readonly boolean[])[] | null;
type Context = Readonly<{ matchLines: MatchLines; report: Report; imports: ImportInventory; matches: (path: string, glob: string) => boolean }>;
type Reading = Omit<Extract<ConventionResult, {state: 'measured' | 'judged'}>, 'id'> | Omit<Extract<ConventionResult, {state: 'unmeasured'}>, 'id'>;
type DetectorKind<D> = Readonly<{
  problem: (detector: D, report?: Report) => string | null;
  read: (detector: D, context: Context) => Reading;
  describe: (detector: D) => string;
}>;
const unmeasured = (note: string, unscanned: readonly string[] = []): Reading => ({ state: 'unmeasured', conforming: null, deviants: null, unscanned, note });
const strings = (value: unknown) => Array.isArray(value) && value.length > 0 && value.every(text);
const filesProblem = (files: unknown) => strings(files) ? null : 'needs a non-empty list of file globs';
const exceptProblem = (except: unknown) => except === undefined || strings(except) ? null : 'needs a non-empty list of exception globs';
function regexProblem(expression: unknown) {
  if (typeof expression !== 'string' || expression.length > 200) return 'needs a regular expression of at most 200 characters';
  try { new RegExp(expression); return null; } catch { return 'has an invalid regular expression'; }
}
type FileScope = Readonly<{ files?: readonly string[]; except?: readonly string[] }>;
const scope = ({report, matches}: Context, {files,except}: FileScope) => report.files.filter(f => f.role !== 'support' && (files ? files.some(g => matches(f.path,g)) : f.role === 'source') && !except?.some(g => matches(f.path,g)));
const describeScope = ({files,except}: FileScope) => (files?.join(', ') ?? 'source files') + (except ? ` (except ${except.join(', ')})` : '');
type FileReading = Readonly<{ conforming: boolean; lines: readonly number[] }>;
function count(files: readonly SourceFile[], read: (file: SourceFile, index: number) => FileReading | null): Reading {
  if (!files.length) return unmeasured('No source or test file matched the scope.');
  const rows = files.map((file,i) => ({ path: file.path, reading: read(file,i) }));
  const unscanned = rows.filter(row => !row.reading).map(row => row.path);
  if (unscanned.length === files.length) return unmeasured('The import skeleton could not scan any file in scope.', unscanned);
  return { state: 'measured', conforming: rows.filter(row => row.reading?.conforming).length,
    deviants: rows.flatMap(({path,reading}) => reading?.lines.map(line => ({path,line})) ?? []), unscanned,
    note: unscanned.length ? 'Counts cover the scanned files only.' : '' };
}
function regexReading(d: Extract<Detector,{kind:'pattern' | 'naming'}>, c: Context): Reading {
  const files = scope(c,d), naming = d.kind === 'naming';
  const lines = files.map(f => naming ? [f.path.split('/').at(-1)!] : f.source ? f.source.replace(/\r?\n$/,'').split(/\r?\n/) : []);
  const matches = c.matchLines(naming ? d.pattern : d.forbid,lines);
  if (!matches) return unmeasured('the pattern did not finish within one second',files.map(f => f.path));
  return count(files,(_,i) => {
    const deviants = matches[i].flatMap((match,line) => match !== naming ? [line+1] : []);
    return { conforming: !deviants.length, lines: deviants };
  });
}
function importReading(context: Context, files: readonly SourceFile[], { banned, canonical }: Readonly<{ banned: (site: StaticImport) => boolean; canonical?: (site: StaticImport) => boolean }>) {
  return count(files.filter(f => context.imports.has(f.path)), file => {
    const sites = context.imports.get(file.path);
    if (!sites) return null;
    const lines = sites.filter(banned).map(site => site.line);
    return { lines, conforming: !lines.length && (!canonical || sites.some(canonical)) };
  });
}
const packageMatches = (name: string, spec: string) => name === spec || (spec.endsWith('/*') && name.startsWith(spec.slice(0,-1)));
function matchesSpecifier(site: StaticImport, spec: string, context: Context) {
  if (site.local) return site.resolved !== null && context.matches(site.resolved, spec);
  return packageMatches(site.specifier,spec);
}
export const detectorKinds: { readonly [K in Detector['kind']]: DetectorKind<Extract<Detector,{kind: K}>> } = {
  'import-ban': {
    problem: d => filesProblem(d.files) ?? exceptProblem(d.except) ?? (text(d.specifier) ? null : 'needs a specifier'),
    read: (d,c) => importReading(c,scope(c,d),{banned:s => matchesSpecifier(s,d.specifier,c)}),
    describe: d => `Files matching ${describeScope(d)} must not import ${d.specifier}.`,
  },
  'one-of': {
    problem: d => (d.files === undefined ? null : filesProblem(d.files)) ?? exceptProblem(d.except) ?? (text(d.canonical) && strings(d.alternatives) ? null : 'needs a canonical specifier and alternatives') ??
      (d.alternatives.some(a => packageMatches(d.canonical,a) || packageMatches(a,d.canonical)) ? 'has overlapping canonical and alternative specifiers' : null),
    read: (d,c) => importReading(c,scope(c,d),{banned:s => d.alternatives.some(a => matchesSpecifier(s,a,c)),canonical:s => matchesSpecifier(s,d.canonical,c)}),
    describe: d => `In ${describeScope(d)}, use ${d.canonical} for this concern and avoid ${d.alternatives.join(', ')}.`,
  },
  layer: {
    problem: (d,report) => {
      if (!text(d.from) || !text(d.to)) return 'needs from and to lane ids';
      const unknown = [d.from,d.to].find(id => report?.map && !report.map.doc.lanes.some(l => l.id === id));
      return unknown ? `names unknown lane ${unknown}` : null;
    },
    read: (d,c) => {
      if (!c.report.map) return unmeasured('This rule needs an authored map.');
      const owners = new Map(c.report.map.doc.nodes.filter(n => n.delta !== 'removed').flatMap(n => n.files.map(f => [f.path,n.lane] as const)));
      return importReading(c,c.report.files.filter(f => f.role !== 'support' && owners.get(f.path) === d.from),{banned:s => !!s.resolved && owners.get(s.resolved) === d.to});
    },
    describe: d => `Files in lane ${d.from} must not import files in lane ${d.to}.`,
  },
  naming: {
    problem: d => filesProblem(d.files) ?? exceptProblem(d.except) ?? regexProblem(d.pattern),
    read: regexReading,
    describe: d => `Basenames matching the scope ${describeScope(d)} must match ${d.pattern}.`,
  },
  pattern: {
    problem: d => filesProblem(d.files) ?? exceptProblem(d.except) ?? regexProblem(d.forbid),
    read: regexReading,
    describe: d => `No line in ${describeScope(d)} may match ${d.forbid}.`,
  },
  judged: {
    problem: ({verdict},report) => {
      if (verdict === undefined) return null;
      if (!verdict || !text(verdict.sourceDigest) || !text(verdict.note) || !Number.isSafeInteger(verdict.conforming) || verdict.conforming < 0 || !Array.isArray(verdict.deviants)) return 'has an invalid judged verdict';
      if (!report) return verdict.deviants.every((loc: Location) => cited(loc)) ? null : 'has an invalid judged verdict';
      return verdict.sourceDigest === report.sourceDigest && verdict.deviants.some((loc: Location) => !cited(loc,report) || report.files.find(f => f.path === loc.path)?.role === 'support') ? 'verdict cites a location outside the source or test snapshot' : null;
    },
    read: ({verdict},{report}) => !report.files.some(f => f.role !== 'support') ? unmeasured('No source or test file matched the scope.') : verdict?.sourceDigest === report.sourceDigest
      ? { state:'judged',conforming:verdict.conforming,deviants:verdict.deviants,unscanned:[],note:verdict.note }
      : unmeasured('Needs re-review on this snapshot.'),
    describe: () => "The agent reviews the convention and cites each deviant on this snapshot.",
  },
};
export function detectorFor<K extends Detector['kind']>(detector: Readonly<{kind: K}>): DetectorKind<Extract<Detector,{kind: K}>> {
  return detectorKinds[detector.kind];
}

function isoTimestamp(value: unknown): boolean {
  if (!text(value) || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(value) || !Number.isFinite(Date.parse(value))) return false;
  // Date.parse normalizes an impossible day into the next month.
  const day = value.slice(0,10);
  return new Date(day).toISOString().startsWith(day);
}
function checkRule(rule: Convention, report: Report) {
  if (typeof rule?.id !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(rule.id)) throw Error('Invalid convention id');
  const fail = (reason: string) => { throw Error(`Convention ${rule.id} ${reason}`); };
  if (!text(rule.concern) || !text(rule.statement)) fail('needs a concern and a statement');
  const snapshot = rule.retired ? undefined : report;
  if (!cited(rule.example,snapshot)) fail('needs a canonical example in this snapshot');
  if (!['proposed','confirmed'].includes(rule.status)) fail('needs proposed or confirmed status');
  if (rule.retired !== undefined && !text(rule.retired)) fail('needs a reason for retirement');
  if (rule.status === 'confirmed' && (!text(rule.confirmedBy) || !isoTimestamp(rule.confirmedAt))) fail('needs confirmedBy and an ISO confirmedAt');
  const d = rule.detector;
  if (typeof d?.kind !== 'string' || !Object.hasOwn(detectorKinds,d.kind)) fail('has an unknown detector kind');
  const problem = detectorFor(d).problem(d,snapshot);
  if (problem) fail(problem);
}
export function checkConventionFile(file: ConventionFile) {
  if (file.version !== 1 || !Array.isArray(file.rules)) throw Error('Conventions must be version 1 with a rules array');
}
export function evaluateConventions(file: ConventionFile, context: Context): readonly ConventionResult[] {
  const seen = new Set<string>();
  return (file.rules as readonly Convention[]).flatMap(rule => {
    checkRule(rule,context.report);
    if (seen.has(rule.id)) throw Error(`Duplicate convention ${rule.id}`);
    seen.add(rule.id);
    return rule.retired ? [] : [{ id:rule.id,...detectorFor(rule.detector).read(rule.detector,context) }];
  });
}
