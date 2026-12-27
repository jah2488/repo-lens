type MapReport = import('../scripts/model.mts').MapReport;
type MapViews = import('../scripts/model.mts').MapViews;
type MapSignals = import('../scripts/model.mts').NodeSignals;
type MapCite = Readonly<{ path: string; startLine?: number; endLine?: number }>;
type MapOverlay = 'none' | 'coverage' | 'complexity' | 'churn' | 'findings' | 'diagnostics' | 'agent-lines';

type MapSelection = Readonly<{ kind: 'node' | 'edge' | 'step' | 'table' | 'relation'; id: string }> | null;

function toKey({ kind, id }: NonNullable<MapSelection>): string { return `${kind}:${id}`; }
function fromKey(key: string): MapSelection {
  const separator = key.indexOf(':');
  if (separator < 0) return null;
  const kind = key.slice(0, separator);
  switch (kind) {
    case 'node': case 'edge': case 'step': case 'table': case 'relation': return { kind, id: key.slice(separator + 1) };
    default: return null;
  }
}

function createMapView({ main, map, views, helpers }: Readonly<{ main: HTMLElement; map: MapReport | null | undefined; views: MapViews | null; helpers: {
  escape: (value: unknown) => string; status: (value: string) => string; intro: (title: string, subtitle: string, label: string) => string; empty: (text: string) => string;
  sourceButton: SourceButton; fileLink: (path: string, label?: string) => string; enhanceTables: () => void;
} }>) {
  const { escape, status, intro, empty, sourceButton, fileLink, enhanceTables } = helpers;
  let lens = 'architecture', overlay: MapOverlay = 'none', selected: MapSelection = null, zoom = 1, panX = 0, panY = 0, full = false;
  let page: Readonly<{ lens: string; overlay: MapOverlay; selected: MapSelection }> | undefined;
  const doc = map?.doc;
  const flowOf = () => doc?.flows.find(flow => `flow:${flow.id}` === lens);
  const isSelectedStep = (message: Readonly<{ id: string }>) => selected?.kind === 'step' && selected.id === message.id;
  const viewOf = () => lens === 'data-model' ? views?.dataModel : flowOf() ? views?.flows[flowOf()!.id] : views?.architecture;
  const nodeLabel = (id: string) => doc?.nodes.find(node => node.id === id)?.label ?? id;
  const delta = (value: string) => map?.base && value !== 'unchanged' ? ` <span class="pill ${value === 'added' ? 'good' : value === 'removed' ? 'bad' : 'warn'}">${escape(value)}</span>` : '';
  // A removed connection has no place in the audited source, so it carries no evidence state.
  const basis = (id: string) => map!.basis[id] === 'measured' ? `<span class="pill good" title="A static runtime import joins files of these two nodes in this direction.">measured import</span>` : map!.basis[id] ? `<span class="pill" title="No measured import joins these nodes in this direction. The connection rests on its cited lines.">source-supported</span>` : '';
  const share = (measured: number, files: number) => measured < files ? `, ${measured} of ${files} files` : '';
  // Removed elements cite the base commit, whose lines this report does not carry.
  const cites = (files: readonly MapCite[], removed: boolean) => files.length ? `<div class="evidence">${files.map(file => removed ? `<code>${escape(file.path)}${file.startLine ? `:${file.startLine}` : ''} at ${escape(map!.base?.sha.slice(0, 12))}</code>` : file.startLine ? sourceButton(file.path, { line: file.startLine, endLine: file.endLine }) : fileLink(file.path)).join(' ')}</div>` : '<p class="subtle">No source in this repository.</p>';

  const readings: Record<Exclude<MapOverlay, 'none'>, (signals: MapSignals) => Readonly<{ heat: number | null; chip: string }>> = {
    'agent-lines': s => {
      if (!s.agentLines?.total) return {heat:null,chip:'unmeasured'};
      const heat = 100*s.agentLines.covered/s.agentLines.total;
      return {heat,chip:heat.toFixed(1)+'% agent lines'};
    },
    coverage: s => s.coverage?.total ? { heat: 100 - 100 * s.coverage.covered / s.coverage.total, chip: `${Math.floor(100 * s.coverage.covered / s.coverage.total)}% lines${share(s.coverage.files, s.files)}` } : { heat: null, chip: 'unmeasured' },
    complexity: s => s.complexity ? { heat: s.complexity.max, chip: `max ${s.complexity.max}${share(s.complexity.files, s.files)}` } : { heat: null, chip: 'unmeasured' },
    churn: s => ({ heat: s.churn, chip: s.churn === null ? 'unmeasured' : `${s.churn} file changes` }),
    findings: s => ({ heat: s.findings, chip: s.findings === null ? 'not reviewed' : `${s.findings} findings` }),
    diagnostics: s => ({ heat: s.diagnostics, chip: s.diagnostics === null ? 'unmeasured' : `${s.diagnostics} diagnostics` }),
  };
  /** Thirds of the nodes on screen: the overlay ranks within this map and claims no absolute threshold. */
  function tiers(ids: readonly string[]): Record<string, Readonly<{ tier: string; chip: string }>> {
    if (overlay === 'none') return {};
    const read = ids.flatMap(id => map!.signals[id]?.files ? [{ id, ...readings[overlay as Exclude<MapOverlay, 'none'>](map!.signals[id]) }] : []);
    const sorted = read.flatMap(item => item.heat === null ? [] : [item.heat]).sort((a, b) => a - b);
    const high = sorted[Math.floor(sorted.length * 2 / 3)], low = sorted[Math.floor(sorted.length / 3)], rankable = new Set(sorted).size >= 3;
    // Fewer than three distinct values cannot form thirds, and a colour would then read as a verdict.
    return Object.fromEntries(read.map(item => [item.id, { chip: item.chip, tier: item.heat === null ? 'unknown' : !rankable ? 'plain' : item.heat >= high ? 'hot' : item.heat >= low ? 'warm' : 'cool' }]));
  }

  function hits(): string {
    const view = viewOf()!, atlas = view.atlas, flow = flowOf(), marks = tiers(Object.keys(atlas.nodes));
    const target = ({ selection, label, body, extra = '' }: Readonly<{ selection: NonNullable<MapSelection>; label: string; body: string; extra?: string }>) => `<g class="map-hit ${extra}${selected?.kind === selection.kind && selected.id === selection.id ? ' selected' : ''}" data-map-select="${escape(toKey(selection))}" tabindex="0" role="button" aria-label="${escape(label)}">${body}</g>`;
    const rect = (box: Readonly<{ x: number; y: number; width: number; height: number }>, pad = 0) => `<rect x="${box.x - pad}" y="${box.y - pad}" width="${box.width + 2 * pad}" height="${box.height + 2 * pad}" rx="10"/>`;
    const arrows = Object.entries(atlas.routes).map(([id, route]) => {
      const edge = doc!.edges.find(edge => edge.id === id);
      return target({ selection: { kind: lens === 'data-model' ? 'relation' : 'edge', id }, label: edge ? `${nodeLabel(edge.from)} to ${nodeLabel(edge.to)}${edge.label ? `: ${edge.label}` : ''}` : `Relation ${id}`, body: `<path d="${escape(route.path)}"/>${route.label ? rect(route.label, 2) : ''}`, extra: 'map-arrow' });
    });
    const cards = Object.entries(atlas.nodes).map(([id, box]) => {
      const mark = Object.hasOwn(marks, id) ? marks[id] : undefined, width = mark ? mark.chip.length * 6.2 + 14 : 0;
      return target({ selection: { kind: 'node', id }, label: `${nodeLabel(id)}${mark ? `, ${mark.chip}` : ''}`, body: rect(box) + (mark ? `<rect class="chip" x="${box.x + box.width - width - 6}" y="${box.y - 9}" width="${width}" height="18" rx="9"/><text x="${box.x + box.width - 6 - width / 2}" y="${box.y + 4}">${escape(mark.chip)}</text>` : ''), extra: mark ? `tier-${mark.tier}` : '' });
    });
    const steps = flow ? Object.entries(atlas.messages[flow.id] ?? {}).map(([id, box]) => target({ selection: { kind: 'step', id }, label: `Step ${flow.messages.findIndex(message => message.id === id) + 1}: ${flow.messages.find(message => message.id === id)?.label}`, body: rect(box, 5) })) : [];
    const tables = Object.entries(atlas.tables).map(([id, box]) => target({ selection: { kind: 'table', id }, label: `Table ${doc!.dataModel?.tables.find(table => table.id === id)?.label ?? id}`, body: rect(box) }));
    return [...arrows, ...cards, ...steps, ...tables].join('');
  }

  function nodeSignals(signals: MapSignals | undefined): string {
    if (!signals?.files) return '';
    const rows: [string, string][] = [
      ['Line coverage', signals.coverage?.total ? `${(100 * signals.coverage.covered / signals.coverage.total).toFixed(1)}% (${signals.coverage.covered}/${signals.coverage.total} lines in ${signals.coverage.files} of ${signals.files} files)` : 'Unmeasured'],
      ['Highest cyclomatic complexity', signals.complexity ? `${signals.complexity.max} (functions measured in ${signals.complexity.files} of ${signals.files} files)` : 'Unmeasured'],
      ['File changes in churn window', signals.churn === null ? 'Unmeasured' : String(signals.churn)],
      ['Review findings citing these files', signals.findings === null ? 'Not reviewed' : String(signals.findings)],
      ['Analyzer diagnostics', signals.diagnostics === null ? 'Unmeasured' : String(signals.diagnostics)],
    ];
    return `<dl class="map-signals">${rows.map(([label, value]) => `<div><dt>${label}</dt><dd>${escape(value)}</dd></div>`).join('')}</dl>`;
  }

  function nodePanel({ id }: NonNullable<MapSelection>): string {
    const node = doc!.nodes.find(node => node.id === id);
    if (!node) return overviewPanel();
    const links = doc!.edges.filter(edge => edge.from === id || edge.to === id);
    return `<h2>${escape(node.label)}</h2><p>${status(node.kind)}${delta(node.delta)}</p>${node.summary ? `<p>${escape(node.summary)}</p>` : ''}
      ${nodeSignals(map!.signals[id])}
      <h3>Files</h3>${cites(node.files.map(file => ({ path: file.path })), node.delta === 'removed')}
      <h3>Connections</h3>${links.map(edge => `<button class="map-link" data-map-select="${escape(toKey({ kind: 'edge', id: edge.id }))}">${edge.from === id ? `to ${escape(nodeLabel(edge.to))}` : `from ${escape(nodeLabel(edge.from))}`}${edge.label ? `: ${escape(edge.label)}` : ''}</button>`).join('') || '<p class="subtle">None drawn.</p>'}`;
  }

  function edgePanel({ id }: NonNullable<MapSelection>): string {
    const edge = doc!.edges.find(edge => edge.id === id);
    if (!edge) return overviewPanel();
    return `<h2>${escape(nodeLabel(edge.from))} to ${escape(nodeLabel(edge.to))}</h2><p>${status(edge.kind)} ${basis(edge.id)}${delta(edge.delta)}</p>${edge.label ? `<p><strong>${escape(edge.label)}</strong></p>` : ''}${edge.summary ? `<p>${escape(edge.summary)}</p>` : ''}<h3>Cited at</h3>${cites(edge.files, edge.delta === 'removed')}`;
  }

  function stepPanel({ id }: NonNullable<MapSelection>): string {
    const flow = flowOf(), step = flow?.messages.find(message => message.id === id);
    if (!flow || !step) return overviewPanel();
    const side = (label: string, value: NonNullable<NonNullable<typeof step.payload>['request']> | undefined) => value ? `<h3>${label}</h3><p><code>${escape(value.type)}</code></p>${value.shape ? `<pre>${escape(value.shape)}</pre>` : ''}${value.sample === undefined ? '' : `<pre>${escape(JSON.stringify(value.sample, null, 2))}</pre>`}` : '';
    return `<p class="subtle">Step ${flow.messages.indexOf(step) + 1} of ${flow.messages.length}</p><h2>${escape(step.label)}</h2><p>${status(step.kind)} <span class="pill">source-supported</span>${delta(step.delta)}</p><p>${escape(nodeLabel(step.from))} to ${escape(nodeLabel(step.to))}${step.repeat ? `, ${step.repeat} times per run` : ''}</p>${step.note ? `<p>${escape(step.note)}</p>` : ''}<h3>Cited at</h3>${cites(step.files, step.delta === 'removed')}${side('Request', step.payload?.request)}${side('Response', step.payload?.response)}`;
  }

  function tablePanel({ id }: NonNullable<MapSelection>): string {
    const table = doc!.dataModel?.tables.find(table => table.id === id);
    if (!table) return overviewPanel();
    return `<h2>${escape(table.label)}</h2><p><span class="pill">source-supported</span>${delta(table.delta)}</p>${table.summary ? `<p>${escape(table.summary)}</p>` : ''}<div class="table-wrap"><table><thead><tr><th>Column</th><th>Type</th><th>Key</th></tr></thead><tbody>${table.columns.map(column => `<tr><td>${escape(column.name)}${delta(column.delta)}</td><td>${escape(column.type)}</td><td>${escape(column.key ?? '')}</td></tr>`).join('')}</tbody></table></div><h3>Cited at</h3>${cites(table.files, table.delta === 'removed')}`;
  }

  function relationPanel({ id }: NonNullable<MapSelection>): string {
    const relation = doc!.dataModel?.relations.find(relation => relation.id === id);
    if (!relation) return overviewPanel();
    return `<h2>${escape(relation.from.table)}.${escape(relation.from.column)} to ${escape(relation.to.table)}.${escape(relation.to.column)}</h2><p><span class="pill">${relation.enforced ? 'enforced key' : 'unenforced reference'}</span>${delta(relation.delta)}</p>${relation.label ? `<p>${escape(relation.label)}</p>` : ''}`;
  }

  function overviewPanel(): string {
    const measured = Object.values(map!.basis).filter(value => value === 'measured').length;
    return `<h2>${escape(doc!.title)}</h2>${doc!.summary ? `<p>${escape(doc!.summary)}</p>` : ''}<p class="subtle">Select a card, an arrow or a flow step to see its source and measurements.</p>
      <dl class="map-signals"><div><dt>Nodes</dt><dd>${doc!.nodes.length}</dd></div><div><dt>Connections backed by a measured import</dt><dd>${measured} of ${doc!.edges.length}</dd></div><div><dt>Measured imports the map omits</dt><dd>${map!.unmapped.length}</dd></div><div><dt>Source files outside the map</dt><dd>${map!.unowned.length}</dd></div></dl>`;
  }

  function panel(selection: MapSelection): string {
    switch (selection?.kind) {
      case 'node': return nodePanel(selection);
      case 'edge': return edgePanel(selection);
      case 'step': return stepPanel(selection);
      case 'table': return tablePanel(selection);
      case 'relation': return relationPanel(selection);
      default: return overviewPanel();
    }
  }

  const placement = () => zoom === 1 && !panX && !panY ? '' : `transform:translate(${panX}px,${panY}px) scale(${zoom})`;
  /** Moves the drawing without redrawing it, so a drag or a wheel turn costs one style write. */
  function place(): void { main.querySelector<HTMLElement>('.map-canvas')?.style.setProperty('transform', zoom === 1 && !panX && !panY ? 'none' : `translate(${panX}px,${panY}px) scale(${zoom})`); }
  /** Fitted means the page's own layout, or in full screen the largest scale that shows the whole drawing, centered. */
  function fit(): void {
    zoom = 1; panX = 0; panY = 0;
    const stage = main.querySelector<HTMLElement>('.map-stage'), canvas = main.querySelector<HTMLElement>('.map-canvas');
    if (!full || !stage || !canvas?.offsetWidth || !canvas.offsetHeight) return;
    zoom = Math.min(6, stage.clientWidth / canvas.offsetWidth, stage.clientHeight / canvas.offsetHeight);
    // The stage centers the unscaled drawing, and scaling happens about its corner, so this shift keeps the center still.
    panX = canvas.offsetWidth * (1 - zoom) / 2; panY = canvas.offsetHeight * (1 - zoom) / 2;
  }
  /** Scales about a screen point, so what sits under the pointer stays under it. */
  function zoomAt(factor: number, x: number, y: number): void {
    const box = main.querySelector('.map-canvas')?.getBoundingClientRect();
    if (!box) return;
    const next = Math.min(6, Math.max(0.2, zoom * factor));
    panX += (x - box.left) * (1 - next / zoom); panY += (y - box.top) * (1 - next / zoom); zoom = next;
    place();
  }
  function setFull(on: boolean): void {
    full = on;
    const work = main.querySelector<HTMLElement>('#map-work');
    work?.classList.toggle('map-full', full);
    work?.querySelector('[data-map-view="full"]')?.setAttribute('aria-pressed', String(full));
    // The class alone fills the window; the Fullscreen API also hides the browser's own chrome where it is allowed.
    if (full) work?.requestFullscreen?.().catch(() => undefined); else if (document.fullscreenElement) void document.exitFullscreen();
    fit(); place();
  }
  function draw(): void {
    const work = main.querySelector('#map-work');
    if (!work) return;
    work.classList.toggle('map-full', full);
    const view = viewOf()!, flow = flowOf(), step = flow ? flow.messages.findIndex(isSelectedStep) : -1;
    const image = (theme: 'dark' | 'light') => `<img class="map-${theme}" alt="" src="data:image/svg+xml;charset=utf-8,${encodeURIComponent(view[theme])}">`;
    work.innerHTML = `<div class="tabs" aria-label="Map lenses"><button data-map-lens="architecture" aria-pressed="${lens === 'architecture'}">Architecture</button>${doc!.flows.map(item => `<button data-map-lens="flow:${escape(item.id)}" aria-pressed="${lens === `flow:${item.id}`}">Flow: ${escape(item.title)}</button>`).join('')}${views!.dataModel ? `<button data-map-lens="data-model" aria-pressed="${lens === 'data-model'}">Data model</button>` : ''}</div>
      <div class="map-tools">${lens === 'data-model' ? '' : `<label for="map-overlay">Overlay</label><select id="map-overlay">${(['none', 'coverage', 'complexity', 'churn', 'findings', 'diagnostics', 'agent-lines'] as const).map(value => `<option value="${value}"${value === overlay ? ' selected' : ''}>${value === 'agent-lines' ? 'Agent lines' : value === 'none' ? 'None' : value[0].toUpperCase() + value.slice(1)}</option>`).join('')}</select>`}
        ${flow ? `<button data-map-step="-1"${step <= 0 ? ' disabled' : ''}>Previous step</button><span id="map-step">${step < 0 ? `${flow.messages.length} steps` : `Step ${step + 1} of ${flow.messages.length}`}</span><button data-map-step="1"${step >= flow.messages.length - 1 ? ' disabled' : ''}>Next step</button>` : ''}
        <span class="map-zoom"><button data-map-view="out">Zoom out</button><button data-map-view="in">Zoom in</button><button data-map-view="fit">Fit</button><button data-map-view="full" aria-pressed="${full}">Full screen</button></span></div>
      ${overlay !== 'none' && lens !== 'data-model' ? `<p class="subtle map-legend"><i class="key tier-hot"></i>Highest third <i class="key tier-warm"></i>Middle <i class="key tier-cool"></i>Lowest <i class="key tier-unknown"></i>Unmeasured. Colors rank the nodes on this view against each other${overlay === 'coverage' ? ', least covered highest' : ''}; they set no threshold and establish no defect. Fewer than three distinct values leave the cards uncolored.</p>` : ''}
      ${flow?.summary ? `<p class="scope">${escape(flow.summary)}</p>` : ''}
      <div class="map-layout"><div class="map-stage"><div class="map-canvas" style="max-width:${view.width}px;${placement()}">${image('dark')}${image('light')}<svg class="map-hits" viewBox="0 0 ${view.width} ${view.height}" role="group" aria-label="Selectable map elements">${hits()}</svg></div></div><aside class="map-panel" aria-live="polite">${panel(selected)}</aside></div>`;
  }

  function select(selection: MapSelection): void {
    if (selection?.kind === 'edge' && lens !== 'architecture') lens = 'architecture';
    selected = selection;
    draw();
  }
  main.addEventListener('click', event => {
    const target = (event.target as Element).closest<HTMLElement | SVGElement>('[data-map-lens],[data-map-select],[data-map-step],[data-map-view]');
    if (!target || !map) return;
    const data = target.dataset, flow = flowOf();
    if (data.mapLens) { lens = data.mapLens; selected = null; zoom = 1; panX = 0; panY = 0; draw(); fit(); place(); }
    else if (data.mapSelect) { select(fromKey(data.mapSelect)); if (target.closest('table')) main.querySelector('#map-work')!.scrollIntoView({ block: 'start' }); }
    else if (data.mapStep && flow) select({ kind: 'step', id: flow.messages[Math.max(0, flow.messages.findIndex(isSelectedStep) + Number(data.mapStep))].id });
    else if (data.mapView === 'full') setFull(!full);
    else if (data.mapView === 'fit') { fit(); place(); }
    else if (data.mapView) { const box = main.querySelector('.map-stage')!.getBoundingClientRect(); zoomAt(data.mapView === 'in' ? 1.25 : 0.8, box.left + box.width / 2, box.top + box.height / 2); }
  });
  main.addEventListener('wheel', event => {
    const stage = (event.target as Element).closest<HTMLElement>('.map-stage');
    if (!stage) return;
    event.preventDefault();
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? stage.clientHeight : 1;
    zoomAt(Math.exp(-event.deltaY * unit * 0.002), event.clientX, event.clientY);
  }, { passive: false });
  let drag: { x: number; y: number; panX: number; panY: number; moved: boolean } | null = null, dragged = false;
  main.addEventListener('pointerdown', event => { if (event.button === 0 && (event.target as Element).closest('.map-stage')) drag = { x: event.clientX, y: event.clientY, panX, panY, moved: false }; });
  document.addEventListener('pointermove', event => {
    if (!drag) return;
    if (!event.buttons) { endDrag(); return; }
    const dx = event.clientX - drag.x, dy = event.clientY - drag.y;
    // A few pixels of slack keeps an unsteady click a click.
    if (!drag.moved && Math.hypot(dx, dy) < 4) return;
    drag.moved = true; panX = drag.panX + dx; panY = drag.panY + dy;
    main.querySelector('.map-stage')?.classList.add('dragging');
    place();
  });
  function endDrag() {
    if (!drag) return;
    dragged = drag.moved; drag = null;
    main.querySelector('.map-stage')?.classList.remove('dragging');
    // The click that ends a drag arrives before this timer; one that never comes must not swallow the next real click.
    setTimeout(() => { dragged = false; });
  }
  document.addEventListener('pointerup',endDrag);
  main.addEventListener('click', event => { if (dragged) { dragged = false; event.stopPropagation(); event.preventDefault(); } }, true);
  document.addEventListener('keydown', event => { if (event.key === 'Escape' && full && !document.querySelector('dialog[open]')) setFull(false); });
  document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement && full) setFull(false); });
  // The Fullscreen API resizes the window after the class is already on, so the fit is taken again at the new size.
  window.addEventListener('resize', () => { if (full) { fit(); place(); } });
  main.addEventListener('change', event => { const control = event.target as HTMLSelectElement; if (control.id === 'map-overlay') { overlay = control.value as MapOverlay; draw(); } });
  main.addEventListener('keydown', event => { const target = (event.target as Element).closest<SVGElement>('g[data-map-select]'); if (target && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); select(fromKey(target.dataset.mapSelect!)); (main.querySelector(`g[data-map-select="${CSS.escape(target.dataset.mapSelect!)}"]`) as SVGElement | null)?.focus(); } });

  return {
    /** Draws the map into whichever page holds `#map-work`, opened on one lens and element. */
    focus(view: string, selection: MapSelection): void { page ??= { lens, overlay, selected }; lens = view; overlay = 'none'; selected = selection; fit(); full = false; draw(); },
    render(): void {
    // A tour stop borrows the drawing; the Map page comes back as its reader left it.
    if (page) { ({ lens, overlay, selected } = page); page = undefined; fit(); }
    full = false;
    if (!map || !views) { main.innerHTML = stack(intro('How the system fits together', 'Architecture, request flows and data model, drawn from one cited document.', 'Not authored') + empty('No map was authored for this snapshot. Set <code>map</code> in the audit configuration, write the map JSON, then run <code>collect</code>.')); return; }
    const row = (edge: MapReport['doc']['edges'][number]) => `<tr><td><button class="file-button" data-map-select="${escape(toKey({ kind: 'edge', id: edge.id }))}">${escape(nodeLabel(edge.from))} to ${escape(nodeLabel(edge.to))}</button>${edge.label ? `<br><span class="subtle">${escape(edge.label)}</span>` : ''}</td><td>${escape(edge.kind)}</td><td>${basis(edge.id)}</td>${map.base ? `<td>${escape(edge.delta)}</td>` : ''}<td>${cites(edge.files, edge.delta === 'removed')}</td></tr>`;
    main.innerHTML = stack(intro('How the system fits together', 'Architecture, request flows and data model, drawn from one cited document. Layout by the PR Lens renderer.', map.base ? `Compared with ${escape(map.base.ref)}` : 'Snapshot') + `<div id="map-work"></div>
      <section class="evidence-block"><h2>Connections</h2><p class="subtle">A measured import means a static runtime import joins the two nodes in the arrow's direction; type-only and dynamic imports do not count. Every other connection is source-supported: it rests on the cited lines and the reviewer's reading of them.</p><div class="table-wrap"><table><thead><tr><th>Connection</th><th>Kind</th><th>Evidence</th>${map.base ? '<th>Change</th>' : ''}<th>Cited at</th></tr></thead><tbody>${map.doc.edges.map(row).join('')}</tbody></table></div></section>
      <section class="evidence-block"><h2>Measured imports the map omits</h2>${map.unmapped.length ? `<div class="table-wrap"><table><thead><tr><th>From</th><th>To</th><th class="numeric">Imports</th><th>Example</th></tr></thead><tbody>${map.unmapped.map(item => `<tr><td>${escape(nodeLabel(item.from))}</td><td>${escape(nodeLabel(item.to))}</td><td class="numeric">${item.count}</td><td>${sourceButton(item.example.path, { line: item.example.line })}</td></tr>`).join('')}</tbody></table></div>` : '<p class="subtle">Every measured import between two mapped nodes has a connection.</p>'}</section>
      <section class="evidence-block"><h2>Source files outside the map (${map.unowned.length})</h2>${map.unowned.length ? `<p class="map-files">${map.unowned.map(path => fileLink(path)).join(' ')}</p>` : '<p class="subtle">Every source file belongs to a node.</p>'}</section>
      <section class="evidence-block"><h2>Limits of this map</h2>${map.limitations.map(text => `<p class="scope">${escape(text)}</p>`).join('')}</section>`);
    draw();
    enhanceTables();
  } };
}
