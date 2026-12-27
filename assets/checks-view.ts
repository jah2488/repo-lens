type GridColumn = Readonly<{ label: string; numeric?: boolean; wide?: boolean; sortable?: boolean }>;
type GridRow = Readonly<{ cells: readonly string[]; sort: readonly (number | string | null)[]; text: string }>;
// `paged` marks a spec whose rows the spec already limited, so the grid adds no cap of its own.
type GridSpec = Readonly<{ limit?: number; label?:string; note: string; columns: readonly GridColumn[]; rows: readonly GridRow[]; none: string; extra?: string; paged?: boolean }>;
type CheckHelpers = Readonly<{
  escape: Escape; report: AuditReport; sourceFiles: readonly SourceFile[]; rows: ReadonlyMap<string, FileInsight>;
  sourceButton: SourceButton; status: (value: string) => string;
}>;
type CheckSort = Readonly<{ column: number; descending: boolean }>;
type CheckMode = 'complexity' | 'cognitive' | 'flog' | 'churn' | 'folders' | 'pairs' | 'clones' | 'ruby' | 'static';

// Key order is the order the segmented control shows.
const checkModes: Readonly<Record<CheckMode, string>> = { complexity: 'Cyclomatic', cognitive: 'Cognitive', flog: 'Flog TS', churn: 'Churn', folders: 'Folder activity', pairs: 'Edited together', clones: 'Duplication', ruby: 'Flog / Flay', static: 'Static analysis' };
const isCheckMode = (value: string | undefined): value is CheckMode => value !== undefined && Object.hasOwn(checkModes, value);
// A By check list shows its worst rows first; Show all reveals the rest.
const checkRowCap = 50;
const unmeasuredDot = '<span class="num muted">·</span>';
const figure = (value: number | null | undefined, decimals = 0) => value === null || value === undefined ? unmeasuredDot : `<span class="num">${value.toFixed(decimals)}</span>`;
const percentOf = (count: Count | null | undefined) => { const share = RepoLensHealth.countShare(count); return share === null ? unmeasuredDot : `<span class="num">${Math.round(share)}%</span>`; };

