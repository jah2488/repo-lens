type Health = import('../scripts/health-core.mts').Health;
type DirectoryNode = import('../scripts/health-core.mts').DirectoryNode;
type FilesHelpers = Readonly<{ escape: (value: unknown) => string }>;
type RowContext = Readonly<{ escape: (value: unknown) => string; days: number; maxComplexity: number; reviewed: boolean; ruby?: boolean; folders?: NonNullable<AuditReport['activity']>['folders'] }>;
type FileSortKey = import('../scripts/health-core.mts').FileSortKey;
type SortState = Readonly<{ column: number; descending: boolean }>;
type TreeView = Readonly<{ visible: ReadonlySet<string>; closed: ReadonlySet<string>; selected: string | null; filtering: boolean }>;
declare const RepoLensHealth: typeof import('../scripts/health-core.mts');

const healthOrder: readonly Health[] = ['act', 'watch', 'good', 'none', 'unranked'];
// Grid rows are divs for layout, so the roles that make them a table are written here, where each header, row and cell is built.
const gridCell = (content: string, attributes = '') => `<span role="cell"${attributes}>${content}</span>`;
const headRow = (columns: string, labels: readonly string[], style = '') => `<div class="ghead" role="row" style="grid-template-columns:${columns}${style}">${labels.map(label => `<span role="columnheader">${label}</span>`).join('')}</div>`;
const basename = (path: string) => path.split('/').at(-1)!;
const dirOf = (path: string) => path.includes('/') ? path.slice(0, path.lastIndexOf('/') + 1) : '';

function statePill(health: Health) {
  return `<span class="pill b-${health}">${RepoLensHealth.healthWords[health]}</span>`;
}
function tipHtml(explain: Explain, escape: Escape, end = false) {
  return `<span class="tip${end ? ' end' : ''}"><b>${escape(explain.head)}</b>${escape(explain.body)}</span>`;
}
function valueCell(value: number | null, decimals = 0) {
  return `<td class="numeric" data-sort="${value ?? ''}">${value === null ? '<span class="muted" title="No complete measurement">·</span>' : value.toFixed(decimals)}</td>`;
}
// Every page head opens with this trail: the parts read left to right with a slash between, and the tail follows unseparated.
const crumbHtml = (parts: readonly string[], ...tail: readonly string[]) => `<div class="crumb">${parts.join('<span>/</span>')}${tail.join('')}</div>`;
const repoCrumb = (report: Readonly<{ name: string; branch: string; commit: string }>, escape: (value: unknown) => string, ...tail: readonly string[]) =>
  crumbHtml([`<span>${escape(report.name)}</span>`, `<span>${escape(report.branch)}</span>`], `<span class="ntl-mono-sha">${escape(report.commit.slice(0, 7))}</span>`, ...tail);
