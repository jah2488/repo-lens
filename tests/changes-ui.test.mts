import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, rmSync, mkdirSync, globSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from '@playwright/test';
import { render } from '../scripts/audit.mts';
import { checkChanges } from './changes-browser-check.mjs';
import { createContext, runInContext } from 'node:vm';
import { compareAudits } from '../scripts/delta-core.mts';
import type { AuditRecord } from '../scripts/model.mts';
import { storyReport, storyTour } from './story-fixture.mts';

const first = 'This is the first recorded audit of this repository. The next audit will be compared with it.';
const main = { innerHTML: '' };
const context = createContext({ document: { getElementById() { throw Error('bootstrap'); } } });
assert.throws(() => runInContext(readFileSync('assets/report.js','utf8'), context), /bootstrap/);
const helpers = { escape: (s: unknown) => String(s).replaceAll('<','&lt;'), intro: (...parts: string[]) => parts.join(' '), empty: String, fileLink: (path: string) => 'file/' + path, sourceButton: (path: string,{ line, label }: { line?: number; label?: string } = {}) => label ?? path + ':' + line, status: String };
test('first recorded audit explains when a comparison will be available', () => {
  context.renderChanges(main, { ...storyReport, changes: null }, helpers);
  assert.ok(main.innerHTML.includes(first));
});

const hostile = '<img src=x onerror=alert(1)>';
const finding = { ...storyReport.review!.principles[0], state: 'measured' as const, title: hostile };
const file = { path: 'app/routes.ts', sha256: 'hash', lines: { covered: 1, total: 2 }, complexity: 7, shortlisted: true };
const fixed = { ...finding, id: 'P2', fingerprint: 'fp_000000000002' };
const omitted = { ...finding, id: 'P3', fingerprint: 'fp_000000000003' };
const previous: AuditRecord = { commit: '123456789abcd', sourceDigest: 'old', generatedAt: 'yesterday', findings: [fixed,omitted], files: [{ ...file, complexity: null, lines: { covered: 0,total: 2 }, shortlisted: false }], map: { nodes: [], edges: [], tables: [] }, fixes: [{ id: 'F1', state: 'open' }] };
const current: AuditRecord = { ...previous, findings: [finding], files: [file], map: { nodes: ['Queue'], tables: [], edges: [] }, fixes: [{ id: 'F1', state: 'met' }] };
const compared = { ...storyReport, runs: [], tour: { tour: storyTour, omitted: [] }, changes: compareAudits(previous,current,[{ fingerprint: fixed.fingerprint, note: 'Guard added', evidence: [{ path: 'app/routes.ts', line: 1, endLine: 2 }] }]) };
const absent = { ...compared, changes: compareAudits({ ...previous, findings: null, map: null, fixes: null, files: undefined },current,[]) };
test('Changes renders the five sections, safely displays findings and links Tour tallies', () => {
  context.renderChanges(main, compared, helpers);
  for (const text of ['Findings','Files','Map','Fixes','Conventions','&lt;img','app/routes.ts','unmeasured then','Queue','F1','open','met','#principles?finding=','Guard added','app/routes.ts:1–2','No longer reported','Absent from this audit. No resolution was declared.']) assert.ok(main.innerHTML.includes(text), text);
  assert.ok(!main.innerHTML.includes(hostile));
  context.createStoryView({ main, report: compared, mapView: {}, helpers }).tour('');
  assert.match(main.innerHTML, /href="#changes"[^>]*>[^<]*1 new finding[^<]*1 file moved in coverage/);
  const unmeasured = compareAudits({ ...previous, files: [{ ...file, lines: null }] }, { ...current, files: [{ ...file, lines: null }] }, []);
  context.createStoryView({ main, report: { ...compared, changes: unmeasured }, mapView: {}, helpers }).tour('');
  assert.doesNotMatch(main.innerHTML, /0 files moved in coverage/);
  context.renderChanges(main, absent, helpers);
  assert.match(main.innerHTML, /previous audit had no review/i);
  assert.doesNotMatch(main.innerHTML, /<table/);
  context.createStoryView({ main, report: absent, mapView: {}, helpers }).tour('');
  assert.doesNotMatch(main.innerHTML, /0 new findings|0 files moved/);
});

test('Changes summarizes shared unmeasured files once per metric', () => {
  const files = ['a.ts','b.ts'].map((path,i) => ({...file,path,lines:null,complexity:i ? 7 : null}));
  const audit = {...previous,files}, changes = compareAudits(audit,audit,[]);
  context.renderChanges(main,{...compared,changes},helpers);
  assert.match(main.innerHTML,/Line coverage was unmeasured in both audits for 2 files\./);
  assert.match(main.innerHTML,/Peak cyclomatic complexity was unmeasured in both audits for 1 file\./);
  assert.doesNotMatch(main.innerHTML,/file\/[ab]\.ts/);
  assert.match(context.changesBriefing(changes,helpers.escape),/2 files lack comparable coverage/);
});

test('saved reports summarize legacy rows and disclose invalid counts', () => {
  const row = {path:file.path,then:null,now:null,delta:null};
  const files = {...compared.changes.files,coverage:[row],complexity:[],bothUnmeasured:undefined};
  const legacy = {...compared.changes,files};
  context.renderChanges(main,{...compared,changes:legacy},helpers);
  assert.match(main.innerHTML,/Line coverage was unmeasured in both audits for 1 file\./);
  assert.doesNotMatch(main.innerHTML,/unmeasured then/);
  const invalid = {...legacy,files:{...files,coverage:[],bothUnmeasured:{coverage:'<b>invalid</b>',complexity:0}}};
  context.renderChanges(main,{...compared,changes:invalid},helpers);
  assert.match(main.innerHTML,/unmeasured file count for line coverage is unavailable/);
  assert.doesNotMatch(main.innerHTML,/<b>invalid<\/b>/);
  assert.doesNotMatch(context.changesBriefing(invalid,helpers.escape),/<b>invalid<\/b>|0 files moved/);
});

test('Changes navigation, missing sections and narrow viewport', async t => {
  const output = mkdtempSync(resolve(tmpdir(), 'repo-lens-changes-'));
  t.after(() => rmSync(output, { recursive: true, force: true }));
  const urls = [compared, absent, { ...compared, changes: null }].map((report,i) => {
    const dir = resolve(output,String(i));
    mkdirSync(dir);
    render(report,dir);
    return pathToFileURL(resolve(dir,'index.html')).href;
  });
  const cached = globSync(`${process.env.HOME}/Library/Caches/ms-playwright/chromium_headless_shell-*/chrome-headless-shell-mac-*/chrome-headless-shell`).sort().at(-1);
  const browser = await chromium.launch({ executablePath: process.env.REPO_LENS_BROWSER ?? cached });
  try { await checkChanges(await browser.newPage({ viewport: { width: 390, height: 844 } }), urls, hostile, first); }
  finally { await browser.close(); }
});

test('Tour counts movement only for metrics with paired measurements', () => {
  const briefing = (before:AuditRecord,after:AuditRecord) => context.changesBriefing(compareAudits(before,after,[]),helpers.escape);
  assert.doesNotMatch(briefing(previous,{...current,files:[{...file,path:'other'}]}),/files moved/);
  assert.match(briefing(current,current),/0 files moved in complexity/);
  assert.doesNotMatch(briefing({...current,files:[{...file,lines:null}]},current),/files? moved in coverage/);
  assert.doesNotMatch(briefing(previous,current),/files? moved in complexity/);
  const {complexity,...legacy} = file;
  assert.doesNotMatch(briefing({...previous,files:[legacy]},current),/files? moved in complexity/);
});
