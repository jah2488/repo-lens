type AuditReport = import('../scripts/model.mts').Report;
type SourceFile = import('../scripts/model.mts').SourceFile;
type Count = import('../scripts/model.mts').Count;
type Finding = import('../scripts/model.mts').Finding;
type FlogMetric = import('../scripts/model.mts').FlogMetric;
type FileInsight = import('../scripts/insights.mts').FileInsight;
type AgentTask = import('../scripts/tasks.mts').AgentTask;
type TaskTarget = import('../scripts/tasks.mts').TaskTarget;
type TaskMode = import('../scripts/tasks.mts').TaskMode;
type TaskCheck = import('../scripts/tasks.mts').TaskCheck;
declare const RepoLensTasks: typeof import('../scripts/tasks.mts');
declare const RepoLensHistory: typeof import('../scripts/history-core.mts');
declare const RepoLensGate: typeof import('../scripts/gate-core.mts');

function gateSection(report:AuditReport,escape:(value:unknown)=>string) {
  const gate = report.gate ?? {};
  const rows = RepoLensGate.evaluateGate(report,gate).map(r => {
    const setting = gate[r.condition];
    const value = setting === true ? '' : ' <code>'+escape(JSON.stringify(setting))+'</code>';
    return '<li><strong>'+escape(r.condition)+'</strong>'+value+' · '+r.outcome+'. '+escape(r.reason)+
      (r.items.length ? '<ul>'+r.items.map(s => '<li>'+escape(s)+'</li>').join('')+'</ul>' : '')+'</li>';
  });
  return '<section class="evidence-block"><h2>Gate</h2>'+(rows.length ? '<ul>'+rows.join('')+'</ul>' : '<p>No gate conditions are configured.</p>')+'</section>';
}
function commandStatus(report:AuditReport,status:(label:string)=>string) {
  const runs = RepoLensGate.configuredCommands(report);
  if (!runs.length) return status('no commands run');
  const failed = runs.filter(r => r.status === 'failed' || r.status === 'blocked').length;
  const skipped = runs.filter(r => r.status === 'skipped').length;
  const total = ' of '+runs.length+' command'+(runs.length === 1 ? '' : 's');
  const missing = runs.filter(r => r.status === 'missing').length;
  if (failed || skipped || missing) {
    const counts = [failed && failed+total+' failed or blocked',skipped && skipped+total+' skipped',missing && missing+total+' did not run'].filter(Boolean).join(', ');
    return '<a href="#evidence" title="See command results in Evidence">'+status('partial')+'</a> <small>'+counts+'</small>';
  }
  return '<span title="Covers configured commands only. Measurement gaps are listed under Evidence.">'+status('commands passed')+'</span>';
}

declare const RepoLensMeasurements: typeof import('../scripts/measurement-state.mts');
function coverageFailures(report:AuditReport) {
  const architecture = new Set(Object.keys(report.architecture??{}).map(key=>'bflog-'+key));
  return report.runs.filter(run=>!architecture.has(run.id) && ['failed','blocked'].includes(run.status)).length;
}

function testStrength(path:string,value:SourceFile['mutation'] | undefined,sourceButton:DependencyHelpers['sourceButton']) {
  const text = !value ? '<p>Unmeasured for this file. '+fetchReading(path,'mutation','Measure test strength')+'</p>' : '<p>A surviving mutant shows a change the tests did not notice. Review it against the intended behavior. Some mutants are equivalent.</p>'+
    (value.survivors.length ? '<ul>'+value.survivors.map(s => '<li>'+sourceButton(path,{line:s.line,label:s.mutator+' at line '+s.line+(s.replacement === undefined ? '' : ' → '+JSON.stringify(s.replacement)),endLine:s.endLine})+'</li>').join('')+'</ul>' : '<p>No survivors were reported.</p>');
  return '<section id="file-section-7"><h2>Test strength</h2>'+text+'</section>';
}

