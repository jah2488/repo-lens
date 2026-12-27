function overviewTile(tile: Readonly<{ label: string; health: Health; word?: string; kpi: string; tip: string; side?: string; chart?: string; under: string; sub: string; none?: boolean }>) {
  return `<div class="tile${tile.none ? ' is-none' : ''}"><div class="tile-top"><span class="eyebrow">${tile.label}</span><span class="pill b-${tile.health}">${tile.word ?? RepoLensHealth.healthWords[tile.health]}</span></div>
<div class="tile-mid"><div class="kpi-row"><span class="kpi has-tip" tabindex="0">${tile.kpi}${tile.tip}</span>${tile.side ?? ''}</div>${tile.chart ?? ''}</div>
${tile.under}<div class="sub">${tile.sub}</div></div>`;
}
// A tile with no reading shows a dot and says why, so a missing measurement is never a zero.
const unmeasuredTile = ({ label, why, sub, escape }: Readonly<{ label: string; why: string; sub: string; escape: Escape }>) =>
  overviewTile({ label, health: 'none', kpi: '·', none: true, tip: tipHtml({ head: `${label}: unmeasured`, body: why }, escape), under: '', sub });
// Every file placed on one line by complexity, the high ones marked.
const rankStrip = (rows: readonly FileInsight[], peak: number) => `<div class="strip" role="img" aria-label="Every file placed by complexity from 0 to ${peak}">${RepoLensHealth.rankTicks(rows).map(tick => `<i${tick.high ? ' class="hi"' : ''} style="left:${tick.left}%"></i>`).join('')}</div>`;

// An audit with no reading splits the line, so a run of one reading is a dot and never a bridge across the gap.
const trendSvg = (health: Health, label: string, runs: readonly string[] | null) => runs ? `<svg class="s-${health}" width="88" height="30" viewBox="0 0 88 30" role="img" aria-label="${label}">${runs.map(run => {
  const [x, y] = run.split(/[ ,]/);
  return run.includes(' ') ? `<polyline class="spark" points="${run}"></polyline>` : `<circle cx="${x}" cy="${y}" r="1.8" fill="currentColor"></circle>`;
}).join('')}</svg>` : '';
const deltaSpan = (direction: ReturnType<typeof RepoLensHealth.coverageDirection>) => direction.delta === null || direction.delta === 0 ? '' : `<span class="num s-${direction.health}" style="font-weight:600">${direction.delta > 0 ? '+' : ''}${direction.delta} pts</span>`;
const underLine = (left: string, middle: string, right: string) => `<div class="num muted split" style="flex-wrap:wrap"><span>${left}</span><span>${middle}</span><span>${right}</span></div>`;

function shortlistTile(rows: readonly FileInsight[], escape: (value: unknown) => string) {
  const t = RepoLensHealth.tally(rows), total = rows.length;
  const bar = healthOrder.filter(health => t[health]).map(health => `<i class="f-${health}" style="flex:${t[health]}"></i>`).join('');
  const under = `<div class="share" role="img" aria-label="Files by state">${bar}</div>${underLine(`<span class="s-act">${t.act} shortlisted</span>`, `<span class="s-watch">${t.watch} watch</span>`, `<span class="s-good">${t.good} good</span> · ${t.none} unmeasured · ${t.unranked} not ranked`)}`;
  // With no ranked source file there is no shortlist to count, and a zero would read as a clean bill.
  if (t.act + t.watch + t.good === 0) return overviewTile({ label: 'Shortlist', health: 'none', kpi: '·', none: true,
    tip: tipHtml({ head: 'Shortlist: unmeasured', body: 'No source file has a reading yet, so nothing is ranked. It is never counted as zero.' }, escape),
    side: `<span class="num muted">of ${total} files</span>`, under, sub: 'No source file has a reading, so nothing is ranked.' });
  return overviewTile({ label: 'Shortlist', health: t.act ? 'act' : 'good', kpi: String(t.act),
    tip: tipHtml({ head: `Shortlist: ${t.act} of ${total} files`, body: 'Files in the top tenth of source files on the most signals. The list holds at most five.' }, escape),
    side: `<span class="num muted">of ${total} files</span>`, under,
    sub: 'The files that rank high on the most signals. Start here.' });
}

