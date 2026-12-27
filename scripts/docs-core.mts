import { matchesGlob } from 'node:path';
import type { DocClaim, Documentation } from './model.mts';

type DocFile = Readonly<{ path: string; source: string }>;
type References = Readonly<{ paths: ReadonlySet<string>; scripts: ReadonlySet<string> | null; targets: ReadonlySet<string> | null }>;
type Reference = Omit<DocClaim,'doc' | 'line'>;

function pathClaim(text: string, paths: ReadonlySet<string>): Reference | 'excluded' | null {
  const path = text.replace(/:\d+$/,'');
  const extension = /^.+\.[\w-]+$/.test(path);
  if (!path.includes('/') && !extension && !/^localhost(?:$|:)/.test(text)) return null;
  if (/^[\\/@]|^[^/]*:|[\s*{?<>$]/.test(path) || (!extension && /[\["]/.test(path)) || /^(?:localhost|(?:\d+\.){3}\d+)$/.test(path)) return 'excluded';
  const resolves = paths.has(path.replace(/^\.\//,'').replace(/\/$/,''));
  if (!resolves && (/^[^/]+\.(?:json|html|css|js|log|lock)$/.test(path) || /^[\w-]+\/[\w-]+$/.test(path))) return 'excluded';
  return {kind:'path',text,resolves};
}

const builtins = new Set(['run','install','add','ci','init','exec','dlx','publish','link','why']);
function commands(code: string, refs: References): Reference[] {
  const pattern = /(?:^|&&|\|\||;|\|)\s*(?:\$\s+)?((npm\s+run|(?:yarn|pnpm)(?:\s+run)?|make)\s+([\w][\w.:-]*))(?=\s|$|[;&|])/g;
  // A command separator inside a quoted argument cannot start a second invocation.
  const literal = code.replace(/"(?:\\.|[^"\\])*(?:"|$)|'[^']*(?:'|$)|\\./g,'#');
  return [...literal.matchAll(pattern)].flatMap(([,text,command,name]): Reference[] => {
    if (command === 'make') return refs.targets ? [{kind:'make-target',text,resolves:refs.targets.has(name)}] : [];
    if (!refs.scripts || (builtins.has(name) && /^(pnpm|yarn)$/.test(command))) return [];
    if (/^npm\s+run$/.test(command) && name === 'test' && !refs.scripts.has(name)) return [];
    return [{kind:'npm-script',text,resolves:refs.scripts.has(name)}];
  });
}

function claimsForFile(doc: DocFile, refs: References, ignore:readonly string[]) {
  // A longer fence can contain a shorter fence as literal example text.
  let fence = '', fenceDepth = 0, excluded = 0;
  const claims = doc.source.split(/\r?\n/).flatMap((raw,index) => {
    const prefix = raw.match(/^(?: {0,3}> ?)+/)?.[0] ?? '';
    const depth = prefix.split('>').length-1, line = raw.slice(prefix.length);
    if (depth < fenceDepth) fence = '';
    const marker = line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
    if (fence) {
      if (depth === fenceDepth && marker?.[1].startsWith(fence) && !marker[2].trim()) { fence = ''; return []; }
      return commands(line,refs).map(claim => ({doc:doc.path,line:index+1,...claim}));
    }
    if (marker) { fence = marker[1]; fenceDepth = depth; return []; }
    const spans = line.matchAll(/(?<!`)(`+)(?!`)(.*?)\1(?!`)/g);
    return [...spans].flatMap(([,ticks,code]) => {
      if (ticks.length !== 1) return [];
      const path = pathClaim(code,refs.paths);
      if (path === 'excluded') excluded++;
      return [...commands(code,refs),...(path && path !== 'excluded' ? [path] : [])];
    }).map(claim => ({doc:doc.path,line:index+1,...claim}));
  }).filter(claim => {
    const skip = ignore.some(glob => matchesGlob(claim.text,glob));
    if (skip && claim.kind === 'path') excluded++;
    return !skip;
  });
  return {claims,excluded};
}

export function documentationClaims(docs: readonly DocFile[], { tracked, scripts, targets, ignore = [] }: Readonly<{ tracked: readonly string[]; scripts: readonly string[] | null; targets: readonly string[] | null; ignore?: readonly string[] }>): Documentation | null {
  if (!docs.length) return null;
  const paths = new Set(tracked.flatMap(path => {
    const parts = path.split('/');
    return parts.map((_,i) => parts.slice(0,i+1).join('/'));
  }));
  const refs = {paths,scripts:scripts && new Set(scripts),targets:targets && new Set(targets)};
  const readings = docs.map(doc => claimsForFile(doc,refs,ignore));
  return {files:docs.map(doc => doc.path),claims:readings.flatMap(r => r.claims),excluded:readings.reduce((n,r) => n+r.excluded,0)};
}
