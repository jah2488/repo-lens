import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { createContext, runInContext } from "node:vm";
import { runAudit } from "../scripts/audit.mts";
import { inventory } from "../scripts/collect.mts";
import { analyzeJavaScript } from "../scripts/js-metrics.mts";
import { measurementPlan } from "../scripts/live.mts";
import type { AuditConfig, Report } from "../scripts/model.mts";
import { collectLines } from "../scripts/provenance.mts";
import { agentShares } from "../scripts/reads-core.mts";
import { git } from "../scripts/run.mts";

function scratch(t: TestContext) {
  const dir = mkdtempSync(resolve(tmpdir(), "lens-history-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

// Three commits: a person writes four lines, an agent adds one, then a person adds one.
function fixture(t: TestContext) {
  const dir = scratch(t);
  const root = resolve(dir, "origin");
  mkdirSync(root);
  git(root, "init", "-q", "-b", "main");
  // Fixed gaps between commits, so a reading that stops at a date has something to stop at.
  let day = 0;
  const author = (at: number, ...args: string[]) => {
    const date = new Date(Date.now() - (10 - at) * 86_400_000).toISOString();
    const env = { ...process.env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date };
    const reader = ["-c", "user.name=Reader", "-c", "user.email=reader@test", "-c", "commit.gpgsign=false"];
    execFileSync("git", ["-C", root, ...reader, ...args], { env, stdio: "pipe" });
  };
  const commit = (path: string, text: string, message: string) => {
    writeFileSync(resolve(root, path), text);
    git(root, "add", path);
    author(++day, "commit", "-qm", message);
  };
  const old = "1\n2\n3\n4\n";
  commit("a.txt", old, "old work");
  commit("a.txt", old + "5\n", "agent work\n\nCo-Authored-By: Claude <noreply@anthropic.com>");
  commit("b.txt", "new\n", "new work");
  const shallow = (depth: number) => {
    const clone = resolve(dir, "depth-" + depth);
    execFileSync("git", ["clone", "--quiet", "--depth=" + depth, "file://" + root, clone]);
    return clone;
  };
  return { dir, root, shallow, commit, author };
}

const config = (root: string, extra: Partial<AuditConfig> = {}): AuditConfig => ({
  root,
  output: resolve(root, "../out-" + Math.random().toString(36).slice(2)),
  name: "fixture",
  source: ["*.txt"],
  tests: [],
  commands: [],
  scope: "text",
  limitations: [],
  churnDays: 30,
  sampleSeed: "s",
  state: ".agents/lens-state",
  ...extra,
});

const lines = (root: string, { recent }: { recent?: number } = {}) => {
  const settings = config(root);
  return collectLines(settings, inventory(settings), {
    head: git(root, "rev-parse", "HEAD"),
    known: new Map(),
    ...(recent !== undefined && { recent }),
  });
};

test("whole history gives each file its all-time origins and the part from the latest commits", async (t) => {
  const { root } = fixture(t);
  const result = await lines(root, { recent: 2 });
  assert.deepEqual(result.lines["a.txt"], { agent: 1, human: 0, unknown: 4, uncommitted: 0 });
  assert.deepEqual(result.recent["a.txt"], { agent: 1, human: 0, unknown: 0 });
  assert.deepEqual(result.recent["b.txt"], { agent: 0, human: 0, unknown: 1 });
  assert.equal(result.recentCommits, 2);
  assert.deepEqual(result.limitations, []);
});

test("a cut history measures recent lines and never credits older ones to the commit at the cut", async (t) => {
  const clone = fixture(t).shallow(2);
  const result = await lines(clone);
  assert.deepEqual(result.lines, { "a.txt": null, "b.txt": null });
  assert.deepEqual(result.recent["a.txt"], { agent: 0, human: 0, unknown: 0 });
  assert.deepEqual(result.recent["b.txt"], { agent: 0, human: 0, unknown: 1 });
  assert.equal(result.recentCommits, 1);
  assert.deepEqual(result.limitations, [
    "Git history is cut, so all-time attribution is unmeasured. Recent attribution covers only the commits that were fetched.",
  ]);
});

test("repository shares add up measured files, count them, and stay empty for reports without a recent reading", () => {
  const origins = (agent: number, unknown: number) => ({ agent, human: 0, unknown });
  const file = (path: string, role = "source") => ({ path, role }) as Report["files"][number];
  const files = {
    a: { commits: null, lines: { ...origins(1, 5), uncommitted: 3 }, recent: origins(1, 1) },
    b: { commits: null, lines: null, recent: origins(2, 0) },
    t: { commits: null, lines: { ...origins(9, 0), uncommitted: 0 }, recent: origins(9, 0) },
  };
  const provenance = { window: origins(0, 0), humansConfigured: false, blame: "partial" as const, files };
  const report = { files: [file("a"), file("b"), file("t", "test")], provenance: { ...provenance, recentCommits: 500 } };
  assert.deepEqual(agentShares(report), {
    commits: 500,
    sources: 2,
    allTime: { agent: 1, total: 6, files: 1 },
    recent: { agent: 3, total: 4, files: 2 },
  });
  // Three files say nothing about a repository of a thousand.
  const many = Array.from({ length: 1000 }, (_, i) => file("f" + i));
  const readings = Object.fromEntries(many.map((f, i) => [f.path, { commits: null, lines: i < 3 ? files.a.lines : null, recent: files.a.recent }]));
  const thin = agentShares({ files: many, provenance: { ...provenance, files: readings, recentCommits: 500 } });
  assert.deepEqual([thin?.allTime, thin?.recent?.files], [null, 1000]);
  assert.equal(agentShares({ ...report, provenance }), null);
  assert.equal(agentShares({ ...report, provenance: null }), null);
});

test("the commit at the cut is left out of churn, in the report and in the live recount", async (t) => {
  const clone = fixture(t).shallow(2);
  const settings = config(clone);
  const report = await runAudit(settings);
  const churn = Object.fromEntries(report.files.map((f) => [f.path, f.churn]));
  assert.deepEqual(churn, {
    "a.txt": { commits: 0, added: 0, deleted: 0 },
    "b.txt": { commits: 1, added: 1, deleted: 0 },
  });
  const count = (path: string) => {
    const { argv } = measurementPlan(settings, path, "churn", "", report.files, report);
    return execFileSync(argv[0], argv.slice(1), { cwd: clone, encoding: "utf8" }).trim();
  };
  assert.deepEqual([count("a.txt"), count("b.txt")], ["0", "1"]);
});

test("a function in a class field gets its own Flog TS score", () => {
  const source = `class Zone {
  open = async (a, b) => { if (a) { return b ? 1 : 2; } return 3; };
  static close = function (a) { return a || 1; };
  size = 4;
  plain(a) { return a ? 1 : 2; }
}
`;
  const measured = analyzeJavaScript("zone.ts", source).map((f) => [f.line, !!f.flog]);
  assert.deepEqual(measured, [
    [2, true],
    [3, true],
    [5, true],
  ]);
});

type Shares = NonNullable<ReturnType<typeof agentShares>>;
type View = { agentTile(shares: Shares | null, escape: (value: unknown) => string): string; agentSentence(shares: Shares | null): string };

function view(): View {
  const context = createContext({
    document: {
      getElementById() {
        throw Error("bootstrap");
      },
      addEventListener() {},
    },
    window: { addEventListener() {} },
  });
  const script = readFileSync(resolve(import.meta.dirname, "../assets/report.js"), "utf8");
  assert.throws(() => runInContext(script, context), /bootstrap/);
  return context as unknown as View;
}

test("the Overview and Provenance show both shares, and say what a missing or sampled one means", () => {
  const { agentTile, agentSentence } = view();
  const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
  const recent = { agent: 905, total: 1000, files: 40 };
  const both: Shares = { commits: 500, sources: 40, allTime: { agent: 306, total: 1000, files: 40 }, recent };
  for (const shown of [text(agentTile(both, String)), agentSentence(both)]) {
    assert.match(shown, /30\.6%/);
    assert.match(shown, /90\.5%/);
    assert.match(shown, /last 500 commits/);
    assert.match(shown, /no agent credit/i);
    assert.doesNotMatch(shown, /sample|unmeasured/i);
  }
  const sampled = { ...both, allTime: { agent: 306, total: 1000, files: 25 } };
  for (const shown of [text(agentTile(sampled, String)), agentSentence(sampled)])
    assert.match(shown, /sample of 25 of 40 files/);
  const cut = { ...both, commits: 499, allTime: null };
  for (const shown of [text(agentTile(cut, String)), agentSentence(cut)]) {
    assert.match(shown, /90\.5%/);
    assert.match(shown, /last 499 commits/);
    assert.match(shown, /all-time[^.]*unmeasured/i);
  }
  assert.match(agentSentence(both), /90\.5% of the lines from the last 500 commits/);
  assert.match(agentSentence({ ...both, recent: null }), /share for the last 500 commits is unmeasured/);
  assert.match(text(agentTile({ ...both, recent: { ...recent, files: 30 } }, String)), /90\.5%[^%]*sample of 30 of 40 files/);
  for (const shown of [text(agentTile(null, String)), agentSentence(null)]) {
    assert.match(shown, /unmeasured/i);
    assert.doesNotMatch(shown, /\d%/);
  }
});
