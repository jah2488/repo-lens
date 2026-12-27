declare const RepoLensReads: typeof import('../scripts/reads-core.mts');
type LineOrigins = import('../scripts/model.mts').LineCounts;
type ReadingHelpers = Pick<ConventionHelpers,'escape' | 'configPath' | 'auditScript'> & Pick<UpkeepHelpers,'intro' | 'fileLink'>;

function agentPercent(lines:LineOrigins | null | undefined) {
  const total = lines && RepoLensReads.attributedLines(lines);
  return lines && total ? 100*lines.agent/total : null;
}

type AgentShares = ReturnType<typeof RepoLensReads.agentShares>;
const sharePercent = ({agent,total}:Readonly<{agent:number;total:number}>) => (100*agent/total).toFixed(1)+'%';
const shareSample = (files:number,sources:number) => files < sources ? 'sample of '+files.toLocaleString('en-US')+' of '+sources.toLocaleString('en-US')+' files' : '';
const noCreditNote = 'The rest has no agent credit. Most of that is probably human, but Git cannot confirm it.';

function agentSentence(shares:AgentShares):string {
  if (!shares) return 'The agent share of this code is unmeasured.';
  const {allTime,recent,commits,sources} = shares;
  const part = (share:NonNullable<typeof recent>) => {
    const sample = shareSample(share.files,sources);
    return sharePercent(share)+(sample ? ' ('+sample+')' : '');
  };
  return 'Lines in the code today that credit an agent: '+(allTime ? part(allTime)+' all-time' : 'all-time is unmeasured')+', and '+
    (recent ? part(recent)+' of the lines from the last '+commits+' commits. ' : 'the share for the last '+commits+' commits is unmeasured. ')+noCreditNote;
}

function agentLinesCell(lines:LineOrigins | null | undefined,escape:ReadingHelpers['escape']):string {
  const share = agentPercent(lines);
  const title = lines ? [Number(lines.agent)+' agent',Number(lines.human)+' human',Number(lines.unknown)+' unknown',Number(lines.uncommitted)+' uncommitted'].join(', ') : 'No line attribution';
  return '<td class="numeric" data-sort="'+escape(share ?? '')+'" title="'+escape(title)+'">'+escape(share === null ? 'Unmeasured' : share.toFixed(1)+'%')+'</td>';
}

function provenanceSection(report:AuditReport,escape:(value:unknown) => string):string {
  const data = report.provenance, policy = report.tools.find(t => t.name === 'Git provenance')?.detail;
  const window = data ? 'Window commits since '+escape(report.churnSince.slice(0,10))+': '+escape(data.window.agent)+' agent, '+escape(data.window.human)+' human, '+escape(data.window.unknown)+' unknown. Blame: '+escape(data.blame)+'.' : 'Git provenance is unmeasured.';
  return '<section class="evidence-block"><h2>Provenance</h2><p>'+escape(agentSentence(RepoLensReads.agentShares(report)))+'</p><p>'+window+'</p><p>'+escape(policy ?? 'Pattern configuration unavailable.')+'</p>'+
    (data && !data.humansConfigured ? '<p>No human patterns were configured. Unmarked commits are unknown.</p>' : '')+
    '<p>Agent participation includes co-authors. Trailers can be missing or added by hand. Squash merges attribute to the merger. Blame follows surviving lines and cannot attribute ideas. Percentages use lines attributed to a commit, including unknown origins. Working-tree lines are counted separately.</p></section>';
}

function browserReadsReminder(count:number,{auditScript,configPath,escape}:ReadingHelpers):string {
  if (!count) return '';
  const command = 'node '+shellQuote(auditScript)+' record-reads '+shellQuote(configPath)+' repo-lens-reviews.json --by "NAME"';
  return '<p>'+escape(count)+' read'+(count === 1 ? '' : 's')+' held only in this browser at this audit. <button id="export-reviews">Download reviews</button></p><p>From the download directory, run <code>'+escape(command)+'</code></p>';
}

function understandingPage({report,index,pending,helpers}:Readonly<{report:AuditReport;index:readonly FileInsight[];pending:number;helpers:ReadingHelpers}>):string {
  const {intro,fileLink,escape} = helpers, counts = RepoLensReads.understandingCounts(report);
  const coveragePassed = report.runs.some(r => r.id === report.coverageRun && r.status === 'passed');
  const data = index.filter(f => f.role === 'source').map(f => {
    const read = report.reads?.files[f.path], state = read?.state ?? 'none', lines = report.provenance?.files[f.path]?.lines;
    return {f,read,state,lines,priority:Number(state !== 'none' && state !== 'stale'),share:agentPercent(lines) ?? -1};
  });
  const sorted = data.toSorted((a,b) => a.priority-b.priority || b.share-a.share || (b.f.commits ?? -1)-(a.f.commits ?? -1) || a.f.path.localeCompare(b.f.path));
  const rows = sorted.map(({f,read,state,lines}) => {
    const label = report.reads === undefined ? 'Unmeasured' : {none:'No recorded read',partial:'Partial',stale:'Stale',current:'Current'}[state];
    const detail = state === 'partial' ? ' · '+escape(read?.covered)+' lines covered' : state === 'stale' ? ' · '+escape(read?.latest) : '';
    return '<tr><td>'+fileLink(f.path)+'</td><td>'+escape(label)+detail+'</td>'+agentLinesCell(lines,escape)+'<td class="numeric">'+escape(f.commits ?? 'Unmeasured')+'</td><td class="numeric">'+escape(f.cyclomatic ?? 'Unmeasured')+'</td><td class="numeric">'+escape(coveragePassed && f.coverage !== null ? Number(f.coverage).toFixed(1)+'%' : 'Unmeasured')+'</td></tr>';
  });
  const summary = counts.current+' current, '+counts.partial+' partial, '+counts.stale+' stale, '+counts.none+' with no recorded read.';
  const denominator = counts.agentLines === null ? '' : ' of '+counts.agentLines;
  const lines = counts.agentLinesRead === null ? '' : ' '+counts.agentLinesRead+denominator+' agent lines in files with a current whole-file read.';
  return intro('Understanding','Reading queue for source files.','Human inspection')+
    (report.reads === undefined ? '<p>Repository reads were unmeasured in this audit.</p>' : '<p>'+escape(summary+lines)+'</p>')+(report.reads === null ? '<p>No reads recorded in this repository.</p>' : '')+
    '<div id="browser-reads">'+browserReadsReminder(pending,helpers)+'</div><p>Files with no recorded read or a stale read come first. Within each group, agent line share descends, then commits in the churn window.</p>'+
    '<div class="table-wrap"><table data-label="Understanding"><thead><tr><th>File</th><th>Read state</th><th class="numeric">Agent lines</th><th class="numeric">Commits in window</th><th class="numeric">Peak complexity</th><th class="numeric">Line coverage</th></tr></thead><tbody>'+rows.join('')+'</tbody></table></div>';
}