function peakTile(rows: readonly FileInsight[], points: readonly TrendPointView[], escape: (value: unknown) => string) {
  const measured = rows.filter(row => row.cyclomatic !== null).toSorted((a, b) => b.cyclomatic! - a.cyclomatic!);
  const [top, next] = measured;
  if (!top) return unmeasuredTile({ label: 'Peak complexity', why: 'No file has a complexity reading. It is never counted as zero.', sub: 'No complexity was measured for this audit.', escape });
  const health = RepoLensHealth.fileHealth(top), peak = top.cyclomatic!;
  const sub = !next ? `${escape(top.path)} is the only file with a reading.` : peak > 2 * next.cyclomatic! ? `${escape(top.path)} scores more than twice the next file, at ${next.cyclomatic}.` : `${escape(top.path)} leads the next file, at ${next.cyclomatic}.`;
  return overviewTile({ label: 'Peak complexity', health, kpi: String(peak),
    tip: tipHtml({ head: `Peak complexity: ${peak}`, body: `${top.path}, rank 1 of ${measured.length} measured files.${next ? ` The next file scores ${next.cyclomatic}.` : ''} The score is the highest cyclomatic value in the file.` }, escape),
    side: `<span class="num muted">rank 1 of ${measured.length}</span>`,
    chart: trendSvg(health, 'Peak complexity across recorded audits', RepoLensHealth.trendLine(points.map(point => point.peak), 88, 30)),
    under: `${rankStrip(rows, peak)}${underLine('0', 'each tick is a file', String(peak))}`, sub });
}

function findingsTile({ reviewed, trend, split, escape }: Readonly<{ reviewed: readonly Reviewed[] | null; trend: Trend | undefined; split: ClearedSplit | null; escape: Escape }>) {
  if (!reviewed) return unmeasuredTile({ label: 'Open findings', why: 'No agent review is recorded for this audit. It is never counted as zero.', sub: 'No review is recorded for this audit.', escape });
  const { high, medium, low } = RepoLensHealth.countBySeverity(reviewed.map(entry => entry.item));
  const health: Health = high ? 'act' : medium ? 'watch' : 'good';
  const earlier = trend && split && trend.points.length > 1;
  const gone = split ? `${split.resolved.length} resolved${split.unreported.length ? `, ${split.unreported.length} no longer reported` : ''}` : '';
  const bars = trend ? RepoLensHealth.findingBars(trend.points, 88, 30) : null;
  const chart = bars ? `<svg class="s-${health}" width="88" height="30" viewBox="0 0 88 30" role="img" aria-label="Open findings per audit: ${bars.map(bar => bar.total ?? 'unmeasured').join(', ')}">${bars.filter(bar => bar.total !== null).map(bar => `<rect x="${bar.x.toFixed(1)}" y="${bar.y}" width="${bar.width.toFixed(1)}" height="${bar.height}" rx="2" style="fill:${bar.total === 0 ? 'var(--none-f)' : 'currentColor'}"></rect>`).join('')}</svg>` : '';
  const share = [['f-act', high], ['f-watch', medium], ['f-none', low]].filter(([, n]) => n).map(([cls, n]) => `<i class="${cls}" style="flex:${n}"></i>`).join('') || '<i class="f-good" style="flex:1"></i>';
  return overviewTile({ label: 'Open findings', health, kpi: String(reviewed.length),
    tip: tipHtml({ head: `Open findings: ${reviewed.length}`, body: `${high} high, ${medium} medium, ${low} low.${earlier ? ` Since earlier audits: ${gone}.` : ''}` }, escape),
    side: earlier ? `<span class="num s-good">${split.resolved.length} resolved</span>` : '', chart,
    under: `<div class="share">${share}</div>${underLine(`${high} high`, `<span class="${medium ? 's-watch' : ''}">${medium} medium</span>`, `${low} low`)}`,
    sub: earlier ? `Resolved counts findings an earlier audit recorded that a declared resolution closed.${split.unreported.length ? ` ${split.unreported.length} no longer reported.` : ''}` : trend ? 'This is the first audit with a review on record.' : RepoLensHealth.noHistoryNote });
}

function coverageTile(report: AuditReport, escape: (value: unknown) => string) {
  const { share, ...lines } = RepoLensHealth.repoCoverage(report.files), points = report.trend?.points;
  if (share === null) return unmeasuredTile({ label: 'Line coverage', why: 'No source file has line counts. It is never counted as zero.', sub: 'No coverage was recorded for this audit.', escape });
  const direction = RepoLensHealth.coverageDirection(points);
  return overviewTile({ label: 'Line coverage', health: direction.health, word: direction.word, kpi: `${share.toFixed(1)}%`,
    tip: tipHtml({ head: `Line coverage: ${share.toFixed(1)}%`, body: `${lines.covered.toLocaleString('en-US')} of ${lines.total.toLocaleString('en-US')} lines ran under test. No target is set, so colour shows direction against the audit before.${points ? '' : ` ${RepoLensHealth.noHistoryNote}`}` }, escape, true),
    side: deltaSpan(direction), chart: trendSvg(direction.health, 'Line coverage across recorded audits', RepoLensHealth.trendLine((points ?? []).map(point => RepoLensHealth.countShare(point.coverage)), 88, 30)),
    under: `<div class="track" style="flex-grow:0"><i class="f-${direction.health}" style="width:${share.toFixed(1)}%"></i></div>${underLine('0', 'no target is set', '100')}`,
    sub: 'Share of source lines that ran under test across the files with counts.' });
}

