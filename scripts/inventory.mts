import ts from 'typescript';
import { digest } from './core.mts';
import { matchesGlob } from 'node:path';
import type { AuditConfig, TestExample } from './model.mts';

export function scopedPaths(config: AuditConfig, paths: readonly string[]): string[] {
  const excludes = ['.agents/**', '.claude/**', '.git/**', '**/node_modules/**', ...(config.exclude ?? [])];
  return [...new Set(paths)].filter(path => path && !excludes.some(glob => matchesGlob(path, glob)) && [...config.source, ...config.tests, ...(config.support ?? [])].some(glob => matchesGlob(path, glob))).sort();
}

export function extractTests(path: string, source: string, { classification, testNames = [] }: Readonly<{ classification?: { type: string; reason: string }; testNames?: readonly string[] }> = {}): TestExample[] {
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true, /\.[cm]?tsx?$/.test(path) ? ts.ScriptKind.TS : ts.ScriptKind.JS);
  const names = new Set(['test', 'it', ...testNames]);
  for (const statement of file.statements) {
    if (ts.isImportDeclaration(statement) && statement.importClause?.namedBindings && ts.isNamedImports(statement.importClause.namedBindings)) {
      for (const binding of statement.importClause.namedBindings.elements) if (['test', 'it'].includes((binding.propertyName ?? binding.name).text)) names.add(binding.name.text);
    }
  }
  function walk(node: ts.Node, contexts: readonly string[] = []): TestExample[] {
    if (ts.isCallExpression(node)) {
      const expression = node.expression.getText(file);
      const parts = expression.split('.');
      const framework = names.has(parts[0]) || ['describe', 'suite'].includes(parts[0]) || contexts.includes(parts[0]);
      const skipOption = node.arguments.some(arg => ts.isObjectLiteralExpression(arg) && arg.properties.some(property => ts.isPropertyAssignment(property) && (ts.isIdentifier(property.name) || ts.isStringLiteralLike(property.name)) && ['skip', 'todo'].includes(property.name.text) && (property.initializer.kind === ts.SyntaxKind.TrueKeyword || ts.isStringLiteralLike(property.initializer) && property.initializer.text.length > 0)));
      if (framework && (parts.some(part => ['skip', 'todo'].includes(part)) || skipOption)) return [];
      const valid = names.has(parts[0]) && parts.slice(1).every(part => ['only', 'serial', 'concurrent'].includes(part)) || contexts.includes(parts[0]) && parts.length === 2 && parts[1] === 'test';
      const title = node.arguments[0];
      const body = node.arguments.find(arg => ts.isArrowFunction(arg) || ts.isFunctionExpression(arg));
      if (valid && title && ts.isStringLiteralLike(title) && body) {
        const line = source.slice(0, node.getStart(file)).split('\n').length;
        const endLine = source.slice(0, node.end).split('\n').length;
        const nestedContexts = [...contexts, ...(ts.isArrowFunction(body) || ts.isFunctionExpression(body) ? body.parameters.filter(param => ts.isIdentifier(param.name)).map(param => param.name.getText(file)) : [])];
        return [{ id: digest(`${path}:${line}:${title.text}`).slice(0, 16), path, name: title.text, line, endLine,
          type: classification?.type ?? 'unclassified', classification: classification?.reason ?? 'Agent classification required; framework alone does not establish test level.' }, ...walk(body, nestedContexts)];
      }
    }
    const results: TestExample[] = [];
    ts.forEachChild(node, child => { results.push(...walk(child, contexts)); });
    return results;
  }
  return walk(file);
}
