import test from 'node:test';
import assert from 'node:assert/strict';
import {globSync,mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createContext,runInContext} from 'node:vm';
import {chromium} from '@playwright/test';
import {render} from '../scripts/audit.mts';
import {storyReport} from './story-fixture.mts';
import {checkDependencies} from './dependencies-browser-check.mjs';
const path = 'app/routes.ts',mutation = {killed:1,survived:1,noCoverage:1,timeout:1,survivors:[{line:2,mutator:'BooleanLiteral',replacement:'false'}]};
const report = {...storyReport,runs:[],files:storyReport.files.map(f => ({...f,mutation:f.path === path ? mutation : f.path === 'lib/queue.ts' ? {...mutation,killed:4,survived:0,survivors:[]} : null})),
  dependencies:{direct:[{name:'tool',ecosystem:'npm' as const,group:'runtime' as const,declared:'*',resolved:null,imported:{source:0,test:1}}],
    undeclared:[{specifier:'stray/sub',files:1,example:{path,line:2}}],aliases:['@/ui'],transitive:null}};
const helpers = {intro:String,escape:String,sourceButton:(p:string,{line,label}:{line?:number;label?:string} = {}) => [p,line,label].join(' ')};
const context = createContext({document:{getElementById(){throw Error('bootstrap');},addEventListener(){}},window:{addEventListener(){}}});
assert.throws(() => runInContext(readFileSync('assets/report.js','utf8'),context),/bootstrap/);
test('Dependencies names candidate limits, links examples and preserves missing scan evidence',() => {
  const html = context.dependenciesPage({...report,tools:[{family:'static',name:'osv-audit',status:'failed',detail:''}]},helpers);
  for (const term of ['Declared and not imported','Imported and not declared','stray/sub','@/ui','require','CLI','Security and secret scanning','osv-audit','failed','unmeasured','#hotspots']) assert.ok(html.includes(term),term);
  const missing = context.dependenciesPage({...report,dependencies:null,limitations:['No supported dependency manifest was found.']},helpers);
  assert.match(missing,/No supported dependency manifest was found/);
  assert.doesNotMatch(missing,/<table/);
});
test('survivor source links keep their source button',() => {
  const html = context.testStrength(path,mutation,helpers.sourceButton);
  for (const term of ['Test strength','BooleanLiteral','false','equivalent','app/routes.ts 2']) assert.ok(html.includes(term),term);
});
test('Dependencies navigation, Coverage sorting and survivor source buttons',async t => {
  const output = mkdtempSync(resolve(tmpdir(),'lens-dependencies-ui-'));
  t.after(() => rmSync(output,{recursive:true,force:true}));
  render(report,output);
  const cached = globSync(process.env.HOME+'/Library/Caches/ms-playwright/chromium_headless_shell-*/chrome-headless-shell-mac-*/chrome-headless-shell').sort().at(-1);
  const browser = await chromium.launch({executablePath:process.env.REPO_LENS_BROWSER ?? cached});
  try { await checkDependencies(await browser.newPage({viewport:{width:1440,height:1000}}),pathToFileURL(resolve(output,'index.html')).href); }
  finally { await browser.close(); }
});