// The gate's own verdict, counted by outcome. A report with no gate configured has only its commands to summarise, and says so.
function gateSummary(report: AuditReport) {
  const results = RepoLensGate.evaluateGate(report, report.gate ?? {});
  const [label, states] = results.length ? ['Gate', results.map(result => result.outcome as string)] : ['Commands', RepoLensGate.configuredCommands(report).map(command => command.status as string)];
  if (!states.length) return `<span class="sub">${label}</span><span class="pill b-none">○ No commands ran</span>`;
  const count = (...names: string[]) => states.filter(state => names.includes(state)).length;
  // A zero is not a state to wear a glyph, so it reads as plain muted text.
  const part = ({ n, health, glyph, word }: Readonly<{ n: number; health: Health; glyph: string; word: string }>) => n ? `<span class="pill b-${health}">${glyph} ${n} ${word}</span>` : `<span class="num muted">0 ${word}</span>`;
  return `<span class="sub">${label}</span>${part({ n: count('pass', 'passed'), health: 'good', glyph: '●', word: 'passed' })}${part({ n: count('fail', 'failed', 'blocked'), health: 'act', glyph: '◆', word: 'failed' })}${part({ n: count('skipped', 'missing'), health: 'none', glyph: '○', word: 'skipped' })}`;
}

function findingsCard(reviewed: readonly Reviewed[] | null, split: ClearedSplit | null, escape: (value: unknown) => string) {
  const head = `<div class="pad split"><div><h2 class="h2">Findings</h2><div class="sub">Heavier type means higher severity</div></div><a href="#principles">All findings</a></div>`;
  if (!reviewed) return `<div class="card" style="flex:4 1 340px;min-width:0">${head}<div class="pad sub divide">No review is recorded for this audit.</div></div>`;
  const open = reviewed.toSorted((a, b) => RepoLensHealth.severityRank[b.item.severity] - RepoLensHealth.severityRank[a.item.severity]).slice(0, 5).map(({ kind, item }) =>
    `<div class="fitem"><div class="rowx">${severityPill[item.severity]}<span class="num muted">${escape(item.id)}</span></div><div class="sev-${item.severity}"><a href="#${kind}?finding=${escape(encodeURIComponent(item.fingerprint))}">${escape(item.title)}</a></div><div class="sub">${escape(item.principle)}</div></div>`).join('');
  const left = (pill: string, item: RecordedFinding, why: string) => `<div class="fitem"><div class="rowx">${pill}<span class="num muted">${escape(item.id)}, earlier audit</span></div><div class="sev-low">${escape(item.title)}</div><div class="sub">${escape(why)}</div></div>`;
  const gone = [...(split?.resolved ?? []).map(item => left('<span class="pill b-good">● Resolved</span>', item, item.note)), ...(split?.unreported ?? []).map(item => left('<span class="pill b-unranked">○ No longer reported</span>', item, noResolution))].slice(0, 3).join('');
  return `<div class="card" style="flex:4 1 340px;min-width:0">${head}${open || '<div class="pad sub divide">No findings are open.</div>'}${gone}</div>`;
}

function lookFirstCard(rows: readonly FileInsight[], context: RowContext) {
  const head = headRow(lookColumns, ['File', 'Complexity', `Changes, ${context.days} days`, 'Coverage', 'High in', 'Status']);
  return `<div class="card" style="flex:7 1 600px;min-width:0"><div class="pad split"><div><h2 class="h2">Where to look first</h2><div class="sub">Worst state first, then complexity</div></div><a href="#files">All ${rows.length} files</a></div><div class="scrollx"><div id="look-first" role="table" aria-label="Where to look first" style="min-width:680px">${head}${lookFirstRows(RepoLensHealth.worstFirst(rows).slice(0, 8), context)}</div></div></div>`;
}

function agentTile(shares: AgentShares, escape: Escape) {
  const label = 'Agent-credited code', shown = shares?.allTime ?? shares?.recent;
  if (!shares || !shown) return unmeasuredTile({ label, why: 'This audit has no agent share. It is never counted as zero.', sub: 'The agent share is unmeasured for this audit.', escape });
  const { allTime, recent, commits, sources } = shares;
  const row = (name: string, share: typeof recent) => `<div class="track" style="flex-grow:0"><i class="f-ink" style="width:${share ? sharePercent(share) : 0}"></i></div>${underLine(name, '', share ? sharePercent(share) : 'unmeasured')}${share && shareSample(share.files, sources) ? `<div class="sub">${shareSample(share.files, sources)}</div>` : ''}`;
  return overviewTile({ label, health: 'none', word: 'Git credit', kpi: sharePercent(shown),
    tip: tipHtml({ head: label, body: agentSentence(shares) }, escape, true),
    side: `<span class="num muted">${allTime ? 'all-time' : 'recent'}</span>`,
    under: row('all-time', allTime) + row(`last ${commits} commits`, recent),
    sub: allTime ? 'Lines in the code today that credit an agent.' : 'The all-time share is unmeasured because Git history was cut or time ran out.' });
}

