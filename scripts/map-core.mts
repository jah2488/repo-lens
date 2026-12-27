import { sourceLineCount } from './core.mts';
import ts from 'typescript';
import { posix } from 'node:path';
import { formatIssues, safeParseGraphDoc, type GraphDocInput } from '@coldtea/pr-lens-schema';
import { attributedLines } from './reads-core.mts';
import { fileCountEvidence } from './measurement-state.mts';
import type { Finding, ImportInventory, MapReport, NodeSignals, Report, SourceFile } from './model.mts';

// The agent authors a PR Lens document without the fields Repo Lens derives: deltas, provenance and lenses.
type Authored<T> = Omit<T, 'delta' | 'badges'> & { removed?: boolean };
type Items<K extends 'nodes' | 'edges' | 'flows'> = NonNullable<GraphDocInput[K]>[number];
type FlowInput = Omit<Items<'flows'>, 'delta' | 'messages'> & { messages: readonly Authored<Items<'flows'>['messages'][number]>[] };
type ModelInput = NonNullable<GraphDocInput['dataModel']>;
type TableInput = Omit<Authored<ModelInput['tables'][number]>, 'columns'> & { columns: readonly Omit<ModelInput['tables'][number]['columns'][number], 'delta' | 'previousType'>[] };
export type MapInput = Readonly<{
  sourceDigest: string; title: string; summary?: string; limitations: readonly string[];
  lanes: readonly Omit<GraphDocInput['lanes'][number], 'delta'>[];
  nodes: readonly Authored<Items<'nodes'>>[]; edges: readonly Authored<Items<'edges'>>[]; flows?: readonly FlowInput[];
  dataModel?: Readonly<{ stores: readonly Omit<ModelInput['stores'][number], 'delta'>[]; tables: readonly TableInput[]; relations?: readonly Omit<NonNullable<ModelInput['relations']>[number], 'delta'>[] }>;
  layout?: GraphDocInput['layout'];
}>;
type Range = readonly [start: number, end: number];
/** A `deleted` hunk spans the two head lines the removed text sat between. */
export type Hunk = readonly [start: number, end: number, kind: 'inserted' | 'rewritten' | 'deleted'];
export type Diff = Readonly<{
  ref: string; sha: string; basePaths: readonly string[];
  /** Line counts at the base commit, for files that removed elements cite. */
  baseLines: Readonly<Record<string, number>>;
  /** Head-side hunks per changed file; a deleted file has none. */
  changed: Readonly<Record<string, readonly Hunk[]>>;
  /** Base-side line ranges the change deleted or rewrote. */
  erased: Readonly<Record<string, readonly Range[]>>;
}>;
export type ImportEdge = Readonly<{ from: string; to: string; line: number }>;
type Cite = Readonly<{ path: string; startLine?: number; endLine?: number }>;
type Citable = Readonly<{ id: string; removed?: boolean; files?: readonly Cite[] }>;
type Delta = 'added' | 'modified' | 'removed' | 'unchanged';
type Specifier = Readonly<{ name: string; line: number; local: boolean }>;

// File paths are untrusted keys: a lookup must never reach Object.prototype.
const own = <T,>(record: Readonly<Record<string, T>>, key: string): T | undefined => Object.hasOwn(record, key) ? record[key] : undefined;
const isScript = (path: string) => /\.[cm]?[jt]sx?$/.test(path);
const scriptExtensions = ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs'];

