import { constants } from 'node:fs';
import { copyFile, cp, lstat, mkdir, realpath, rm } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, relative, resolve } from 'node:path';
import { digest, excludedSourcePath, sourcePath } from './core.mts';
import { captureCommand, cutCommits, git, readSourceBytes } from './run.mts';
import { historicalOrigins } from './provenance.mts';
import { countBlame, parseBlame } from './provenance-core.mts';
import { bflogList, importCoverage, importCode, importMutation, importStaticAnalysis, inventory, sourceDigest } from './collect.mts';
import { reports } from './bflog.mts';
import type { AuditConfig, CommandSpec, FunctionMetric, Report } from './model.mts';

export function functionSummary(functions:readonly FunctionMetric[]) {
  const peak = functions.toSorted((a,b)=>b.complexity-a.complexity)[0];
  if (!peak) return 'Analyzer returned no functions for this file.';
  const summary = [`Peak cyclomatic complexity ${peak.complexity} in ${peak.name} (lines ${peak.line}–${peak.endLine}).`,functions.length+' functions measured.'];
  if (peak.cognitive!==undefined) summary.push('Peak cognitive complexity '+Math.max(...functions.map(fn=>fn.cognitive ?? 0))+'.');
  for (const unit of ['flog','bflog'] as const) {
    const scores = functions.flatMap(fn=>fn[unit]?[fn[unit].score]:[]);
    if (scores.length) summary.push('Peak '+(unit==='flog'?'Flog TS':'bflog')+' '+Math.max(...scores).toFixed(1)+'.');
  }
  return summary.join(' ');
}

type Plan = CommandSpec & { scope: string; isolated?: boolean; list?: ReturnType<typeof bflogList> };
export function measurementPlan(config: AuditConfig, path: string, signal: string, output = '', files: Report['files'] = [], snapshot?:Pick<Report,'commit'|'churnSince'|'churnEnd'>): Plan {
  const file = sourcePath(path,config.root);
  if (signal==='metrics' || signal==='duplicates') {
    const list = bflogList(config.root,output,files);
    return {...bflogCommand(config,'bflog-code',list?.path),list,scope:'Repository scan for '+file};
  }
  if (signal === 'churn') return { id:'churn', argv:['git','rev-list','--count','--no-merges','--no-renames','--since='+(snapshot?.churnSince ?? config.churnDays+' days ago'),...snapshot?.churnEnd ? ['--until='+snapshot.churnEnd] : [],snapshot?.commit ?? 'HEAD',...cutCommits(config.root).map(sha=>'^'+sha),'--',file], scope:'Non-merge commits for '+file, note:'Commits in the configured window' };
  if (signal === 'provenance') return {id:'blame',argv:['git','blame','--line-porcelain','--contents',file,snapshot?.commit ?? 'HEAD','--',file],scope:'One Git file: '+file,note:'Line provenance'};
  const check = reports.find(r=>signal==='static-'+r.run);
  if (check) {
    if (!check.reads(file)) throw Error(check.run+' does not read '+file);
    const list = bflogList(config.root,output,files);
    return {...bflogCommand(config,check.run,list?.path),list,scope:'Repository scan for '+file};
  }
  const spec = signal === 'coverage' ? config.coverage : signal === 'mutation' ? config.mutation : config.staticAnalysis?.find(s => signal === 'static-'+s.run);
  const command = config.commands.find(c => c.id === spec?.run);
  if (!command) throw Error('No configured producer for '+signal+' on '+file+'. Check the audit configuration and language coverage.');
  const declared = (command.artifacts ?? []).map(name => sourcePath(name,config.root));
  const args = command.argv.map(arg => {
    const valueAt = arg.startsWith('-') ? arg.indexOf('=') + 1 : 0;
    const value = arg.slice(valueAt);
    return { arg, valueAt, value, index:declared.findIndex(name => resolve(config.root,name) === resolve(config.root,value)) };
  });
  const isolated = declared.some((name,index) => existsSync(resolve(config.root,name)) && !args.some(a => a.index === index));
  const cwd = isolated ? resolve(output,'checkout') : config.root;
  const artifacts = declared.map((name,index) => isolated || !output || !args.some(a => a.index === index)
    ? name : relative(cwd,resolve(output,index+'-'+basename(name))));
  // A command can mix fixed destinations and explicit ones. Rebase its absolute
  // output arguments too, or an isolated suite still writes into the original checkout.
  const argv = args.map(({arg,valueAt,value,index}) => index < 0 ? arg :
    arg.slice(0,valueAt) + (isAbsolute(value) ? resolve(cwd,artifacts[index]) : artifacts[index]));
  const scope = isolated ? 'Entire configured suite in a disposable checkout with a copy of installed Node dependencies.'
    : 'Entire configured suite or scan in '+cwd+'.';
  return { ...command, argv, artifacts, isolated, scope:scope+' '+command.note };
}

