type CoverageSort = 'uncovered' | 'path' | 'coverage' | 'churn' | 'killed' | 'survived';
type CoverageFilter = 'all' | 'missed' | 'unknown';
// A select's value is a string; an unknown one reads as the default instead of being trusted.
const coverageSorts: readonly CoverageSort[] = ['uncovered', 'path', 'coverage', 'churn', 'killed', 'survived'];
const coverageFilters: readonly CoverageFilter[] = ['all', 'missed', 'unknown'];
const coverageSortOf = (value: string): CoverageSort => coverageSorts.find(item => item === value) ?? 'uncovered';
const coverageFilterOf = (value: string): CoverageFilter => coverageFilters.find(item => item === value) ?? 'all';
type CoverageView = Readonly<{ query: string; filter: CoverageFilter; sort: CoverageSort }>;

const fillOf: Readonly<Record<Health, string>> = { good: '--green-f', watch: '--amber-f', act: '--red-f', none: '--none-f', unranked: '--none-f' };
const strokeOf = (health: Health) => `fill:none;stroke:var(${fillOf[health]});stroke-width:2.5;stroke-linejoin:round;stroke-linecap:round`;
const grouped = (value: number) => value.toLocaleString('en-US');

// The line chart only draws the plot geometry, so it carries no number the plot did not compute.
function coverageSvg({ plot, direction, label, escape }: Readonly<{ plot: NonNullable<ReturnType<typeof RepoLensHealth.coveragePlot>>; direction: Health; label: string; escape: Escape }>) {
  const { frame } = plot;
  const grid = plot.grid.map(line => `<line x1="${frame.left}" y1="${line.y}" x2="${frame.right}" y2="${line.y}" style="stroke:var(${line.base ? '--line' : '--hr'});stroke-width:1"></line><text class="axis" x="${frame.labelX}" y="${line.y + 4}" style="text-anchor:end">${line.label}</text>`).join('');
  const areas = plot.runs.filter(run => run.area).map(run => `<polygon points="${run.area}" style="fill:var(${fillOf[direction]});opacity:.1"></polygon>`).join('');
  const lines = plot.runs.map(run => `<polyline points="${run.line}" style="${strokeOf(direction)}"></polyline>`).join('')
    + plot.segments.filter(segment => segment.health !== direction).map(segment => `<polyline points="${segment.x1},${segment.y1} ${segment.x2},${segment.y2}" style="${strokeOf(segment.health)}"></polyline>`).join('');
  const dot = (mark: (typeof plot.marks)[number]) => {
    const [radius, fill, stroke] = mark.kind === 'first' || mark.kind === 'prior' ? [3.5, 'var(--surface)', 'var(--muted)'] : mark.kind === 'last' ? [5.5, 'var(--ink)', 'var(--surface)'] : [4.5, mark.kind === 'dip' ? 'var(--red-f)' : 'var(--green-f)', 'var(--surface)'];
    const text = mark.kind === 'prior' ? `<text x="${mark.x - 8}" y="${mark.y - 16}" style="font-family:var(--mono);font-size:12px;fill:var(--muted);text-anchor:end">${mark.value.toFixed(1)}%</text>`
      : mark.kind === 'first' ? `<text x="${mark.x + 8}" y="${mark.y + 24}" style="font-family:var(--mono);font-size:12px;fill:var(--muted);text-anchor:start">${mark.value.toFixed(1)}%</text>`
      : mark.kind === 'last' ? `<text x="${mark.x - 8}" y="${mark.y - 16}" style="font-family:var(--mono);font-size:15px;font-weight:700;fill:var(--ink);text-anchor:end">${mark.value.toFixed(1)}%</text>`
      : `<text x="${mark.x}" y="${mark.kind === 'dip' ? mark.y + 24 : mark.y - 16}" style="font-size:12px;font-weight:600;fill:var(${mark.kind === 'dip' ? '--red' : '--green'});text-anchor:middle">${escape(mark.note)}</text>`;
    return `<circle cx="${mark.x}" cy="${mark.y}" r="${radius}" style="fill:${fill};stroke:${stroke};stroke-width:2"><title>${mark.value.toFixed(1)}%</title></circle>${text}`;
  };
  const xs = plot.xLabels.map(item => `<text class="axis" x="${item.x}" y="${frame.labelY}" style="text-anchor:middle${item.latest ? ';font-weight:700' : ''}">${item.text}</text>`).join('');
  return `<svg viewBox="0 0 ${frame.width} ${frame.height}" style="width:100%;height:auto;display:block" role="img" aria-label="${escape(label)}">${grid}${areas}${lines}${plot.marks.map(dot).join('')}${xs}</svg>`;
}

