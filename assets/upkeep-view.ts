type UpkeepHelpers = Readonly<{
  escape: (text: unknown) => string; intro: (title: string, subtitle: string, label: string) => string;
  fileLink: (path: string) => string; sourceButton: SourceButton;
  coverageCell: (value: Count | null | undefined) => string;
}>;

function orphanSection(report: AuditReport, helpers: UpkeepHelpers): string {
  const {orphans} = report, {escape,fileLink,coverageCell} = helpers;
  if (!orphans) return report.orphans === null ? '<p>No source files could be scanned for static runtime imports.</p>' : '<p>This report has no static import measurement.</p>';
  const files = new Map(report.files.map(file => [file.path,file]));
  const coveragePassed = report.runs.some(run => run.id === report.coverageRun && run.status === 'passed');
  const rows = orphans.candidates.toSorted((a,b) => a.path.localeCompare(b.path)).map(({path,reason}) => {
    const file = files.get(path);
    return `<tr><td>${fileLink(path)}</td><td>${escape(reason)}</td><td>${escape(file?.churn?.commits ?? 'Unmeasured')}</td><td>${coverageCell(coveragePassed ? file?.coverage?.metrics.lines : null)}</td></tr>`;
  });
  const table = rows.length ? `<div class="table-wrap"><table><thead><tr><th>File</th><th>Reason</th><th>Commits in window</th><th>Line coverage</th></tr></thead><tbody>${rows.join('')}</tbody></table></div>` : '<p>No candidates among scanned source files.</p>';
  const gaps = orphans.unscanned.length ? '<h3>Unscanned source files</h3><ul>'+orphans.unscanned.map(p => '<li>'+fileLink(p)+'</li>').join('')+'</ul>' : '';
  return `<p>${escape(orphans.entries)} entry point${orphans.entries === 1 ? '' : 's'} excluded.${orphans.literalEntries?.length ? ' '+escape(orphans.literalEntries.length)+' named by whole path literals in other inventory files.' : ''}</p>${table}${gaps}`;
}

function unusedExports(report: AuditReport, {escape,sourceButton}: UpkeepHelpers): string {
  const tools = report.tools.filter(t => t.format === 'unused-exports' || (!t.format && t.family === 'static' && /^\d+ diagnostics imported from unused-exports\./.test(t.detail)));
  const runIds = new Set(tools.map(t => t.name));
  if (!tools.length && report.tools.some(t => t.family === 'static' && !t.format && !t.detail.includes('imported from sarif.'))) return '<p>This report did not identify its static analysis format.</p>';
  if (!tools.length) return '<p>No unused-export analysis was configured for this run.</p>';
  const order = ['Nothing uses it','Only tests use it','Check by hand'];
  const lists = new Map(order.map(label => [label,[] as string[]]));
  let total = 0;
  const custom = tools.some(t=>t.name!=='bflog-unused');
  for (const finding of report.staticFindings ?? []) {
    if (finding.format !== 'unused-exports' && !(finding.format === undefined && finding.tool === 'Repository dead-code check' && runIds.has(finding.runId ?? ''))) continue;
    const rows = lists.get(finding.rule) ?? [];
    lists.set(finding.rule,rows);
    for (const loc of finding.locations) {
      total++;
      const tool = finding.tool==='bflog'?'':escape(finding.tool)+' · '+escape(finding.runId);
      rows.push(`<tr><td>${sourceButton(loc.path,{line:loc.line,label:finding.message.replace(finding.rule+': ','')})}</td><td>${escape(loc.path)}</td><td>${loc.line}</td>${custom?'<td>'+tool+'</td>':''}</tr>`);
    }
  }
  const dropped = tools.reduce((n,t)=>n+(t.dropped ?? 0),0);
  const gaps = tools.filter(t=>t.status!=='passed').map(t=>`<p>${escape(t.name)} · ${escape(t.status)}. ${t.name==='bflog-unused'?escape(t.detail):'This run cannot establish absence.'}</p>`).join('');
  const summary = total || tools.some(t=>t.status==='passed') ? `<p>${total} ${total===1?'place':'places'} in audited files. ${dropped} more in files the audit leaves out.</p>` : '';
  return gaps + summary + [...lists].map(([label,rows])=>{
    if (!rows.length && !tools.some(t=>t.name==='bflog-unused' && t.status==='passed')) return '';
    const table = rows.length ? `<div class="table-wrap"><table data-label="${escape(label)}"><thead><tr><th>Name</th><th>File</th><th class="numeric">Line</th>${custom?'<th>Tool</th>':''}</tr></thead><tbody>${rows.join('')}</tbody></table></div>` : '';
    return `<h3>${escape(label)} (${rows.length})</h3>${table}`;
  }).join('');
}

function renderUpkeep(main: HTMLElement, report: AuditReport, helpers: UpkeepHelpers): void {
  main.innerHTML = stack(helpers.intro('Dead code','Review candidate files and diagnostics from the configured project tool.','Static analysis') +
    `<section class="evidence-block"><h2>Files nothing imports</h2>${orphanSection(report,helpers)}</section>
    <section class="evidence-block"><h2>Unused code</h2>${unusedExports(report,helpers)}</section>
    <p class="scope">The skeleton skips dynamic import(), JavaScript require() and path aliases. Importing through a re-export barrel counts as an import of the barrel only. Frameworks and build tools can load files directly. References from HTML or configuration can also supply entry points.</p>`);
}

function documentationSection(report: AuditReport, {escape,sourceButton}: Pick<UpkeepHelpers,'escape' | 'sourceButton'>): string {
  const {docs} = report;
  const failed = docs?.claims.filter(c => !c.resolves) ?? [];
  const inventory = new Set(report.files.map(f => f.path));
  const rows = failed.map(c => `<tr><td>${escape(c.doc)}</td><td>${inventory.has(c.doc) ? sourceButton(c.doc,{line:c.line,label:String(c.line)}) : escape(c.line)}</td><td>${escape(c.kind)}</td><td><code>${escape(c.text)}</code></td></tr>`);
  const reason = report.limitations.find(s => s.startsWith('Documentation claims unmeasured:'));
  const summary = docs && !docs.claims.length ? 'No claims were checked. Unresolved claims are unmeasured.' : docs ? `${docs.claims.length} checked, ${docs.claims.length - failed.length} resolving, ${failed.length} not resolving.` : reason ?? (docs === null ? 'No documentation files matched.' : 'Documentation claims were unmeasured.');
  return `<section class="evidence-block"><h2>Documentation claims</h2><p>${escape(summary)}</p>${rows.length ? '<div class="table-wrap"><table><thead><tr><th>Doc</th><th class="numeric">Line</th><th>Kind</th><th>Text</th></tr></thead><tbody>'+rows.join('')+'</tbody></table></div>' : ''}
    <p class="subtle">Checks cover single-backticked paths and literal npm run, pnpm, yarn and make commands in code. Prose claims are outside this check.</p>
    <p class="subtle">${docs?.excluded === undefined ? 'Excluded path count unavailable.' : escape(docs.excluded)+' path tokens excluded.'} Exclusions cover whitespace, absolute paths, URLs, leading @, colons before the first slash, globs (*, {, ?), placeholders (&lt;, &gt;, $), localhost and IPv4 addresses. Extensionless tokens containing [ or " are excluded. Untracked bare .json, .html, .css, .js, .log and .lock names, untracked word/word tokens and docsIgnore matches are excluded.</p></section>`;
}
