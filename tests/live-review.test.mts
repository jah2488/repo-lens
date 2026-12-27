import test from 'node:test';
import assert from 'node:assert/strict';
import { syntaxLines } from '../scripts/syntax.mts';
import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, globSync, rmSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { storyReport, storyReview } from './story-fixture.mts';
import { chromium } from '@playwright/test';
import { render } from '../scripts/audit.mts';
import { inventory, sourceDigest } from '../scripts/collect.mts';
import type { Report } from '../scripts/model.mts';
import { liveServer, measurementPlan } from '../scripts/live.mts';
import type { AuditConfig } from '../scripts/model.mts';

test('Ruby comments carry their theme across lines and preserve source text', () => {
  const lines = syntaxLines('sample.rb', '=begin\n<example>\n=end\nputs 42');
  assert.ok(lines[1].length > 0);
  assert.deepEqual(lines[0][0].slice(1), lines[1][0].slice(1));
  assert.notDeepEqual(lines[3].at(-1)!.slice(1),lines[1][0].slice(1));
  assert.deepEqual(lines.map(tokens => tokens.reduce((n,token) => n + token[0],0)), [6,9,4,7]);
});

test('file guidance keeps source in view and opens a single readable finding', async t => {
  const [original, other] = storyReview.principles;
  const guidance = { rationale: 'A copy edit changes scheduling.', design: 'Store the outcome.', preserve: 'Keep old records readable.',
    baseline: 'Commit 8802adf introduced the hold.', harness: 'Exercise two sweeps.', reject: 'At 234d43f the second sweep starts.',
    accept: 'A newer branch clears the hold.', evidence: original.evidence };
  const output = mkdtempSync(resolve(tmpdir(),'repo-lens-'));
  t.after(()=>rmSync(output,{recursive:true,force:true}));
  render({ ...storyReport, runs: [], review: { ...storyReview, principles: [{ ...original, guidance }, other] } }, output);
  const cached = globSync(process.env.HOME+'/Library/Caches/ms-playwright/chromium_headless_shell-*/chrome-headless-shell-mac-*/chrome-headless-shell').sort().at(-1);
  const browser = await chromium.launch({ executablePath: process.env.REPO_LENS_BROWSER ?? cached });
  try {
    for (const width of [1440, 390]) {
      const page = await browser.newPage({ viewport: { width, height: 900 } });
      const url = pathToFileURL(resolve(output, 'index.html')).href;
      await page.goto(url + '#overview');
      await page.goto(url + '#file/app%2Froutes.ts');
      await page.locator('#file-code').waitFor();
      assert.equal(await page.getByText(guidance.rationale, { exact: true }).isVisible(), false, 'long rationale stays out of the source workspace until selected');
      const index = page.getByRole('region', { name: 'File findings' });
      const trigger = index.getByRole('button', { name: new RegExp(original.title) });
      await page.getByRole('button', { name: 'Choose a reviewed recommendation' }).click();
      assert.equal(await trigger.evaluate(el => el === document.activeElement), true, 'Act focuses the actionable finding');
      assert.ok((await page.locator('#file-code').boundingBox())!.y < 900, 'source starts in the first viewport');
      await trigger.click();
      const reader = page.getByRole('dialog', { name: original.title });
      assert.equal(await reader.getByText(guidance.rationale).isVisible(), true);
      assert.equal(await reader.getByText(other.title).count(), 0);
      for (const [label, mode] of [['Create code task', 'architecture'], ['Create harness task', 'harness']]) {
        const action = reader.getByRole('button', { name: label });
        const box = (await action.boundingBox())!;
        assert.ok(box.y >= 0 && box.y + box.height <= 900, 'both task actions stay in the viewport');
        await action.click();
        assert.equal(await page.locator('#task-mode').inputValue(), mode);
        await page.keyboard.press('Escape');
        assert.equal(await reader.isVisible(), true);
      }
      assert.deepEqual(await reader.locator('strong').allTextContents().then(labels => labels.filter(label => ['Accept:', 'Reject:'].includes(label))), ['Reject:', 'Accept:']);
      await reader.getByText('Current harness', { exact: true }).click();
      for (const sha of ['8802adf', '234d43f']) assert.equal(await reader.locator('code').getByText(sha, { exact: true }).isVisible(), true);
      assert.ok(await reader.locator('article').evaluate(el => el.scrollWidth <= el.clientWidth));
      await reader.getByText('Finding evidence', { exact: true }).click();
      const citation = reader.getByRole('button', { name: /app\/routes.ts L2/ }).first();
      await citation.click();
      await page.getByRole('button', { name: 'Close source' }).click();
      assert.equal(await reader.isVisible(), true, 'closing a citation returns to the expanded evidence');
      assert.equal(await citation.isVisible(), true);
      await page.keyboard.press('Escape');
      assert.equal(await trigger.evaluate(el => document.activeElement === el), true);
      await trigger.click();
      await page.goBack();
      await page.getByRole('heading', { name: original.title, exact: true }).waitFor({ state: 'hidden', timeout: 2000 });
      await page.close();
    }
  } finally { await browser.close(); }
});

test('a missing coverage reading previews the configured suite and checkout', () => {
  const config = { root:'/checkout', name:'live',output:'/out',source:[],tests:[],scope:'fixture',limitations:[],sampleSeed:'s',churnDays:90, commands:[{id:'cov',argv:['npm','test'],note:'Suite'}], coverage:{run:'cov',format:'lcov',path:'lcov.info'} } as AuditConfig;
  const plan = measurementPlan(config,'lib/core.ts','coverage');
  assert.deepEqual(plan.argv,['npm','test']);
  assert.match(plan.scope,/suite/i);
});