// The current value is what the files carry, the same reading the Overview shows. The trend supplies only direction, delta and the line.
function currentCoverage(report: AuditReport) {
  const reading = RepoLensHealth.repoCoverage(report.files);
  return { reading, now: reading.share, points: RepoLensHealth.withCurrentCoverage(report.trend?.points, reading) };
}

function coverageCard(report: AuditReport, escape: Escape) {
  const { reading, now, points } = currentCoverage(report);
  const direction = now === null ? { health: 'none' as const, word: RepoLensHealth.healthWords.none, delta: null } : RepoLensHealth.coverageDirection(points);
  // With no current reading the last audit's mark is 'prior', so an older value never reads as today's.
  const plot = points ? RepoLensHealth.coveragePlot(points) : null, headline = RepoLensHealth.coverageHeadline(now, points);
  const tip = tipHtml({ head: now === null ? 'Line coverage: unmeasured' : `Line coverage: ${now.toFixed(1)}%`, body: now === null ? 'No source file has line counts in this audit. It is never counted as zero.' : `${grouped(reading.covered)} of ${grouped(reading.total)} lines ran under test. No target is set, so colour shows direction against the previous reading.` }, escape);
  const missing = !points ? RepoLensHealth.noHistoryNote
    : points.length === 1 ? 'One audit is on record, so there is no line to draw yet. A second audit with coverage adds it.' : 'Fewer than two audits have a coverage reading, so there is no line to draw yet.';
  const body = plot ? coverageSvg({ plot, direction: direction.health, label: headline, escape }) : `<div class="empty">${missing}</div>`;
  return `<div class="card pad col" style="gap:10px" id="coverage-chart"><div class="rowx split" style="align-items:baseline"><div class="rowx" style="align-items:baseline;gap:12px"><span class="kpi has-tip" tabindex="0">${now === null ? '·' : `${now.toFixed(1)}%`}${tip}</span><span class="pill b-${direction.health}">${direction.word}</span>${deltaSpan(direction)}</div><span class="sub">Line coverage, all test types. Green means it moved the right way since the previous reading.</span></div>${body}</div>`;
}

function testTypesCard(report: AuditReport, escape: Escape) {
  const shares = RepoLensHealth.typeShares(report.tests.map(test => test.type)), bar = (width: number) => `<span class="track"><i class="f-ink" style="width:${width.toFixed(1)}%"></i></span>`;
  const row = ({ name, figure, track, last }: Readonly<{ name: string; figure: string; track: string; last: string }>) => `<div class="grow" style="grid-template-columns:150px 56px minmax(0,1fr) 112px"><span style="font-weight:600;color:var(--ink)">${name}</span><span class="num" style="font-size:14px;font-weight:600;text-align:right;color:var(--ink)">${figure}</span>${track}<span class="num muted" style="text-align:right">${last}</span></div>`;
  const kills = report.files.flatMap(file => RepoLensMeasurements.mutationCount(file.mutation) ?? []).reduce((sum, count) => ({ killed: sum.killed + count.killed, total: sum.total + count.total }), { killed: 0, total: 0 });
  const mutation = kills.total ? row({ name: 'Mutation', figure: `${(100 * kills.killed / kills.total).toFixed(1)}%`, track: bar(100 * kills.killed / kills.total), last: `${grouped(kills.killed)}/${grouped(kills.total)} killed` })
    : row({ name: 'Mutation', figure: '·', track: '<span class="track"></span>', last: '<span class="pill b-none">○ Unmeasured</span>' });
  const note = shares.length ? `${grouped(report.tests.length)} tests across ${shares.length} ${shares.length === 1 ? 'type' : 'types'}. No tool measures coverage per type, so these rows count inventoried tests.` : 'No tests were inventoried for this audit.';
  return `<div class="card" id="test-types" style="flex:3 1 520px;min-width:0"><div class="pad"><h2 class="h2">Tests by type</h2><div class="sub">Share of the test inventory. Mutation is the share of mutants killed.</div></div>${shares.map(item => row({ name: escape(item.type), figure: grouped(item.count), track: bar(item.share), last: `${Math.round(item.share)}%` })).join('')}${mutation}<div class="pad sub" style="border-top:1px solid var(--hr)">${note}</div></div>`;
}

