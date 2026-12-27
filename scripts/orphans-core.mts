import { matchesGlob } from 'node:path';
import ts from 'typescript';
import type { ImportInventory, Orphans, SourceFile } from './model.mts';

export type PackageManifest = Readonly<{ main?: unknown; module?: unknown; bin?: unknown; exports?: unknown; scripts?: unknown }>;
const values = (field: unknown): readonly unknown[] => field && typeof field === 'object' ? Object.values(field) : [];
function leaves(field: unknown): string[] {
  return typeof field === 'string' ? [field] : values(field).flatMap(leaves);
}
function manifestEntries(pkg: PackageManifest): ReadonlySet<string> {
  const scripts = values(pkg.scripts).flatMap(command => typeof command === 'string' ? command.split(/\s+/) : []);
  const paths = [pkg.main,pkg.module,...leaves(pkg.bin),...leaves(pkg.exports),...scripts];
  return new Set(paths.filter((p): p is string => typeof p === 'string').map(p => p.replace(/^\.\//,'')));
}

function pathLiterals(file:SourceFile, paths:ReadonlySet<string>):readonly string[] {
  const found = new Set<string>();
  const take = (value:string) => { if (value !== file.path && paths.has(value)) found.add(value); };
  if (/\.[cm]?[jt]sx?$/.test(file.path)) {
    // The parser separates actual literals from comments, interpolation and quoted example code.
    const visit = (node:ts.Node) => {
      if (ts.isStringLiteralLike(node)) {
        const parent = node.parent;
        const specifier = (ts.isImportDeclaration(parent) || ts.isExportDeclaration(parent)) && parent.moduleSpecifier === node;
        if (!specifier && !ts.isExternalModuleReference(parent)) take(node.text);
      }
      ts.forEachChild(node,visit);
    };
    visit(ts.createSourceFile(file.path,file.source,ts.ScriptTarget.Latest,true));
  } else {
    const literals = /<!--[^]*?-->|\/\*[^]*?\*\/|(?:^|\s)#.*|"((?:\\.|[^"\\\r\n])*)"|'((?:\\.|[^'\\\r\n])*)'/gm;
    for (const match of file.source.matchAll(literals)) take(match[1] ?? match[2] ?? '');
  }
  return [...found];
}

export function orphanCandidates(files: readonly SourceFile[], imports: ImportInventory, { pkg, globs }: Readonly<{ pkg: PackageManifest; globs: readonly string[] }>): Orphans | null {
  const paths = files.filter(f => f.role === 'source').map(f => f.path).sort();
  const scanned = paths.filter(path => imports.get(path) != null);
  if (!scanned.length) return null;
  const unscanned = paths.filter(path => imports.get(path) == null);
  const named = manifestEntries(pkg);
  const scannedPaths = new Set(scanned);
  const literalEntries = [...new Set(files.filter(f => imports.has(f.path)).flatMap(f => pathLiterals(f,scannedPaths)))].sort();
  const entries = new Set([...literalEntries,...scanned.filter(path => named.has(path) || globs.some(glob => matchesGlob(path,glob)))]);
  const imported = new Set([...imports].flatMap(([from,sites]) => (sites ?? []).flatMap(site => site.resolved && site.resolved !== from ? [site.resolved] : [])));
  const candidates = scanned.filter(path => !entries.has(path) && !imported.has(path))
    .map(path => ({path,reason:'No other inventory file has a resolved static runtime import of this file.'}));
  return {candidates,entries:entries.size,literalEntries,unscanned};
}
