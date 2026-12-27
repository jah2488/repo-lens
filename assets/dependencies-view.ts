type DependencyHelpers = Readonly<{intro:(title:string,subtitle:string,label:string)=>string; escape:(value:unknown)=>string;
  sourceButton:SourceButton}>;
function securityScans(report:AuditReport,escape:DependencyHelpers['escape']) {
  const tools = report.tools.filter(t => t.family === 'static' && /osv|gitleaks|semgrep|audit|trivy/i.test(t.name));
  const rows = tools.map(t => {
    const run = report.runs.find(r => r.id === t.name);
    const count = report.staticFindings?.filter(f => f.runId === t.name).length;
    const measured = t.status === 'passed' && t.paths !== undefined;
    const reading = count || (measured && count === 0) ? count+' diagnostics' : 'diagnostic count unmeasured';
    const imported = run && run.status !== t.status ? ', import '+escape(t.status) : '';
    return '<li>'+escape(t.name)+' · '+escape(run?.status ?? t.status)+imported+' · '+escape(reading)+' · <a href="#hotspots">Checks</a></li>';
  });
  return '<section><h2>Security and secret scanning</h2><p>Repo Lens runs no security or secret scanners on its own.</p>'+
    (rows.length ? '<ul>'+rows.join('')+'</ul>' : '<p>See references/dependencies.md for configured scanner recipes.</p>')+'</section>';
}
function dependenciesPage(report:AuditReport,{intro,escape,sourceButton}:DependencyHelpers) {
  const data = report.dependencies,changes = report.changes?.dependencies;
  const limits = report.limitations.filter(l => /dependency|dependencies|Bundler imports|dependency manifest|resolved versions/i.test(l));
  const header = intro('Dependencies','Root declarations and static runtime imports in the audited inventory.','Dependency surface');
  const notes = limits.map(l => '<p>'+escape(l)+'</p>').join('');
  if (!data) return header+(notes || '<p>Dependency measurement is unavailable in this report.</p>')+securityScans(report,escape);
  const rows = data.direct.map(d => {
    const reason = d.ecosystem === 'bundler' ? 'Bundler imports are outside the JS/TS import measurement.' : 'No complete JS/TS import scan.';
    const count = d.imported ? escape(d.imported.source)+' source, '+escape(d.imported.test)+' test' : '<span title="'+escape(reason)+'">unmeasured</span>';
    const added = changes?.added.some(a => a.ecosystem === d.ecosystem && a.name === d.name);
    return '<tr><td>'+escape(d.name)+'</td><td>'+escape(d.ecosystem)+'</td><td>'+escape(d.group)+'</td><td>'+escape(d.declared)+'</td><td>'+
      escape(d.resolved ?? 'unmeasured')+'</td><td>'+count+'</td><td>'+(changes ? added ? 'Yes' : 'No' : 'unmeasured')+'</td></tr>';
  });
  const list = (items:readonly string[],empty:string) => items.length ? '<ul>'+items.map(s => '<li>'+s+'</li>').join('')+'</ul>' : '<p>'+empty+'</p>';
  const candidates = data.direct.filter(d => d.ecosystem === 'npm' && d.group === 'runtime' && d.imported?.source === 0);
  return header+notes+'<div class="table-wrap"><table data-label="Direct dependencies"><thead><tr>'+
    ['Name','Ecosystem','Group','Declared','Resolved','Imported by','Added since last audit'].map(s => '<th>'+s+'</th>').join('')+
    '</tr></thead><tbody>'+rows.join('')+'</tbody></table></div><p>Transitive dependencies: '+escape(data.transitive ?? 'unmeasured')+'</p>'+
    '<section><h2>Declared and not imported</h2><p>Review candidates have zero static source imports. Dynamic import, require, CLI tools used from scripts, types-only packages and peer plugins loaded by name can explain them.</p>'+
    list(candidates.map(d => escape(d.name)),'No measured runtime package was identified as a candidate.')+'</section>'+
    '<section><h2>Imported and not declared</h2>'+list(data.undeclared.map(d => sourceButton(d.example.path,{line:d.example.line,label:d.specifier+' at '+d.example.path+':'+d.example.line})+' · '+escape(d.files)+' file(s)'),'No undeclared static import was observed.')+'</section>'+
    (data.aliases.length ? '<section><h2>Unresolved aliases</h2>'+list(data.aliases.map(escape),'')+'</section>' : '')+securityScans(report,escape);
}