function findingsAuditCard(points: readonly TrendPointView[] | undefined, escape: Escape) {
  const plot = points && RepoLensHealth.findingsPlot(points), head = (sub: string) => `<div class="pad"><h2 class="h2">Findings per audit</h2><div class="sub">${sub}</div></div>`;
  if (!points || !plot) return `<div class="card" id="findings-audits" style="flex:2 1 340px;min-width:0">${head('Open findings recorded at each audit')}<div class="pad" style="padding-top:0"><div class="empty">${!points ? RepoLensHealth.noHistoryNote : points.length < 2 ? 'One audit is on record, so there is nothing to compare yet.' : 'No audit on record included a review.'}</div></div></div>`;
  const { frame } = plot;
  const grid = plot.ticks.map((tick, i) => `<line x1="${frame.left}" y1="${tick.y}" x2="${frame.right}" y2="${tick.y}" style="stroke:var(${i === 0 ? '--line' : '--hr'});stroke-width:1"></line><text class="axis" x="${frame.labelX}" y="${tick.y + 4}" style="text-anchor:end">${tick.label}</text>`).join('');
  const note = (bar: (typeof plot.bars)[number]) => bar.total === 0 ? `<text x="${bar.cx}" y="${bar.noteY}" style="font-size:12px;font-weight:600;fill:var(--green);text-anchor:middle">● Clear</text>` : bar.total === null ? `<text class="axis" x="${bar.cx}" y="${bar.noteY}" style="text-anchor:middle">No review</text>` : '';
  const bars = plot.bars.map(bar => `${bar.total === null ? '' : `<rect x="${bar.x}" y="${bar.y}" width="${bar.width}" height="${bar.height}" rx="${bar.total === 0 ? 1.5 : 4}" style="fill:var(${fillOf[bar.tone]})"></rect>`}${note(bar)}<text class="axis" x="${bar.cx}" y="${frame.labelY}" style="text-anchor:middle${bar.latest ? ';font-weight:700' : ''}">${escape(bar.label)}</text>`).join('');
  const label = `Open findings per audit: ${plot.bars.map(bar => `${bar.total ?? 'no review'} at ${bar.label}`).join(', ')}`;
  const latest = points.at(-1)!.findings, open = latest ? latest.high + latest.medium + latest.low : null;
  const [tone, word] = latest?.high ? ['act', '◆ High'] : latest?.medium ? ['watch', '▲ Medium'] : ['none', '○ Low'];
  const when = new Set(points.map(point => point.generatedAt.slice(0, 10))).size === 1 ? `${escape(RepoLensHealth.dateLabel(points[0].generatedAt))}, ` : '';
  return `<div class="card" id="findings-audits" style="flex:2 1 340px;min-width:0">${head(`${when}${points.length} audits`)}<div class="pad" style="padding-top:0"><svg viewBox="0 0 ${frame.width} ${frame.height}" style="width:100%;height:auto;display:block" role="img" aria-label="${escape(label)}">${grid}${bars}</svg><div class="rowx sub" style="gap:8px">${open ? `<span class="pill b-${tone}">${word}</span>` : ''}${open === null ? 'The latest audit has no review' : open === 0 ? 'None open in the latest audit' : `${open} open in the latest audit`}</div></div></div>`;
}