test('a missing measurement runs only after preview and leaves the original coverage artifact intact', async t => {
  const root = mkdtempSync(resolve(tmpdir(),'repo-lens-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const bflog = resolve(root,'bflog');
  const code = {version:'fixture',skipped:[],duplicates:[],functions:[{path:'run.ts',name:'run',line:1,endLine:1,column:1,cyclomatic:2,cognitive:1,codeLines:1,tokens:17,parameters:1,score:1,assignments:0,branches:1,calls:0}]};
  writeFileSync(bflog,'#!/usr/bin/env node\nconsole.log(JSON.stringify('+JSON.stringify(code)+'))',{mode:0o755});
  const output = resolve(root,'audit'); mkdirSync(output);
  const source = 'export function run(ok: boolean) { return ok ? 1 : 2; }\n';
  writeFileSync(resolve(root,'run.ts'),source);
  writeFileSync(resolve(root,'sample.rb'),'def run; 42; end\n');
  writeFileSync(resolve(root,'lcov.info'),'original receipt');
  writeFileSync(resolve(root,'coverage.cjs'),"require('node:fs').writeFileSync('lcov.info','SF:run.ts\\nDA:1,1\\nend_of_record\\n')");
  execFileSync('git',['init','-q',root]);
  execFileSync('git',['-C',root,'add','run.ts','coverage.cjs']);
  execFileSync('git',['-C',root,'-c','user.name=Fixture','-c','user.email=fixture@example.com','-c','commit.gpgsign=false','commit','-qm','fixture']);
  const config:AuditConfig = {root,output,bflog,name:'fixture',source:['*.ts','*.rb'],tests:[],scope:'fixture',limitations:[],churnDays:90,sampleSeed:'test',
    commands:[{id:'coverage',argv:[process.execPath,'coverage.cjs'],artifacts:['lcov.info'],note:'Fixture suite'}],coverage:{run:'coverage',format:'lcov',path:'lcov.info'}};
  const files = inventory(config).map(f => ({...f,churn:null}));
  const report:Report = {schemaVersion:1,name:'fixture',generatedAt:new Date().toISOString(),root,commit:'HEAD',branch:'test',dirty:'',sourceDigest:sourceDigest(files),
    scope:'fixture',limitations:[],files,
    review:null,tests:[],samples:[],sampleSeed:'test',runs:[],clones:[],tools:[],churnSince:'2026-01-01'};
  writeFileSync(resolve(output,'config.json'),JSON.stringify(config)); render(report,output);
  const server=liveServer(config,report,readFileSync(resolve(output,'index.html'),'utf8'));
  server.listen(0,'127.0.0.1'); await once(server,'listening');
  const address=server.address();
  assert.ok(address && typeof address==='object');
  const url='http://127.0.0.1:'+address.port;
  const cached=globSync(process.env.HOME+'/Library/Caches/ms-playwright/chromium_headless_shell-*/chrome-headless-shell-mac-*/chrome-headless-shell').sort().at(-1);
  try {
    const browser=await chromium.launch({executablePath:process.env.REPO_LENS_BROWSER ?? cached});
    try {
      const page=await browser.newPage();
      await page.goto(url+'/#file/sample.rb');
      assert.equal(await page.getByRole('button',{name:'Measure complexity',exact:true}).count(),1,'retry complexity on Ruby files');
      await page.goto(url+'/#file/run.ts');
      await page.locator('#file-code .syntax').first().waitFor();
      await page.getByRole('button',{name:'Measure complexity',exact:true}).click();
      await page.locator('#live-run').waitFor();
      assert.match(await page.locator('#live-detail').innerText(),/bflog.*--json.*--mass.*50/s);
      assert.equal(existsSync(resolve(root,'.agents/screenshots/repo-lens-live')),false);
      await page.locator('#live-run').click();
      await page.locator('#live-detail').filter({hasText:'Peak cyclomatic complexity 2 in run'}).waitFor();
      await page.locator('#live-close').click();
      await page.locator('#file-aside').getByRole('button',{name:'Measure coverage',exact:true}).first().click();
      await page.locator('#live-run').waitFor();
      assert.match(await page.locator('#live-detail').innerText(),/disposable checkout/);
      await page.locator('#live-run').click();
      await page.locator('#live-detail').filter({hasText:'lines: 1/1'}).waitFor();
      assert.equal(readFileSync(resolve(root,'lcov.info'),'utf8'),'original receipt');
      assert.deepEqual(globSync('.agents/screenshots/repo-lens-live/*/checkout',{cwd:root}),[]);
      await page.reload();
      await page.locator('[data-live-result]').filter({hasText:'lines: 1/1'}).first().waitFor();
      await page.getByRole('button',{name:'Fetch diagnostics'}).first().click();
      await page.locator('#live-detail').filter({hasText:'No configured producer'}).waitFor();
      assert.doesNotMatch(await page.locator('#live-detail').innerText(),/Local runner command/);
      await page.locator('#live-close').click();
      await page.getByRole('button',{name:'Measure complexity',exact:true}).click();
      await page.route('**/measure?*', route => route.abort('connectionrefused'));
      await page.locator('#live-run').click();
      await page.locator('#live-detail').filter({hasText:/fetch|reach/i}).waitFor();
      assert.match(await page.locator('#live-detail').innerText(),new RegExp('Local runner command:[\\s\\S]*'+address.port));
    } finally { await browser.close(); }
  } finally { server.closeAllConnections(); server.close(); }
});
