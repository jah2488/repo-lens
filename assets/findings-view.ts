type FindingFilter = 'open' | 'high' | 'medium' | 'low' | 'resolved' | 'unreported';
type FindingsHelpers = Readonly<{
  escape: Escape; crumb: (extra?: string) => string;
  badge: (item: Finding) => string; detail: (item: Finding) => string; locate: (location: Finding['evidence'][number]) => string;
  empty: (text: string) => string; status: (value: string) => string;
}>;

const findingFilters: readonly FindingFilter[] = ['open', 'high', 'medium', 'low', 'resolved', 'unreported'];

function severityTiles(findings: readonly Readonly<{ severity: 'high' | 'medium' | 'low' }>[], split: Readonly<{ resolved: number; unreported: number }> | null) {
  const tile = ({ label, n, state: [tone, word], subs }: Readonly<{ label: string; n: number | null; state: readonly [Health, string]; subs: readonly string[] }>) =>
    `<div class="tile" style="gap:6px"><div class="tile-top"><span class="eyebrow">${label}</span><span class="pill b-${tone}">${word}</span></div><span class="kpi${n ? '' : ' muted'}">${n === null ? '·' : n}</span>${subs.map(sub => `<div class="sub">${sub}</div>`).join('')}</div>`;
  const none = ['none', '○ None'] as const, { high, medium, low } = RepoLensHealth.countBySeverity(findings);
  return `<section class="tiles" aria-label="Findings by severity">${tile({ label: 'High', n: high, state: high ? ['act', '◆ High'] : none, subs: ['Would block a release'] })}${tile({ label: 'Medium', n: medium, state: medium ? ['watch', '▲ Watch'] : none, subs: ['Plan a fix'] })}${tile({ label: 'Low', n: low, state: low ? ['none', '○ Low'] : none, subs: ['Fix in passing'] })}${split === null ? tile({ label: 'Resolved', n: null, state: ['none', '○ Unmeasured'], subs: ['Declared fixed since an earlier audit'] }) : tile({ label: 'Resolved', n: split.resolved, state: split.resolved ? ['good', '● Good'] : none, subs: ['Declared fixed since an earlier audit', `${split.unreported} no longer reported`] })}</section>`;
}

function findingBlock(item: Finding, helpers: FindingsHelpers) {
  const { escape } = helpers, sources = item.evidence[0];
  return `<div class="pad fblock" data-fingerprint="${escape(item.fingerprint)}">
<div class="fmain"><div class="rowx" style="gap:8px">${severityPill[item.severity]}<span class="num muted">${escape(item.id)} · ${escape(item.fingerprint)}</span>${helpers.badge(item)}</div><div class="sev-${item.severity}" style="font-size:16px">${escape(item.title)}</div><div class="sub">Principle: ${escape(item.principle)}</div></div>
<div class="fside"><span class="eyebrow">Evidence</span>${item.evidence.map(helpers.locate).join('')}<div class="rowx"><button class="btn btn--xs btn--secondary" data-task-finding="${escape(item.id)}" aria-label="Create task for ${escape(item.id)}">Create task</button>${sources ? `<a href="#file/${escape(encodeURIComponent(sources.path))}" style="font-size:13px">Open source</a>` : ''}</div></div>
<details class="fdetail"><summary>Observation, consequence and correction</summary>${helpers.detail(item)}</details></div>`;
}