function sparkSvg(points: string | null) {
  return points ? `<svg width="64" height="20" viewBox="0 0 64 20" aria-hidden="true"><polyline class="spark" points="${points}"></polyline></svg>` : '';
}
// Shared by every board row: a number, its meter and its explainer.
function meterCell({ text, health, width, tip }: Readonly<{ text: string; health: Health; width: number | null; tip: string }>) {
  return `<span class="meter"><span class="num s-${health} has-tip" tabindex="0">${text}${tip}</span><span class="track">${width === null ? '' : `<i class="f-${health}" style="width:${width}%"></i>`}</span></span>`;
}
function complexityCell(row: FileInsight, context: RowContext) {
  const health = row.cyclomatic === null ? 'none' : RepoLensHealth.signalHealth(row, 'cyclomatic');
  return meterCell({ text: row.cyclomatic === null ? '·' : String(row.cyclomatic), health, width: RepoLensHealth.meterWidth(row.cyclomatic, context.maxComplexity), tip: tipHtml(RepoLensHealth.complexityExplain(row), context.escape) });
}
function fileCoverageCell(row: FileInsight, context: RowContext) {
  const health = row.coverage === null ? 'none' : RepoLensHealth.signalHealth(row, 'missed');
  return meterCell({ text: row.coverage === null ? '·' : `${Math.round(row.coverage)}%`, health, width: RepoLensHealth.meterWidth(row.coverage, 100, 0), tip: tipHtml(RepoLensHealth.coverageExplain(row), context.escape) });
}
// A file with no weekly counts shows its commit total and no line; the line is never invented.
function changesCell(row: FileInsight, context: RowContext) {
  const health = row.commits === null ? 'none' : RepoLensHealth.signalHealth(row, 'commits');
  return `<span class="changes s-${health} tipzone" data-key="commits" data-sort="${row.commits ?? ''}">${sparkSvg(RepoLensHealth.sparkPoints(row.weekly))}<span class="num has-tip" tabindex="0">${row.commits ?? '·'}${tipHtml(RepoLensHealth.changesExplain(row, context.days), context.escape)}</span></span>`;
}
function findingsCell(row: FileInsight, context: RowContext) {
  return !context.reviewed ? '<span class="num muted">·</span>' : withTip({ text: String(row.findings), explain: RepoLensHealth.readingExplain(row, 'findings', 'Findings'), escape: context.escape, className: `num ${row.findings ? 'sev-medium' : 'muted'}` });
}
function fileDecision(row: FileInsight, currentFile = false) {
  const health = RepoLensHealth.fileHealth(row);
  const tier = !currentFile && health === 'act' ? '<a class="pill b-act" href="#file/'+encodeURIComponent(row.path)+'">◆ Investigate</a>' : statePill(health);
  if (!row.actionable) return tier;
  const action = currentFile ? '<button class="btn btn--tertiary" data-choose-finding aria-label="Choose a reviewed recommendation">Act</button>'
    : '<a href="#file/'+encodeURIComponent(row.path)+'?recommendations=1" aria-label="Choose a reviewed recommendation">Act</a>';
  return tier + ' ' + action;
}
const statusCell = (row: FileInsight) => gridCell(fileDecision(row));
const highCell = (row: FileInsight, escape: (value: unknown) => string) => `<span role="cell" class="sub" title="${escape(RepoLensHealth.highIn(row))}">${escape(RepoLensHealth.highIn(row))}</span>`;
function fileAnchor(row: FileInsight, escape: (value: unknown) => string) {
  return `<a class="fname file-link" data-file="${escape(row.path)}" href="#file/${escape(encodeURIComponent(row.path))}" title="${escape(row.path)}">${escape(basename(row.path))}</a>`;
}
const stackedName = (row: FileInsight, escape: (value: unknown) => string) => `<span role="cell" class="cell-stack">${fileAnchor(row, escape)}<span class="fdir">${escape(dirOf(row.path))}</span></span>`;

// Column minimums keep "Changes, 90 days" on one line; the container min-width carries the rest.
const tableColumns = 'minmax(0,2fr) minmax(110px,1.3fr) minmax(110px,1.3fr) minmax(150px,1.1fr) minmax(110px,1.2fr) 76px 124px';
const treeColumns = 'minmax(0,2.3fr) minmax(104px,1fr) minmax(150px,1.25fr) minmax(104px,1fr) 104px';
const lookColumns = 'minmax(110px,1.5fr) minmax(96px,1.1fr) minmax(128px,1.1fr) minmax(96px,1.1fr) minmax(96px,1.1fr) 92px';
const shortColumns = '28px minmax(0,1.6fr) minmax(104px,1.3fr) minmax(150px,1.1fr) minmax(104px,1.3fr) minmax(110px,1.3fr)';
const watchColumns = 'minmax(0,1.4fr) 1fr 88px';

function filesSeg(active: 'tree' | 'table' | 'heat') {
  const view = (name: 'tree' | 'table', label: string) => `<a href="#files" data-files-view="${name}"${active === name ? ' aria-current="page"' : ''}>${label}</a>`;
  return `<div class="seg" role="group" aria-label="View">${view('tree', 'Tree')}${view('table', 'Table')}<a href="#hotspots"${active === 'heat' ? ' aria-current="page"' : ''}>Heat grid</a></div>`;
}

function fileChips({ tally, total, active, queue }: Readonly<{ tally: Readonly<Record<Health, number>>; total: number; active: string; queue: Readonly<{ count: number; on: boolean }> | null }>) {
  const chip = ({ attributes, pressed, label, count }: Readonly<{ attributes: string; pressed: boolean; label: string; count: number }>) => `<button class="chip" ${attributes} aria-pressed="${pressed}"><span>${label}</span><span class="num">${count}</span></button>`;
  const states = [['all', 'All', total] as const, ...healthOrder.map(health => [health, RepoLensHealth.healthWords[health], tally[health]] as const)];
  return states.map(([id, label, count]) => chip({ attributes: `data-file-state="${id}"`, pressed: active === id, label, count })).join('') + (queue ? chip({ attributes: 'id="review-chip" data-file-queue', pressed: queue.on, label: 'Review queue', count: queue.count }) : '');
}

// Two compact selects beside the review filter. The first option of each is its own label, so neither needs a visible caption.
const filterSelect = ({ id, label, title, options }: Readonly<{ id: string; label: string; title: string; options: readonly (readonly [string, string])[] }>) =>
  `<select id="${id}" class="input" aria-label="${label}" title="${title}">${options.map(([value, text]) => `<option value="${value}">${text}</option>`).join('')}</select>`;
