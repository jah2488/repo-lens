import { cited } from './check-kinds.mts';
import type { Report, Tour, TourAnchor, TourReport, TourStep } from './model.mts';

const text = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;
const slug = (value: unknown) => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,59}$/.test(value);

type AnchorKind<A> = Readonly<{
  problem: (anchor: A, report: Report) => string | null;
  reached?: (anchor: A, report: Report) => readonly string[];
}>;
const findingById = (report: Report, id: string) => report.review?.principles.find(f => f.id === id) ?? report.review?.patterns.find(f => f.id === id);
const anchorKinds: { readonly [K in TourAnchor['kind']]: AnchorKind<Extract<TourAnchor,{kind: K}>> } = {
  finding: {
    problem: (anchor,report) => {
      if (!report.review) return `cites finding ${anchor.id} but this snapshot has no review`;
      return findingById(report,anchor.id) ? null : `cites unknown finding ${anchor.id}`;
    },
    reached: (anchor,report) => [findingById(report,anchor.id)!.fingerprint],
  },
  convention: { problem: (anchor,report) => report.conventions?.rules.some(r => r.id === anchor.id) ? null : `cites unknown convention ${anchor.id}` },
  fix: {
    problem: (anchor,report) => report.fixes?.fixes.some(fix => fix.id === anchor.id) ? null : `cites unknown fix ${anchor.id}`,
    reached: (anchor,report) => {
      // A withdrawn fix no longer answers the findings it names.
      const fix = report.fixes!.fixes.find(fix => fix.id === anchor.id)!;
      return fix.withdrawn ? [] : fix.findings;
    },
  },
  source: { problem: (anchor,report) => {
    return cited(anchor,report) ? null : `cites ${anchor.path}:${anchor.line}, which is not in this snapshot`;
  } },
  map: { problem: (anchor,report) => {
    const doc = report.map?.doc;
    if (!doc) return 'cites the map but none was authored';
    if (anchor.step && !anchor.flow) return 'names a map step without its flow';
    if ([anchor.node, anchor.edge, anchor.table, anchor.flow].filter(value => value !== undefined).length > 1) return 'names more than one map element';
    const flow = doc.flows.find(flow => flow.id === anchor.flow);
    const missing = ([
      ['node', anchor.node, doc.nodes], ['edge', anchor.edge, doc.edges], ['table', anchor.table, doc.dataModel?.tables ?? []],
      ['flow', anchor.flow, doc.flows], ['step', anchor.step, flow?.messages ?? []],
    ] as const).find(([, id, items]) => id !== undefined && !items.some(item => item.id === id));
    return missing ? `cites unknown map ${missing[0]} ${missing[1]}` : null;
  } },
};

function kindFor<K extends TourAnchor['kind']>(kind: K): AnchorKind<Extract<TourAnchor,{kind: K}>> {
  return anchorKinds[kind];
}

function anchorProblem(anchor: TourAnchor, report: Report): string | null {
  if (typeof anchor?.kind !== 'string' || !Object.hasOwn(anchorKinds,anchor.kind)) return `has an unknown anchor kind: ${String(anchor?.kind)}`;
  return kindFor(anchor.kind).problem(anchor,report);
}

function checkBriefing(tour: Tour) {
  const briefing = tour.briefing;
  if (!text(tour.title) || !text(briefing?.summary) || !Array.isArray(briefing.points) || briefing.points.length < 1 || briefing.points.length > 5 || !briefing.points.every(text) || !Array.isArray(briefing.unmeasured) || !briefing.unmeasured.every(text)) throw new Error('Tour briefing needs a summary and one to five points, and states what is unmeasured');
}

function checkStep(step: TourStep, seen: ReadonlySet<string>, report: Report) {
  if (!slug(step?.id) || !text(step.title) || !text(step.body)) throw new Error(`Invalid tour step: ${String(step?.id)}`);
  if (seen.has(step.id)) throw new Error(`Duplicate tour step ${step.id}`);
  const problem = anchorProblem(step.anchor, report);
  if (problem) throw new Error(`Step ${step.id} ${problem}`);
}

function checkChapters(tour: Tour, report: Report) {
  if (!Array.isArray(tour.chapters) || !tour.chapters.length) throw new Error('Tour has no chapters');
  const seen = new Set<string>();
  for (const chapter of tour.chapters) {
    if (!slug(chapter?.id) || !text(chapter.title)) throw new Error(`Invalid tour chapter: ${String(chapter?.id)}`);
    if (!Array.isArray(chapter.steps) || !chapter.steps.length) throw new Error(`Chapter ${chapter.id} has no steps`);
    for (const step of chapter.steps) {
      checkStep(step,seen,report);
      seen.add(step.id);
    }
  }
}

function omittedFindings(tour: Tour, report: Report) {
  if (!report.review) return null;
  const anchors = tour.chapters.flatMap(chapter => chapter.steps.map(step => step.anchor));
  const reached = new Set(anchors.flatMap(anchor => kindFor(anchor.kind).reached?.(anchor,report) ?? []));
  return [...report.review.principles, ...report.review.patterns].filter(f => !reached.has(f.fingerprint)).map(f => f.id);
}

/** Checks the authored tour against the report it narrates and lists the review findings no step reaches. */
export function buildTour(tour: Tour, report: Report): TourReport {
  if (!tour || tour.sourceDigest !== report.sourceDigest) throw new Error('Agent tour belongs to a different source snapshot');
  checkBriefing(tour);
  checkChapters(tour,report);
  return { tour, omitted: omittedFindings(tour,report) };
}