// Fixed-output suites need their own working tree: preserve the original artifact
// even if the command fails or a second reviewer starts another runner.
async function copyCheckout(root:string, destination:string, outputs:readonly string[]) {
  await promisify(execFile)('git',['clone','--quiet','--shared','--no-checkout','--',root,destination]);
  await promisify(execFile)('git',['-C',destination,'read-tree','HEAD']);
  const paths = git({root,raw:true},'ls-files','--cached','--others','--exclude-standard','-z').split('\0').filter(Boolean);
  const canonicalRoot = await realpath(root);
  for (const path of paths) {
    if (outputs.includes(path) || excludedSourcePath(path) || path.startsWith('.agents/screenshots/') || !existsSync(resolve(root,path))) continue;
    const from = resolve(root,path), to = resolve(destination,path);
    if (!(await lstat(from)).isFile() || await realpath(from) !== resolve(canonicalRoot,path)) continue;
    await mkdir(dirname(to),{recursive:true}); await copyFile(from,to,constants.COPYFILE_FICLONE);
  }
  if (existsSync(resolve(root,'node_modules'))) await cp(resolve(root,'node_modules'),resolve(destination,'node_modules'),{recursive:true,verbatimSymlinks:true,mode:constants.COPYFILE_FICLONE});
}

async function measure(config: AuditConfig, report: Report, path: string, signal: string, out: string, plan: Plan) {
  const file = report.files.find(f => f.path === path);
  if (!file) throw Error('File outside captured source.');
  const wholeScan = signal === 'metrics' || signal === 'duplicates' || signal === 'coverage' || signal === 'mutation' || signal.startsWith('static-');
  function checkInputs(root: string) {
    const matches = wholeScan ? sourceDigest(inventory({...config,root})) === report.sourceDigest
      : digest(readSourceBytes(root,path)) === file!.sha256;
    if (!matches) throw Error('Audited inputs changed. Collect a current snapshot before measuring.');
  }
  checkInputs(config.root);
  mkdirSync(out,{recursive:true});
  if (plan.list) writeFileSync(plan.list.path,plan.list.contents);
  const cwd = plan.isolated ? resolve(out,'checkout') : config.root;
  if (plan.isolated) {
    await copyCheckout(config.root,cwd,plan.artifacts ?? []);
    checkInputs(cwd);
  }
  const run = await captureCommand(plan,cwd,out);
  const receipt = resolve(out,'run.json');
  try {
    checkInputs(cwd);
    if (plan.isolated) checkInputs(config.root);
  } catch (error) {
    writeFileSync(receipt,JSON.stringify({...run,path,signal,cwd,inputError:String(error)},null,2));
    throw Error(String(error)+' See '+receipt);
  }
  writeFileSync(receipt,JSON.stringify({...run, sourceDigest:report.sourceDigest, commit:report.commit, path, signal, cwd},null,2));
  const evidence = resolve(out,run.log);
  if (run.status !== 'passed' && !(signal.startsWith('static-') && run.status === 'failed')) throw Error('Producer '+run.status+' (exit '+run.exitCode+'). '+run.note+' See '+receipt);
  const captured = {...config, root:cwd, output:out};
  const artifactPath = (name:string) => {
    const original = config.commands.find(c => c.id === plan.id);
    const index = original?.artifacts?.findIndex(a => sourcePath(a,config.root) === sourcePath(name,config.root)) ?? -1;
    return plan.artifacts?.[index] ?? sourcePath(name,config.root);
  };
  let result: string;
  if (signal === 'metrics' || signal === 'duplicates') {
    const code = importCode({...config,output:out},[run],report.files);
    const functions = code.data.readings.get(path);
    if (!functions) throw Error('Unmeasured. '+code.limitations.join(' '));
    result = signal==='duplicates'
      ? code.data.duplicates.filter(g=>g.locations.some(l=>l.path===path)).length+' duplicate groups.'
      : functionSummary(functions);
  } else if (signal === 'churn') result = readFileSync(evidence,'utf8').trim()+' commits in '+config.churnDays+' days.';
  else if (signal === 'coverage' && config.coverage) {
    const coverage = { ...config.coverage, path: artifactPath(config.coverage.path) };
    const imported = importCoverage({...captured, coverage},[run]);
    const row = imported.data.find(f=>f.path === path);
    result = row ? Object.entries(row.metrics).map(([key,count])=>key+': '+(count && count.total > 0 ? count.covered+'/'+count.total : 'unmeasured')).join(', ') : 'The suite returned no coverage for this file. '+imported.limitations.join(' ');
  } else if (signal === 'provenance') {
    const blame = parseBlame(readFileSync(evidence,'utf8'));
    const origins = historicalOrigins(config,blame.map(c=>c.sha).filter(sha=>!/^0+$/.test(sha)),git);
    const cuts = new Set(cutCommits(config.root));
    const counts = countBlame(blame.filter(c=>!cuts.has(c.sha)),origins);
    const older = blame.filter(c=>cuts.has(c.sha)).reduce((n,c)=>n+c.count,0);
    result = (older ? older+' lines at or before the point where Git history is cut are unmeasured. ' : '')+counts.agent+' agent lines, '+counts.human+' human, '+counts.unknown+' unknown, '+counts.uncommitted+' uncommitted.';
  } else if (signal === 'mutation' && config.mutation) {
    const mutation = {...config.mutation,path:artifactPath(config.mutation.path)};
    const imported = importMutation({...captured,mutation},[run],report.files);
    const counts = imported.data.get(path);
    result = counts ? counts.killed+' killed, '+counts.survived+' survived, '+counts.noCoverage+' uncovered.' : 'No mutants recorded for this file. '+imported.limitations.join(' ');
  } else if (signal.startsWith('static-')) {
    const spec = config.staticAnalysis?.find(s => s.run === plan.id);
    const adapter = spec?.artifact ? {...spec, artifact:artifactPath(spec.artifact)} : spec;
    const imported = importStaticAnalysis({...captured,staticAnalysis:adapter ? [adapter] : []},[run],report.files);
    const tool = imported.tools[0];
    const findings = imported.data.filter(f => f.locations.some(l=>l.path === path));
    const messages = findings.map(f=>f.rule+': '+f.message);
    if (tool.status === 'passed' && tool.paths && !tool.paths.includes(path)) messages.unshift('File outside scan scope or skipped.');
    if (tool.status !== 'passed') messages.unshift('Partial scan (exit '+run.exitCode+'). '+tool.detail);
    result = messages.join('\n') || 'No diagnostics reported for this file; verify the scanner scope.';
  } else result = 'Producer completed. Captured evidence: '+run.artifacts.map(a=>resolve(out,a.path)).join(', ');
  return { result,evidence:receipt,finishedAt:run.finishedAt };
}