(() => {
  const report = JSON.parse(document.getElementById('report-data')!.textContent!) as AuditReport;
  // The index ships every source file with an agent-findings count; without a review that count is no reading.
  const fileIndex = RepoLensHealth.withReview(JSON.parse(document.getElementById('file-index')!.textContent!) as FileInsight[], !!report.review);
  const taskOrigin = JSON.parse(document.getElementById('task-origin')!.textContent!) as import('../scripts/tasks.mts').TaskOrigin & { auditScript: string; staticRuns?: string[] };
  const historyData = JSON.parse(document.getElementById('history-data')!.textContent!) as import('../scripts/history-core.mts').HistoryDocument | null;
  const historyLink = JSON.parse(document.getElementById('history-link')!.textContent!) as string | null;
  const main = document.querySelector('main')!;
  const dialog = document.getElementById('source-dialog') as HTMLDialogElement;
  const sourceCode = document.getElementById('source-code')!;
  const taskDialog = document.getElementById('task-dialog') as HTMLDialogElement;
  const escape = (value: unknown): string => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
  const workspace = createReviewWorkspace(report, main, escape);
  const viewKey = 'repo-lens-view:' + report.root + ':' + report.sourceDigest;
  type ViewState = import('../scripts/workspace.mts').ViewState;
  let views: Record<string, ViewState> = {};
  let activeView = '';
  try { views = RepoLensWorkspace.parseViews(JSON.parse(localStorage.getItem(viewKey) ?? '{}')); } catch { /* Navigation state is optional. */ }
  const viewState = () => {
    if (!Object.hasOwn(views, activeView)) views = { ...views, [activeView]: { controls: {}, scroll: 0 } };
    return views[activeView];
  };
  const persistView = () => { try { localStorage.setItem(viewKey, JSON.stringify(views)); } catch { /* Navigation works without persistence. */ } };
  function restoreControls() {
    Object.entries(viewState().controls).forEach(([id, value]) => { const control = document.getElementById(id) as HTMLInputElement | null; if (control && !control.closest('#file-review-form')) control.value = value; });
  }
  for (const name of ['input', 'change']) main.addEventListener(name, event => {
    const control = event.target as HTMLInputElement;
    if (control.id && !control.closest('#file-review-form')) { viewState().controls[control.id] = control.value; persistView(); }
  });
  const status = (value: string) => `<span class="pill ${['passed', 'sound', 'verified', 'measured'].includes(value) ? 'good' : ['failed', 'concern', 'high'].includes(value) ? 'bad' : ['blocked', 'partial', 'hypothesis', 'mixed', 'medium'].includes(value) ? 'warn' : ''}">${escape(value)}</span>`;
  const fileLink = (path: string, label = path) => `<a class="file-link" data-file="${escape(path)}" href="#file/${escape(encodeURIComponent(path))}">${escape(label)}</a>`;
  const sourceButton: SourceButton = (path, { line = 1, shortcut = true, label = `${path}:${line}`, endLine } = {}) => report.files.some(file => file.path === path) ? `<button class="source-button" data-source="${escape(path)}" data-line="${escape(line)}" ${endLine ? `data-end="${escape(endLine)}"` : ''}>${escape(label)}</button>${shortcut ? ` <span class="file-shortcut">${fileLink(path, 'File')}</span>` : ''}` : fileLink(path, label);
  const intro = (title: string, subtitle: string, label: string) => `<header class="head"><div>${crumb()}<h1>${title}</h1><div class="sub">${subtitle}</div></div><span class="pill b-none">${label}</span></header>`;
  const empty = (text: string) => `<div class="empty">${text}</div>`;
  const evidenceBadge = (finding: Finding) => {
    const evidence = RepoLensTasks.evidenceForFinding(finding, report.runs);
    return `<span class="pill evidence-state ${evidence.state}" data-evidence-state="${evidence.state}" title="${escape(evidence.note)}">${RepoLensTasks.evidenceLabels[evidence.state]}</span>`;
  };
  const sourceFiles = report.files.filter(file => file.role === 'source');
  const failed = coverageFailures(report);
  let currentFile: SourceFile | undefined;
  let currentLine = 1;
  let sampleType = report.samples[0]?.type ?? '';
  let metricMode: CheckMode = 'complexity';
  let checkExpanded = false;
  let pairLimit = 100;
  let checkSort: CheckSort | null = null;
  let currentTask: AgentTask | undefined;

  function taskKey(task: AgentTask): string { return `repo-lens-task/v1:${task.binding}`; }
  function updateTaskPreview(): void {
    if (!currentTask) return;
    (document.getElementById('task-markdown') as HTMLTextAreaElement).value = RepoLensTasks.taskMarkdown(currentTask);
    document.getElementById('task-verification-state')!.textContent = RepoLensTasks.verificationStatus(currentTask);
    document.getElementById('task-feedback')!.textContent = currentTask.checks.some(check => check.status !== 'pending' && check.instructionBasis !== currentTask!.instructions) ? 'Task instructions changed. Earlier checklist notes are preserved; update each result after rechecking.' : '';
  }
  function saveTask(): void {
    if (!currentTask) return;
    try {
      localStorage.setItem(taskKey(currentTask), JSON.stringify(currentTask));
      document.getElementById('task-save-state')!.textContent = 'Draft saved locally for this snapshot and task mode.';
    } catch {
      document.getElementById('task-save-state')!.textContent = 'Browser storage unavailable or full. Download Markdown to keep your changes.';
    }
  }
  function openTask(target: TaskTarget, mode: TaskMode = 'investigate'): void {
    const snapshots = historyData?.points.flatMap(point => point.snapshot ? [point.snapshot] : []) ?? [];
    const generated = target.kind === 'comparison'
      ? RepoLensTasks.createHistoryTask({ before: snapshots.find(point => point.id === target.before)!, after: snapshots.find(point => point.id === target.after)! }, target.path, mode)
      : RepoLensTasks.createTask(report, target, { mode, origin: taskOrigin });
    currentTask = generated;
    let storageNote = 'New draft. Edits save locally for this snapshot.';
    try {
      const raw = localStorage.getItem(taskKey(generated));
      const restored = raw && RepoLensTasks.restoreTask(generated, raw);
      if (restored) { currentTask = restored; storageNote = 'Saved draft restored for this snapshot and task mode.'; }
      else if (raw) storageNote = 'Saved draft was incompatible. A fresh task is shown.';
    } catch { storageNote = 'Browser storage unavailable. Download Markdown to keep your changes.'; }
    const task = currentTask;
    const hasGuide = target.kind === 'finding' && [...report.review?.patterns ?? [], ...report.review?.principles ?? []].some(f => f.id === target.id && actionable(f));
    for (const key of ['architecture','harness']) (document.querySelector('#task-mode option[value="'+key+'"]') as HTMLOptionElement).disabled = !hasGuide;
    (document.getElementById('task-mode') as HTMLSelectElement).value = mode;
    (document.querySelector('#task-mode option[value="fix"]') as HTMLOptionElement).disabled = task.assessment.state !== 'reproduced-defect';
    document.getElementById('task-mode-note')!.textContent = task.assessment.state === 'reproduced-defect' ? 'Reproduction evidence is attached. Recheck it on current source.' : 'Fix mode needs a reproduced defect with captured evidence.';
    document.getElementById('task-evidence-state')!.textContent = `${RepoLensTasks.evidenceLabels[task.assessment.state]}: ${task.assessment.note}`;
    document.getElementById('task-fields')!.innerHTML = `<label for="task-title">Task title</label><input id="task-title" value="${escape(task.title)}"><label for="task-instructions">Task instructions</label><textarea id="task-instructions" rows="7">${escape(task.instructions)}</textarea><h3>Verification checklist</h3><p class="subtle">Record commands, tested revision, results and artifact paths. A passed selection needs evidence. These are manual records; they do not mark the finding fixed.</p>${task.checks.map((check, index) => `<fieldset class="task-check"><legend>Check ${index + 1}</legend><p>${escape(check.label)}</p><label class="check-result" for="task-result-${index}">Result <select id="task-result-${index}" aria-label="Check ${index + 1} result">${(['pending', 'passed', 'failed', 'blocked'] as const).map(state => `<option value="${state}" ${state === check.status ? 'selected' : ''}>${state}</option>`).join('')}</select></label><label for="task-evidence-${index}">Evidence</label><textarea id="task-evidence-${index}" aria-label="Check ${index + 1} evidence" rows="2" placeholder="Exact command, revision, result, artifact path…">${escape(check.evidence)}</textarea></fieldset>`).join('')}`;
    document.getElementById('task-save-state')!.textContent = storageNote;
    document.getElementById('task-feedback')!.textContent = '';
    updateTaskPreview();
    if (dialog.open && !reader.open) dialog.close();
    if (!taskDialog.open) taskDialog.showModal();
  }
  document.getElementById('task-fields')!.addEventListener('input', () => {
    if (!currentTask) return;
    const instructions = (document.getElementById('task-instructions') as HTMLTextAreaElement).value;
    currentTask = { ...currentTask, title: (document.getElementById('task-title') as HTMLInputElement).value, instructions,
      checks: currentTask.checks.map((check, index) => {
        const status = (document.getElementById(`task-result-${index}`) as HTMLSelectElement).value as TaskCheck['status'];
        const evidence = (document.getElementById(`task-evidence-${index}`) as HTMLTextAreaElement).value;
        return { ...check, status, evidence, instructionBasis: status !== check.status || evidence !== check.evidence ? instructions : check.instructionBasis };
      }) };
    updateTaskPreview(); saveTask();
  });
  document.getElementById('task-mode')!.addEventListener('change', () => {
    if (currentTask) openTask(currentTask.target, (document.getElementById('task-mode') as HTMLSelectElement).value as TaskMode);
  });
  document.getElementById('close-task')!.addEventListener('click', () => taskDialog.close());
  document.getElementById('copy-task')!.addEventListener('click', async () => {
    if (!currentTask) return;
    const preview = document.getElementById('task-markdown') as HTMLTextAreaElement;
    try { await navigator.clipboard.writeText(preview.value); document.getElementById('task-feedback')!.textContent = 'Markdown copied, including the verification checklist.'; }
    catch { preview.focus(); preview.select(); document.getElementById('task-feedback')!.textContent = 'Clipboard unavailable. The preview is selected for manual copy; Markdown download is also available.'; }
  });
  document.getElementById('download-task')!.addEventListener('click', () => {
    if (!currentTask) return;
    const url = URL.createObjectURL(new Blob([RepoLensTasks.taskMarkdown(currentTask)], { type: 'text/markdown;charset=utf-8' }));
    const link = document.createElement('a');
    const name = currentTask.target.kind === 'finding' ? currentTask.target.id : currentTask.target.path.split('/').at(-1)!;
    link.href = url; link.download = `repo-lens-${currentTask.mode}-${name.replace(/[^a-zA-Z0-9_.-]/g, '-')}.md`;
    document.body.append(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    document.getElementById('task-feedback')!.textContent = 'Markdown download requested, including the verification checklist.';
  });

  function setTheme(theme: string): void {
    document.documentElement.dataset.theme = theme;
    const button = document.getElementById('theme-toggle')!;
    button.textContent = theme === 'dark' ? 'Light mode' : 'Dark mode';
    button.setAttribute('aria-pressed', String(theme === 'dark'));
  }
  setTheme(document.documentElement.dataset.theme ?? 'dark');
  document.getElementById('theme-toggle')!.addEventListener('click', () => {
    const theme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    setTheme(theme);
    try { localStorage.setItem('repo-lens-theme', theme); } catch { /* The current page still switches. */ }
  });

  document.title = `${report.name} | Repo Lens`;
  if (!historyData) {
    const pills = RepoLensHealth.navPills({ act: RepoLensHealth.tally(fileIndex).act, principles: report.review?.principles ?? null, fixes: report.fixes?.fixes ?? null });
    for (const [id, pill] of Object.entries(pills)) document.querySelector(`.side nav a[href="#${id}"]`)?.insertAdjacentHTML('beforeend', `<span class="pill num b-${pill.health}">${pill.count}</span>`);
  }
  document.getElementById('project-name')!.textContent = report.name;
  document.getElementById('revision')!.textContent = report.commit.slice(0, 10);
  document.getElementById('identity')!.textContent = `${report.name} / ${report.branch} / ${report.generatedAt.slice(0, 10)}`;
  document.getElementById('run-state')!.innerHTML = commandStatus(report,status);
  if (historyData || historyLink) {
    const nav = document.querySelector('.side nav')!;
    const link = document.createElement('a'); link.href = historyData ? '#history' : historyLink!; link.innerHTML = '<span>History</span>';
    if (historyData) {
      const latest = historyData.points.flatMap(point => point.snapshot ? [point.snapshot] : []).at(-1);
      nav.querySelectorAll<HTMLAnchorElement>('a').forEach(item => { if (latest) item.href = latest.reportHref + item.hash; else item.hidden = true; });
      document.querySelector('.brand')!.setAttribute('href', '#history');
      document.getElementById('identity')!.textContent = `${historyData.name} / ${historyData.ref} / ${historyData.from} to ${historyData.to}`;
      document.getElementById('run-state')!.innerHTML = status(historyData.pilot ? 'pilot' : 'history');
    }
    if (historyData) nav.prepend(link);
    else nav.querySelector('a[href="#fixes"]')!.after(link);
  }

  const rowContext = (): RowContext => ({ escape, days: RepoLensHealth.changesDays(report), folders: report.activity?.folders, maxComplexity: Math.max(1, ...fileIndex.map(row => row.cyclomatic ?? 0)), reviewed: !!report.review, ruby: !!report.ruby });
  const familyBadges = (row: FileInsight) => row.highFamilies.map(family => `<span class="signal" title="${escape(row.signals.filter(s => s.high && s.family === family).map(s => `${s.label}: ${s.value.toFixed(1)}; rank ${s.rank}/${s.population}`).join('\n'))}">${escape(family)}</span>`).join(' ');
  const rankingNote = 'Top decile among eligible source files, including ties; positive values only. Complexity metrics share one family. Rank by family count, then signal count, then path. Counts are recorded mentions, not a defect estimate.';
  const crumb = (extra = '') => repoCrumb(report, escape, extra);

  function overview(): void { main.innerHTML = `<div class="stack">${overviewPage(report, fileIndex, rowContext())}</div>`; }

  // The Files page reads its state from the saved view controls under fixed keys, so a reload or a visit to a file and back restores it. Only the folded folders live here.
  type FileCriteria = import('../scripts/health-core.mts').FileCriteria;
  let closedFolders: ReadonlySet<string> = RepoLensHealth.foldedFolders(fileIndex);
  const filesControls = () => {
    const saved = viewState().controls;
    return { view: saved['files-view'] === 'table' ? 'table' as const : 'tree' as const, state: saved['file-state'] ?? 'all', queue: saved['file-queue'] === '1', selected: saved['file-selected'] ?? null };
  };
  const patternPaths = new Set((report.review?.patterns ?? []).flatMap(item => item.evidence.map(loc => loc.path)));
  const queueMembers = (): ReadonlySet<string> => {
    const kind = (document.getElementById('review-queue') as HTMLSelectElement).value as import('../scripts/health-core.mts').QueueKind;
    return new Set(fileIndex.filter(row => RepoLensHealth.inQueue({ kind, row, reviewState: workspace.state(row.path), patternPaths })).map(row => row.path));
  };
  // A saved signal that this report no longer offers leaves the select empty, which reads as no filter.
  const fileCriteria = (members: ReadonlySet<string>): FileCriteria => {
    const value = (id: string) => (document.getElementById(id) as HTMLInputElement | HTMLSelectElement).value;
    const { state, queue } = filesControls();
    return { query: value('index-search').trim(), state, scope: value('file-scope') || 'all', family: value('file-signal') || 'all', review: value('review-filter'), queued: queue ? members : null, reviewOf: path => workspace.state(path) };
  };
  // A re-render replaces the control that had focus, so focus goes to its equivalent in the new markup.
  const focusAttributes = ['data-file-state', 'data-file-queue', 'data-files-view', 'data-toggle', 'data-pick', 'data-sort-key', 'data-finding-filter', 'data-check-sort', 'data-metric'];
  function keepFocus(render: () => void): void {
    const active = document.activeElement, attribute = active && focusAttributes.find(name => active.hasAttribute(name));
    const selector = attribute && `[${attribute}="${CSS.escape(active.getAttribute(attribute)!)}"]`;
    render();
    if (selector) main.querySelector<HTMLElement>(selector)?.focus();
  }
  const remember = (patch: Readonly<Record<string, string>>) => { Object.assign(viewState().controls, patch); persistView(); };
  function refreshFiles(): void {
    const { view, state, queue, selected: picked } = filesControls();
    const context = rowContext(), members = queueMembers(), criteria = fileCriteria(members);
    (document.getElementById('review-queue') as HTMLSelectElement).hidden = !queue;
    const shown = RepoLensHealth.filterFiles(fileIndex, criteria);
    // The file page walks this list, so it holds every filtered file, folded folders included.
    viewState().queue = shown.map(row => row.path);
    document.getElementById('file-chips')!.innerHTML = fileChips({ tally: RepoLensHealth.tally(fileIndex), total: fileIndex.length, active: state, queue: { count: members.size, on: queue } });
    document.getElementById('files-count')!.textContent = `Showing ${shown.length} of ${fileIndex.length}${view === 'tree' ? ' files' : ''}`;
    const none = `<div id="files-none" class="empty-row"${shown.length ? ' hidden' : ''}><b>No files match</b><span class="sub">Clear the search or pick another filter.</span> <button id="clear-file-filters">Clear filters</button></div>`;
    if (view === 'table') {
      const sort = viewState().sort ?? defaultFileSort;
      const sorted = RepoLensHealth.sortFiles(shown, fileColumns[sort.column]?.key ?? 'status', sort.descending);
      document.getElementById('files-body')!.innerHTML = `<div class="card" id="all-files"><div class="scrolly">${fileTableGrid({ rows: sorted, sort, context, none })}</div></div>
<p class="sub" style="margin-top:12px">Meter length is the value against the repo's highest. Green is measured and not high, gold is the repo's top tenth, red is on the shortlist. · means unmeasured. ${fileIndex.filter(row => !row.sourceAvailable).length} referenced files have no captured source.</p>`;
      return;
    }
    const selected = shown.find(row => row.path === picked) ?? RepoLensHealth.worstFirst(shown)[0];
    document.getElementById('files-body')!.innerHTML = `<section class="flow"><div class="card" id="files-tree-card" style="flex:3 1 600px;min-width:0"><div class="scrolly">${fileTreeGrid({ rows: shown, view: { visible: new Set(shown.map(row => row.path)), closed: closedFolders, selected: selected?.path ?? null, filtering: RepoLensHealth.isFiltering(criteria) }, context, none })}</div></div>${selected ? treeAside(selected, context, { review: workspace.label(selected.path) }) : ''}</section>`;
  }

  function files(): void {
    const { view } = filesControls();
    const counts = RepoLensHealth.tally(fileIndex);
    const states = (['act', 'watch', 'good', 'none', 'unranked'] as const).map(health => `<i class="f-${health}" style="flex:${counts[health]}"></i>`).join('');
    main.innerHTML = `<div id="files-root" class="stack"><header class="head"><div>${crumb()}<h1>Files</h1></div>${filesSeg(view)}</header>
${view === 'table' ? `<div class="col"><div class="share" style="height:10px" role="img" aria-label="Share of files in each state">${states}</div><div class="sub">${fileIndex.length} files: ${counts.act} act, ${counts.watch} watch, ${counts.good} good, ${counts.none} unmeasured, ${counts.unranked} not ranked.</div></div>` : ''}
<div class="rowx"><div class="field"><label class="sr" for="index-search">Search files</label><input id="index-search" class="input" type="search" placeholder="Search by path, for example core"></div><span id="file-chips" class="rowx"></span><select id="review-queue" class="input" aria-label="Review queue" hidden>${(Object.entries(RepoLensHealth.queueLabels)).map(([id, label]) => `<option value="${id}">${escape(label)}</option>`).join('')}</select>${scopeSelect()}${signalSelect(RepoLensHealth.signalFamilies(fileIndex))}<select id="review-filter" class="input" aria-label="Review filter"><option value="all">All review states</option>${Object.entries(RepoLensWorkspace.reviewLabels).map(([id, label]) => `<option value="${id}">${escape(label)}</option>`).join('')}</select><span id="files-count" class="sub" style="margin-left:auto"></span></div>
<div id="files-body"></div></div>`;
    restoreControls();
    const root = document.getElementById('files-root')!;
    root.addEventListener('input', event => { if ((event.target as Element).id === 'index-search') refreshFiles(); });
    root.addEventListener('change', event => { if (['review-queue', 'review-filter', 'file-scope', 'file-signal'].includes((event.target as Element).id)) refreshFiles(); });
    root.addEventListener('click', event => {
      const target = (event.target as Element).closest<HTMLElement>('[data-file-state],[data-file-queue],[data-files-view],[data-sort-key],[data-toggle],[data-pick],#clear-file-filters');
      if (!target) return;
      const { dataset } = target;
      if (dataset.filesView) { event.preventDefault(); remember({ 'files-view': dataset.filesView }); keepFocus(files); return; }
      if (dataset.toggle !== undefined) {
        // The filtered tree holds every folder open, so a toggle then would only fold folders behind the filter.
        if (!RepoLensHealth.isFiltering(fileCriteria(queueMembers()))) {
          const closed = new Set(closedFolders);
          if (!closed.delete(dataset.toggle)) closed.add(dataset.toggle);
          closedFolders = closed;
        }
      } else if (dataset.sortKey) {
        const column = fileColumns.findIndex(item => item.key === dataset.sortKey), current = viewState().sort ?? defaultFileSort;
        viewState().sort = { column, descending: current.column === column ? !current.descending : column !== fileColumnOf('path') };
        persistView();
      } else if (target.id === 'clear-file-filters') {
        const input = document.getElementById('index-search') as HTMLInputElement;
        input.value = ''; input.dispatchEvent(new Event('input', { bubbles: true }));
        ['review-filter', 'file-scope', 'file-signal'].forEach(id => { (document.getElementById(id) as HTMLSelectElement).value = 'all'; });
        remember({ 'file-state': 'all', 'file-queue': '0', 'review-filter': 'all', 'file-scope': 'all', 'file-signal': 'all' });
      } else {
        remember(dataset.fileState ? { 'file-state': dataset.fileState } : dataset.pick ? { 'file-selected': dataset.pick } : { 'file-queue': filesControls().queue ? '0' : '1' });
      }
      keepFocus(refreshFiles);
    });
    workspace.mountFiles(refreshFiles);
    refreshFiles();
  }

  function actionable(item: Finding) {
    return RepoLensTasks.reviewedGuidance(item, report.runs);
  }
  const reviewedFindings = [...report.review?.patterns ?? [], ...report.review?.principles ?? []];
  const reader = document.getElementById('finding-reader') as HTMLDialogElement;
  document.getElementById('close-reader')!.addEventListener('click', () => reader.close());

  function rationale(path: string, start?: number, end = start) {
    const cited = reviewedFindings.filter(f => f.evidence.some(loc =>
      loc.path === path && (start === undefined || (loc.endLine ?? loc.line) >= start && loc.line <= end!)));
    const peak = start === undefined ? undefined : report.files.find(f => f.path === path)?.functions?.find(fn => fn.line === start && fn.endLine === end);
    const signal = peak ? `<p>${escape(peak.name)} spans lines ${peak.line}–${peak.endLine}. Its complexity of ${peak.complexity} counts paths through the function.</p>` : '';
    const title = start === undefined ? 'File findings' : 'Findings for these lines';
    const rows = cited.map(f => `<li><button class="finding-choice" ${actionable(f) ? 'data-guided' : ''} data-read-finding="${escape(f.id)}" aria-haspopup="dialog">
      <span class="finding-ref">${escape(f.id)}</span><span>${escape(f.title)}</span><span aria-hidden="true">›</span></button></li>`).join('');
    return `<section class="finding-index" aria-label="${title}"><h2>${title}</h2>${signal}${rows ? `<ul>${rows}</ul>` : '<p>No reviewed finding cites this scope.</p>'}</section>`;
  }

  function openFinding(item: Finding) {
    if (reader.open) reader.close();
    // Escape the review before adding inline formatting. A reviewer can quote arbitrary source.
    const prose = (value: string) => escape(value).replace(/\b[0-9a-f]{7,40}\b/gi, '<code>$&</code>');
    const locations = (items: Finding['evidence']) => `<ul class="reader-locations">${items.map(loc => {
      const range = loc.endLine && loc.endLine !== loc.line ? `L${loc.line}–${loc.endLine}` : `L${loc.line}`;
      const label = `<span>${escape(loc.path)}</span> <code>${range}</code>`;
      return report.files.some(file => file.path === loc.path)
        ? `<li><button data-source="${escape(loc.path)}" data-line="${loc.line}" data-end="${loc.endLine ?? loc.line}">${label}</button></li>`
        : `<li>${label}</li>`;
    }).join('')}</ul>`;
    const task = (mode: TaskMode, label: string) => `<button class="btn btn--secondary reader-action" data-task-finding="${escape(item.id)}" data-proposal="${mode}">${label}</button>`;
    const g = actionable(item);
    document.getElementById('reader-id')!.textContent = 'Finding ' + item.id;
    const body = document.getElementById('reader-body')!;
    body.innerHTML = `<header><div class="reader-meta">${status(item.severity)} ${evidenceBadge(item)}</div>
      <h2 id="reader-title" tabindex="-1">${escape(item.title)}</h2><p>${prose(g?.rationale ?? item.consequence)}</p></header>
      <details><summary>Finding evidence</summary><p>${prose(item.observation)}</p>${locations(item.evidence)}
        <p><strong>Counterevidence:</strong> ${prose(item.counterevidence)}</p></details>
      ${g ? `<section><h3>Design change</h3><p>${prose(g.design)}</p>
        <p><strong>Preserve:</strong> ${prose(g.preserve)}</p></section>
        <section><h3>Prevent recurrence</h3><p>${prose(g.harness)}</p>
        <details><summary>Current harness</summary><p>${prose(g.baseline)}</p>${locations(g.evidence)}</details>
        <div class="reader-checks"><p><strong>Reject:</strong> ${prose(g.reject)}</p>
        <p><strong>Accept:</strong> ${prose(g.accept)}</p></div></section>` :
        `<section><h3>Investigation</h3><p>${prose(item.recommendation)}</p></section>`}`;
    document.getElementById('reader-actions')!.innerHTML = g
      ? task('architecture', 'Create code task') + task('harness', 'Create harness task')
      : task('investigate', 'Investigate this finding');
    reader.showModal();
    body.scrollTop = 0;
    document.getElementById('reader-title')!.focus({ preventScroll: true });
  }

  const readingKey = (path:string, signal:string) => JSON.stringify(['repo-lens-live',taskOrigin.reportDirectory,report.root,report.commit,report.sourceDigest,path,signal]);
  function showReading(trigger:HTMLElement,summary:string,evidence:string) {
    if (trigger.nextElementSibling?.hasAttribute('data-live-result')) trigger.nextElementSibling.remove();
    const reading = document.createElement('small');
    reading.textContent = summary; reading.title = evidence; reading.dataset.liveResult=''; trigger.after(reading);
  }
  let liveSession: symbol | undefined;
  async function previewReading(path:string, signal:string, trigger:HTMLElement) {
    const dialog = document.getElementById('live-dialog') as HTMLDialogElement;
    const message = document.getElementById('live-detail')!, run = document.getElementById('live-run') as HTMLButtonElement;
    document.getElementById('live-close')!.onclick = () => dialog.close();
    run.hidden = true; run.onclick = null;
    message.textContent = 'Looking up '+signal+' for '+path+'…';
    const session = Symbol(); liveSession = session;
    dialog.showModal();
    const current = () => liveSession === session && dialog.open;
    const shellQuote = (s:string) => "'"+s.replaceAll("'","'\\''")+"'";
    const port = location.hostname === '127.0.0.1' && location.port ? ' '+location.port : '';
    const launch = 'Local runner command:\nnode '+shellQuote(taskOrigin.auditScript)+' serve '+shellQuote(taskOrigin.reportDirectory+'/config.json')+port;
    const request = async (route:string, params:Record<string,string>) => {
      const response = await fetch('/'+route+'?'+new URLSearchParams(params),{
        method:'POST',headers:{'X-Repo-Lens':report.sourceDigest}
      }).catch(() => { throw Error('Could not reach the local runner.\n\n'+launch); });
      if (!response.headers.get('content-type')?.includes('application/json')) throw Error('Open this audit with its local measurement runner.\n\n'+launch);
      const value = await response.json();
      if (!response.ok) throw Error(String(value));
      return value;
    };
    try {
      if (location.hostname !== '127.0.0.1') throw Error('This copy is offline.\n\n'+launch);
      const plan = await request('plan',{path,signal});
      if (!current()) return;
      message.textContent = [path,plan.scope,'Working directory: '+plan.cwd,plan.argv.map(shellQuote).join(' ')].join('\n\n');
      run.hidden = false;
      run.onclick = async () => {
        run.hidden = true; message.textContent = 'Running measurement for '+path+'…';
        try {
          const result = await request('measure',{token:plan.token});
          const summary = 'Live · '+result.finishedAt+' · '+result.result;
          if (current()) message.textContent = summary+'\n\nEvidence: '+result.evidence;
          try { localStorage.setItem(readingKey(path,signal),JSON.stringify({summary,evidence:result.evidence})); } catch { /* Receipt on disk remains available. */ }
          showReading(trigger,summary,result.evidence);
        } catch (error) { if (current()) message.textContent = String(error); }
      };
    } catch (error) { if (current()) message.textContent = String(error); }
  }

  function fileGaps(file:SourceFile | undefined,row:FileInsight) {
    return [
      ...(!file ? [{ key: 'source', text: 'Source is absent from this snapshot.' }] : []),
      ...(row.role === 'source' && !file?.coverage ? [{ key: 'coverage', text: 'Coverage has no record for this file. Check instrumentation scope and suite prerequisites.' }] : []),
      ...(row.role === 'source' && file?.functions===null ? [{ key: 'metrics', text: 'Function measurements unavailable.' }] : []),
      ...(!file?.churn ? [{ key: 'churn', text: 'Git churn is unavailable.' }] : []),
      { key: 'review', text: 'Complete per-file agent review is unrecorded. Finding citations and sampled tests establish only their stated scope.' },
    ];
  }

  function functionSection(file:SourceFile | undefined,path:string) {
    return `<section id="file-section-1"><h2>Function measurements</h2>${file?.functions?.length ? `<div class="table-wrap"><table data-label="Functions"><thead><tr><th>Function</th><th class="numeric">Line</th><th class="numeric">Cyclomatic</th><th class="numeric">Cognitive</th><th class="numeric">${file.functions.some(fn=>fn.bflog)?'bflog':'Flog TS'}</th><th>Task</th></tr></thead><tbody>${file.functions.map((fn, index) => `<tr><td>${sourceButton(path, { line: fn.line, label: fn.name, endLine: fn.endLine })}</td>${valueCell(fn.line)}${valueCell(fn.complexity)}${valueCell(fn.cognitive ?? null)}<td class="numeric" data-sort="${fn.flog?.score ?? fn.bflog?.score ?? ''}">${fn.flog ? `<button class="flog-explain file-button" data-source="${escape(path)}" data-line="${fn.line}" data-end="${fn.endLine}" data-flog-index="${index}">${fn.flog.score.toFixed(2)}</button>` : fn.bflog?.score.toFixed(1) ?? '·'}</td><td><button data-task-function="${index}" data-task-path="${escape(path)}" aria-label="Create task for ${escape(fn.name)} at ${escape(path)}:${fn.line}">Create task</button></td></tr>`).join('')}</tbody></table></div>` : empty(file?.functions===null?'Function measurements unavailable.':'No function measurements recorded.')}${report.ruby?.flog.filter(item => item.location.path === path).map(item => `<p>${sourceButton(path, { line: item.location.line, label: item.name })} Ruby Flog ${item.score.toFixed(2)}</p>`).join('') ?? ''}</section>`;
  }

  function focusedFile(path: string): void {
    const row = fileIndex.find(row => row.path === path);
    if (!row) { main.innerHTML = empty('This file is not referenced by the captured report.'); return; }
    const file = report.files.find(file => file.path === path);
    const agent = [...report.review?.principles ?? [], ...report.review?.patterns ?? []].filter(item => item.evidence.some(loc => loc.path === path));
    const samples = report.samples.filter(item => item.path === path);
    const top = sourceTop({ row, file, rows: fileIndex, context: rowContext(), helpers: { staticRuns: taskOrigin.staticRuns, staticTools: report.tools, rationale: rationale(path), escape, commit: report.commit.slice(0, 7), reviewLabel: workspace.label(path), agent: report.provenance?.files[path]?.lines ?? null }, format: (line,index) => highlight(line,path,index) });
    const metric = (label: string, value: string) => `<div class="col"><span class="eyebrow">${label}</span>${value}</div>`;
    main.innerHTML = `<div class="stack">${top}<div id="review-anchor"></div>
      <nav class="rowx" aria-label="File sections">${['Coverage', 'Function measurements', 'Duplication', 'Static diagnostics', 'Agent findings', 'Test samples', 'Evidence gaps', 'Test strength'].map((label, i) => `<button class="chip" data-section="file-section-${i}">${label}</button>`).join('')}<span class="rowx">${familyBadges(row)}</span></nav>
      <section id="file-section-0"><h2>Coverage</h2><div class="rowx" style="gap:12px 32px;margin-top:10px">${(['lines', 'branches', 'functions'] as const).map(key => metric(key, coverageCell(file?.coverage?.metrics[key])+(file?.coverage?.metrics[key]?.total ? '' : fetchReading(path,'coverage','Measure '+key)))).join('')}${metric(`Churn since ${escape(report.churnSince.slice(0, 10))}`, `<strong>${row.commits === null ? 'Unmeasured' : `${row.commits} commits`}</strong>`)}</div>${failed ? '<p class="notice">Audit execution is partial. Inspect run evidence for which checks failed. Line hits alone do not establish a passing suite.</p>' : ''}</section>
      ${functionSection(file,path)}
      ${fileArchitecture(report.architecture,path,{escape,sourceButton,intro,fileLink})}
      <section id="file-section-2"><h2>Duplication</h2>${fileCheck('clones', path)}${report.ruby?.flay.filter(item => item.locations.some(loc => loc.path === path)).map(item => `<p>Flay mass ${item.mass}: ${item.locations.map(loc => sourceButton(loc.path, { line: loc.line })).join(' ')}</p>`).join('') ?? ''}</section>
      <section id="file-section-3"><h2>Static diagnostics</h2>${fileCheck('static', path)}</section>
      <section id="file-section-4"><h2>Agent findings</h2>${findingTable(agent)}</section>
      <section id="file-section-5"><h2>Test samples</h2><p class="subtle">${row.tests} inventoried tests in this file; ${samples.length} selected samples. Source samples do not establish execution. Production-to-test mapping is not recorded.</p>${samples.map(item => { const review = report.review?.tests.find(review => review.id === item.id); return `<details class="sample"><summary>${sourceButton(path, { line: item.line, label: item.name, endLine: item.endLine })} ${status(review?.verdict ?? 'not reviewed')}</summary>${review ? `<dl class="review-grid">${Object.entries(review).filter(([key]) => !['id', 'verdict'].includes(key)).map(([key, value]) => `<div><dt>${escape(key)}</dt><dd>${escape(value)}</dd></div>`).join('')}</dl>` : '<p>Agent review unrecorded.</p>'}</details>`; }).join('') || empty('No selected samples in this file.')}</section>
      <section id="file-section-6"><h2>Evidence gaps</h2><p class="notice">Preview the producer and its scope before running it.</p><div class="table-wrap"><table data-fixed><thead><tr><th>Missing evidence</th><th>Next step</th></tr></thead><tbody>${fileGaps(file,row).map(gap => `<tr><td>${escape(gap.text)}</td><td>${gap.key === 'review' || gap.key === 'source' ? 'Requires a fresh audit' : fetchReading(path,gap.key)}</td></tr>`).join('')}</tbody></table></div></section>
      ${testStrength(path,file?.mutation,sourceButton)}
      <details class="ranking-details"><summary>Why this file ranks here</summary><p class="subtle">${rankingNote}</p><div class="table-wrap"><table data-label="Rank evidence"><thead><tr><th>Signal</th><th class="numeric">Value</th><th class="numeric">Rank</th><th class="numeric">Population</th><th>Top decile</th></tr></thead><tbody>${row.signals.map(s => `<tr><td>${escape(s.label)}</td>${valueCell(s.value, 2)}${valueCell(s.rank)}${valueCell(s.population)}<td>${s.high ? 'Yes' : 'No'}</td></tr>`).join('')}</tbody></table></div></details></div>`;
    for (const button of Array.from(main.querySelectorAll<HTMLElement>('[data-fetch][data-signal]'))) {
      try {
        const receipt = JSON.parse(localStorage.getItem(readingKey(path,decodeURIComponent(button.dataset.signal!))) ?? 'null');
        if (receipt && typeof receipt.summary === 'string') showReading(button,receipt.summary,String(receipt.evidence));
      } catch { /* Browser storage can be disabled for local files. */ }
    }
  }

  // The file page lists clones and diagnostics through the same grid as By check, narrowed to this file's own rows.
  const checkHelpers: CheckHelpers = { escape, report, sourceFiles, rows: new Map(fileIndex.map(row => [row.path, row] as const)), sourceButton, status };
  const fileCheck = (mode: 'clones' | 'static', path: string) => checkGrid({ spec: { ...checkSpec({ mode, helpers: checkHelpers, only: path }), note: '' }, sort: null, filter: '', escape, fixed: true });
  const findingLabel = (item: Finding, showFingerprint: boolean) => escape(item.id) + (showFingerprint && item.fingerprint ? ' · ' + escape(item.fingerprint) : '');
  function findingTable(items: readonly Finding[]): string {
    return items.length ? `<div class="table-wrap"><table data-label="Agent findings"><thead><tr><th>Severity</th><th>Finding / details</th><th>Evidence state</th><th>Locations</th><th>Task</th></tr></thead><tbody>${items.map(item => `<tr data-fingerprint="${escape(item.fingerprint)}"><td data-sort="${{ high: 3, medium: 2, low: 1 }[item.severity]}">${status(item.severity)}</td><td><details><summary class="sev-${item.severity}">${findingLabel(item, false)} ${escape(item.title)}</summary>${finding(item, false)}</details></td><td>${evidenceBadge(item)}</td><td>${item.evidence.map(loc => sourceButton(loc.path, { line: loc.line, endLine: loc.endLine })).join('<br>')}</td><td><button data-task-finding="${escape(item.id)}" aria-label="Create task for ${escape(item.id)}">Create task</button></td></tr>`).join('')}</tbody></table></div>` : empty('No findings cite this file in the supplied review. Review completeness is unrecorded.');
  }

  function enhanceTables(): void {
    // A header cell with no scope is ambiguous to assistive technology; every table here heads its columns.
    main.querySelectorAll<HTMLTableCellElement>('thead th:not([scope])').forEach(cell => { cell.scope = 'col'; });
    main.querySelectorAll<HTMLTableElement>('table:not([data-fixed]):not([data-enhanced])').forEach(table => {
      table.dataset.enhanced = 'true';
      const body = table.tBodies[0];
      table.querySelectorAll<HTMLTableCellElement>('thead th').forEach((header, column) => {
        const label = header.textContent!;
        header.innerHTML = `<button class="sort-button">${escape(label)} <span aria-hidden="true">↕</span></button>`;
        header.setAttribute('aria-sort', 'none');
        header.querySelector('button')!.addEventListener('click', () => {
          const descending = header.getAttribute('aria-sort') !== 'descending';
          table.querySelectorAll('th').forEach(th => th.setAttribute('aria-sort', 'none'));
          header.setAttribute('aria-sort', descending ? 'descending' : 'ascending');
          const cellValue = (row: HTMLTableRowElement): number | string | null => {
            const cell = row.cells[column];
            if (cell.dataset.sort !== undefined) return cell.dataset.sort === '' ? null : Number(cell.dataset.sort);
            const text = cell.textContent!.trim();
            return header.classList.contains('numeric') ? (/^-?[\d,.]+%?$/.test(text) ? Number(text.replace(/[,%]/g, '')) : null) : text.toLowerCase();
          };
          body.append(...Array.from(body.rows).toSorted((a, b) => compareNullable(cellValue(a), cellValue(b), descending)));
        });
      });
      if (!table.hasAttribute('data-filtered')) {
        const input = document.createElement('input');
        input.type = 'search'; input.className = 'table-filter'; input.placeholder = 'Filter rows…';
        input.setAttribute('aria-label', `Filter ${table.dataset.label ?? 'results'}`);
        input.addEventListener('input', () => { Array.from(body.rows).forEach(row => { row.hidden = !row.textContent!.toLowerCase().includes(input.value.toLowerCase()); }); });
        table.parentElement!.before(input);
      }
    });
  }

  function meter(value: Count | null): string {
    const percentage = RepoLensHealth.countShare(value);
    return `<div class="meter" role="img" aria-label="${percentage === null ? 'Unmeasured' : `${percentage.toFixed(1)} percent covered`}"><span style="width:${percentage ?? 0}%"></span></div>`;
  }
  function coverageCell(value: Count | null | undefined): string {
    const percentage = RepoLensHealth.countShare(value);
    return percentage === null ? '<span class="muted">Unmeasured</span>' : `<div class="cell-meter">${meter(value!)}<span>${percentage.toFixed(1)}%</span></div>`;
  }
  function coverage(): void {
    main.innerHTML = coveragePage({ report, sourceFiles, failedRuns: failed, crumb: crumb(), escape });
    const rows = new Map(fileIndex.map(row => [row.path, row] as const));
    const control = (id: string) => (document.getElementById(id) as HTMLInputElement).value;
    const draw = () => {
      const { html, count } = coverageFileRows({ files: sourceFiles, rows, context: rowContext(), view: { query: control('file-search').trim().toLowerCase(), filter: coverageFilterOf(control('coverage-filter')), sort: coverageSortOf(control('file-sort')) } });
      document.getElementById('file-rows')!.innerHTML = html || '<div class="pad sub">No file matches.</div>';
      document.getElementById('file-count')!.textContent = `${count} of ${sourceFiles.length} files shown`;
    };
    document.getElementById('file-search')!.addEventListener('input', draw);
    document.getElementById('coverage-filter')!.addEventListener('change', draw);
    document.getElementById('file-sort')!.addEventListener('change', draw);
    draw();
  }

  function samples(): void {
    const types = [...new Set(report.tests.map(test => test.type))].sort();
    const selected = report.samples.filter(test => test.type === sampleType);
    main.innerHTML = intro('Read the tests as code', 'Five examples per discovered type, with file diversity. These samples support inspection; they cannot establish population-wide quality.', 'Agent source review') +
      `<div class="tabs" aria-label="Test types">${types.map(type => `<button data-type="${escape(type)}" aria-pressed="${type === sampleType}">${escape(type)} <small>(${report.samples.filter(t => t.type === type).length})</small></button>`).join('')}</div>
      <p class="subtle">Seed: ${escape(report.sampleSeed)}. SHA-256 ordering by test identity; one per file first. Source review and suite execution are separate. Inventory classifications may be heuristic.</p>
      ${selected.length < 5 ? `<div class="notice">${selected.length} eligible ${escape(sampleType)} tests were inventoried. Five examples are unavailable; no examples were invented.</div>` : ''}
      <div class="sample-list" style="margin-top:20px">${selected.map(item => {
        const review = report.review?.tests.find(review => review.id === item.id);
        return `<article class="sample"><div class="sample-head"><div><h3>${escape(item.name)}</h3><div class="sample-path">${escape(item.path)}:${item.line}–${item.endLine}</div></div>${status(review?.verdict ?? 'not reviewed')}</div>
          <button class="body-button" data-source="${escape(item.path)}" data-line="${item.line}" data-end="${item.endLine}" aria-label="Read test: ${escape(item.name)}">Read test body</button>
          <p class="subtle">${escape(item.classification)}</p>${review ? `<dl class="review-grid">${[['Intent', review.intent], ['Assertions', review.assertions], ['Isolation', review.isolation], ['Failure sensitivity', review.failureSensitivity], ['Recommendation', review.recommendation]].map(([label, value], index) => `<div${index === 4 ? ' class="wide"' : ''}><dt>${label}</dt><dd>${escape(value)}</dd></div>`).join('')}</dl>` : '<p class="notice">This sample awaits the agent’s source review.</p>'}</article>`;
      }).join('') || empty('No eligible tests found. Supply an explicit test inventory for this framework.')}</div>`;
  }

  function hotspots(): void {
    const byCheck = '<div class="pad"><h2 class="h2">By check</h2><div class="sub">Rankings identify inspection candidates. A high metric is evidence of structure, not proof of a defect.</div></div><div class="pad rowx split" id="check-controls" style="padding-top:0"></div><div id="hotspot-content"></div>';
    main.innerHTML = `<div class="stack">${hotspotsPage({ report, rows: fileIndex, context: rowContext(), byCheck })}</div>`;
    drawByCheck();
  }
  function drawByCheck(): void {
    document.getElementById('check-controls')!.innerHTML = `<div class="seg" role="group" aria-label="Check">${Object.entries(checkModes).map(([key, label]) => `<button data-metric="${key}" aria-pressed="${metricMode === key}">${key==='ruby' && report.duplicates ? 'bflog' : label}</button>`).join('')}</div><div class="field"><label class="sr" for="check-filter">Filter rows</label><input id="check-filter" class="input" type="search" placeholder="Filter rows"></div>`;
    drawCheckContent();
  }
  function drawCheckContent(): void {
    const filter = ((document.getElementById('check-filter') as HTMLInputElement | null)?.value ?? '').trim().toLowerCase();
    const spec = checkSpec({ mode: metricMode, helpers: checkHelpers, filter, pairLimit });
    document.getElementById('hotspot-content')!.innerHTML = checkGrid({ spec, sort: checkSort, filter, escape, expanded: checkExpanded });
  }

  function finding(item: Finding, showFingerprint = true): string {
    const assessment = RepoLensTasks.evidenceForFinding(item, report.runs);
    return `<article class="finding"><div class="finding-head"><div><h3>${escape(item.title)}</h3><p class="subtle">${findingLabel(item, showFingerprint)} / ${escape(item.principle)}</p></div><div>${status(item.severity)} ${evidenceBadge(item)}</div></div><p>${escape(item.observation)}</p><p><strong>Possible consequence.</strong> ${escape(item.consequence)}</p><div class="evidence">${item.evidence.map(loc => sourceButton(loc.path, { line: loc.line, endLine: loc.endLine })).join('')}</div><p><strong>Proposed correction.</strong> ${escape(item.recommendation)}</p><details><summary>Counterevidence and verification</summary><p>${escape(item.counterevidence)}</p><p>${escape(item.verification)}</p><p>${escape(assessment.note)}</p>${assessment.state === 'reproduced-defect' ? `<p>Reproduction: ${escape(assessment.reproduction.runId)} / ${escape(assessment.reproduction.artifact)}<br>Expected: ${escape(assessment.reproduction.expected)}<br>Actual: ${escape(assessment.reproduction.actual)}</p>` : ''}</details></article>`;
  }
  function findingDetail(item: Finding): string {
    const assessment = RepoLensTasks.evidenceForFinding(item, report.runs);
    const part = (label: string, text: string) => `<p><strong>${label}</strong> ${escape(text)}</p>`;
    return `<p>${escape(item.observation)}</p>${part('Possible consequence.', item.consequence)}${part('Proposed correction.', item.recommendation)}${part('Counterevidence.', item.counterevidence)}${part('Verification.', item.verification)}${part('Assessment.', assessment.note)}${assessment.state === 'reproduced-defect' ? `<p>Reproduction: ${escape(assessment.reproduction.runId)} / ${escape(assessment.reproduction.artifact)}<br>Expected: ${escape(assessment.reproduction.expected)}<br>Actual: ${escape(assessment.reproduction.actual)}</p>` : ''}`;
  }
  function findings(kind: 'principles' | 'patterns'): void {
    const saved = viewState().controls['findings-filter'];
    // A finding link must land on a page that shows the finding, so it overrides the saved severity chip.
    const linked = new URLSearchParams(location.hash.split('?')[1] ?? '').has('finding');
    const filter = linked ? 'open' : findingFilters.find(item => item === saved) ?? 'open';
    main.innerHTML = findingsPage({ report, kind, filter, helpers: { escape, crumb, badge: evidenceBadge, detail: findingDetail, empty, status,
      locate: loc => `<span>${sourceButton(loc.path, { line: loc.line, endLine: loc.endLine })}</span>` } });
  }
  function evidence(): void {
    main.innerHTML = intro('Evidence and limits', 'Every command, failure, scope decision, and measurement source stays visible.', 'Reproducible snapshot') +
      gateSection(report,escape) + provenanceSection(report,escape) + documentationSection(report,{escape,sourceButton}) +
      `<section class="evidence-block"><h2>Evidence states</h2><dl class="review-grid"><div><dt>Measured</dt><dd>A tool recorded a signal; a defect is unproven.</dd></div><div><dt>Source-supported concern</dt><dd>Source establishes the observation. Its harmful consequence may still be unproven.</dd></div><div><dt>Reproduced defect</dt><dd>A reviewer cites an executed run and captured evidence with expected and actual behavior. Inspect the reproduction before repairing.</dd></div><div><dt>Needs investigation</dt><dd>The proposed mechanism needs tracing or a deterministic probe.</dd></div></dl><p class="subtle">Legacy “verified” observations map to Source-supported concern. Task checklist records never upgrade a finding's evidence state.</p></section>
      <section class="evidence-block"><h2>Source identity</h2><pre>Commit: ${escape(report.commit)}\nSource digest: ${escape(report.sourceDigest)}\nWorking tree: ${escape(report.dirty || 'clean tracked files')}\nCaptured: ${escape(report.generatedAt)}\nDirectory: ${escape(report.root)}</pre><p class="subtle">The source digest includes every file displayed in this report. Generated coverage and review files are separate artifacts.</p><div class="run-links"><a href="report.json">Report JSON</a><a href="snapshot.json">Snapshot receipt</a><a href="config.json">Run configuration</a></div></section>
      <section class="evidence-block"><h2>Known limits</h2>${report.limitations.map(text => `<p class="scope">${escape(text)}</p>`).join('')}</section>
      <section class="evidence-block"><h2>Analyzers</h2>${report.tools.map(tool => `<div class="tool-row"><strong>${escape(tool.name)}</strong>${status(tool.status)}<small> ${escape(tool.version)}</small><p>${escape(tool.detail)}</p></div>`).join('')}</section>
      ${report.runs.map(run => `<section class="evidence-block"><div class="sample-head"><h3>${escape(run.id)}</h3>${status(run.status)}</div><pre>${escape(run.command.map(arg => JSON.stringify(arg)).join(' '))}</pre><p class="subtle">Exit ${run.exitCode ?? 'unavailable'} / ${escape(run.startedAt)} through ${escape(run.finishedAt)}</p><p class="scope">${escape(run.note)}</p><div class="run-links"><a href="${escape(run.log)}">Raw output</a>${run.artifacts.map(artifact => `<a href="${escape(artifact.path)}">${escape(artifact.path.split('/').at(-1))}</a>`).join('')}</div>${run.artifacts.map(artifact => `<pre>SHA-256 ${escape(artifact.sha256)}</pre>`).join('')}</section>`).join('')}`;
  }

  const syntax = JSON.parse(document.getElementById('syntax-data')!.textContent!) as ReturnType<typeof import('../scripts/syntax.mts').syntaxIndex>;
  const syntaxByPath = new Map(report.files.map((file,i) => [file.path, syntax.rows[i]]));
  function highlight(line: string, path: string, index: number): string {
    const runs = syntaxByPath.get(path)?.[index];
    if (!runs) return escape(line);
    let offset = 0, html = '';
    for (let i = 0; i < runs.length; i += 2) {
      const end = offset + runs[i], [dark,light] = syntax.colors[runs[i+1]];
      html += '<span class="syntax" style="--dark:'+escape(dark)+';--light:'+escape(light)+'">'+escape(line.slice(offset,end))+'</span>';
      offset = end;
    }
    return html + escape(line.slice(offset));
  }
  function jumpToUncovered(): void {
    const code = document.getElementById('file-code');
    const rows = code ? Array.from(code.querySelectorAll<HTMLElement>('.ln.miss')) : [];
    if (!code || !rows.length) return;
    // The last row visited is the cursor, so each press moves to the next miss and wraps at the end.
    const line = RepoLensHealth.nextMiss(rows.map(item => Number(item.dataset.line)), Number(code.dataset.miss ?? 0)), next = rows.find(item => Number(item.dataset.line) === line)!;
    code.dataset.miss = next.dataset.line;
    code.querySelectorAll('.selected').forEach(item => item.classList.remove('selected'));
    next.classList.add('selected'); next.tabIndex = -1; next.focus(); next.scrollIntoView({ block: 'center' });
  }
  function selectLine(line: number, endLine?: number): void {
    currentLine = line;
    if (currentFile && dialog.open) {
      document.getElementById('source-rationale')!.innerHTML = rationale(currentFile.path,line,endLine);
      const params = new URLSearchParams(); params.set('source', currentFile.path); params.set('line', String(line));
      if (endLine) params.set('end', String(endLine));
      history.replaceState(null, '', '#' + activeView + '?' + params);
    }
    sourceCode.querySelectorAll('.selected, .selected-range').forEach(element => element.classList.remove('selected','selected-range'));
    const element = sourceCode.querySelector(`[data-line="${line}"]`);
    for (let n = line; n <= Math.min(endLine ?? line, sourceCode.children.length); n++) sourceCode.children[n-1]?.classList.add(n === line ? 'selected' : 'selected-range');
    element?.scrollIntoView({ block: 'center' });
  }
  function openSource({ path, line, endLine, flog }: Readonly<{ path: string; line: number; endLine?: number; flog?: FlogMetric }>): void {
    currentFile = report.files.find(file => file.path === path);
    if (!currentFile) return;
    document.getElementById('source-title')!.textContent = path;
    document.getElementById('focus-source')!.setAttribute('href', `#file/${encodeURIComponent(path)}`);
    document.getElementById('source-meta')!.textContent = `Source SHA-256 ${currentFile.sha256.slice(0, 16)} / ${endLine ? `selected range ${line}–${endLine}` : `line ${line}`} / ${currentFile.coverage ? 'Execution counts from captured artifact' : 'Coverage unmeasured'}`;
    const explanation = document.getElementById('flog-explanation')!;
    explanation.hidden = !flog;
    explanation.innerHTML = flog ? `<h3>${escape(flog.version)} · ${flog.score.toFixed(2)}</h3><p>Assignments ${flog.assignments.toFixed(2)} · Control ${flog.branches.toFixed(2)} · Operations ${flog.calls.toFixed(2)}</p><p class="subtle">Each contribution = weight × (1 + 0.1 × control depth + 0.2 × call depth). Component totals produce the vector magnitude. Display values are rounded; raw evidence retains full precision. Click a line to inspect its source.</p><div class="table-wrap"><table><thead><tr><th>Source</th><th>Contribution</th><th>Component</th><th class="numeric">Weight</th><th class="numeric">Control depth</th><th class="numeric">Call depth</th><th class="numeric">Points</th></tr></thead><tbody>${flog.contributions.map(item => `<tr data-contribution><td><button class="file-button" data-jump="${item.line}">${item.line}:${item.column}</button></td><td>${escape(item.reason)}</td><td>${escape(item.category)}</td><td class="numeric">${item.weight}</td><td class="numeric">${item.controlDepth}</td><td class="numeric">${item.callDepth}</td><td class="numeric">${item.points.toFixed(2)}</td></tr>`).join('')}</tbody></table></div>` : '';
    const lines = currentFile.source.split('\n');
    sourceCode.innerHTML = lineRows({ text: currentFile.source, hits: currentFile.coverage?.lines, interactive: true, format: (line,index) => highlight(line,path,index) });
    (document.getElementById('next-miss') as HTMLButtonElement).disabled = !Object.values(currentFile.coverage?.lines ?? {}).includes(0);
    if (!dialog.open) dialog.showModal();
    selectLine(Math.max(1, Math.min(line, lines.length)), endLine);
    if (flog) document.querySelector('.source-scroll')!.scrollTop = 0;
  }
  document.getElementById('close-source')!.addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => { if (!dialog.open && location.hash.includes('?source=')) history.replaceState(null, '', '#' + activeView); });
  document.getElementById('task-from-source')!.addEventListener('click', () => {
    if (!currentFile) return;
    openTask({ kind: 'file', path: currentFile.path });
  });
  document.getElementById('focus-source')!.addEventListener('click', () => dialog.close());
  document.getElementById('next-miss')!.addEventListener('click', () => {
    const misses = Object.entries(currentFile?.coverage?.lines ?? {}).filter(([, hits]) => hits === 0).map(([line]) => Number(line));
    const next = RepoLensHealth.nextMiss(misses, currentLine);
    if (next !== undefined) selectLine(next);
  });
  document.addEventListener('click', event => {
    const target = (event.target as Element).closest<HTMLElement>('button');
    if (!target) return;
    if (target.hasAttribute('data-choose-finding')) chooseGuidance();
    if (target.dataset.readFinding) {
      const finding = reviewedFindings.find(item => item.id === target.dataset.readFinding);
      if (finding) openFinding(finding);
    }
    if (target.dataset.fetch && target.dataset.signal) void previewReading(decodeURIComponent(target.dataset.fetch), decodeURIComponent(target.dataset.signal),target);
    if (target.dataset.taskFinding) openTask({ kind: 'finding', id: target.dataset.taskFinding }, target.dataset.proposal as TaskMode | undefined);
    if (target.dataset.taskFile) openTask({ kind: 'file', path: target.dataset.taskFile });
    if (target.dataset.taskFunction !== undefined && target.dataset.taskPath) {
      openTask({ kind: 'function', path: target.dataset.taskPath, index: Number(target.dataset.taskFunction) });
    }
    if (target.dataset.section) document.getElementById(target.dataset.section)?.scrollIntoView({ block: 'start' });
    if (target.dataset.source) {
      if (reader.open && dialog.open) reader.close();
      const flog = target.dataset.flogIndex === undefined ? undefined : report.files.find(file => file.path === target.dataset.source)?.functions?.[Number(target.dataset.flogIndex)]?.flog;
      openSource({ path: target.dataset.source, line: Number(target.dataset.line ?? 1), endLine: target.dataset.end ? Number(target.dataset.end) : undefined, flog });
    }
    if (target.dataset.jump) selectLine(Number(target.dataset.jump));
    if (target.dataset.type) { sampleType = target.dataset.type; samples(); enhanceTables(); }
    if (isCheckMode(target.dataset.metric)) { checkExpanded = false; metricMode = target.dataset.metric; checkSort = null; pairLimit = 100; keepFocus(() => { drawByCheck(); enhanceTables(); }); }
    if (target.hasAttribute('data-more-pairs')) { pairLimit += 100; drawCheckContent(); }
    if (target.hasAttribute('data-check-all')) { checkExpanded = true; keepFocus(drawCheckContent); }
    if (target.dataset.checkSort !== undefined) {
      const column = Number(target.dataset.checkSort);
      checkSort = { column, descending: checkSort?.column === column ? !checkSort.descending : column !== 0 };
      keepFocus(drawCheckContent);
    }
    if (target.dataset.findingFilter) {
      remember({ 'findings-filter': target.dataset.findingFilter });
      if (location.hash.includes('?finding=')) history.replaceState(null, '', '#' + activeView);
      keepFocus(() => { renderRoute(activeView); enhanceTables(); });
    }
    if (target.id === 'next-uncovered') jumpToUncovered();
  });
  main.addEventListener('input', event => { if ((event.target as Element).id === 'check-filter') { pairLimit = 100; drawCheckContent(); } });
  function saveView(): void {
    if (activeView) {
      viewState().scroll = window.scrollY;
      if (activeView === 'files') {
        const scroller = main.querySelector('#files-root .scrolly');
        if (scroller) viewState().table = { top: scroller.scrollTop, left: scroller.scrollLeft };
      }
      persistView();
    }
  }
  window.addEventListener('pagehide', saveView);
  const mapView = createMapView({ main, map: report.map, views: JSON.parse(document.getElementById('map-views')!.textContent!) as MapViews | null, helpers: { escape, status, intro, empty, sourceButton, fileLink, enhanceTables } });
  const conventionHelpers = { escape, intro, empty, sourceButton, auditScript: taskOrigin.auditScript, configPath: taskOrigin.reportDirectory + '/config.json' };
  const storyView = createStoryView({ main, report, mapView, helpers: { ...conventionHelpers, highlight, finding } });
  const renderers = new Map<string, () => void>([
    ['dependencies', () => { main.innerHTML = dependenciesPage(report,conventionHelpers); }],
    ['conventions', () => renderConventions(main,report,conventionHelpers)],
    ['understanding', () => {
      const helpers = {...conventionHelpers,fileLink};
      main.innerHTML = understandingPage({report,index:fileIndex,pending:0,helpers});
      workspace.mountReminder(count => browserReadsReminder(count,helpers));
    }],
    ['architecture', () => renderArchitecture(main,report.architecture??{},{escape,sourceButton,intro,fileLink})],
    ['dead-code', () => renderUpkeep(main,report,{escape,intro,fileLink,sourceButton,coverageCell})],
    ['changes', () => renderChanges(main,report,{ escape, intro, empty, sourceButton, fileLink, status })],
    ['overview', overview], ['files', files], ['map', () => mapView.render()], ['tour', () => storyView.tour('')], ['fixes', () => storyView.fixes()],
    ['samples', samples], ['hotspots', hotspots], ['principles', () => findings('principles')], ['patterns', () => findings('patterns')],
    ['evidence', evidence], ['coverage', coverage],
  ]);
  function renderRoute(view: string): void {
    workspace.leave();
    if (view.startsWith('file/')) {
      try {
        const path = decodeURIComponent(view.slice(5));
        focusedFile(path);
        workspace.mountFile(path, views.files?.queue ?? fileIndex.map(row => row.path));
      } catch { main.innerHTML = empty('Invalid file URL.'); }
    } else if (view.startsWith('tour/')) storyView.tour(view.slice(5));
    else (renderers.get(view) ?? coverage)();
  }
  function chooseGuidance(): void {
    main.querySelector<HTMLButtonElement>('.finding-index [data-guided]')?.focus();
  }
  function openRouteTarget(view: string, query: string): void {
    const params = new URLSearchParams(query);
    if (view.startsWith('file/')) {
      if (params.has('recommendations')) chooseGuidance();
      const finding = reviewedFindings.find(item => item.id === params.get('finding') && item.evidence.some(loc => loc.path === decodeURIComponent(view.slice(5))));
      if (finding) openFinding(finding);
    }
    if ((view === 'principles' || view === 'patterns') && params.has('finding')) {
      const detail = main.querySelector<HTMLDetailsElement>(`[data-fingerprint="${CSS.escape(params.get('finding')!)}"] details`);
      if (detail) { detail.open = true; detail.scrollIntoView({ block: 'center' }); }
    }
    if (params.has('source')) openSource({ path: params.get('source')!, line: Number(params.get('line')) || 1, endLine: Number(params.get('end')) || undefined });
  }
  function route(): void {
    if (reader.open) {
      taskDialog.close();
      dialog.close();
      reader.close();
    }
    saveView();
    const [routePath, query = ''] = location.hash.slice(1).split('?');
    const view = routePath || (historyData ? 'history' : 'overview');
    activeView = view;
    document.querySelectorAll('.side nav a').forEach(link => { if (link.getAttribute('href') === `#${view.startsWith('file/') ? 'files' : view.startsWith('tour/') ? 'tour' : view}`) link.setAttribute('aria-current', 'page'); else link.removeAttribute('aria-current'); });
    if (historyData) { renderHistoryView({ main, history: historyData, openTask, helpers: { escape, status, enhanceTables } }); return; }
    renderRoute(view);
    enhanceTables();
    const scroller = main.querySelector('#files-root .scrolly');
    if (scroller && viewState().table) scroller.scrollTo(viewState().table!.left, viewState().table!.top);
    // A tour stop is read from its heading, including on a return visit.
    window.scrollTo(0, view.startsWith('tour/') ? 0 : viewState().scroll);
    openRouteTarget(view,query);
  }
  window.addEventListener('hashchange', route);
  route();
})();
