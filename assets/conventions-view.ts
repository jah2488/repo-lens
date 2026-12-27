declare const RepoLensConventions: typeof import('../scripts/conventions-core.mts');
type ConventionRule = import('../scripts/model.mts').Convention;
type ConventionHelpers = Readonly<{
  escape: (value: unknown) => string; configPath: string; auditScript: string;
  sourceButton: SourceButton;
}>;

const scanGap = (n?: number) => n && n > 0 ? ` · ${n} ${n === 1 ? 'file' : 'files'} not scanned` : '';
const conventionCount = (value: number | null, side: string, unscanned?: number) =>
  (value === null || !Number.isSafeInteger(value) || value < 0 ? 'unmeasured' : `${value} deviants`) + scanGap(unscanned) + ' ' + side;

const shellQuote = (path: string) => "'" + path.replaceAll("'","'\\''") + "'";

function conventionCard(rule: ConventionRule, report: StoryReport, {escape,sourceButton,configPath,auditScript}: ConventionHelpers): string {
  const cite = (loc: import('../scripts/model.mts').Location) => sourceButton(loc.path,{line:loc.line,endLine:loc.endLine});
  const result = !rule.retired ? report.conventions?.results.find(r => r.id === rule.id) : undefined;
  const command = `node ${shellQuote(auditScript)} confirm ${shellQuote(configPath)} ${rule.id} --by "NAME"`;
  const confirmation = rule.status === 'confirmed' ? `Confirmed by ${escape(rule.confirmedBy)} on ${escape(rule.confirmedAt)}.`
    : rule.retired ? 'Retired proposal.' : `Proposal awaiting an engineer. <code>${escape(command)}</code>`;
  const trend = report.changes?.conventions?.shared.find(r => r.id === rule.id);
  const counts = result && result.state !== 'unmeasured' ? `<p>${result.state === 'judged' ? "The agent's reading of this snapshot. " : ''}${escape(result.conforming)} conforming · ${escape(result.deviants.length)} deviants${escape(scanGap(result.unscanned.length))}</p>
    ${result.deviants.length > 50 ? `<p>Showing the first 50 of ${escape(result.deviants.length)} deviants.</p>` : ''}
    ${trend ? `<p><a href="#changes">${escape(conventionCount(trend.then,'then',trend.thenUnscanned))} → ${escape(conventionCount(trend.now,'now',trend.nowUnscanned))}</a></p>` : ''}
    <div class="evidence">${result.deviants.slice(0,50).map(cite).join(' ')}</div>` : '';
  return `<article class="finding convention" id="convention-${escape(rule.id)}"><h3>${escape(rule.concern)}</h3>
    <p>${escape(rule.statement)}</p><p class="subtle">${escape(rule.id)} · ${confirmation}</p>
    <p>Canonical example ${cite(rule.example)}</p><p>${escape(RepoLensConventions.detectorFor(rule.detector).describe(rule.detector))}</p>
    ${rule.retired ? `<p>Retired. ${escape(rule.retired)}</p>` : counts}
    ${result?.state === 'unmeasured' ? `<strong>Unmeasured</strong>${escape(scanGap(result.unscanned.length))}` : ''}
    ${result?.note ? `<p>${escape(result.note)}</p>` : ''}
    ${result?.unscanned.length ? `<p>Not scanned</p><ul>${result.unscanned.map(path => `<li>${escape(path)}</li>`).join('')}</ul>` : ''}</article>`;
}
function renderConventions(main: HTMLElement, report: StoryReport, helpers: ConventionHelpers & {
  intro: (title: string, subtitle: string, label: string) => string; empty: (message: string) => string;
}): void {
  const data = report.conventions;
  if (!data) { main.innerHTML = stack(helpers.empty('The agent proposes rules from recurring patterns and an engineer confirms them.')); return; }
  const group = (status: ConventionRule['status'] | 'retired', title: string) => {
    const cards = data.rules.filter(r => (r.retired ? 'retired' : r.status) === status).map(r => conventionCard(r,report,helpers));
    return `<section class="evidence-block"><h2>${helpers.escape(title)}</h2>${cards.join('') || helpers.empty(`No ${status} rules.`)}</section>`;
  };
  main.innerHTML = stack(helpers.intro('Conventions','Canonical examples and deviations in this snapshot.',helpers.escape(data.path)) +
    (data.committed ? '' : '<p>The rules have no committed copy and are taken as written.</p>') + group('confirmed','Confirmed') + group('proposed','Proposed') + group('retired','Retired'));
}