function overviewPage(report: AuditReport, rows: readonly FileInsight[], context: RowContext): string {
  const { escape } = context, points = report.trend?.points ?? [];
  const reviewed: readonly Reviewed[] | null = report.review ? [...report.review.principles.map(item => ({ kind: 'principles' as const, item })), ...report.review.patterns.map(item => ({ kind: 'patterns' as const, item }))] : null;
  const t = RepoLensHealth.tally(rows), split = report.trend ? RepoLensHealth.splitCleared(report.trend.cleared, report) : null;
  const decisions = reviewed?.filter(({item}) => RepoLensTasks.reviewedGuidance(item, report.runs)) ?? [];
  const actions = decisions.length ? '<section class="card pad"><h2>Recommended changes</h2>'+decisions.map(({item})=> {
    const loc = item.evidence[0];
    return '<article><a href="#file/'+encodeURIComponent(loc.path)+'?finding='+encodeURIComponent(item.id)+'">'+escape(item.title)+'</a><p>'+escape(item.guidance!.rationale)+'</p></article>';
  }).join('')+'</section>' : '';
  const legend = [['act', 'on the shortlist'], ['watch', 'top tenth of the repo on a signal'], ['good', 'measured, nothing high'], ['none', 'no reading yet'], ['unranked', 'test and support files, shown for reference']] as const;
  return `<header class="head"><div>${repoCrumb(report, escape, `<span>${RepoLensHealth.auditedLabel(report.generatedAt)}</span>`)}<h1>${RepoLensHealth.headline({ act: t.act, open: reviewed ? reviewed.length : null, ranked: t.act + t.watch + t.good })}</h1></div><div class="rowx">${gateSummary(report)}</div></header>
<div class="rowx sub" style="gap:6px 18px"><span class="eyebrow">How to read</span>${legend.map(([health, text]) => `<span class="rowx" style="gap:6px">${statePill(health)}${text}</span>`).join('')}</div>
<section class="cards" aria-label="Key measurements">${shortlistTile(rows, escape)}${peakTile(rows, points, escape)}${findingsTile({ reviewed, trend: report.trend, split, escape })}${coverageTile(report, escape)}${agentTile(RepoLensReads.agentShares(report), escape)}</section>
${actions}<section class="flow">${lookFirstCard(rows, context)}${findingsCard(reviewed, split, escape)}</section>`;
}

function hotspotsPage({ report, rows, context, byCheck }: Readonly<{ report: AuditReport; rows: readonly FileInsight[]; context: RowContext; byCheck: string }>): string {
  const { escape } = context, worst = RepoLensHealth.worstFirst(rows);
  const shortlist = worst.filter(row => RepoLensHealth.fileHealth(row) === 'act'), watch = worst.filter(row => RepoLensHealth.fileHealth(row) === 'watch');
  const shortHead = headRow(shortColumns, ['#', 'File', 'Complexity', `Changes, ${context.days} days`, 'Coverage', 'High in'], ';position:static');
  return `<header class="head"><div>${repoCrumb(report, escape)}<h1>${RepoLensHealth.hotspotsHeadline(shortlist.length)}</h1></div>${filesSeg('heat')}</header>
<div class="card pad col14">${heatGrid(rows, { escape })}</div>
<section class="flow"><div class="card" style="flex:3 1 560px;min-width:0"><div class="pad"><h2 class="h2">The shortlist</h2><div class="sub">Files that rank in the top tenth on the most signals</div></div><div class="scrollx"><div role="table" aria-label="The shortlist" style="min-width:800px">${shortHead}${shortlistRows(shortlist, context) || '<div class="pad sub">No file is on the shortlist.</div>'}</div></div></div>
<div class="card" style="flex:2 1 320px;min-width:0"><div class="pad"><h2 class="h2">Watch list</h2><div class="sub">High on one signal, not yet on the shortlist</div></div><div class="scrolly">${watchRows(watch, context) || '<div class="pad sub">No file is high on a single signal.</div>'}</div><div class="pad sub divide">High means a value above zero ranking in the top tenth of measured source files. The shortlist holds at most five.</div></div></section>
<div class="card" id="by-check">${byCheck}</div>`;
}