const coverageColumns = 'minmax(0,2fr) minmax(120px,1.3fr) minmax(120px,1.3fr) 96px 84px 150px 84px';
function coverageFileRows({ files, rows, context, view }: Readonly<{ files: readonly SourceFile[]; rows: ReadonlyMap<string, FileInsight>; context: RowContext; view: CoverageView }>) {
  const { escape } = context;
  const missed = (file: SourceFile) => file.coverage ? file.coverage.metrics.lines.total - file.coverage.metrics.lines.covered : -1;
  const scores: Readonly<Record<string, (file: SourceFile) => number>> = {
    churn: file => file.churn?.commits ?? -1, coverage: file => -(RepoLensHealth.countShare(file.coverage?.metrics.lines) ?? 101),
    killed: file => { const count = RepoLensMeasurements.mutationCount(file.mutation); return count ? 100 * count.killed / count.total : -1; }, survived: file => file.mutation?.survived ?? -1,
  };
  const score = scores[view.sort] ?? missed;
  const shown = files.filter(file => file.path.toLowerCase().includes(view.query) && (view.filter === 'unknown' ? !file.coverage : view.filter === 'missed' ? missed(file) > 0 : true))
    .toSorted((a, b) => view.sort === 'path' ? a.path.localeCompare(b.path) : score(b) - score(a));
  const branches = (file: SourceFile) => { const value = RepoLensHealth.countShare(file.coverage?.metrics.branches); return value === null ? '<span class="num muted">·</span>' : `<span class="meter"><span class="num">${Math.round(value)}%</span><span class="track"><i class="f-ink" style="width:${value}%"></i></span></span>`; };
  const ranked = ({ row, text, key, measure }: Readonly<{ row: FileInsight | undefined; text: string; key: string; measure: string }>) => row ? withTip({ text, explain: RepoLensHealth.readingExplain(row, key, measure), escape }) : text;
  const html = shown.map(file => {
    const row = rows.get(file.path), mutation = RepoLensMeasurements.mutationCount(file.mutation);
    return `<div class="grow" role="row" data-path="${escape(file.path)}" style="grid-template-columns:${coverageColumns}"><span role="cell" class="cell-stack"><button class="rowbtn fname" data-source="${escape(file.path)}" aria-label="Inspect ${escape(file.path)}" title="${escape(file.path)}">${escape(basename(file.path))}</button><span class="fdir">${escape(dirOf(file.path))}</span></span>`
      + `<span role="cell" data-col="1">${row ? fileCoverageCell(row, context) : '<span class="num muted">·</span>'}</span><span role="cell" data-col="2">${branches(file)}</span>`
      + `<span role="cell" class="num" data-col="3">${file.coverage ? ranked({ row, text: grouped(missed(file)), key: 'missed', measure: 'Uncovered lines' }) : '·'}</span><span role="cell" class="num" data-col="4">${file.churn ? ranked({ row, text: grouped(file.churn.commits), key: 'commits', measure: 'Commits' }) : '·'}</span>`
      + `<span role="cell" class="num" data-col="5">${mutation ? `${mutation.killed}/${mutation.total} (${(100 * mutation.killed / mutation.total).toFixed(1)}%)` : '·'}</span><span role="cell" class="num" data-col="6">${mutation && file.mutation ? file.mutation.survived : '·'}</span></div>`;
  }).join('');
  return { html, count: shown.length };
}

function coveragePage({ report, sourceFiles, failedRuns, crumb, escape }: Readonly<{ report: AuditReport; sourceFiles: readonly SourceFile[]; failedRuns: number; crumb: string; escape: Escape }>): string {
  const part = (key: 'branches' | 'functions') => {
    const { share } = RepoLensHealth.repoCoverage(sourceFiles, key);
    return `${key[0].toUpperCase()}${key.slice(1)} ${share === null ? 'unmeasured' : `${share.toFixed(1)}%`}`;
  };
  const measured = sourceFiles.filter(file => file.coverage).length, current = currentCoverage(report);
  return `<div class="stack"><header class="head"><div>${crumb}<h1>${RepoLensHealth.coverageHeadline(current.now, current.points)}</h1></div></header>
${failedRuns ? `<div class="notice"><strong>Partial audit.</strong> ${failedRuns} command${failedRuns === 1 ? '' : 's'} failed or could not complete. Coverage may reflect a partial suite. <a href="#evidence">Inspect execution evidence</a>.</div>` : ''}
${coverageCard(report, escape)}
<section class="flow" style="align-items:stretch">${testTypesCard(report, escape)}${findingsAuditCard(report.trend?.points, escape)}</section>
<div class="card" id="coverage-files"><div class="pad"><h2 class="h2">Coverage by file</h2><div class="sub">${measured} of ${sourceFiles.length} source files have coverage records. ${part('branches')}, ${part('functions')}. Percentages count measured lines only.</div></div>
<div class="pad rowx" style="padding-top:0"><div class="field"><label class="sr" for="file-search">Search files</label><input id="file-search" class="input" type="search" placeholder="Search a file or directory"></div><label class="rowx sub" style="gap:6px">Show <select id="coverage-filter" class="input"><option value="all">All source</option><option value="missed">Has uncovered lines</option><option value="unknown">Unmeasured</option></select></label><label class="rowx sub" style="gap:6px">Sort <select id="file-sort" class="input"><option value="uncovered">Uncovered lines</option><option value="path">File path</option><option value="coverage">Coverage, lowest first</option><option value="churn">Most changed</option><option value="killed">Mutants killed</option><option value="survived">Survived</option></select></label><span id="file-count" class="sub" style="margin-left:auto"></span></div>
<div class="scrollx"><div role="table" aria-label="Coverage by file" style="min-width:900px">${headRow(coverageColumns, ['Source file', 'Lines', 'Branches', 'Missed lines', 'Commits', 'Mutants killed', 'Survived'], ';position:static')}<div id="file-rows"></div></div></div>
<div class="pad sub" style="border-top:1px solid var(--hr)">${escape(report.scope)}</div></div></div>`;
}