/** An import whose bindings are all types is erased at build time and joins nothing at runtime. */
const erased = (clause: ts.ImportClause | undefined) => !!clause && (clause.isTypeOnly || (!clause.name && !!clause.namedBindings && ts.isNamedImports(clause.namedBindings) && clause.namedBindings.elements.length > 0 && clause.namedBindings.elements.every(element => element.isTypeOnly)));
function scriptImports(file: SourceFile): Specifier[] | null {
  const tree = ts.createSourceFile(file.path, file.source, ts.ScriptTarget.Latest);
  // The parser recovers a partial tree after syntax errors. It cannot establish absence in that file.
  if ('parseDiagnostics' in tree && Array.isArray(tree.parseDiagnostics) && tree.parseDiagnostics.length) return null;
  return tree.statements.flatMap(statement => {
    const runtime = ts.isImportDeclaration(statement) ? !erased(statement.importClause) : ts.isExportDeclaration(statement) && !statement.isTypeOnly &&
      !(statement.exportClause && ts.isNamedExports(statement.exportClause) && statement.exportClause.elements.length && statement.exportClause.elements.every(element => element.isTypeOnly));
    const target = (ts.isImportDeclaration(statement) || ts.isExportDeclaration(statement)) && statement.moduleSpecifier;
    return runtime && target && ts.isStringLiteral(target) ? [{ name: target.text, local: /^\.{1,2}(?:\/|$)/.test(target.text), line: tree.getLineAndCharacterOfPosition(target.getStart(tree)).line + 1 }] : [];
  });
}
function rubyImports(file: SourceFile): Specifier[] {
  const lines = file.source.split('\n');
  const commented = (index: number) => { const open = lines.slice(0, index + 1).findLastIndex(text => /^=begin\b/.test(text)); return open >= 0 && !lines.slice(open, index + 1).some(text => /^=end\b/.test(text)); };
  return lines.flatMap((text, index) => { const match = text.match(/^\s*(require_relative|require)[\s(]+(['"])([^'"]+)\2\s*\)?\s*(?:;|#|(?:if|unless)\b|$)/); return match && !commented(index) && !(match[2] === '"' && match[3].includes('#{')) ? [{ name: match[3], local: match[1] === 'require_relative', line: index + 1 }] : []; });
}
const substitutions = new Map(Object.entries({'.mjs':['.mts','.mjs'],'.cjs':['.cts','.cjs'],'.js':['.ts','.tsx','.js','.jsx'],'.jsx':['.tsx','.jsx']}));
/** Each file has its literal import sites, an empty scan, or null when the skeleton could not scan it. */
export function staticImports(files: readonly SourceFile[]): ImportInventory {
  const paths = new Set(files.map(file => file.path));
  const candidates = (from: string, name: string) => {
    const target = posix.join(posix.dirname(from), name);
    if (!isScript(from)) return [target, `${target}.rb`].filter(path => path.endsWith('.rb'));
    const ext = posix.extname(target), extensions = substitutions.get(ext);
    if (extensions) return extensions.map(suffix => target.slice(0,-ext.length) + suffix);
    return [target, ...scriptExtensions.flatMap(ext => [target + ext, posix.join(target, 'index' + ext)])];
  };
  return new Map(files.filter(file => !/\.d\.[cm]?ts$/.test(file.path)).map(file => {
    const ruby = file.path.endsWith('.rb');
    const sites = isScript(file.path) ? scriptImports(file) : ruby ? rubyImports(file) : null;
    return [file.path, sites?.map(({ name, line, local }) => ({ specifier: name, line, local,
      resolved: local ? candidates(file.path, name).find(path => paths.has(path)) ?? null : null })) ?? null];
  }));
}

export function importEdges(files: readonly SourceFile[], imports = staticImports(files)): ImportEdge[] {
  // Map edges join code in the importer's language. Conventions can also name an inventoried asset.
  const edges = [...imports].flatMap(([from, sites]) => (sites ?? []).flatMap(({ resolved: to, line }) =>
    to && to !== from && (isScript(from) ? isScript(to) : to.endsWith('.rb')) ? [{ from, to, line }] : []));
  return edges.filter((edge, index) => edges.findIndex(other => other.from === edge.from && other.to === edge.to) === index).sort((a, b) => a.from < b.from ? -1 : a.from > b.from ? 1 : a.line - b.line);
}

/** Reads `git diff -U0` made with a/ and b/ prefixes. Paths git C-quotes (quotes, backslashes, control characters) stay unmatched. */
export function parseHunks(diff: string): Pick<Diff, 'changed' | 'erased'> {
  const changed = new Map<string, Hunk[]>(), gone = new Map<string, Range[]>();
  const side = (text: string) => text.slice(4).replace(/\t$/, '').slice(2);
  // Header lines count only before a file's first hunk; after it, the same prefixes are content.
  let header = false, old = '', current = '', deleted = false;
  for (const text of diff.split('\n')) {
    if (text.startsWith('diff --git ')) header = true;
    else if (header && text.startsWith('--- ')) old = side(text);
    else if (header && text.startsWith('+++ ')) { deleted = text === '+++ /dev/null'; current = deleted ? old : side(text); changed.set(current, changed.get(current) ?? []); gone.set(current, gone.get(current) ?? []); }
    else {
      const hunk = text.match(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/);
      if (!hunk || !changed.has(current)) continue;
      header = false;
      const [from, lost, to, gained] = [Number(hunk[1]), Number(hunk[2] ?? 1), Number(hunk[3]), Number(hunk[4] ?? 1)];
      if (lost) gone.get(current)!.push([from, from + lost - 1]);
      if (gained) changed.get(current)!.push([to, to + gained - 1, lost ? 'rewritten' : 'inserted']);
      else if (!deleted) changed.get(current)!.push([to, to + 1, 'deleted']);
    }
  }
  return { changed: Object.fromEntries(changed), erased: Object.fromEntries(gone) };
}

const derived = ['delta', 'previousType', 'changedPaths', 'badges', 'before'];
function authoredOnly(value: unknown, at: string): void {
  if (Array.isArray(value)) value.forEach((item, index) => authoredOnly(item, `${at}[${index}]`));
  else if (value && typeof value === 'object') for (const [key, item] of Object.entries(value)) {
    if (derived.includes(key)) throw new Error(`Agent map carries "${key}" at ${at}; change marks and badges are derived by the collector and cannot be authored`);
    // Sample traffic is arbitrary JSON and may use any key.
    if (key !== 'sample') authoredOnly(item, `${at}.${key}`);
  }
}
/** Cheap checks that need no Git: run before the base ref is read. */
export function checkMap(input: MapInput, sourceDigest: string): void {
  if (!input || input.sourceDigest !== sourceDigest) throw new Error('Agent map belongs to a different source snapshot');
  for (const key of ['lanes', 'nodes', 'edges', 'limitations'] as const) if (!Array.isArray(input[key])) throw new Error(`Agent map needs an "${key}" array`);
  authoredOnly(input, 'map');
}

type Context = Readonly<{ files: ReadonlyMap<string, SourceFile>; diff?: Diff; base: ReadonlySet<string> }>;
const linesOf = (cite: Cite) => Array.from({ length: (cite.endLine ?? cite.startLine!) - cite.startLine! + 1 }, (_, index) => cite.startLine! + index);
const touches = (cite: Cite, ranges: readonly Range[]) => ranges.some(([start, end]) => (cite.startLine ?? 1) <= end && (cite.endLine ?? cite.startLine ?? Infinity) >= start);

function citations({ label, item, needsLine }: Readonly<{ label: string; item: Citable; needsLine: boolean }>, { files, diff }: Context): readonly Cite[] {
  const cites = item.files ?? [];
  if (item.removed && !diff) throw new Error(`${item.id} is marked removed but no base ref was compared`);
  if (needsLine && !cites.some(cite => cite.startLine)) throw new Error(`Map ${label} ${item.id} needs a line citation`);
  for (const cite of cites) {
    const last = item.removed ? own(diff!.baseLines, cite.path) : files.has(cite.path) ? sourceLineCount(files.get(cite.path)!.source) : undefined;
    if (last === undefined || (cite.endLine ?? cite.startLine ?? 0) > last || (cite.endLine ?? Infinity) < (cite.startLine ?? 1)) throw new Error(`Invalid ${item.removed ? 'base' : 'map'} citation: ${cite.path}:${cite.startLine ?? 1}`);
  }
  // A removal the diff does not show would let a live element be drawn as gone.
  if (item.removed && !cites.some(cite => !files.has(cite.path) || touches(cite, own(diff!.erased, cite.path) ?? []))) throw new Error(`${item.id} is marked removed but the change erased none of its cited base lines`);
  return cites;
}
/** New when every cited line was inserted; changed when any cited line was inserted or rewritten, or text between them was deleted. */
function citedDelta(cites: readonly Cite[], { diff, base }: Context): Delta {
  if (!diff) return 'unchanged';
  const marks = cites.filter(cite => cite.startLine).flatMap(cite => {
    if (!base.has(cite.path)) return linesOf(cite).map(() => 'inserted' as const);
    const hunks = own(diff.changed, cite.path) ?? [], last = cite.endLine ?? cite.startLine!;
    const cut = hunks.some(([start, end, kind]) => kind === 'deleted' && cite.startLine! <= start && last >= end);
    return [...linesOf(cite).map(line => hunks.find(([start, end, kind]) => kind !== 'deleted' && line >= start && line <= end)?.[2]), ...(cut ? ['deleted' as const] : [])];
  });
  return marks.length && marks.every(mark => mark === 'inserted') ? 'added' : marks.some(Boolean) ? 'modified' : 'unchanged';
}
const elementDelta = (label: string, item: Citable, context: Context): Delta => { const cites = citations({ label, item, needsLine: true }, context); return item.removed ? 'removed' : citedDelta(cites, context); };

function ownership(input: MapInput, context: Context): ReadonlyMap<string, string> {
  const owner = new Map<string, string>();
  for (const node of input.nodes) for (const cite of citations({ label: 'node', item: node, needsLine: false }, context)) {
    if (node.removed) continue;
    if (owner.has(cite.path) && owner.get(cite.path) !== node.id) throw new Error(`${cite.path} belongs to both ${owner.get(cite.path)} and ${node.id}`);
    owner.set(cite.path, node.id);
  }
  return owner;
}
function tableDeltas(input: MapInput, context: Context) {
  return (input.dataModel?.tables ?? []).map(({ removed, ...table }) => {
    const cites = citations({ label: 'table', item: { ...table, removed }, needsLine: true }, context);
    const columns = (table.columns ?? []).map(column => {
      const word = new RegExp(`(^|[^A-Za-z0-9_])${column.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^A-Za-z0-9_]|$)`);
      const named = removed ? [] : cites.filter(cite => cite.startLine).flatMap(cite => linesOf(cite).filter(line => word.test(context.files.get(cite.path)!.source.split('\n')[line - 1])).map(line => ({ path: cite.path, startLine: line })));
      if (!removed && !named.length) throw new Error(`Column ${column.name} of ${table.id} is absent from its cited lines`);
      return { ...column, delta: removed ? 'removed' as const : citedDelta(named, context) === 'added' ? 'added' as const : 'unchanged' as const };
    });
    return { ...table, columns, delta: removed ? 'removed' as const : citedDelta(cites, context) };
  });
}
function nodeAgentLines(files:readonly SourceFile[],report:Report) {
  const sources = files.filter(f => f.role === 'source');
  const lines = sources.map(f => report.provenance?.files[f.path]?.lines);
  if (!lines.length || !lines.every(l => l != null)) return null;
  return {covered:lines.reduce((n,l) => n+l.agent,0),total:lines.reduce((n,l) => n+attributedLines(l),0)};
}

function nodeSignals(paths: ReadonlySet<string>, report: Report, findings: readonly Finding[] | null): NodeSignals {
  const owned = report.files.filter(file => paths.has(file.path));
  const covered = owned.flatMap(file => file.coverage ? [file.coverage.metrics.lines] : []), scored = owned.filter(file => file.functions?.length);
  const scans = owned.map(file => fileCountEvidence(report, file.path).diagnostics);
  return {
    files: owned.length, ...(report.provenance !== undefined && {agentLines:nodeAgentLines(owned,report)}),
    coverage: covered.length ? { covered: covered.reduce((sum, item) => sum + item.covered, 0), total: covered.reduce((sum, item) => sum + item.total, 0), files: covered.length } : null,
    complexity: scored.length ? { max: Math.max(...scored.flatMap(file => (file.functions ?? []).map(fn => fn.complexity))), files: scored.length } : null,
    churn: owned.length && owned.every(file => file.churn) ? owned.reduce((sum, file) => sum + file.churn!.commits, 0) : null,
    findings: findings ? findings.filter(finding => finding.evidence.some(location => paths.has(location.path))).length : null,
    // A node count is measured only when a completed scan covered every one of its files.
    diagnostics: scans.length && scans.every(scan => scan.state === 'measured') ? scans.reduce((sum, scan) => sum + scan.value!, 0) : null,
  };
}

export type MapOptions = Readonly<{ diff?: Diff; importsByFile?: ImportInventory }>;

export function buildMap(input: MapInput, report: Report, options: MapOptions = {}): MapReport {
  const { diff, importsByFile } = options;
  checkMap(input, report.sourceDigest);
  const context: Context = { files: new Map(report.files.map(file => [file.path, file])), diff, base: new Set(diff?.basePaths) };
  const owner = ownership(input, context);
  const edges = input.edges.map(({ removed, ...edge }) => ({ ...edge, delta: elementDelta('edge', { ...edge, removed }, context) }));
  const nodes = input.nodes.map(({ removed, ...node }) => {
    const paths = (node.files ?? []).map(cite => cite.path), touching = edges.filter(edge => edge.delta !== 'removed' && (edge.from === node.id || edge.to === node.id));
    // A node with no files, such as an external service, is new when everything that reaches it is new.
    const isNew = paths.length ? paths.every(path => !context.base.has(path)) : touching.length > 0 && touching.every(edge => edge.delta === 'added');
    const delta: Delta = removed ? 'removed' : !diff ? 'unchanged' : isNew ? 'added' : paths.some(path => !context.base.has(path) || Object.hasOwn(diff.changed, path)) ? 'modified' : 'unchanged';
    return { ...node, delta };
  });
  const flows = (input.flows ?? []).map(flow => {
    const messages = (flow.messages ?? []).map(({ removed, ...message }) => ({ ...message, delta: elementDelta('flow step', { ...message, removed }, context) }));
    const all = (delta: Delta) => messages.length > 0 && messages.every(message => message.delta === delta);
    return { ...flow, messages, delta: all('added') ? 'added' as const : all('removed') ? 'removed' as const : all('unchanged') ? 'unchanged' as const : 'modified' as const };
  });
  const tables = tableDeltas(input, context);
  const columnDelta = (end: Readonly<{ table: string; column: string }>) => tables.find(table => table.id === end.table)?.columns.find(column => column.name === end.column)?.delta;
  const dataModel = input.dataModel && { stores: input.dataModel.stores, tables, relations: (input.dataModel.relations ?? []).map(relation => ({ ...relation, delta: columnDelta(relation.from) ?? 'unchanged' })) };

  const commit = /^[0-9a-f]{7,40}$/.test(report.commit) ? report.commit : '0000000';
  const parsed = safeParseGraphDoc({
    schemaVersion: '0.3.1', kind: 'graph', title: input.title, ...(input.summary ? { summary: input.summary } : {}),
    lenses: ['architecture', ...(flows.length ? ['data-flow'] : []), ...(dataModel ? ['data-model'] : [])],
    // Local audits have no forge identity; the placeholders keep source paths off any real host.
    provenance: { repo: { owner: 'local', name: report.name.slice(0, 128) || 'repository', host: 'localhost' }, base: diff ? { sha: diff.sha, ref: diff.ref } : { sha: commit }, head: { sha: commit }, generator: { name: 'repo-lens' } },
    lanes: input.lanes, nodes, edges, flows, ...(dataModel ? { dataModel } : {}),
    ...(input.layout ? { layout: input.layout } : {}),
  });
  if (!parsed.ok) throw new Error(`Invalid agent map: ${formatIssues(parsed.error.issues)}`);

  const live = input.edges.filter(edge => !edge.removed);
  const imports = importEdges(report.files, importsByFile).flatMap(edge => owner.has(edge.from) && owner.has(edge.to) && owner.get(edge.from) !== owner.get(edge.to) ? [{ from: owner.get(edge.from)!, to: owner.get(edge.to)!, example: { path: edge.from, line: edge.line } }] : []);
  const missing = imports.filter(item => !live.some(edge => (edge.from === item.from && edge.to === item.to) || (edge.from === item.to && edge.to === item.from)));
  const findings = report.review ? [...report.review.principles, ...report.review.patterns] : null;
  return {
    doc: parsed.value, base: diff ? { ref: diff.ref, sha: diff.sha } : null,
    signals: Object.fromEntries(input.nodes.filter(node => !node.removed).map(node => [node.id, nodeSignals(new Set((node.files ?? []).map(cite => cite.path)), report, findings)])),
    basis: Object.fromEntries(live.map(edge => [edge.id, imports.some(item => item.from === edge.from && item.to === edge.to) ? 'measured' as const : 'source-supported' as const])),
    unmapped: missing.filter((item, index) => missing.findIndex(other => other.from === item.from && other.to === item.to) === index).map(item => ({ from: item.from, to: item.to, count: missing.filter(other => other.from === item.from && other.to === item.to).length, example: item.example })),
    unowned: report.files.filter(file => file.role === 'source' && !owner.has(file.path)).map(file => file.path),
    limitations: [...input.limitations,
      'The measured skeleton covers top-level JS/TS import and export-from statements with relative paths, and Ruby require_relative. Type-only imports, dynamic import(), require(), package imports, path aliases, runtime calls and other languages are unmeasured, so a source-supported edge rests on its cited lines alone.',
      'Flow order, lane grouping and table shapes are agent judgment checked against cited lines; column names must appear in the cited range, their types are not verified.',
      'Node coverage and complexity cover only the files that were measured, and say how many. File changes sum each file\'s commits in the churn window, so one commit touching two files counts twice.',
      ...(diff ? [`Change marks compare the working tree with ${diff.ref} (${diff.sha.slice(0, 12)}): an element is added when every cited line was inserted, and changed when any cited line was inserted or rewritten or text inside the cited range was deleted. A rewritten line cannot establish that its element is new. A renamed or moved file reads as added. Removed elements are agent-declared and must cite base lines the change erased; removed columns and changed column types are not derived.`] : [])],
  };
}
