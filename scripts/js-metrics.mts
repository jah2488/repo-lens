import ts from 'typescript';
import { scoreFunction } from './flog-score.mts';

export function analyzeJavaScript(path: string, source: string) {
  const kind = path.endsWith('.tsx') ? ts.ScriptKind.TSX : path.endsWith('.jsx') ? ts.ScriptKind.JSX : /\.[cm]?ts$/.test(path) ? ts.ScriptKind.TS : ts.ScriptKind.JS;
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true, kind);
  const lineStarts = [0, ...Array.from(source.matchAll(/\n/g), match => match.index + 1)];
  const lineAt = (position: number) => {
    let lo = 0, hi = lineStarts.length;
    while (lo + 1 < hi) { const mid = (lo + hi) >>> 1; if (lineStarts[mid] <= position) lo = mid; else hi = mid; }
    return lo + 1;
  };
  type BodyFunction = ts.FunctionDeclaration | ts.FunctionExpression | ts.ArrowFunction | ts.MethodDeclaration | ts.GetAccessorDeclaration | ts.SetAccessorDeclaration | ts.ConstructorDeclaration;
  const functions: BodyFunction[] = [];
  function visit(node: ts.Node): void {
    if ((ts.isFunctionDeclaration(node) || ts.isFunctionExpression(node) || ts.isArrowFunction(node) || ts.isMethodDeclaration(node) || ts.isGetAccessorDeclaration(node) || ts.isSetAccessorDeclaration(node) || ts.isConstructorDeclaration(node)) && node.body) functions.push(node);
    ts.forEachChild(node, visit);
  }
  visit(file);
  return functions.map(node => {
    const start = node.getStart(file);
    const parentName = ts.isVariableDeclaration(node.parent) || ts.isPropertyAssignment(node.parent) ? node.parent.name : undefined;
    // A computed name can hold a whole text.
    return { name: (node.name?.getText(file) ?? parentName?.getText(file) ?? `(anonymous at ${lineAt(start)})`).slice(0, 500), line: lineAt(start), endLine: lineAt(node.end), flog: scoreFunction(file, node, lineAt) };
  });
}
