import { closeSync, lstatSync, mkdirSync, openSync, renameSync, unlinkSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { git, type GitText } from './run.mts';
import type { AuditConfig, Report } from './model.mts';

type StateConfig = Pick<AuditConfig, 'root' | 'state' | 'fixes'>;
type StateFile<T> = Readonly<{ local: string; raw: Buffer | undefined; working: T | null; committed: T | undefined }>;

function location(config: StateConfig, name: string) {
  const alias = name === 'fixes.json' ? config.fixes : undefined;
  const configured = alias ?? config.state ?? '.repo-lens';
  const base = relative(config.root, resolve(config.root, configured));
  const local = alias === undefined ? relative(config.root, resolve(config.root, base, name)) : base;
  const invalid = () => new Error('State must be a relative path inside the audited root');
  if (!configured || isAbsolute(configured) || base === '..' || base.startsWith('..' + sep) || isAbsolute(base) || !name || name === '.' || name === '..' || basename(name) !== name) throw invalid();
  // Check each component, including dangling links, before reading or creating the file.
  let path = resolve(config.root);
  for (const part of local.split(sep)) {
    path = resolve(path, part);
    const stat = lstatSync(path, { throwIfNoEntry: false });
    if (stat?.isSymbolicLink() || (path === resolve(config.root, local) && stat && stat.nlink > 1)) throw invalid();
  }
  return { path, local: local.split(sep).join('/'), directory: alias === undefined ? base.split(sep).join('/') : undefined };
}

function workingBytes(path: string): Buffer | undefined {
  try { return readFileSync(path); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined; throw error; }
}

function objectFrom<T>(raw: string): T {
  const value = JSON.parse(raw);
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Expected a state file containing a JSON object');
  return value as T;
}

function stateBytes(config: StateConfig, report: Pick<Report, 'files'>, name: string) {
  const { path, local, directory } = location(config, name);
  const file = local.toLowerCase(), dir = directory?.toLowerCase();
  if (report.files.some(({ path }) => {
    const audited = path.toLowerCase();
    return audited === file || (dir !== undefined && (!dir || audited === dir || audited.startsWith(dir + '/')));
  })) throw new Error(`State file ${local} is inside the audited source. Exclude the state from the source scope.`);
  return {local,raw:workingBytes(path)};
}

export function readDerived<T>(config: StateConfig, report: Pick<Report,'files'>, name: string) {
  const {local,raw} = stateBytes(config,report,name);
  try { return {local,raw,working:raw ? objectFrom<T>(raw.toString('utf8')) : null}; }
  catch { return {local,raw,working:null}; }
}

function committedPath(root:string,local:string,run:GitText) {
  try { run(root,'cat-file','-e','HEAD:./'+local); return true; }
  catch (error) {
    // Git uses the same exit code for a missing path and an unreadable tree.
    try { return run(root,'--literal-pathspecs','ls-tree','--name-only','-z','HEAD','--',local) !== ''; }
    catch {
      try { run(root,'rev-parse','--verify','--quiet','HEAD'); }
      catch (head) {
        if ((head as {status?:number}).status === 1 || String(head).includes('not a git repository')) return false;
      }
      throw Error('Cannot verify committed '+local+': '+String(error));
    }
  }
}

export function readState<T>(config: StateConfig, report: Pick<Report, 'files'>, name: string, run:GitText = git): StateFile<T> {
  const {local,raw} = stateBytes(config,report,name);
  const working = raw === undefined ? null : objectFrom<T>(raw.toString('utf8'));
  if (!committedPath(config.root,local,run)) return {local,raw,working,committed:undefined};
  let shown: string;
  try { shown = run(config.root, 'show', `HEAD:./${local}`); }
  catch (error) { throw Error('Cannot read committed '+local+': '+String(error)); }
  // A conventions file containing only proposals can be removed. Its reader checks the confirmed rules at HEAD.
  if (working === null && name !== 'conventions.json') throw new Error(`State file ${local} was deleted. Restore it from HEAD.${name === 'fixes.json' ? ' Withdraw fixes instead of deleting them.' : ''}`);
  try { return { local, raw, working, committed: objectFrom<T>(shown) }; }
  catch { throw new Error(`The committed ${name === 'fixes.json' ? 'fix ledger' : name} at HEAD:${local} is not valid JSON for this state file`); }
}

/** Apply the caller's completed report updates, keeping other top-level fields. */
export type StateUpdate = Readonly<{ value: Readonly<Record<string, unknown>>; expected: Buffer | undefined; mode?: 'merge' | 'replace' }>;
export function writeState(config: StateConfig, name: string, { value, expected, mode = 'merge' }: StateUpdate): void {
  const { path } = location(config, name);
  const changed = () => new Error('state changed during collection; run collect again');
  mkdirSync(dirname(path), { recursive: true });
  // Serializing the comparison and replacement prevents two collectors from both winning the same comparison.
  const lock = path + '.lock';
  let fd: number;
  try { fd = openSync(lock, 'wx', lstatSync(path, { throwIfNoEntry: false })?.mode ?? 0o666); }
  // The lock is held only for this function's few synchronous steps, so one that lingers was left by a collector killed mid-write.
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw new Error(`Another collector is writing ${name}, or one was killed mid-write. If none is running, delete ${lock} and run collect again.`); throw error; }
  let replaced = false;
  try {
    const raw = workingBytes(path);
    if (raw === undefined ? expected !== undefined : !expected || !raw.equals(expected)) throw changed();
    const current = raw?.toString('utf8');
    const next = JSON.stringify({ ...(mode === 'replace' || current === undefined ? {} : objectFrom<object>(current)), ...value }, null, 2) + '\n';
    if (next === current) return;
    writeFileSync(fd, next);
    renameSync(lock, path);
    replaced = true;
  } finally {
    closeSync(fd);
    if (!replaced) unlinkSync(lock);
  }
}
