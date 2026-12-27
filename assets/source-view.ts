type SourceHelpers = Readonly<{ staticRuns?: string[]; staticTools?: AuditReport['tools']; rationale?: string; escape: Escape; commit: string; reviewLabel: string; agent: LineOrigins | null }>;

// One row per source line. A line the coverage reading lacks claims nothing, so it is marked unmeasured rather than run. The class is not "skip", which the page already uses for its skip link.
function lineRows({ text, hits, interactive, format }: Readonly<{ text: string; hits: Readonly<Record<string, number>> | undefined; interactive: boolean; format: (line: string, index: number) => string }>): string {
  return text.split('\n').map((line, index) => {
    const n = index + 1, count = hits?.[String(n)];
    const kind = count === undefined ? 'unmeasured' : count === 0 ? 'miss' : 'run';
    const no = interactive ? `<button class="no" data-jump="${n}" aria-label="Line ${n}">${n}</button>` : `<span class="no">${n}</span>`;
    return `<div class="ln ${kind}" data-line="${n}"><i></i>${no}<span class="hit">${kind === 'miss' ? '◆' : kind === 'run' ? `${count}x` : ''}</span><span>${format(line, index) || ' '}</span></div>`;
  }).join('');
}

function sourceHeader({ row, file, rank, helpers }: Readonly<{ row: FileInsight; file: SourceFile | undefined; rank: ReturnType<typeof RepoLensHealth.complexityRank>; helpers: SourceHelpers }>) {
  const { escape } = helpers, misses = Object.values(file?.coverage?.lines ?? {}).filter(hits => hits === 0).length;
  const why = `${RepoLensHealth.fileWhy(row)}${rank ? ` Complexity rank ${rank.rank} of ${rank.of}.` : ''}`;
  const buttons = [
    file?.coverage ? `<button class="btn btn--sm btn--tertiary" id="next-uncovered"${misses ? '' : ' disabled title="Every counted line ran under test."'}>Next uncovered line</button>` : '',
    file ? `<button class="btn btn--sm btn--tertiary" data-source="${escape(row.path)}">View source</button><button class="btn btn--sm btn--secondary" data-task-file="${escape(row.path)}">Create file task</button>` : '',
  ].join('');
  return `<header class="head"><div>${crumbHtml(['<a href="#files">Files</a>', ...dirOf(row.path) ? [`<span>${escape(dirOf(row.path).replace(/\/$/, ''))}</span>`] : []], `<span class="ntl-mono-sha">${escape(helpers.commit)}</span>`)}<div class="rowx"><h1 class="h1" style="font-family:var(--mono);font-size:24px">${escape(basename(row.path))}</h1>${fileDecision(row, true)}</div><div class="sub">${escape(why)}</div></div><div class="rowx">${buttons}</div></header>`;
}

function codeCard({ row, file, context, format }: Readonly<{ row: FileInsight; file: SourceFile | undefined; context: RowContext; format: (line: string, index: number) => string }>) {
  const { escape } = context;
  if (!file) return `<div class="card pad" style="flex:3 1 600px;min-width:0"><div class="sub">Source is absent from this snapshot.</div></div>`;
  const misses = Object.values(file.coverage?.lines ?? {}).filter(hits => hits === 0).length, lines = file.source.split('\n').length;
  const key = (health: Health, label: string) => `<span class="rowx" style="gap:6px"><i class="f-${health}" style="width:4px;height:14px;border-radius:2px"></i>${label}</span>`;
  const note = file.coverage ? `${misses} uncovered ${misses === 1 ? 'line' : 'lines'}. ` : 'Coverage is unmeasured for this file, so no line is marked run or uncovered. ';
  return `<div class="card" style="flex:3 1 600px;min-width:0"><div class="pad rowx split" style="padding-top:10px;padding-bottom:10px"><div class="rowx sub" style="gap:6px 16px">${key('good', 'Executed')}${key('act', '<span class="s-act" style="font-weight:600">◆ Uncovered</span>')}${key('none', 'Unmeasured or not executable')}</div><span class="num muted">lines 1 to ${lines}</span></div>
<div class="scrolly" style="border-top:1px solid var(--hr)"><div class="code" id="file-code" style="min-width:720px;width:max-content;padding:8px 0">${lineRows({ text: file.source, hits: file.coverage?.lines, interactive: false, format })}</div></div>
<div class="pad sub" style="border-top:1px solid var(--hr)">${note}Long lines scroll sideways and never wrap, so line numbers stay true. <a class="file-link" href="#file/${escape(encodeURIComponent(row.path))}">Permalink</a> · <a href="#evidence">Run evidence</a></div></div>`;
}

