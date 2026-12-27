type HistoryDocument = import('../scripts/history-core.mts').HistoryDocument;
type HistorySnapshot = import('../scripts/history-core.mts').HistorySnapshot;
type HistoryMetricKey = import('../scripts/history-core.mts').HistoryMetricKey;

function renderHistoryView({ main, history, openTask, helpers }: Readonly<{ main: HTMLElement; history: HistoryDocument; openTask: (target: import('../scripts/tasks.mts').TaskTarget) => void; helpers: { escape: (value: unknown) => string; status: (value: string) => string; enhanceTables: () => void } }>): void {
  const { escape, status, enhanceTables } = helpers;
  const snapshots = history.points.flatMap(point => point.snapshot ? [point.snapshot] : []);
  const pointSnapshots = history.points.map(point => point.snapshot);
  const format = (value: number | null, decimals = 1) => value === null ? '·' : value.toLocaleString('en-US', { maximumFractionDigits: decimals });
  const start = Date.parse(history.from), end = RepoLensHistory.dateBoundary(history.to);
  const x = (date: string) => 38 + 284 * (Date.parse(date) - start) / Math.max(1, end - start);
  const label = (point: HistorySnapshot) => `${point.sampledAt.slice(0, 10)} / ${point.commit.slice(0, 8)} / ${point.status}`;
  const chartKeys: HistoryMetricKey[] = ['coverage', 'unmeasured', 'cyclomatic', 'cognitive', 'flog', 'clones', 'diagnostics', 'churn', ...snapshots.some(point=>point.metrics.bflog?.value!=null)?['bflog'] as const:[], ...snapshots.some(point => point.metrics.rubyFlog.value !== null) ? ['rubyFlog', 'flay'] as const : []];
  const chart = (key: HistoryMetricKey) => {
    const values = snapshots.flatMap(point => point.metrics[key]?.value == null ? [] : [point.metrics[key].value!]);
    const max = key === 'coverage' ? 100 : Math.max(1, ...values);
    const y = (value: number) => 105 - 77 * value / max;
    const segments = RepoLensHistory.trendSegments(pointSnapshots, key);
    const latest = snapshots.at(-1)?.metrics[key];
    return `<section class="history-chart" data-history-chart="${key}"><div><h3>${RepoLensHistory.historyMetrics[key]}</h3><strong>${format(latest?.value ?? null)}${latest?.state === 'partial' ? ' *' : ''}</strong></div><svg viewBox="0 0 340 135" role="group" aria-label="${RepoLensHistory.historyMetrics[key]} timeline"><path class="history-axis" d="M38 28V105H322"/><text x="31" y="32" text-anchor="end">${format(max, 0)}</text><text x="31" y="108" text-anchor="end">0</text><text x="38" y="127">${history.from}</text><text x="322" y="127" text-anchor="end">${history.to}</text>${segments.filter(segment => segment.length > 1).map(segment => `<polyline class="history-line" points="${segment.map(index => `${x(history.points[index].sample.sampledAt)},${y(pointSnapshots[index]!.metrics[key].value!)}`).join(' ')}"/>`).join('')}${history.points.map(point => point.snapshot && point.snapshot.metrics[key]?.value != null ? `<circle class="history-point ${point.snapshot.metrics[key].state}" cx="${x(point.sample.sampledAt)}" cy="${y(point.snapshot.metrics[key].value!)}" r="4" role="button" tabindex="0" data-history-point="${escape(point.snapshot.id)}" aria-label="Select ${point.sample.sampledAt.slice(0, 10)}: ${RepoLensHistory.historyMetrics[key]} ${format(point.snapshot.metrics[key].value)}, ${point.snapshot.metrics[key].state}"><title>${point.sample.sampledAt.slice(0, 10)}: ${format(point.snapshot.metrics[key].value)} (${point.snapshot.metrics[key].state})</title></circle>` : '').join('')}${values.length ? '' : '<text x="180" y="65" text-anchor="middle">No measurements</text>'}</svg></section>`;
  };
  main.innerHTML = `<div class="intro"><div><h1>History</h1><p>Compare reconstructed snapshots. Find the files behind changes in the measurements.</p></div><span class="pill">${history.pilot ? 'Three-snapshot pilot' : `${history.stepDays}-day cadence`}</span></div>
    <div class="history-summary"><span><strong>${snapshots.length}</strong> captured revisions</span><span><strong>${history.points.filter(point => !point.snapshot).length}</strong> gaps</span><span><strong>${snapshots.filter(point => point.status === 'partial').length}</strong> partial snapshots</span><a href="history.json">History evidence</a><a href="history-config.json">Run configuration</a></div>
    <p class="subtle">Reconstructed ${escape(history.generatedAt.slice(0, 10))} from ${escape(history.ref)} at ${escape(history.tip.slice(0, 10))}. Lines join complete measurements with matching policy and tool versions. Hollow points (*) are partial; missing measurements leave gaps. Select a point to compare it. No agent reviews are inferred from these metrics.</p>
    <div class="history-charts">${chartKeys.map(chart).join('')}</div>
    <p class="subtle">Aligned line charts put dates on the same horizontal scale; each panel keeps its own units. Complexity charts use nearest-rank p95 across recorded functions. Coverage uses captured executable lines, with unmeasured source files shown separately. Churn ends at each commit date. Duplicate counts use groups for bflog and pairs for older audits.</p>
    <section><h2>Snapshot evidence</h2><div class="table-wrap"><table id="history-runs" data-label="Snapshots" data-fixed><thead><tr><th>Sample boundary</th><th>Commit / actual date</th><th>Evidence</th><th>Covered / measured lines</th><th>Measured / source files</th><th>Functions</th><th>Execution time</th><th>Inspect</th></tr></thead><tbody>${history.points.map(point => `<tr><td>${point.sample.sampledAt.slice(0, 10)}</td><td>${point.sample.commit ? `<span class="mono">${point.sample.commit.slice(0, 10)}</span><small class="history-date">${escape(point.sample.committedAt)}</small>` : 'No commit yet'}</td><td>${status(point.snapshot?.status ?? 'blocked')}</td><td>${point.snapshot ? `${format(point.snapshot.coverage.covered, 0)} / ${format(point.snapshot.coverage.total, 0)}` : '·'}</td><td>${point.snapshot ? `${point.snapshot.coverage.measuredFiles} / ${point.snapshot.coverage.sourceFiles}` : '·'}</td><td>${point.snapshot?.functions ?? '·'}</td><td>${point.snapshot ? `${format(point.snapshot.elapsedMs / 1000)}s` : '·'}</td><td>${point.snapshot ? `<a href="${escape(point.snapshot.reportHref)}#evidence">Report / logs</a>` : `<details><summary>Reason</summary>${escape(point.reason)}${point.attempt ? ` <a href="${escape(point.attempt)}/blocked.txt">Raw failure</a>` : ''}</details>`}</td></tr>`).join('')}</tbody></table></div></section>
    <section class="history-compare"><h2>File changes</h2><div class="toolbar"><label>Before <select id="history-before" aria-label="Before snapshot">${snapshots.map(point => `<option value="${escape(point.id)}">${escape(label(point))}</option>`).join('')}</select></label><label>After <select id="history-after" aria-label="After snapshot">${snapshots.map((point, index) => `<option value="${escape(point.id)}" ${index === snapshots.length - 1 ? 'selected' : ''}>${escape(label(point))}</option>`).join('')}</select></label><input id="history-filter" type="search" aria-label="Filter historical files" placeholder="Filter path…"></div><p class="subtle">Deltas require complete, compatible evidence. Added and removed paths remain explicit; renames are not inferred. Metric changes identify inspection candidates and do not establish defects.</p><div id="history-comparison"></div></section>
    <dialog id="history-source" aria-labelledby="history-source-title"><header class="source-head"><div><h2 id="history-source-title">Source comparison</h2><p id="history-source-state" role="status"></p></div><button id="history-source-close" aria-label="Close source comparison">Close <kbd>Esc</kbd></button></header><div id="history-source-content"></div></dialog>`;
  const beforeSelect = main.querySelector<HTMLSelectElement>('#history-before')!;
  const afterSelect = main.querySelector<HTMLSelectElement>('#history-after')!;
  const filterInput = main.querySelector<HTMLInputElement>('#history-filter')!;
  const sourceDialog = main.querySelector<HTMLDialogElement>('#history-source')!;
  const pair = () => [snapshots.find(point => point.id === beforeSelect.value)!, snapshots.find(point => point.id === afterSelect.value)!] as const;
  const filter = () => main.querySelectorAll<HTMLTableRowElement>('#history-files tbody tr').forEach(row => { row.hidden = !row.dataset.historyPath!.toLowerCase().includes(filterInput.value.toLowerCase()); });
  const compare = () => {
    const [before, after] = pair();
    const container = main.querySelector('#history-comparison')!;
    if (!before || !after || before.id === after.id) { container.innerHTML = '<p class="empty">Choose two different captured revisions to compare.</p>'; return; }
    if (Date.parse(before.committedAt) > Date.parse(after.committedAt)) { container.innerHTML = '<p class="empty">Before must precede After.</p>'; return; }
    const deltaKeys = ['coverage', 'cyclomatic', 'flog', 'clones', 'diagnostics', 'churn'] as const;
    container.innerHTML = `<div class="table-wrap"><table id="history-files" data-label="File changes" data-filtered><thead><tr><th>File</th><th>Change</th><th>Before coverage</th><th>After coverage</th><th>Δ coverage pp</th><th>Δ peak cyclo</th><th>Δ peak Flog TS</th><th>Δ clone pairs</th><th>Δ diagnostics</th><th>Δ changed lines</th><th>Inspect / task</th></tr></thead><tbody>${RepoLensHistory.compareFiles(before, after).map(row => `<tr data-history-path="${escape(row.path)}"><td class="mono">${escape(row.path)}</td><td>${row.change}</td>${[row.before, row.after].map(file => `<td class="numeric" data-sort="${file?.metrics.coverage.value ?? ''}" title="${escape(file?.metrics.coverage.state ?? 'absent')}">${file?.lines ? `${format(file.metrics.coverage.value)}% <small>${file.lines.covered}/${file.lines.total}</small>${file.metrics.coverage.state === 'partial' ? ' *' : ''}` : '·'}</td>`).join('')}${deltaKeys.map(key => `<td class="numeric" data-sort="${row.deltas[key].value ?? ''}" title="${escape(row.deltas[key].reason || 'After minus before')}">${row.deltas[key].value === null ? '·' : `${row.deltas[key].value! > 0 ? '+' : ''}${format(row.deltas[key].value)}`}</td>`).join('')}<td class="history-actions"><button data-history-source="${escape(row.path)}" aria-label="Compare source for ${escape(row.path)}">Source</button><button data-history-task="${escape(row.path)}" aria-label="Create history task for ${escape(row.path)}">Create task</button></td></tr>`).join('')}</tbody></table></div>`;
    enhanceTables(); filter();
  };
  beforeSelect.addEventListener('change', compare); afterSelect.addEventListener('change', compare); filterInput.addEventListener('input', filter);
  const selectPoint = (id: string) => { afterSelect.value = id; if (Date.parse(pair()[0]?.committedAt ?? '') >= Date.parse(pair()[1]?.committedAt ?? '')) beforeSelect.selectedIndex = 0; compare(); main.querySelector('.history-compare')!.scrollIntoView({ block: 'start' }); };
  main.querySelectorAll<SVGElement>('[data-history-point]').forEach(point => { point.addEventListener('click', () => selectPoint(point.dataset.historyPoint!)); point.addEventListener('keydown', event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); selectPoint(point.dataset.historyPoint!); } }); });
  const loaded = new Map<string, Promise<import('../scripts/model.mts').Report>>();
  let sourceRequest = 0;
  async function source(point: HistorySnapshot, path: string): Promise<string> {
    const expected = point.files.find(file => file.path === path);
    if (!expected) return '';
    if (!loaded.has(point.id)) loaded.set(point.id, fetch(point.reportHref.replace(/index\.html$/, 'report.json')).then(response => { if (!response.ok) throw new Error(`Report fetch failed: ${response.status}`); return response.json(); }));
    const captured = await loaded.get(point.id)!;
    const file = captured.files.find(file => file.path === path);
    if (captured.commit !== point.commit || captured.sourceDigest !== point.sourceDigest || !file || file.sha256 !== expected.sha256) throw new Error('Captured source identity changed. Rebuild history before comparing.');
    const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(file.source))), byte => byte.toString(16).padStart(2, '0')).join('');
    if (hash !== expected.sha256) throw new Error('Captured source hash mismatch');
    return file.source;
  }
  async function showSource(path: string): Promise<void> {
    const request = ++sourceRequest;
    const [before, after] = pair();
    main.querySelector('#history-source-title')!.textContent = path;
    const state = main.querySelector('#history-source-state')!, body = main.querySelector('#history-source-content')!;
    state.textContent = 'Loading and verifying captured source…'; body.innerHTML = ''; sourceDialog.showModal();
    try {
      const [a, b] = await Promise.all([source(before, path), source(after, path)]);
      if (request !== sourceRequest || !sourceDialog.open) return;
      const region = RepoLensHistory.changedRegion(a, b);
      state.textContent = `${region.prefix.length} shared leading lines; ${region.suffix.length} shared trailing lines collapsed. Exact changed region; internal unchanged lines may repeat.`;
      const code = (lines: readonly string[], kind: string) => lines.length ? lines.slice(0, 600).map((line, index) => `<div><span class="history-ln">${region.prefix.length + index + 1}</span>${escape(line)}</div>`).join('') + (lines.length > 600 ? `<p class="notice">${lines.length - 600} more ${kind} lines. Open the complete snapshot below.</p>` : '') : '<span class="muted">No lines in this region.</span>';
      body.innerHTML = `<h3>Changed region</h3><div class="history-source-columns"><section><h3>Before ${before.commit.slice(0, 8)}</h3><pre id="history-source-before">${code(region.removed, 'before')}</pre><a href="${escape(before.reportHref)}#file/${encodeURIComponent(path)}">Complete before snapshot</a></section><section><h3>After ${after.commit.slice(0, 8)}</h3><pre id="history-source-after">${code(region.added, 'after')}</pre><a href="${escape(after.reportHref)}#file/${encodeURIComponent(path)}">Complete after snapshot</a></section></div>`;
    } catch (error) { if (request === sourceRequest && sourceDialog.open) state.textContent = `${String(error)}. Serve the history directory over localhost to load snapshot evidence.`; }
  }
  sourceDialog.addEventListener('cancel', () => { sourceRequest++; });
  main.querySelector('#history-source-close')!.addEventListener('click', () => { sourceRequest++; sourceDialog.close(); });
  main.querySelector('#history-comparison')!.addEventListener('click', event => {
    const button = (event.target as Element).closest<HTMLButtonElement>('button');
    if (button?.dataset.historySource) void showSource(button.dataset.historySource);
    if (button?.dataset.historyTask) { const [before, after] = pair(); openTask({ kind: 'comparison', before: before.id, after: after.id, path: button.dataset.historyTask }); }
  });
  compare();
}
