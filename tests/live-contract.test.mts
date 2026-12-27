import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { globSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { inventory, sourceDigest } from '../scripts/collect.mts';
import { liveServer, measurementPlan } from '../scripts/live.mts';
import type { AuditConfig, Report, Run } from '../scripts/model.mts';

function fixture(t: TestContext, overrides: Partial<AuditConfig> | ((root:string) => Partial<AuditConfig>) = {}) {
  mkdirSync('.agents/screenshots/live-tests', { recursive: true });
  const root = mkdtempSync(resolve('.agents/screenshots/live-tests/contract-'));
  const output = resolve(root, 'audit');
  mkdirSync(output);
  writeFileSync(resolve(root, 'app.ts'), 'export const answer = 42;\n');
  writeFileSync(resolve(root, 'app.test.ts'), 'export {};\n');
  execFileSync('git', ['init', '-q', root]);
  execFileSync('git', ['-C', root, 'add', 'app.ts', 'app.test.ts']);
  execFileSync('git', ['-C', root, '-c', 'user.name=Fixture', '-c', 'user.email=f@example.com', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'baseline']);
  const config: AuditConfig = { root, output, name:'fixture', source:['app.ts'], tests:['*.test.ts'], scope:'fixture',
    limitations:[], churnDays:90, sampleSeed:'test', commands:[], ...(typeof overrides === 'function' ? overrides(root) : overrides) };
  const files = inventory(config);
  const commit = execFileSync('git',['-C',root,'rev-parse','HEAD'],{encoding:'utf8'}).trim();
  const report: Report = { schemaVersion:1, name:'fixture', generatedAt:'2026-12-09', root, commit, branch:'fixture', dirty:'',
    sourceDigest:sourceDigest(files), scope:'fixture',limitations:[],files,review:null,tests:[],samples:[],sampleSeed:'test',runs:[],clones:[],tools:[],churnSince:'2026-09-10' };
  writeFileSync(resolve(output,'config.json'),JSON.stringify(config));
  writeFileSync(resolve(output,'report.json'),JSON.stringify(report));
  const server = liveServer(config,report,'fixture');
  t.after(() => { server.closeAllConnections(); server.close(); });
  async function measure(signal: string) {
    server.listen(0,'127.0.0.1');
    await once(server,'listening');
    const address = server.address();
    assert.ok(address && typeof address === 'object');
    const origin = 'http://127.0.0.1:' + address.port;
    const post = (path: string) => fetch(origin+path,{method:'POST',headers:{origin,'X-Repo-Lens':report.sourceDigest}});
    const plan = await post('/plan?path=app.ts&signal='+signal);
    if (!plan.ok) return plan;
    const {token} = await plan.json();
    return post('/measure?token='+token);
  }
  return { config, report, root, output, measure };
}

const lcov = 'SF:app.ts\nDA:1,1\nend_of_record\n';
function coverage(command: string): Partial<AuditConfig> {
  return {commands:[{id:'cov',argv:[process.execPath,'-e',command],artifacts:['lcov.info'],note:'Fixture suite'}],
    coverage:{run:'cov',format:'lcov',path:'./lcov.info'}};
}
const writeCoverage = "require('node:fs').writeFileSync('lcov.info',"+JSON.stringify(lcov)+")";

test('a changed test invalidates a suite reading for an unchanged source file', async t => {
  const f = fixture(t, coverage(writeCoverage));
  writeFileSync(resolve(f.root,'app.test.ts'),'export const changed = true;\n');
  const response = await f.measure('coverage');
  assert.equal(response.status,422,'changed test must invalidate snapshot');
  assert.match(await response.json(),/changed|snapshot/i);
});

test('a live receipt identifies the coverage artifact used for its result', async t => {
  const f = fixture(t, coverage(writeCoverage));
  const response = await f.measure('coverage');
  const value = await response.json();
  assert.match(value.result,/lines: 1\/1/);
  const receipt: Run = JSON.parse(readFileSync(value.evidence,'utf8'));
  assert.equal(receipt.status,'passed');
  assert.equal(readFileSync(resolve(value.evidence,'..',receipt.artifacts[0].path),'utf8'),lcov);
});

test('a test changed during execution leaves a raw receipt without a verified snapshot', async t => {
  const f = fixture(t, coverage("require('node:fs').appendFileSync('app.test.ts','changed');"+writeCoverage));
  const response = await f.measure('coverage');
  assert.equal(response.status,422);
  const [receipt] = globSync('.agents/screenshots/repo-lens-live/*/run.json',{cwd:f.root});
  const raw = JSON.parse(readFileSync(resolve(f.root,receipt),'utf8'));
  assert.equal(raw.exitCode,0);
  assert.equal(raw.sourceDigest,undefined,'changed inputs must not receive the audited digest');
});

test('a disposable suite skips unrelated symlinks and excluded credential files', async t => {
  const f = fixture(t, coverage("if(require('node:fs').existsSync('credentials.json')) process.exit(9);"+writeCoverage));
  writeFileSync(resolve(f.root,'lcov.info'),'original');
  writeFileSync(resolve(f.root,'credentials.json'),'synthetic fixture');
  symlinkSync('app.ts',resolve(f.root,'unrelated-link'));
  const response = await f.measure('coverage');
  assert.equal(response.status,200,JSON.stringify(await response.json()));
  assert.equal(readFileSync(resolve(f.root,'lcov.info'),'utf8'),'original');
});

for (const otherOutput of [false,true]) {
  test('absolute output arguments preserve prior evidence with '+(otherOutput ? 'an additional fixed output' : 'relative declarations'), async t => {
    const f = fixture(t, root => {
      const command = "const fs=require('node:fs');fs.writeFileSync(process.argv[1].slice(6),"+JSON.stringify(lcov)+");"+
        (otherOutput ? "fs.writeFileSync('run.log','pass')" : '');
      return { ...coverage(command), commands:[{ id:'cov', argv:[process.execPath,'-e',command,'--','--out='+resolve(root,'lcov.info')],
        artifacts:otherOutput ? ['lcov.info','run.log'] : ['lcov.info'],note:'Coverage suite' }] };
    });
    writeFileSync(resolve(f.root,'lcov.info'),'prior coverage');
    if (otherOutput) writeFileSync(resolve(f.root,'run.log'),'prior log');
    const response = await f.measure('coverage');
    assert.equal(readFileSync(resolve(f.root,'lcov.info'),'utf8'),'prior coverage');
    if (otherOutput) assert.equal(readFileSync(resolve(f.root,'run.log'),'utf8'),'prior log');
    const value = await response.json();
    assert.equal(response.status,200,JSON.stringify(value));
    assert.match(value.result,/lines: 1\/1/);
  });
}

test('failed lint keeps positive diagnostics and their partial status across artifact path spellings', async t => {
  const payload = {findings:[{class:'unused',symbol:'answer',evidence:'app.ts:1'}]};
  const f = fixture(t,{commands:[{id:'lint',argv:[process.execPath,'-e',"require('node:fs').writeFileSync('lint.json',"+JSON.stringify(JSON.stringify(payload))+");process.exitCode=1"],artifacts:['lint.json'],note:'fixture lint'}],
    staticAnalysis:[{run:'lint',format:'unused-exports',artifact:'./lint.json'}]});
  const response = await f.measure('static-lint');
  const value = await response.json();
  assert.equal(response.status,200,JSON.stringify(value));
  assert.match(value.result,/unused: answer/);
  assert.match(value.result,/partial|incomplete/i);
  assert.match(value.result,/exit 1/);
});

test('mutation imports the configured artifact using its normalized source path', async t => {
  const payload = {files:{'app.ts':{source:'export const answer = 42;\n',mutants:[{status:'Killed',mutatorName:'example',location:{start:{line:1},end:{line:1}}}]}}};
  const f = fixture(t,{commands:[{id:'mutant',argv:[process.execPath,'-e',"require('node:fs').writeFileSync('mutation.json',"+JSON.stringify(JSON.stringify(payload))+")"],artifacts:['mutation.json'],note:'fixture'}],
    mutation:{run:'mutant',format:'stryker',path:'./mutation.json'}});
  const response = await f.measure('mutation');
  const value = await response.json();
  assert.equal(response.status,200,JSON.stringify(value));
  assert.match(value.result,/1 killed/);
});

test('blame preview is anchored to the audited revision', t => {
  const f = fixture(t);
  assert.ok(measurementPlan(f.config,'app.ts','provenance',f.output,f.report.files,f.report).argv.includes(f.report.commit));
});

test('restarting the configured runner restores its browser origin', async t => {
  const f = fixture(t);
  async function openThenClose() {
    const child = spawn(process.execPath,['scripts/audit.mts','serve',resolve(f.output,'config.json')],{stdio:['ignore','pipe','inherit']});
    const closed = once(child,'close');
    try {
      for await (const line of createInterface({input:child.stdout})) return line;
      throw Error('Runner exited without a URL');
    } finally { child.kill(); await closed; }
  }
  assert.equal(await openThenClose(),await openThenClose(),'same report must reopen at the same origin');
});
