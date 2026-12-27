type Changes = import('../scripts/model.mts').Changes;
type RecordedFinding = import('../scripts/model.mts').RecordedFinding;

function fileReadings(files: NonNullable<Changes['files']>, key: 'coverage' | 'complexity' | 'mutation') {
  // Older saved reports represented two missing readings as a movement.
  const values = files[key];
  if (!values) return {rows:[],count:null};
  const rows = files.bothUnmeasured === undefined ? values.filter(r => r.then !== null || r.now !== null) : files[key];
  const count = files.bothUnmeasured === undefined ? files[key].length - rows.length : files.bothUnmeasured?.[key];
  return { rows, count: Number.isSafeInteger(count) && count >= 0 ? count : null };
}

function changesBriefing(changes: Changes, escape: (value: unknown) => string): string {
  const tally = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  const { findings, files, map, fixes } = changes;
  const metric = (key: 'coverage' | 'complexity') => {
    if (!files) return [];
    const { rows, count } = fileReadings(files,key);
    const moved = rows.filter(r => r.delta !== null).length;
    const missing = count === null ? null : rows.length - moved + count;
    return [
      ...(moved || (count !== null && Number.isSafeInteger(files.comparable?.[key]) && (files.comparable?.[key] ?? 0) > 0) ? [tally(moved,`file moved in ${key}`,`files moved in ${key}`)] : []),
      ...(missing ? [tally(missing,`file lacks comparable ${key}`,`files lack comparable ${key}`)] : []),
    ];
  };
  const parts = [
    ...(findings ? [tally(findings.fresh.length, 'new finding', 'new findings'), `${findings.resolved.length} resolved`] : []),
    ...metric('coverage'), ...metric('complexity'),
    ...(map ? [tally(Object.values(map).reduce((n,v) => n + v.added.length + v.removed.length, 0), 'map change', 'map changes')] : []),
    ...(fixes ? [tally(fixes.changed.length + fixes.added.length + fixes.removed.length, 'fix changed', 'fixes changed')] : []),
  ];
  return `<p><a href="#changes">${escape(parts.join(', ') || 'See comparison limits')}</a></p>`;
}