const scopeSelect = () => filterSelect({ id: 'file-scope', label: 'Scope', title: 'Show one kind of file', options: Object.entries(RepoLensHealth.scopeLabels) });
const signalSelect = (families: readonly string[]) => filterSelect({ id: 'file-signal', label: 'Signal', title: 'Keep files ranking in the top tenth for one signal family', options: [['all', 'Any signal'], ...families.map(family => [family, family[0].toUpperCase() + family.slice(1)] as const)] });

// The Table's columns by name. A sort is stored as a position, so the position is always looked up here and never counted by hand.
const fileColumns: readonly Readonly<{ key: FileSortKey | null; label: (days: number) => string }>[] = [
  { key: 'path', label: () => 'File' }, { key: 'complexity', label: () => 'Complexity' }, { key: 'coverage', label: () => 'Coverage' },
  { key: 'changes', label: days => `Changes, ${days} days` }, { key: null, label: () => 'High in' }, { key: 'findings', label: () => 'Findings' }, { key: 'status', label: () => 'Status' },
];
function fileColumnOf(key: FileSortKey) { return fileColumns.findIndex(column => column.key === key); }
const defaultFileSort: SortState = { column: fileColumnOf('status'), descending: true };

function fileTableHead(sort: SortState, days: number) {
  return `<div class="ghead" role="row" style="grid-template-columns:${tableColumns}">${fileColumns.map(({ key, label }, column) => key
    ? sortHeader({ label: label(days), hook: `data-sort-key="${key}"`, active: sort.column === column, descending: sort.descending })
    : `<span role="columnheader">${label(days)}</span>`).join('')}</div>`;
}
function fileTableRows(rows: readonly FileInsight[], context: RowContext) {
  const { escape } = context;
  return rows.map(row => `<div class="grow" role="row" data-path="${escape(row.path)}" style="grid-template-columns:${tableColumns}"><span role="cell" class="inline-name"><span class="fdir">${escape(dirOf(row.path))}</span>${fileAnchor(row, escape)}</span>${gridCell(complexityCell(row, context))}${gridCell(fileCoverageCell(row, context))}${gridCell(changesCell(row, context))}${highCell(row, escape)}${gridCell(findingsCell(row, context))}${statusCell(row)}</div>`).join('');
}
function fileTableGrid({ rows, sort, context, none }: Readonly<{ rows: readonly FileInsight[]; sort: SortState; context: RowContext; none: string }>) {
  return `<div style="min-width:980px" role="table" aria-label="Files">${fileTableHead(sort, context.days)}<div id="file-index-rows">${fileTableRows(rows, context)}</div>${none}</div>`;
}

function lookFirstRows(rows: readonly FileInsight[], context: RowContext) {
  return rows.map(row => `<div class="grow" role="row" style="grid-template-columns:${lookColumns}">${stackedName(row, context.escape)}${gridCell(complexityCell(row, context))}${gridCell(changesCell(row, context))}${gridCell(fileCoverageCell(row, context))}${highCell(row, context.escape)}${statusCell(row)}</div>`).join('');
}
function shortlistRows(rows: readonly FileInsight[], context: RowContext) {
  return rows.map((row, i) => `<div class="grow" role="row" style="grid-template-columns:${shortColumns}"><span role="cell" class="num muted">${i + 1}</span>${stackedName(row, context.escape)}${gridCell(complexityCell(row, context))}${gridCell(changesCell(row, context))}${gridCell(fileCoverageCell(row, context))}<span role="cell" class="sev-medium" style="font-size:13px">${context.escape(RepoLensHealth.highIn(row))}</span></div>`).join('');
}
function watchRows(rows: readonly FileInsight[], context: RowContext) {
  // The watch list has no header row, so it stays a plain list and its cells carry no table roles.
  return rows.map(row => `<div class="grow" style="grid-template-columns:${watchColumns}"><span class="cell-stack">${fileAnchor(row, context.escape)}<span class="fdir">${context.escape(dirOf(row.path))}</span></span><span class="sub" title="${context.escape(RepoLensHealth.highIn(row))}">${context.escape(RepoLensHealth.highIn(row))}</span><span>${fileDecision(row)}</span></div>`).join('');
}