function fetchReading(path:string,signal:string,label='Fetch measurement') {
  return '<button class="btn btn--xs btn--secondary" data-fetch="'+encodeURIComponent(path)+'" data-signal="'+encodeURIComponent(signal)+'">'+label+'</button>';
}

function peakCard({ row, file, rows, context }: Readonly<{ row: FileInsight; file: SourceFile | undefined; rows: readonly FileInsight[]; context: RowContext }>) {
  const { escape } = context, rank = RepoLensHealth.complexityRank(rows, row);
  if (!rank) return unmeasuredTile({ label: 'Peak complexity', why: 'No complexity reading was recorded for this file. It is never counted as zero.', sub: 'No complexity was measured for this file. '+fetchReading(row.path,'metrics','Measure complexity'), escape });
  const peak = row.cyclomatic!, fn = file?.functions?.toSorted((a, b) => b.complexity - a.complexity)[0];
  const twice = rank.rank === 1 && rank.next !== null && peak > 2 * rank.next;
  const sub = `${twice ? 'More than twice the next file. ' : ''}${fn ? `Highest in <button data-source="${escape(row.path)}" data-line="${fn.line}" data-end="${fn.endLine}">${escape(fn.name)}, lines ${fn.line}–${fn.endLine}</button>.` : ''}` || `Rank ${rank.rank} of ${rank.of} measured files.`;
  return overviewTile({ label: 'Peak complexity', health: RepoLensHealth.fileHealth(row), word: row.shortlisted ? '◆ Investigate' : undefined, kpi: String(peak),
    tip: tipHtml({ head: `Peak complexity: ${peak}`, body: `${row.path}, rank ${rank.rank} of ${rank.of} measured files.${rank.next === null ? '' : ` The next file scores ${rank.next}.`} The score is the highest cyclomatic value in the file.` }, escape, true),
    side: `<span class="num muted">rank ${rank.rank} of ${rank.of}</span>`,
    under: rankStrip(rows, Math.max(...rows.map(item => item.cyclomatic ?? 0))), sub });
}

function scoreCard(file: SourceFile | undefined, escape: (value: unknown) => string) {
  const score = file && RepoLensHealth.scoreParts(file.functions ?? []);
  if (!score) return '';
  return `<div class="card"><div class="pad"><h2 class="h2">What adds to the ${file?.functions?.some(fn=>fn.bflog)?'bflog':'Flog TS'} score</h2><div class="sub">Largest contributions in ${escape(score.name)}</div></div>${score.parts.map(part => `<div class="grow" style="grid-template-columns:minmax(0,1fr) 1fr 44px"><span>${part.label}</span><span class="track"><i class="f-ink" style="width:${part.width}%"></i></span><span class="num" style="text-align:right">${part.value.toFixed(1)}</span></div>`).join('')}<div class="pad sub" style="border-top:1px solid var(--hr)">${file?.functions?.some(fn=>fn.bflog)?'bflog reports weighted assignments, branches and calls.':'Points grow with nesting. Each contribution is weighted by its control depth and call depth.'}</div></div>`;
}