function renderChanges(main: HTMLElement, report: StoryReport, helpers: {
  escape: (value: unknown) => string; intro: (title: string, subtitle: string, label: string) => string; empty: (text: string) => string;
  sourceButton: SourceButton; fileLink: (path: string) => string; status: (value: string) => string;
}): void {
  const { escape, intro, empty, fileLink, sourceButton, status } = helpers;
  const c = report.changes;
  if (!c) {
    main.innerHTML = stack(empty(c === null ? 'This is the first recorded audit of this repository. The next audit will be compared with it.' : 'This report has no recorded comparison.'));
    return;
  }
  const unavailable = (key: keyof Changes['missing'], what: string) => {
    const side = c.missing[key];
    return empty(`${side === 'both' ? 'Both audits' : side === 'previous' ? 'The previous audit' : 'The current audit'} had no ${what}, so ${key} cannot be compared.`);
  };
  const list = (label: string, items: readonly string[]) => items.length ? `<h3>${escape(label)}</h3><ul>${items.map(item => `<li>${item}</li>`).join('')}</ul>` : '';
  const section = (title: string, content: string) => `<section class="evidence-block changes-section"><h2>${escape(title)}</h2>${content || empty('No changes recorded.')}</section>`;
  const names = new Map([...report.review?.principles.map(f => [f.fingerprint,'principles'] as const) ?? [], ...report.review?.patterns.map(f => [f.fingerprint,'patterns'] as const) ?? []]);
  const label = (f: RecordedFinding, current = false) => {
    const text = `${escape(f.id)} · ${escape(f.fingerprint.slice(0,11))} · ${escape(f.title)}`;
    return current && names.has(f.fingerprint) ? `<a href="#${escape(names.get(f.fingerprint))}?finding=${escape(encodeURIComponent(f.fingerprint))}">${text}</a>` : text;
  };
  const { findings, files, map, fixes } = c;
  const movement = (rows: readonly import('../scripts/model.mts').Movement[], unit: string) => rows.map(r => {
    const value = (n: number | null, side: string) => n === null ? `unmeasured ${side}` : String(Number(n.toPrecision(6))) + unit;
    const change = r.delta === null ? '' : ` (${r.delta > 0 ? '+' : ''}${Number(r.delta.toPrecision(6))}${unit ? ' pp' : ''})`;
    return `${fileLink(r.path)} · ${escape(value(r.then,'then'))} → ${escape(value(r.now,'now'))}${escape(change)}`;
  });
  const rules = c.conventions;
  const metric = ({ data, key, title, unit }: Readonly<{ data: NonNullable<Changes['files']>; key: 'coverage' | 'complexity' | 'mutation'; title: string; unit: string }>) => {
    const { rows, count } = fileReadings(data,key);
    const summary = count === null ? `The unmeasured file count for ${title.toLowerCase()} is unavailable.` :
      count ? `${title} was unmeasured in both audits for ${count} ${count === 1 ? 'file' : 'files'}.` : '';
    return list(title,movement(rows,unit)) + (summary ? `<p>${escape(summary)}</p>` : '');
  };
  const upkeepSection = () => {
    const upkeep = c.upkeep;
    const reading = (n: number | null, side: string) => Number.isSafeInteger(n) ? `${n} ${side}` : `unmeasured ${side}`;
    const counts = (data: NonNullable<Changes['upkeep']>, key: keyof typeof data.then) => reading(data.then[key],'then')+' → '+reading(data.now[key],'now');
    return upkeep ? `<p><a href="#dead-code">Orphan candidates</a> · ${counts(upkeep,'orphans')}</p><p><a href="#evidence">Unresolved documentation claims</a> · ${counts(upkeep,'unresolvedDocClaims')}</p>` +
      (upkeep.paths ? list('Became candidates',upkeep.paths.added.map(escape)) + list('Stopped being candidates',upkeep.paths.removed.map(escape)) : '<p>Candidate paths were not recorded on both sides.</p>') :
      c.missing.upkeep === undefined ? empty('This report has no upkeep comparison.') : unavailable('upkeep','upkeep snapshot');
  };
  const understandingSection = () => {
    const pair = c.understanding;
    if (!pair) return c.missing.understanding === undefined ? empty('This report has no Understanding comparison.') : unavailable('understanding','Understanding snapshot');
    const labels = {current:'Current whole-file reads',partial:'Partially read files',stale:'Stale reads',none:'Files with no recorded read',agentLines:'Agent lines',agentLinesRead:'Agent lines in currently read files'};
    const value = (n:number | null,side:string) => (Number.isSafeInteger(n) ? n : 'unmeasured')+' '+side;
    return (Object.keys(labels) as (keyof typeof labels)[]).map(k => '<p>'+labels[k]+' · '+value(pair.then[k],'then')+' → '+value(pair.now[k],'now')+'</p>').join('');
  };
  const dependencySection = () => {
    const deps = c.dependencies;
    if (!deps) return c.missing.dependencies === undefined ? empty('This report has no dependency comparison.') : unavailable('dependencies','dependency snapshot');
    const label = (d:{name:string;ecosystem:string}) => escape(d.ecosystem+' · '+d.name);
    return list('Added',deps.added.map(label))+list('Removed',deps.removed.map(label))+
      list('Version changed',deps.changed.map(d => label(d)+' · '+escape(d.then)+' → '+escape(d.now)));
  };
  const transition = (then: string, now: string) => then === now ? '' : ` · ${status(then)} → ${status(now)}`;
  main.innerHTML = stack(intro('Changes', `Compared with commit ${escape(c.previous.commit.slice(0,8))}, audited at ${escape(c.previous.generatedAt)}.`, 'Audit comparison') +
    section('Findings', findings ? list('New', findings.fresh.map(f => label(f,true))) +
      list('Persisting', findings.persisting.map(({ then, now }) => label(now,true) + transition(then.severity,now.severity) + transition(then.state,now.state))) +
      list('Resolved', findings.resolved.map(f => `${label(f)} · ${escape(f.note)} ${f.evidence.map(loc => sourceButton(loc.path, { line: loc.line, label: loc.endLine ? `${loc.path}:${loc.line}–${loc.endLine}` : undefined, endLine: loc.endLine })).join(' ')}`)) +
      list('No longer reported', findings.unreported.map(f => `${label(f)} · ${noResolution}`)) : unavailable('findings','review')) +
    section('Files', files ? metric({ data: files, key: 'coverage', title: 'Line coverage', unit: '%' }) + metric({ data: files, key: 'mutation', title: 'Mutants killed', unit: '%' }) + metric({ data: files, key: 'complexity', title: 'Peak cyclomatic complexity', unit: '' }) +
      list('Added', files.added.map(p => fileLink(p))) + list('Removed', files.removed.map(p => fileLink(p))) +
      list('Entered the shortlist', files.shortlistEntered.map(p => fileLink(p))) + list('Left the shortlist', files.shortlistLeft.map(p => fileLink(p))) : unavailable('files','file snapshot')) +
    section('Map', map ? (['nodes','edges','tables'] as const).map(k => list('Added ' + k,map[k].added.map(escape)) + list('Removed ' + k,map[k].removed.map(escape))).join('') : unavailable('map','map snapshot')) +
    section('Fixes', fixes ? list('State changed',fixes.changed.map(f => escape(f.id) + transition(f.then,f.now))) +
      list('New',fixes.added.map(f => escape(f.id) + ' · ' + status(f.state))) + list('No longer present',fixes.removed.map(f => escape(f.id) + ' · ' + status(f.state))) : unavailable('fixes','fix ledger snapshot')) +
    section('Conventions', rules ? list('Deviants',rules.shared.map(r => `<a href="#conventions">${escape(r.id)}</a> · ${escape(conventionCount(r.then,'then',r.thenUnscanned))} → ${escape(conventionCount(r.now,'now',r.nowUnscanned))}`)) +
      list('Measured now, not measured then',('nowOnly' in rules ? rules.nowOnly : rules.added).map(escape)) +
      list('Measured then, not measured now',('thenOnly' in rules ? rules.thenOnly : rules.removed).map(escape)) :
      c.missing.conventions === undefined ? empty('This report has no convention comparison.') : unavailable('conventions','convention snapshot')) +
    section('Dependencies',dependencySection()) + section('Upkeep',upkeepSection()) + section('Understanding',understandingSection()));
}