function treeFileRow({ row, depth, selected, context }: Readonly<{ row: FileInsight; depth: number; selected: boolean; context: RowContext }>) {
  const { escape } = context;
  return `<div class="grow${selected ? ' is-selected' : ''}" role="row"${selected ? ' aria-current="true"' : ''} data-path="${escape(row.path)}" style="grid-template-columns:${treeColumns}"><span role="cell" style="padding-left:${20 + depth * 18}px;min-width:0"><button class="rowbtn indent fname" data-pick="${escape(row.path)}" title="${escape(row.path)}">${escape(basename(row.path))}</button></span>${gridCell(complexityCell(row, context))}${gridCell(changesCell(row, context))}${gridCell(fileCoverageCell(row, context))}${statusCell(row)}</div>`;
}
const weeklyTotal = (weekly: readonly number[]) => weekly.reduce((sum, count) => sum + count, 0);

function treeFolderRow({ node, depth, open, context: { folders, escape } }: Readonly<{ node: DirectoryNode; depth: number; open: boolean; context: RowContext }>) {
  const rollup = RepoLensHealth.directoryRollup(node), t = node.tally;
  const weekly = folders && Object.hasOwn(folders, node.path) ? folders[node.path] : undefined;
  const changes = weekly ? `<span title="All audited descendants. Weekly commits, oldest first: ${weekly.join(', ')}">${sparkSvg(RepoLensHealth.sparkPoints(weekly))} ${weeklyTotal(weekly)} commits</span>` : `${rollup.commits ?? '·'} file touches`;
  const label = `${t.act} shortlisted, ${t.watch} watch, ${t.good} good, ${t.none} unmeasured, ${t.unranked} not ranked`;
  return `<div class="grow folder" role="row" style="grid-template-columns:${treeColumns}"><span role="cell" style="min-width:0"><button class="rowbtn" data-toggle="${escape(node.path)}" aria-expanded="${open}" style="padding-left:${depth * 18}px;font-weight:600;color:var(--ink)"><span class="twist">${open ? '▼' : '▶'}</span>${escape(node.name)} <span class="num muted">${rollup.files}</span></button></span><span role="cell" class="num muted">peak ${rollup.peak ?? '·'}</span><span role="cell" class="num muted">${changes}</span><span role="cell" class="num muted">${rollup.coverage === null ? '·' : `avg ${rollup.coverage}%`}</span>${gridCell(`<span class="share" role="img" aria-label="${label}">${healthOrder.map(health => `<i class="f-${health}" style="flex:${t[health]}"></i>`).join('')}</span>`)}</div>`;
}
const holdsMatch = (node: DirectoryNode, visible: ReadonlySet<string>): boolean => node.files.some(file => visible.has(file.path)) || node.dirs.some(dir => holdsMatch(dir, visible));
function treeBody({ node, depth, view, context }: Readonly<{ node: DirectoryNode; depth: number; view: TreeView; context: RowContext }>): string {
  const files = RepoLensHealth.worstFirst(node.files.filter(file => view.visible.has(file.path))).map(file => treeFileRow({ row: file, depth, selected: file.path === view.selected, context })).join('');
  const dirs = node.dirs.filter(dir => holdsMatch(dir, view.visible)).map(dir => {
    const open = view.filtering || !view.closed.has(dir.path);
    return treeFolderRow({ node: dir, depth, open, context }) + (open ? treeBody({ node: dir, depth: depth + 1, view, context }) : '');
  }).join('');
  return dirs + files;
}
function fileTree(rows: readonly FileInsight[], view: TreeView, context: RowContext) {
  return treeBody({ node: RepoLensHealth.directoryTree(rows), depth: 0, view, context });
}
const treeHead = (days: number) => headRow(treeColumns, ['Name', 'Complexity', `Changes, ${days} days`, 'Coverage', 'Status'], ';white-space:nowrap');
function fileTreeGrid({ rows, view, context, none }: Readonly<{ rows: readonly FileInsight[]; view: TreeView; context: RowContext; none: string }>) {
  return `<div style="min-width:740px" role="table" aria-label="File tree">${treeHead(context.days)}<div id="files-tree">${fileTree(rows, view, context)}</div>${none}</div>`;
}

