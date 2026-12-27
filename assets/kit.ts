// Globals shared by several views. build.mts and tsconfig.json list this file first.
type TrendPointView = import('../scripts/model.mts').TrendPoint;
type Trend = import('../scripts/model.mts').Trend;
type Reviewed = Readonly<{ kind: 'principles' | 'patterns'; item: Finding }>;
type ClearedSplit = ReturnType<typeof RepoLensHealth.splitCleared>;
type Escape = (value: unknown) => string;

// A button that opens a cited range. Only the path is required; the range and label are named.
type SourceAt = Readonly<{ line?: number; endLine?: number; shortcut?: boolean; label?: string }>;
type SourceButton = (path: string, at?: SourceAt) => string;

type Explain =Readonly<{ head: string; body: string }>;

// A ranked number with its explainer on hover and focus.
const withTip = ({ text, explain, escape, className = 'num' }: Readonly<{ text: string; explain: Explain; escape: Escape; className?: string }>) =>
  `<span class="${className} has-tip" tabindex="0">${text}${tipHtml(explain, escape)}</span>`;

// A column header that sorts when pressed. `hook` is the data attribute the page's click handler reads.
const sortHeader = ({ label, hook, active, descending, numeric = false }: Readonly<{ label: string; hook: string; active: boolean; descending: boolean; numeric?: boolean }>) =>
  `<span role="columnheader"${active ? ` aria-sort="${descending ? 'descending' : 'ascending'}"` : ''}${numeric ? ' style="text-align:right"' : ''}><button ${hook} aria-pressed="${active}">${label}${active ? ` ${descending ? '↓' : '↑'}` : ''}</button></span>`;

// Numbers order numerically, text by locale. An empty value sorts last in either direction, so a missing reading never leads a ranking.
const compareNullable = (x: number | string | null, y: number | string | null, descending: boolean): number => {
  if (x === null) return y === null ? 0 : 1;
  if (y === null) return -1;
  return (typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), 'en')) * (descending ? -1 : 1);
};

// Routes that write their own markup sit in the same vertical rhythm as the board pages.
const stack = (html: string) => `<div class="stack">${html}</div>`;

const noResolution = 'Absent from this audit. No resolution was declared.';
const severityPill: Readonly<Record<Finding['severity'], string>> = { high: '<span class="pill b-act">◆ High</span>', medium: '<span class="pill b-watch">▲ Medium</span>', low: '<span class="pill b-none">○ Low</span>' };