// Only the explicitly selected config supplies commands. Browser requests select
// captured files and producer ids. Confirmation tokens bind the displayed argv.
export function liveServer(config: AuditConfig, report: Report, html: string) {
  if (resolve(config.root) !== resolve(report.root)) throw Error('Config and report refer to different checkouts.');
  const artifacts = new Map(report.runs.flatMap(run=>[[run.log,run.logSha256] as const,...run.artifacts.map(a=>[a.path,a.sha256] as const)]));
  const pending = new Map<string,{path:string;signal:string;out:string;plan:Plan}>();
  let busy = false;
  const server = createServer(async (req,res) => {
    const addr = server.address();
    const host = addr && typeof addr !== 'string' && '127.0.0.1:'+addr.port;
    const json = (status:number,value:unknown) => { res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'}); res.end(JSON.stringify(value)); };
    if (!host || req.headers.host !== host) return json(403,'Invalid host');
    const origin = 'http://'+host;
    let url:URL;
    try { url = new URL(req.url ?? '/',origin); } catch { return json(400,'Invalid request'); }
    if (req.method === 'GET' && ['/', '/index.html'].includes(url.pathname)) {
      res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Referrer-Policy':'no-referrer','X-Frame-Options':'DENY'}); res.end(html); return;
    }
    if (req.method === 'GET') {
      try {
        const file = decodeURIComponent(url.pathname.slice(1));
        const hash = artifacts.get(file);
        if (!hash && !['report.json','config.json','snapshot.json'].includes(file)) return json(404,'Unknown artifact');
        const bytes = readSourceBytes(config.output,file);
        if (hash && digest(bytes) !== hash) return json(409,'Evidence changed');
        res.writeHead(200,{'Content-Type':'text/plain; charset=utf-8','X-Content-Type-Options':'nosniff','Content-Security-Policy':"sandbox; default-src 'none'"}); res.end(bytes); return;
      } catch { return json(404,'Artifact unavailable'); }
    }
    if (req.method !== 'POST' || req.headers.origin !== origin || req.headers['x-repo-lens'] !== report.sourceDigest) return json(403,'Open the local runner report.');
    try {
      if (url.pathname === '/plan') {
        const path = url.searchParams.get('path') ?? '', signal = url.searchParams.get('signal') ?? '';
        if (!report.files.some(f=>f.path === path)) throw Error('File outside captured source.');
        const token = randomUUID(), out = resolve(config.root,'.agents/screenshots/repo-lens-live',token);
        const plan = measurementPlan(config,path,signal,out,report.files,report);
        if (pending.size >= 32) pending.delete(pending.keys().next().value!);
        pending.set(token,{path,signal,out,plan});
        return json(200,{token,argv:plan.argv,scope:plan.scope,cwd:plan.isolated ? resolve(out,'checkout') : config.root});
      }
      if (url.pathname !== '/measure') return json(404,'Unknown endpoint');
      const token = url.searchParams.get('token') ?? '', request = pending.get(token);
      if (!request) return json(409,'Preview the command again.');
      if (busy) return json(409,'A measurement is running. Try again after it finishes.');
      pending.delete(token); busy = true;
      let result: Awaited<ReturnType<typeof measure>>;
      try { result = await measure(config,report,request.path,request.signal,request.out,request.plan); }
      finally {
        try { if (request.plan.isolated) await rm(resolve(request.out,'checkout'),{recursive:true,force:true}); }
        finally { busy = false; }
      }
      return json(200,result);
    } catch(error) { return json(422,error instanceof Error ? error.message : String(error)); }
  });
  return server;
}
import {bflogCommand} from './bundled.mts';