function treeAside(row: FileInsight, context: RowContext, extras: Readonly<{ review: string }>) {
  const { escape } = context, health = RepoLensHealth.fileHealth(row);
  const cx = RepoLensHealth.complexityExplain(row), cv = RepoLensHealth.coverageExplain(row);
  const cHealth = row.cyclomatic === null ? 'none' : RepoLensHealth.signalHealth(row, 'cyclomatic'), vHealth = row.coverage === null ? 'none' : RepoLensHealth.signalHealth(row, 'missed');
  const nHealth = row.commits === null ? 'none' : RepoLensHealth.signalHealth(row, 'commits');
  const track = (h: Health, width: number | null) => `<div class="track" style="flex-grow:0">${width === null ? '' : `<i class="f-${h}" style="width:${width}%"></i>`}</div>`;
  const block = (title: string, value: string, body: string) => `<div class="col"><div class="split"><span class="h2">${title}</span>${value}</div>${body}</div>`;
  const line = RepoLensHealth.sparkPoints(row.weekly);
  const wide = line ? `<div class="s-${nHealth}"><svg viewBox="0 0 64 20" style="width:100%;height:36px" preserveAspectRatio="none" aria-hidden="true"><polyline class="spark" points="${line}" style="vector-effect:non-scaling-stroke"></polyline></svg></div>` : '';
  return `<aside class="card" aria-label="Selected file" style="flex:2 1 320px;min-width:0">
<div class="pad col"><div class="rowx split"><span class="fdir">${escape(dirOf(row.path))}</span>${fileDecision(row)}</div><div class="aside-name">${escape(basename(row.path))}</div><div class="sub">${escape(RepoLensHealth.fileWhy(row))}</div></div>
<div class="pad col col14 divide">${block('Complexity', `<span class="num big s-${cHealth}">${row.cyclomatic ?? '·'}</span>`, track(cHealth, RepoLensHealth.meterWidth(row.cyclomatic, context.maxComplexity)) + `<div class="sub">${escape(cx.body)}</div>`)}
${block(`Changes, ${context.days} days`, `<span class="num big s-${nHealth}">${row.commits ?? '·'}</span>`, wide + `<div class="sub">${line ? 'Commits touching this file, oldest week to newest.' : 'Weekly counts are not recorded in this report.'}</div>`)}
${block('Coverage', `<span class="num big s-${vHealth}">${row.coverage === null ? '·' : `${Math.round(row.coverage)}%`}</span>`, track(vHealth, RepoLensHealth.meterWidth(row.coverage, 100, 0)) + `<div class="sub">${escape(cv.body)}</div>`)}
<div class="split"><span class="h2">Findings</span>${findingsCell(row, context)}</div>
<div class="split"><span class="h2">Review</span><span class="sub">${escape(extras.review)}</span></div></div>
<div class="pad rowx divide"><a class="btn btn--sm btn--primary" href="#file/${escape(encodeURIComponent(row.path))}">Open source</a>${row.sourceAvailable ? `<button class="btn btn--sm btn--secondary" data-task-file="${escape(row.path)}">Create file task</button>` : ''}</div>
</aside>`;
}

function heatGrid(rows: readonly FileInsight[], { escape }: FilesHelpers) {
  const source = rows.filter(row => row.role === 'source');
  // The grid holds source files only; the legend counts every file so the Not ranked ones are accounted for.
  const tally = RepoLensHealth.tally(rows);
  const legend = `<div class="rowx num"><span class="s-act">◆ ${tally.act} shortlisted</span><span class="s-watch">▲ ${tally.watch} watch</span><span class="s-good">● ${tally.good} good</span><span class="s-none">○ ${tally.none} unmeasured</span><span class="s-unranked">○ ${tally.unranked} not ranked</span></div>`;
  const groups = (node: DirectoryNode): readonly DirectoryNode[] => [...node.files.length ? [node] : [], ...node.dirs.flatMap(groups)];
  const cell = (row: FileInsight) => {
    const health = RepoLensHealth.fileHealth(row), c = row.cyclomatic, grow = c || 3;
    return `<a class="cell c-${health}" data-file="${escape(row.path)}" href="#file/${escape(encodeURIComponent(row.path))}" title="${escape(`${row.path}: complexity ${c ?? 'unmeasured'}, ${RepoLensHealth.healthWords[health].slice(2)}`)}" style="flex:${grow} 1 ${Math.round(64 + grow * 1.5)}px"><span>${escape(basename(row.path).replace(/\.[^.]+$/, ''))}</span><b>${c ?? '·'}</b></a>`;
  };
  const group = (node: DirectoryNode) => {
    const peaks = node.files.flatMap(file => file.cyclomatic === null ? [] : [file.cyclomatic]);
    return `<div class="group"><div class="rowx"><b>${escape(node.path || '(root)')}/</b><span class="num muted">${node.files.length} files · peak ${peaks.length ? Math.max(...peaks) : '·'}</span></div><div class="heat">${RepoLensHealth.worstFirst(node.files).map(cell).join('')}</div></div>`;
  };
  return `<div class="rowx split"><div><h2 class="h2">Every file in one view</h2><div class="sub">Wider means more complex. Colour is the file's state. Dashed means unmeasured. Source files only; test and support files are not ranked.</div></div>${legend}</div>${groups(RepoLensHealth.directoryTree(source)).map(group).join('')}`;
}