// Every By check mode is data: columns, rows with sortable values, and a note saying what the numbers mean.
// `only` keeps the rows that cite one file, which is how a file page reuses the Duplication and Static analysis lists.
function checkSpec({ mode, helpers: h, filter = '', pairLimit = 100, only }: Readonly<{ mode: CheckMode; helpers: CheckHelpers; filter?: string; pairLimit?: number; only?: string }>): GridSpec {
  const { escape, report, sourceFiles, sourceButton } = h;
  const place = (path: string, line: number, end?: number) => `<span class="fdir">${escape(path)}:${line}${end ? `–${end}` : ''}</span>`;
  const named = ({ path, line, name, end }: Readonly<{ path: string; line: number; name: string; end?: number }>) => `<span class="cell-stack"><span>${sourceButton(path, { line, label: name, endLine: end })}</span>${place(path, line, end)}</span>`;
  const locations = (items: readonly { path: string; line: number; endLine?: number }[]) => `<span>${items.map(loc => sourceButton(loc.path, { line: loc.line, endLine: loc.endLine })).join('<br>')}</span>`;
  const commitsCell = (path: string, commits: number | undefined) => {
    const row = h.rows.get(path);
    return commits === undefined ? unmeasuredDot : row ? withTip({ text: String(commits), explain: RepoLensHealth.readingExplain(row, 'commits', 'Commits'), escape }) : figure(commits);
  };
  if (mode === 'flog') {
    const rows = sourceFiles.flatMap(file => (file.functions ?? []).flatMap((fn, index) => fn.flog ? [{ file, fn, index, score: fn.flog }] : [])).toSorted((a, b) => b.score.score - a.score.score);
    return {
      note: 'Flog TS v1 combines weighted assignments (A), control/suspension points (B), and calls/operators (C), with nesting premiums. Score = √(A² + B² + C²). Type-only syntax is excluded. Each function owns its body and defaults. These are heuristic units with uncalibrated thresholds; Ruby Flog scores use a different mapping. Click a score to inspect every contribution.',
      columns: [{ label: 'Function / source', wide: true }, { label: 'Flog TS', numeric: true }, { label: 'Assignments', numeric: true }, { label: 'Control', numeric: true }, { label: 'Operations', numeric: true }, { label: 'File churn', numeric: true }],
      rows: rows.map(({ file, fn, index, score }) => ({
        cells: [named({ path: file.path, line: fn.line, name: fn.name, end: fn.endLine }), `<span><button class="flog-explain file-button num" data-source="${escape(file.path)}" data-line="${fn.line}" data-end="${fn.endLine}" data-flog-index="${index}" aria-label="Explain Flog score for ${escape(fn.name)}">${score.score.toFixed(2)}</button></span>`, figure(score.assignments, 2), figure(score.branches, 2), figure(score.calls, 2), figure(file.churn?.commits)],
        sort: [fn.name, score.score, score.assignments, score.branches, score.calls, file.churn?.commits ?? null], text: `${fn.name} ${file.path}`.toLowerCase(),
      })),
      none: 'Flog TS was not measured in this snapshot. Run a fresh audit to add its evidence.',
    };
  }
  if (mode === 'churn') {
    return {
      note: `Commits and added/deleted lines since ${escape(report.churnSince.slice(0, 10))}, reachable from audited HEAD. Merge commits excluded; rename history is not followed.`,
      columns: [{ label: 'File', wide: true }, { label: 'Commits', numeric: true }, { label: 'Added', numeric: true }, { label: 'Deleted', numeric: true }, { label: 'Peak complexity', numeric: true }],
      rows: sourceFiles.toSorted((a, b) => (b.churn?.commits ?? -1) - (a.churn?.commits ?? -1)).map(file => {
        const peak = (file.functions ?? []).length ? Math.max(...(file.functions ?? []).map(fn => fn.complexity)) : null;
        return { cells: [`<span>${sourceButton(file.path)}</span>`, commitsCell(file.path, file.churn?.commits), figure(file.churn?.added), figure(file.churn?.deleted), figure(peak)], sort: [file.path, file.churn?.commits ?? null, file.churn?.added ?? null, file.churn?.deleted ?? null, peak], text: file.path.toLowerCase() };
      }),
      none: 'No churn was recorded for any source file.',
    };
  }
  if (mode === 'folders' || mode === 'pairs') {
    const activity = report.activity;
    const end = report.churnEnd ?? report.asOf ?? report.generatedAt;
    const partial = report.tools.find(tool => tool.name === 'Git churn')?.status === 'partial' ? ' Shallow history may omit commits.' : '';
    const window = `Non-merge commits touching captured files, ${escape(report.churnSince.slice(0, 10))} through ${escape(end.slice(0, 10))}.${partial}`;
    const unmeasured = 'Git activity was not recorded. Run a fresh audit with Git history available.';
    if (mode === 'folders') return {
      note: `${window} Each commit counts once per folder, including its descendants. Weeks count back from the end of the window.`,
      columns: [{ label: 'Folder', wide: true }, { label: 'Distinct commits', numeric: true }, { label: 'Weekly commits, oldest first', wide: true, sortable: false }],
      rows: Object.entries(activity?.folders ?? {}).map(([folder, weekly]) => {
        const commits = weeklyTotal(weekly);
        return { cells: [escape(folder), figure(commits), `<span class="num">${sparkSvg(RepoLensHealth.sparkPoints(weekly))} ${weekly.join(', ')}</span>`],
          sort: [folder, commits, weekly.join(', ')], text: folder.toLowerCase(), commits };
      }).sort((a, b) => b.commits - a.commits || a.text.localeCompare(b.text, 'en')),
      none: activity ? 'No captured files in subfolders.' : unmeasured,
    };
    const { pairs, total } = RepoLensHealth.frequentPairs(activity?.editGroups ?? [], filter, pairLimit);
    return {
      note: `${window} Ranked by shared commits, minimum two. Filter by either path.`,
      columns: [{ label: 'First file', wide: true, sortable: false }, { label: 'Second file', wide: true, sortable: false }, { label: 'Shared commits', numeric: true, sortable: false }],
      rows: pairs.map(({ first, second, commits }) => ({
        cells: [sourceButton(first, { line: 1, label: first }), sourceButton(second, { line: 1, label: second }), figure(commits)],
        sort: [first, second, commits], text: `${first} ${second}`.toLowerCase(),
      })),
      none: !activity ? unmeasured : filter ? 'No matching pair shared two commits.' : 'No captured file pair shared two commits in this window.',
      extra: total > pairs.length ? `Showing ${pairs.length} of ${total} matching pairs. <button class="btn btn--sm" data-more-pairs>Show more pairs</button>` : '',
      paged: true,
    };
  }
  if (mode === 'clones' && report.duplicates) {
    return {
      note:'Groups of mass 50 or greater. Each file counts a group once.',
      columns:[{label:'Locations',wide:true},{label:'Copies',numeric:true},{label:'Match'},{label:'Mass',numeric:true}],
      rows:report.duplicates.filter(g=>!only || g.locations.some(l=>l.path===only)).toSorted((a,b)=>b.mass-a.mass).map(group=>{
        const places = group.locations, match = group.identical?'Identical':'Similar';
        const more = places.length>2 ? `<details><summary>Show ${places.length-2} more</summary>${locations(places.slice(2))}</details>` : '';
        return {cells:[locations(places.slice(0,2))+more,figure(places.length),match,figure(group.mass)],
          sort:[places[0].path,places.length,match,group.mass],text:places.map(l=>l.path).join(' ').toLowerCase()};
      }),
      none:'No duplicate groups recorded. See Evidence for scan scope.',
    };
  }
  if (mode === 'clones') {
    return {
      note: 'jscpd lexical and structural candidates. AST similarity preserves operators and called function names while normalizing locals and literals. Inspect both sides before extracting shared knowledge.',
      columns: [{ label: 'First location', wide: true }, { label: 'Second location', wide: true }, { label: 'Method' }, { label: 'Lines', numeric: true }, { label: 'Tokens', numeric: true }],
      rows: report.clones.filter(pair => !only || pair.first.path === only || pair.second.path === only).toSorted((a, b) => b.tokens - a.tokens).map(pair => ({
        cells: [locations([pair.first]), locations([pair.second]), `<span>${pair.method === 'ast' ? `AST similarity ${((pair.similarity ?? 0) * 100).toFixed(1)}%` : 'Lexical'}</span>`, figure(pair.lines), figure(pair.tokens)],
        sort: [`${pair.first.path}:${pair.first.line}`, `${pair.second.path}:${pair.second.line}`, pair.method ?? null, pair.lines, pair.tokens], text: `${pair.first.path} ${pair.second.path}`.toLowerCase(),
      })),
      none: 'No duplicate matches recorded. Check analyzer status and scope in Evidence.',
    };
  }
  if (mode === 'static') {
    return {
      note: 'Deterministic diagnostics from the recorded repository checks. Tool severity is preserved; each claim still needs engineering judgment.',
      columns: [{ label: 'Severity' }, { label: 'Rule / tool' }, { label: 'Diagnostic', wide: true }, { label: 'Source', wide: true }],
      rows: (report.staticFindings ?? []).filter(item => !only || item.locations.some(loc => loc.path === only)).map(item => ({
        cells: [`<span>${escape(item.severity)}</span>`, `<span class="cell-stack"><span>${escape(item.rule)}</span><span class="fdir">${escape(item.tool)}</span></span>`, `<span>${escape(item.message)}</span>`, locations(item.locations)],
        sort: [item.severity, item.rule, item.message, item.locations[0]?.path ?? null], text: `${item.severity} ${item.rule} ${item.tool} ${item.message} ${item.locations.map(loc => loc.path).join(' ')}`.toLowerCase(),
      })),
      none: 'No diagnostics recorded. Absence does not establish a completed scan.',
    };
  }
  if (mode === 'ruby' && report.duplicates) {
    const rows = sourceFiles.flatMap(file=>(file.functions ?? []).flatMap(fn=>fn.bflog?[{file,fn,score:fn.bflog}]:[]));
    return {
      note:'bflog scores for languages outside JS and TS. Compare scores within this table.',
      columns:[{label:'Function / source',wide:true},...['Score','Assignments','Branches','Calls'].map(label=>({label,numeric:true}))],
      rows:rows.toSorted((a,b)=>b.score.score-a.score.score).map(({file,fn,score})=>{
        const parts = [score.score,score.assignments,score.branches,score.calls];
        return {cells:[named({...fn,path:file.path,end:fn.endLine}),...parts.map(n=>figure(n,1))],sort:[fn.name,...parts],text:(fn.name+' '+file.path).toLowerCase()};
      }),
      none:'No bflog scores recorded.',
    };
  }
  if (mode === 'ruby') {
    const tools = report.tools.filter(tool => ['Flog', 'Flay'].includes(tool.name)).map(tool => `<section class="evidence-block"><h2>${tool.name} ${h.status(tool.status)}</h2><p class="subtle">${escape(tool.detail)}</p></section>`).join('');
    const flay = report.ruby ? `<h2 class="h2" style="margin-top:16px">Flay structural matches</h2>${report.ruby.flay.toSorted((a, b) => b.mass - a.mass).map(item => `<article class="finding"><h3>${escape(item.name)} · mass ${item.mass}</h3>${item.locations.map(loc => sourceButton(loc.path, { line: loc.line, label: `${loc.path}:${loc.line}` })).join(' ')}</article>`).join('') || '<div class="empty">No structural matches in this scan.</div>'}` : '';
    return {
      note: tools ? '' : 'No Ruby analyzer was recorded.', extra: tools + flay,
      columns: [{ label: 'Method / source', wide: true }, { label: 'Score', numeric: true }],
      rows: (report.ruby?.flog ?? []).toSorted((a, b) => b.score - a.score).map(item => ({ cells: [named({ path: item.location.path, line: item.location.line, name: item.name, end: item.location.endLine }), figure(item.score, 2)], sort: [item.name, item.score], text: `${item.name} ${item.location.path}`.toLowerCase() })),
      none: 'No Flog method scores were recorded.',
    };
  }
  const cognitive = mode === 'cognitive';
  const rows = sourceFiles.flatMap(file => (file.functions ?? []).filter(fn => !cognitive || fn.cognitive !== undefined).map(fn => ({ file, fn }))).toSorted((a, b) => cognitive ? b.fn.cognitive! - a.fn.cognitive! : b.fn.complexity - a.fn.complexity);
  return {
    note: cognitive ? 'Cognitive complexity reflects branching and nesting.' : 'Cyclomatic complexity by function. Open a row to inspect its source.',
    columns: [{ label: 'Function / source', wide: true }, { label: cognitive ? 'Cognitive' : 'Cyclomatic', numeric: true }, { label: 'Span lines', numeric: true }, { label: 'File churn', numeric: true }, { label: 'File line coverage', numeric: true }],
    rows: rows.map(({ file, fn }) => {
      const score = cognitive ? fn.cognitive! : fn.complexity;
      return { cells: [named({ path: file.path, line: fn.line, name: fn.name, end: fn.endLine }), `<span class="num" style="font-weight:600">${score}</span>`, figure(fn.endLine - fn.line + 1), figure(file.churn?.commits), percentOf(file.coverage?.metrics.lines)], sort: [fn.name, score, fn.endLine - fn.line + 1, file.churn?.commits ?? null, RepoLensHealth.countShare(file.coverage?.metrics.lines)], text: `${fn.name} ${file.path}`.toLowerCase() };
    }),
    none: 'No usable function measurements. Inspect analyzer status in Evidence.',
  };
}

