declare const RepoLensWorkspace: typeof import('../scripts/workspace.mts');

function createReviewWorkspace(report: import('../scripts/model.mts').Report, main: HTMLElement, escape: (value: unknown) => string) {
  type Workspace = import('../scripts/workspace.mts').Workspace;
  type ReviewDraft = import('../scripts/workspace.mts').ReviewDraft;
  const key = `repo-lens-reviews:${report.root}`;
  let workspace: Workspace = { version: 1, root: report.root, records: [] };
  let warning = '';
  let refresh = () => {};
  function load() {
    const records = new Map(workspace.records.map(record => [JSON.stringify(record), record]));
    try {
      for (const storedKey of Object.keys(localStorage).filter(storedKey => storedKey === key || storedKey.startsWith(key + ':batch:'))) {
        try {
          const saved = localStorage.getItem(storedKey);
          if (saved) for (const record of RepoLensWorkspace.parseWorkspace(JSON.parse(saved), report.root).records) records.set(JSON.stringify(record), record);
        } catch { warning = 'Some saved reviews could not be read. Existing storage is preserved; export current records before leaving.'; }
      }
    } catch { warning = 'Some saved reviews could not be read. Existing storage is preserved; export current records before leaving.'; }
    workspace = { ...workspace, records: [...records.values()] };
  }
  load();
  window.addEventListener('storage', event => { if (event.key === key || event.key?.startsWith(key + ':batch:')) { load(); refresh(); } });
  const state = (path: string) => {
    const file = report.files.find(file => file.path === path);
    return file ? RepoLensWorkspace.reviewState(file, workspace.records) : 'unreviewed';
  };
  const label = (path: string) => RepoLensWorkspace.reviewLabels[state(path)];
  const save = (records: Workspace['records']) => {
    // Each write owns a new key, so concurrent tabs never replace another tab's records.
    try { localStorage.setItem(key + ':batch:' + crypto.randomUUID(), JSON.stringify({ ...workspace, records })); }
    catch { warning = 'Reviews are in memory only. Download reviews before leaving this page.'; }
  };
  function download() {
    const url = URL.createObjectURL(new Blob([JSON.stringify(workspace, null, 2)], { type: 'application/json' }));
    const link = document.createElement('a'); link.href = url; link.download = 'repo-lens-reviews.json'; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  // The Files page owns its markup; the workspace only tells it when stored reviews changed in another tab.
  function mountFiles(redraw: () => void) { refresh = redraw; }
  function mountFile(path: string, queue: readonly string[]) {
    const file = report.files.find(file => file.path === path);
    if (!file) return;
    const index = queue.indexOf(path);
    const nearby = [['Previous file', queue[index - 1]], ['Next file', index < 0 ? undefined : queue[index + 1]]];
    const draftKey = `${key}:draft:${path}:${file.sha256}`;
    let draft: ReviewDraft = { start: 1, end: file.source.split('\n').length, rules: '', outcome: 'no-findings', notes: '' };
    try { const saved = localStorage.getItem(draftKey); if (saved) draft = { ...draft, ...JSON.parse(saved) }; } catch { warning = 'Review draft could not be restored.'; }
    const section = document.createElement('section'); section.className = 'review-workspace';
    section.innerHTML = `<nav class="file-actions" aria-label="Review queue"><a href="#files">Back to files</a>${nearby.map(([name, target]) => target ? `<a href="#file/${encodeURIComponent(target)}">${name}</a>` : `<span class="muted">${name}</span>`).join('')}</nav><h2>Review workspace</h2><p id="review-status">${escape(label(path))}</p><p class="subtle">Manual inspection applies to the recorded rules and range. It does not establish passing tests or a confirmed defect.</p><form id="file-review-form"><div class="toolbar"><label>First line <input id="review-start" type="number" min="1" max="${file.source.split('\n').length}" value="${escape(draft.start)}" required></label><label>Last line <input id="review-end" type="number" min="1" max="${file.source.split('\n').length}" value="${escape(draft.end)}" required></label><label>Outcome <select id="review-outcome"><option value="no-findings">No findings in inspected scope</option><option value="findings">Findings noted</option></select></label></div><label for="review-rules">Rules inspected</label><input id="review-rules" value="${escape(draft.rules)}" placeholder="Rules, contracts or behaviors inspected" required><label for="review-notes">Review notes</label><textarea id="review-notes" rows="3" required>${escape(draft.notes)}</textarea><div class="file-actions"><button type="submit">Record review</button><button type="button" id="export-reviews">Download reviews</button><label>Import reviews <input type="file" id="import-reviews" accept="application/json,.json"></label></div><p id="review-feedback" role="status">${escape(warning)}</p></form><div id="review-receipts"></div>`;
    section.id = 'review-workspace';
    main.querySelector('#review-anchor')!.after(section);
    const form = section.querySelector<HTMLFormElement>('form')!;
    const input = (id: string) => section.querySelector<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(`#${id}`)!;
    input('review-outcome').value = draft.outcome;
    const feedback = (text: string) => { section.querySelector('#review-feedback')!.textContent = text; };
    const readDraft = (): ReviewDraft => ({ start: Number(input('review-start').value), end: Number(input('review-end').value), rules: input('review-rules').value, outcome: input('review-outcome').value as ReviewDraft['outcome'], notes: input('review-notes').value });
    function receipts() {
      section.querySelector('#review-status')!.textContent = label(path);
      section.querySelector('#review-receipts')!.innerHTML = workspace.records.filter(record => record.path === path).toReversed().map(record => `<details><summary>${escape(record.recordedAt)} · ${record.start}–${record.end} · ${record.sha256 === file!.sha256 ? 'Current source' : 'Stale source'} · ${record.outcome === 'findings' ? 'Findings noted' : 'No findings in scope'}</summary><p>${escape(record.rules)}</p><p class="review-notes">${escape(record.notes)}</p><small>Commit ${escape(record.commit)} · Source ${escape(record.sha256)} · Report ${escape(record.sourceDigest)}</small></details>`).join('');
    }
    form.addEventListener('input', () => { try { localStorage.setItem(draftKey, JSON.stringify(readDraft())); feedback('Draft saved locally.'); } catch { feedback('Draft is in memory only. Copy notes before leaving.'); } });
    form.addEventListener('submit', event => {
      event.preventDefault();
      try { workspace = RepoLensWorkspace.recordReview(workspace, { report, file, draft: readDraft(), recordedAt: new Date().toISOString() }); save(workspace.records.slice(-1)); receipts(); feedback(warning || 'Review recorded locally. Download to keep a portable copy.'); }
      catch (error) { feedback(error instanceof Error ? error.message : String(error)); }
    });
    section.querySelector('#export-reviews')!.addEventListener('click', download);
    section.querySelector<HTMLInputElement>('#import-reviews')!.addEventListener('change', async event => {
      const file = (event.target as HTMLInputElement).files?.[0]; if (!file) return;
      try {
        const incoming = RepoLensWorkspace.parseWorkspace(JSON.parse(await file.text()), report.root);
        const existing = new Set(workspace.records.map(record => JSON.stringify(record)));
        const added = incoming.records.filter(record => {
          const identity = JSON.stringify(record);
          if (existing.has(identity)) return false;
          existing.add(identity);
          return true;
        });
        workspace = { ...workspace, records: [...workspace.records, ...added] };
        if (added.length) save(added);
        receipts(); feedback(warning || 'Reviews imported. Changed source remains stale.');
      } catch (error) { feedback(error instanceof Error ? error.message : String(error)); }
    });
    refresh = receipts;
    receipts();
  }
  const pending = () => {
    const merged = new Set(report.readReceiptKeys);
    return new Set(workspace.records.map(RepoLensWorkspace.receiptKey).filter(k => !merged.has(k))).size;
  };
  function mountReminder(draw:(count:number) => string) {
    const reminder = main.querySelector<HTMLElement>('#browser-reads')!;
    refresh = () => { reminder.innerHTML = draw(pending()); };
    reminder.addEventListener('click',event => { if ((event.target as HTMLElement).id === 'export-reviews') download(); });
    refresh();
  }
  return { state, label, mountFiles, mountFile, mountReminder, leave:() => { refresh = () => {}; } };
}