function signalsCard(row: FileInsight, context: RowContext, helpers: SourceHelpers) {
  const { escape } = context;
  const vHealth = row.coverage === null ? 'none' : RepoLensHealth.signalHealth(row, 'missed'), nHealth = row.commits === null ? 'none' : RepoLensHealth.signalHealth(row, 'commits');
  const line = (label: string, value: string, rest = '') => `<div class="meter"><span class="sub" style="width:110px;flex-shrink:0">${label}</span>${value}${rest}${measures.get(label) ?? ''}</div>`;
  // A partial scan is excluded from ranking, so its count wears the qualifier instead of passing as a clean reading.
  // A number that ranks carries its explainer, even when unmeasured, so the page never prints a bare figure.
  const plain = (value: string | number | null, state = 'measured', rank?: Readonly<{ key: string; measure: string }>) => {
    const tip = rank ? RepoLensHealth.readingExplain(row, rank.key, rank.measure) : null;
    return `<span class="num${value === null ? ' muted' : ''}${tip ? ' has-tip' : ''}"${tip ? ' tabindex="0"' : ''} style="width:auto"${state === 'partial' ? ' title="Partial scan; excluded from ranking"' : ''}>${value === null ? '·' : escape(value)}${state === 'partial' ? '<small> partial</small>' : ''}${tip ? tipHtml(tip, escape) : ''}</span>`;
  };
  const spark = sparkSvg(RepoLensHealth.sparkPoints(row.weekly)), agentShare = agentPercent(helpers.agent);
  const missing = (value: unknown, producer:string, label:string) => value == null ? fetchReading(row.path,producer,label) : '';
  const js = /\.[cm]?[jt]sx?$/.test(row.path);
  const measures = new Map<string,string>([
    ['Coverage',missing(row.coverage,'coverage','Measure coverage')],
    ['Uncovered lines',missing(row.missed,'coverage','Measure coverage')],
    [`Changes, ${context.days} days`,missing(row.commits,'churn','Measure churn')],
    ['Cognitive',missing(row.cognitive,'metrics','Check metrics')],
    ['Flog TS',js ? missing(row.flog,'metrics','Check metrics') : ''],
    ['bflog',!js ? missing(row.bflog,'metrics','Check metrics') : ''],
    ['Clones',missing(row.clones,'duplicates','Measure duplication')],
    ['Agent lines',missing(agentShare,'provenance','Measure attribution')],
    ['Diagnostics',(helpers.staticRuns?.length ? helpers.staticRuns : ['unconfigured']).map(id=>{
      const tool = helpers.staticTools?.find(t=>t.name===id && t.family==='static');
      if (id.startsWith('bflog-') && tool) {
        if (tool.skippedPaths?.includes(row.path) || (tool.paths?.includes(row.path) && tool.status !== 'passed')) return fetchReading(row.path,'static-'+id,'Fetch '+escape(id));
        return '';
      }
      return missing(row.diagnostics,'static-'+id,'Fetch diagnostics');
    }).join(' ')]
  ]);
  return `<div class="card pad col" style="gap:8px"><h2 class="h2">Other signals</h2>
${line('Coverage', row.coverage === null ? plain(null) : `<span class="num s-${vHealth} has-tip" tabindex="0">${Math.round(row.coverage)}%${tipHtml(RepoLensHealth.coverageExplain(row), escape)}</span><span class="track"><i class="f-${vHealth}" style="width:${RepoLensHealth.meterWidth(row.coverage, 100, 0)}%"></i></span>`)}
${line(`Changes, ${context.days} days`, row.commits === null ? plain(null) : `<span class="num s-${nHealth} has-tip" tabindex="0">${row.commits}${tipHtml(RepoLensHealth.changesExplain(row, context.days), escape)}</span>${spark ? `<span class="s-${nHealth}">${spark}</span>` : ''}`)}
${line('Uncovered lines', plain(row.missed, 'measured', { key: 'missed', measure: 'Uncovered lines' }))}
${line('High families', row.signals.length ? `${plain(row.highFamilies.length)}<span class="sub">${row.highFamilies.length ? escape(row.highFamilies.join(', ')) : 'none'}</span>` : plain(null))}
${line('Findings', context.reviewed ? `<span class="num${row.findings ? ' sev-medium' : ' muted'} has-tip" tabindex="0" style="width:auto">${row.findings}${tipHtml(RepoLensHealth.readingExplain(row, 'findings', 'Findings'), escape)}</span>` : plain(null, 'measured', { key: 'findings', measure: 'Findings' }))}
${line('Role', plain(row.role))}${line('Cognitive', plain(row.cognitive, 'measured', { key: 'cognitive', measure: 'Cognitive' }))}${line('Flog TS', plain(row.flog === null ? null : row.flog.toFixed(1), 'measured', { key: 'flog', measure: 'Flog TS' }))}${!js && helpers.staticTools?.some(t=>t.name==='bflog-code') ? line('bflog',plain(row.bflog?.toFixed(1) ?? null,'measured',{key:'bflog',measure:'bflog'})) : context.ruby ? line('Ruby Flog peak', plain(row.rubyFlog === null ? null : row.rubyFlog.toFixed(1), 'measured', { key: 'rubyFlog', measure: 'Ruby Flog peak' })) : ''}
${line('Clones', plain(row.clones, row.clonesState, { key: 'clones', measure: 'Clones' }))}${line('Diagnostics', plain(row.diagnostics, row.diagnosticsState, { key: 'diagnostics', measure: 'Diagnostics' }))}${line('Tests', plain(row.tests))}
${line('Agent lines', plain(agentShare === null ? null : `${agentShare.toFixed(1)}%`))}
${line('Review', `<span class="sub">${escape(helpers.reviewLabel)}</span>`, '<button class="btn btn--xs btn--secondary" data-section="review-workspace" style="margin-left:auto">Open review</button>')}</div>`;
}

function sourceTop({ row, file, rows, context, helpers, format }: Readonly<{ row: FileInsight; file: SourceFile | undefined; rows: readonly FileInsight[]; context: RowContext; helpers: SourceHelpers; format: (line: string, index: number) => string }>) {
  return `${sourceHeader({ row, file, rank: RepoLensHealth.complexityRank(rows, row), helpers })}
<section class="file-layout">${helpers.rationale ?? ''}${codeCard({ row, file, context, format })}<aside id="file-aside">${peakCard({ row, file, rows, context })}${scoreCard(file, context.escape)}${signalsCard(row, context, helpers)}</aside></section>`;
}
