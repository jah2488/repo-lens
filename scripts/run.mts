import { spawn, execFileSync } from 'node:child_process';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, realpathSync, statSync, writeFileSync, writeSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { digest, sourcePath } from './core.mts';
import type { CommandSpec, Run } from './model.mts';

type GitInput = string | Readonly<{root:string;input?:string;raw?:boolean}>;
export type GitText = (cwd:GitInput,...args:string[]) => string;
export function git(cwd:Readonly<{root:string;input:string;bytes:true}>,...args:string[]):Buffer;
export function git(cwd:GitInput,...args:string[]):string;
export function git(cwd:GitInput | Readonly<{root:string;input:string;bytes:true}>,...args:string[]):string | Buffer {
  const options = typeof cwd === 'string' ? {root:cwd} : cwd;
  const {root,input} = options;
  const bytes = execFileSync('git',['--no-replace-objects','-C',root,...args],{maxBuffer:64*1024*1024,input,stdio:[input === undefined ? 'ignore' : 'pipe','pipe','pipe']});
  if ('bytes' in options) return bytes;
  const text = bytes.toString('utf8');
  return options.raw ? text : text.trimEnd();
}

// The commits where a shallow history ends. Git shows each as if it had added everything before it.
export function cutCommits(root:string):readonly string[] {
  const path = resolve(root,git(root,'rev-parse','--git-path','shallow'));
  return existsSync(path) ? readFileSync(path,'utf8').split('\n').filter(Boolean) : [];
}

export const gitRaw:GitText = (cwd,...args) => git({...(typeof cwd === 'string' ? {root:cwd} : cwd),raw:true},...args);

export function readSourceBytes(root: string, path: string): Buffer {
  const safe = sourcePath(path, root);
  const full = resolve(root, safe);
  if (realpathSync(full) !== resolve(realpathSync(root), safe)) throw new Error(`Source symlink excluded: ${path}`);
  if (!statSync(full).isFile()) throw new Error(`Not a source file: ${path}`);
  return readFileSync(full);
}

export const readSource = (root: string, path: string): string => readSourceBytes(root, path).toString('utf8');

export function validateRuns(runs:readonly Run[]) {
  for (const {id,status,exitCode} of runs) {
    const failedCode = exitCode === null || (Number.isInteger(exitCode) && exitCode !== 0);
    if ((status === 'passed' && exitCode !== 0) || (status === 'failed' && !failedCode))
      throw Error(`Run ${id} has inconsistent status ${status} and exit code ${exitCode}.`);
  }
}

export async function captureCommand(spec: CommandSpec, root: string, output: string, blockedReason?: string): Promise<Run> {
  if (!/^[a-z0-9-]+$/.test(spec.id) || !spec.argv.length) throw new Error('Command requires a safe id and argv');
  if (blockedReason) {
    const log = `evidence/${spec.id}.log`, now = new Date().toISOString();
    mkdirSync(resolve(output, 'evidence'), { recursive: true });
    const note = `Not executed: ${blockedReason}`;
    writeFileSync(resolve(output, log), note, { flag: 'wx' });
    return { id: spec.id, command: spec.argv, startedAt: now, finishedAt: now, exitCode: null, status: 'blocked', note, log, logSha256: digest(note), artifacts: [] };
  }
  const artifacts = (spec.artifacts ?? []).map(path => resolve(root, sourcePath(path, root)));
  for (const path of artifacts) if (existsSync(path)) throw new Error(`Artifact already exists; use a fresh run path: ${path}`);
  for (const path of artifacts) mkdirSync(dirname(path), { recursive: true });
  mkdirSync(resolve(output, 'evidence'), { recursive: true });
  const log = `evidence/${spec.id}.log`;
  if (existsSync(resolve(output, log))) throw new Error(`Run already exists: ${spec.id}`);
  const fd = openSync(resolve(output, log), 'wx');
  const startedAt = new Date().toISOString();
  const env = Object.fromEntries(['PATH', 'HOME', 'TMPDIR', 'LANG', 'SYSTEMROOT'].flatMap(key => process.env[key] === undefined ? [] : [[key, process.env[key]!]]));
  const outcome = await new Promise<{ code: number | null; error: string }>(done => {
    const child = spawn(spec.argv[0], spec.argv.slice(1), { cwd: root, env: { ...env, CI: '1', NO_COLOR: '1' }, stdio: ['ignore', 'pipe', 'pipe'], detached: process.platform !== 'win32' });
    // Only the parent holds the log descriptor; inherited pipes keep the timeout alive.
    child.stdout.on('data', (bytes: Buffer) => writeSync(fd, bytes));
    child.stderr.on('data', (bytes: Buffer) => writeSync(fd, bytes));
    let error = '';
    let hardStop: ReturnType<typeof setTimeout> | undefined;
    const stop = (signal: NodeJS.Signals) => {
      try { if (child.pid && process.platform !== 'win32') process.kill(-child.pid, signal); else child.kill(signal); } catch { /* Process may have exited between the timer and signal. */ }
    };
    const timer = setTimeout(() => {
      error = 'Command timed out'; stop('SIGTERM');
      hardStop = setTimeout(() => { stop('SIGKILL'); child.stdout.destroy(); child.stderr.destroy(); }, 5000);
    }, (spec.timeoutSeconds ?? 600) * 1000);
    child.on('error', failure => { error = failure.message; });
    child.on('close', code => { clearTimeout(timer); clearTimeout(hardStop); done({ code, error }); });
  });
  closeSync(fd);
  const copied = artifacts.filter(path => existsSync(path)).map((path, index) => {
    const target = `evidence/${spec.id}-${index}-${basename(path)}`;
    const bytes = readSourceBytes(root, path);
    writeFileSync(resolve(output, target), bytes, { flag: 'wx' });
    return { path: target, sourcePath: sourcePath(path, root), sha256: digest(bytes) };
  });
  const missing = copied.length !== artifacts.length;
  return { id: spec.id, command: spec.argv, startedAt, finishedAt: new Date().toISOString(), exitCode: outcome.code,
    status: outcome.error || (missing && outcome.code === 0) ? 'blocked' : outcome.code === 0 ? 'passed' : 'failed',
    note: [spec.note, outcome.error, missing ? 'Expected artifact was not produced.' : ''].filter(Boolean).join(' '), log, logSha256: digest(readFileSync(resolve(output, log))), artifacts: copied };
}