// Two groups, because a finding that left the audit is Resolved only when a resolution says so. A chip for one group shows only that group.
function clearedCard(split: ReturnType<typeof RepoLensHealth.splitCleared> | null, escape: Escape, only: 'both' | 'resolved' | 'unreported' = 'both') {
  const head = '<div class="pad"><h2 class="h2">Resolved and no longer reported</h2><div class="sub">Recorded in an earlier audit, absent from the latest</div></div>';
  if (split === null) return `<div class="card" id="cleared">${head}<div class="pad sub divide">This report carries no earlier audits, so nothing can be marked resolved.</div></div>`;
  const row = (pill: string, item: RecordedFinding, last: string) => `<div class="grow" style="grid-template-columns:168px 190px minmax(0,1fr) minmax(0,1fr)"><span>${pill}</span><span class="num muted" style="white-space:nowrap">${escape(item.id)} · ${escape(item.fingerprint)}</span><span class="sev-low">${escape(item.title)}</span><span class="fdir" title="${escape(last)}" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${escape(last)}</span></div>`;
  const group = ({ label, sub, rows, none }: Readonly<{ label: string; sub: string; rows: string; none: string }>) => `<div class="pad divide"><h3 class="h2">${label}</h3><div class="sub">${sub}</div></div>${rows || `<div class="pad sub">${none}</div>`}`;
  const resolved = group({ label: 'Resolved', sub: 'A resolution was declared for these', rows: split.resolved.map(item => row('<span class="pill b-good">● Resolved</span>', item, item.note)).join(''), none: 'No finding has been resolved.' });
  const unreported = group({ label: 'No longer reported', sub: noResolution, rows: split.unreported.map(item => row('<span class="pill b-unranked">○ No longer reported</span>', item, item.principle ?? '')).join(''), none: 'No finding is absent without a resolution.' });
  return `<div class="card" id="cleared">${head}${only === 'unreported' ? '' : resolved}${only === 'resolved' ? '' : unreported}</div>`;
}

function findingsPage({ report, kind, filter, helpers }: Readonly<{ report: AuditReport; kind: 'principles' | 'patterns'; filter: FindingFilter; helpers: FindingsHelpers }>): string {
  const { escape } = helpers, review = report.review, split = report.trend ? RepoLensHealth.splitCleared(report.trend.cleared, report) : null;
  const seg = `<div class="seg" role="group" aria-label="Finding kind"><a href="#principles"${kind === 'principles' ? ' aria-current="page"' : ''}>Principles</a><a href="#patterns"${kind === 'patterns' ? ' aria-current="page"' : ''}>Patterns</a></div>`;
  const head = (title: string, extra = '') => `<header class="head"><div>${helpers.crumb(extra)}<h1>${title}</h1></div>${seg}</header>`;
  if (!review) return `<div class="stack">${head('Findings are not reviewed yet')}${helpers.empty('The agent has not supplied a review for this source snapshot. Run the principles and recurring-pattern passes, then attach the review.')}</div>`;
  const items = review[kind].toSorted((a, b) => RepoLensHealth.severityRank[b.severity] - RepoLensHealth.severityRank[a.severity] || (a.evidence[0]?.path ?? '').localeCompare(b.evidence[0]?.path ?? ''));
  const open = RepoLensHealth.countBySeverity(items);
  const chip = (id: FindingFilter, label: string, n: number | null) => `<button class="chip" data-finding-filter="${id}" aria-pressed="${filter === id}">${label} <span class="num">${n ?? '·'}</span></button>`;
  const shown = filter === 'open' ? items : items.filter(item => item.severity === filter);
  const list = filter === 'resolved' || filter === 'unreported' ? '' : `<div class="card" id="findings-list">${shown.map(item => findingBlock(item, helpers)).join('') || `<div class="pad sub">${filter === 'open' ? 'No findings are open.' : `No ${filter} findings are open.`}</div>`}</div>`;
  const checklist = kind === 'principles' ? `<details class="checklist"><summary>Review coverage by principle (${review.checklist.length})</summary>${review.checklist.map(row => `<div class="check-row"><strong>${escape(row.rule)}</strong>${helpers.status(row.status)}<p>${escape(row.note)}</p></div>`).join('')}</details>` : '';
  return `<div class="stack">${head(RepoLensHealth.findingsHeadline(open), `<span>Reviewed ${escape(RepoLensHealth.dateLabel(review.reviewedAt))}</span>`)}
${severityTiles(items, split && { resolved: split.resolved.length, unreported: split.unreported.length })}
<div class="rowx" id="finding-chips">${chip('open', 'Open', items.length)}${chip('high', '◆ High', open.high)}${chip('medium', '▲ Medium', open.medium)}${chip('low', '○ Low', open.low)}${chip('resolved', '● Resolved', split && split.resolved.length)}${chip('unreported', '○ No longer reported', split && split.unreported.length)}<span class="sub" style="margin-left:auto">Sorted by severity, then file</span></div>
${list}${filter === 'open' ? clearedCard(split, escape) : filter === 'resolved' || filter === 'unreported' ? clearedCard(split, escape, filter) : ''}
<div class="sub">${escape(review.scope)}</div>${checklist}
${review.limitations.length ? `<div class="notice">${review.limitations.map(escape).join('<br>')}</div>` : ''}</div>`;
}
