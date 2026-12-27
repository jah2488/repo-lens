declare const RepoLensCheckKinds: typeof import('../scripts/check-kinds.mts');
type StoryReport = import('../scripts/model.mts').Report;
type StoryFix = import('../scripts/model.mts').FixReport['fixes'][number];
type StoryCheck = import('../scripts/model.mts').FixCheck;
type StoryAnchor = import('../scripts/model.mts').TourAnchor;
type StoryFinding = import('../scripts/model.mts').Finding;

function createStoryView({ main, report, mapView, helpers }: Readonly<{ main: HTMLElement; report: StoryReport; mapView: { focus: (lens: string, selected: MapSelection) => void }; helpers: ConventionHelpers & {
  intro: (title: string, subtitle: string, label: string) => string; empty: (text: string) => string;
  highlight: (line: string, path: string, index: number) => string; finding: (item: StoryFinding) => string;
} }>) {
  const { escape, intro, empty, sourceButton, highlight, finding } = helpers;
  const ledger = report.fixes, findings = [...report.review?.principles ?? [], ...report.review?.patterns ?? []];
  const stops = report.tour?.tour.chapters.flatMap((chapter, index) => chapter.steps.map(step => ({ step, chapter, index }))) ?? [];
  const tones = { open: 'warn', met: 'good', regressed: 'bad', unmeasured: '', withdrawn: '' } as const;
  const stateOf = (fix: StoryFix): keyof typeof tones => fix.withdrawn ? 'withdrawn' : fix.history.at(-1)?.state ?? 'unmeasured';
  const pill = (state: keyof typeof tones, title = '') => `<span class="pill ${Object.hasOwn(tones, state) ? tones[state] : ''}"${title ? ` title="${escape(title)}"` : ''}>${escape(String(state)[0].toUpperCase() + String(state).slice(1))}</span>`;
  const describe = (check: StoryCheck) => escape(RepoLensCheckKinds.kindFor(check).describe(check));
  // A verdict is the agent's reading, so the lines it rests on sit beside it.
  const rests = (fix: StoryFix) => !fix.withdrawn && fix.check.kind === 'review' && fix.check.verdict?.sourceDigest === report.sourceDigest ? `<div class="evidence">${fix.check.verdict.evidence.map(loc => sourceButton(loc.path, { line: loc.line, endLine: loc.endLine })).join(' ')}</div>` : '';
  const now = (fix: StoryFix) => escape(fix.withdrawn ?? fix.history.at(-1)?.value ?? 'Not observed yet.') + rests(fix);
  const answers = (fix: StoryFix) => fix.findings.map(link => {
    const current = findings.find(item => (item.fingerprint ?? item.id) === link);
    return current ? `<button data-task-finding="${escape(current.id)}" title="Create a task for this finding">${escape(current.id)}</button>` : `<span class="subtle">${escape(link)} (${report.review ? 'not reported in this review' : 'review not run'})</span>`;
  }).join(' ');
  const marks = (fix: StoryFix) => `<span class="fix-history">${fix.history.map(item => pill(item.state, `${item.commit.slice(0, 10)} · ${item.observedAt} · ${item.value}${fix.sinceCommit?.includes(item.sourceDigest) ? '. Recorded since the ledger was last committed and taken as written.' : ''}`)).join('')}</span>`;
  const tally = () => (['open', 'met', 'regressed', 'unmeasured', 'withdrawn'] as const).map(state => `${ledger!.fixes.filter(fix => stateOf(fix) === state).length} ${state}`).join(', ');
  const named = (ids: readonly string[]) => `<ul class="story-list">${ids.map(id => `<li>${escape(id)} ${escape(findings.find(item => item.id === id)?.title)}</li>`).join('')}</ul>`;

  function fixCard(fix: StoryFix): string {
    return `<article class="finding fix"><div class="finding-head"><div><h3>${escape(fix.title)}</h3><p class="subtle">${escape(fix.id)}</p></div><div>${pill(stateOf(fix))}</div></div><p>${escape(fix.why)}</p>
      <dl class="map-signals"><div><dt>Acceptance check</dt><dd>${describe(fix.check)}</dd></div>${fix.history.length > 1 ? `<div><dt>First observed</dt><dd>${escape(fix.history[0].value)}</dd></div>` : ''}<div><dt>${fix.withdrawn ? 'Withdrawn' : 'Now'}</dt><dd>${now(fix)}</dd></div></dl>
      ${fix.history.length ? `<p class="subtle">One mark per audited snapshot: ${marks(fix)}</p>` : ''}<p><a href="#fixes">All tracked fixes</a></p></article>`;
  }

  function excerpt(path: string, line: number, last?: number): string {
    const endLine = last ?? line;
    const lines = report.files.find(file => file.path === path)!.source.split('\n'), first = Math.max(1, line - 3);
    return `<div class="tour-code">${lines.slice(first - 1, Math.min(lines.length, endLine + 3)).map((text, index) => `<div class="tour-line${first + index >= line && first + index <= endLine ? ' cited' : ''}"><span class="ln">${first + index}</span><span class="code">${highlight(text, path, first - 1 + index) || ' '}</span></div>`).join('')}</div><div class="evidence">${sourceButton(path, { line, endLine: endLine === line ? undefined : endLine })}</div>`;
  }

  /** Each anchor kind shows the thing the prose points at, live, so a reader never leaves the stop to check it. */
  function exhibit(anchor: StoryAnchor): string {
    if (anchor.kind === 'source') return excerpt(anchor.path, anchor.line, anchor.endLine);
    if (anchor.kind === 'convention') return conventionCard(report.conventions!.rules.find(r => r.id === anchor.id)!,report,helpers);
    if (anchor.kind === 'fix') return fixCard(ledger!.fixes.find(fix => fix.id === anchor.id)!);
    if (anchor.kind === 'map') return '<div id="map-work"></div>';
    return `${finding(findings.find(item => item.id === anchor.id)!)}<p><button data-task-finding="${escape(anchor.id)}" aria-label="Create task for ${escape(anchor.id)}">Create task</button></p>`;
  }
  function focusMap(anchor: Extract<StoryAnchor, { kind: 'map' }>): void {
    if (anchor.table) mapView.focus('data-model', { kind: 'table', id: anchor.table });
    else if (anchor.flow) mapView.focus(`flow:${anchor.flow}`, anchor.step ? { kind: 'step', id: anchor.step } : null);
    else mapView.focus('architecture', anchor.node ? { kind: 'node', id: anchor.node } : anchor.edge ? { kind: 'edge', id: anchor.edge } : null);
  }

  function contents(): void {
    const { tour, omitted } = report.tour!;
    main.innerHTML = stack(intro(escape(tour.title), 'A guided reading of this audit. Every stop stands on a finding, a tracked fix, a convention, a place on the map or cited source.', 'Agent narrative') +
      `<section class="evidence-block"><p class="tour-summary">${escape(tour.briefing.summary)}</p>${report.changes ? changesBriefing(report.changes,escape) : ''}<h2>What matters</h2><ol class="story-list">${tour.briefing.points.map(point => `<li>${escape(point)}</li>`).join('')}</ol>
        <h2>Not measured or not reviewed</h2>${tour.briefing.unmeasured.length ? `<ul class="story-list">${tour.briefing.unmeasured.map(item => `<li>${escape(item)}</li>`).join('')}</ul>` : '<p class="subtle">The author listed nothing. Evidence still records the limits of this run.</p>'}
        ${ledger ? `<h2>Tracked fixes</h2><p>${tally()}. <a href="#fixes">See each check</a></p>` : ''}
        <p><a class="tour-start" href="#tour/${escape(stops[0].step.id)}">Start the tour</a></p></section>
      <section class="evidence-block"><h2>Stops</h2><ol class="tour-chapters">${tour.chapters.map(chapter => `<li><strong>${escape(chapter.title)}</strong>${chapter.summary ? `<p class="subtle">${escape(chapter.summary)}</p>` : ''}<ol>${chapter.steps.map(step => `<li><a href="#tour/${escape(step.id)}">${escape(step.title)}</a></li>`).join('')}</ol></li>`).join('')}</ol></section>
      <section class="evidence-block"><h2>Findings the tour leaves out${omitted ? ` (${omitted.length})` : ''}</h2>${omitted === null ? '<p class="subtle">Not reviewed: this snapshot has no agent review, so the tour cannot be checked against findings.</p>' : omitted.length ? `${named(omitted)}<p class="subtle">These are in <a href="#principles">Principles</a> or <a href="#patterns">Patterns</a>.</p>` : '<p class="subtle">Every finding in this review is reached by a stop.</p>'}</section>`);
  }

  function stop(id: string): void {
    const at = stops.findIndex(item => item.step.id === id);
    if (at < 0) { main.innerHTML = stack(empty('No such stop in this tour. <a href="#tour">Tour contents</a>')); return; }
    const { step, chapter, index } = stops[at], chapters = report.tour!.tour.chapters;
    const turn = (to: number, label: string) => stops[to] ? `<a class="tour-turn" href="#tour/${escape(stops[to].step.id)}" aria-label="${label}">${label}<span class="subtle">${escape(stops[to].step.title)}</span></a>` : '<span></span>';
    main.innerHTML = `<div class="stack"><p class="subtle tour-place"><a href="#tour">${escape(report.tour!.tour.title)}</a> / Chapter ${index + 1} of ${chapters.length}: ${escape(chapter.title)} / Stop ${at + 1} of ${stops.length}</p>
      <div class="tour-stop"><h1>${escape(step.title)}</h1>${step.body.split(/\n\s*\n/).map(text => `<p>${escape(text.trim())}</p>`).join('')}</div>
      <div class="tour-exhibit">${exhibit(step.anchor)}</div><nav class="tour-nav" aria-label="Tour stops">${turn(at - 1, 'Previous')}${turn(at + 1, 'Next')}</nav></div>`;
    if (step.anchor.kind === 'map') focusMap(step.anchor);
  }

  return {
    tour(id: string): void {
      if (!report.tour) main.innerHTML = stack(intro('Tour', 'A guided reading of this audit, written by the reviewing agent.', 'Not authored') + empty('No tour was authored for this snapshot. Set <code>tour</code> in the audit configuration, write the tour JSON, then run <code>collect</code>.'));
      else if (id) stop(id); else contents();
    },
    fixes(): void {
      if (!ledger) { main.innerHTML = stack(intro('Tracked fixes', 'Fixes with a declared check, re-evaluated on every audit.', 'No ledger') + empty('No fix ledger was read for this snapshot. Write <code>fixes.json</code> in the state directory (default <code>.repo-lens/</code>), then run <code>collect</code>.')); return; }
      const row = (fix: StoryFix) => `<tr data-fix="${escape(fix.id)}"><td><details><summary>${escape(fix.id)} ${escape(fix.title)}</summary><p>${escape(fix.why)}</p></details>${fix.findings.length ? `<div class="evidence">Answers ${answers(fix)}</div>` : ''}</td><td data-sort="${Object.keys(tones).indexOf(stateOf(fix))}">${pill(stateOf(fix))}</td><td>${describe(fix.check)}</td><td>${fix.history.length > 1 ? escape(fix.history[0].value) : '<span class="subtle">This audit is the first.</span>'}</td><td>${now(fix)}</td><td>${marks(fix)}</td></tr>`;
      main.innerHTML = stack(intro('Tracked fixes', 'Each fix declares an acceptance check. The collector evaluates it on every audit and records the result in the ledger.', escape(ledger.path)) +
        `<p class="scope">${tally()}. A fix reads Met only when this audit measured its check and the check held. Unmeasured means the tool did not run, did not declare the file, or the agent has not re-reviewed this snapshot. Regressed means the check held on an earlier snapshot and fails now.${ledger.committed === false ? ' The ledger has no committed copy, so its history is taken as written.' : ''}</p>
        ${ledger.fixes.length ? `<div class="table-wrap"><table data-label="Tracked fixes"><thead><tr><th>Fix</th><th>State</th><th>Acceptance check</th><th>First observed</th><th>Now</th><th>Each snapshot</th></tr></thead><tbody>${ledger.fixes.map(row).join('')}</tbody></table></div>` : empty('The ledger holds no fixes yet.')}
        <section class="evidence-block"><h2>Findings with no tracked fix${ledger.untracked ? ` (${ledger.untracked.length})` : ''}</h2>${ledger.untracked === null ? '<p class="subtle">Not reviewed: this snapshot has no agent review, so untracked findings are unknown.</p>' : ledger.untracked.length ? named(ledger.untracked) : '<p class="subtle">Every finding in this review is answered by a live fix.</p>'}</section>`);
    },
  };
}