// Search and sort act on every row; the cap only limits what is drawn. `fixed` draws plain headers and every row, for a short list inside another page.
function checkGrid({ spec, sort, filter, escape, expanded = false, fixed = false }: Readonly<{ spec: GridSpec; sort: CheckSort | null; filter: string; escape: Escape; expanded?: boolean; fixed?: boolean }>): string {
  const template = spec.columns.map(column => column.wide ? 'minmax(0,2fr)' : 'minmax(104px,1fr)').join(' ');
  const shown = spec.rows.filter(row => row.text.includes(filter)), ordered = sort ? shown.toSorted((a, b) => compareNullable(a.sort[sort.column], b.sort[sort.column], sort.descending)) : shown;
  const capped = !fixed && !spec.paged, visible = capped && !expanded ? ordered.slice(0, spec.limit ?? checkRowCap) : ordered;
  const head = spec.columns.map((column, index) => {
    const label = escape(column.label);
    if (fixed || column.sortable === false) return `<span role="columnheader"${column.numeric ? ' style="text-align:right"' : ''}>${label}</span>`;
    return sortHeader({ label, hook: `data-check-sort="${index}"`, active: sort?.column === index, descending: !!sort?.descending, numeric: column.numeric });
  }).join('');
  const count = capped && ordered.length && (!spec.limit || visible.length < ordered.length) ? `<div class="pad sub divide">Showing ${visible.length} of ${ordered.length}${visible.length < ordered.length ? ` <button class="btn btn--sm" data-check-all>Show all ${ordered.length}</button>` : ''}</div>` : '';
  const body = visible.map(row => `<div class="grow" role="row" style="grid-template-columns:${template}">${row.cells.map((cell, index) => `<span role="cell" data-col="${index}"${spec.columns[index].numeric ? ' style="text-align:right"' : ''}>${cell}</span>`).join('')}</div>`).join('');
  const rows = spec.rows.length ? `<div class="scrollx"><div role="table" aria-label="${escape(spec.label??'By check')}" style="min-width:${Math.max(560, spec.columns.length * 120)}px"><div class="ghead" role="row" style="grid-template-columns:${template};position:static">${head}</div>${body || '<div class="pad sub">No row matches the filter.</div>'}</div></div>` : `<div class="pad"><div class="empty">${spec.none}</div></div>`;
  return `${spec.note ? `<div class="pad sub">${spec.note}</div>` : ''}${rows}${count}${spec.extra ? `<div class="pad">${spec.extra}</div>` : ''}`;
}
