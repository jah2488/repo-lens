import ts from 'typescript';
import type { FlogContribution, FlogMetric } from './model.mts';

export const FLOG_VERSION = 'flog-ts/1' as const;

type Depth = Readonly<{ control: number; call: number }>;
type Addition = Depth & Readonly<{ node: ts.Node; category: FlogContribution['category']; reason: string; weight?: number }>;

export function scoreFunction(file: ts.SourceFile, fn: ts.FunctionLikeDeclaration, lineAt: (position: number) => number): FlogMetric {
  const contributions: FlogContribution[] = [];
  const position = (offset: number) => ({ line: lineAt(offset), column: offset - file.text.lastIndexOf('\n', offset - 1) });
  const add = ({ node, category, reason, control, call, weight = 1 }: Addition) => {
    const start = position(node.getStart(file)), end = position(node.end);
    contributions.push({ category, reason, ...start, endLine: end.line, endColumn: end.column, weight, controlDepth: control, callDepth: call, points: weight * (1 + control / 10 + call / 5) });
  };
  const fallback = (node: ts.Node, value: ts.Expression, depth: Depth) => {
    add({ node, category: 'branches', reason: 'binding default', ...depth });
    visit(value, depth.control, depth.call);
  };
  function bind(node: ts.Node, control: number, call: number): void {
    if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isTypeAssertionExpression(node) || ts.isNonNullExpression(node) || ts.isSatisfiesExpression(node)) bind(node.expression, control, call);
    else if (ts.isObjectBindingPattern(node) || ts.isArrayBindingPattern(node)) {
      node.elements.forEach(element => { if (!ts.isOmittedExpression(element)) bind(element, control, call); });
    } else if (ts.isBindingElement(node)) {
      bind(node.name, control, call);
      if (node.propertyName && ts.isComputedPropertyName(node.propertyName)) visit(node.propertyName.expression, control, call);
      if (node.initializer) fallback(node, node.initializer, { control, call });
    } else if (ts.isArrayLiteralExpression(node)) {
      node.elements.forEach(element => { if (!ts.isOmittedExpression(element)) bind(element, control, call); });
    } else if (ts.isObjectLiteralExpression(node)) {
      node.properties.forEach(property => {
        if (ts.isPropertyAssignment(property)) {
          if (ts.isComputedPropertyName(property.name)) visit(property.name.expression, control, call);
          bind(property.initializer, control, call);
        } else if (ts.isShorthandPropertyAssignment(property)) {
          bind(property.name, control, call);
          if (property.objectAssignmentInitializer) fallback(property, property.objectAssignmentInitializer, { control, call });
        } else if (ts.isSpreadAssignment(property)) bind(property.expression, control, call);
      });
    } else if (ts.isSpreadElement(node)) bind(node.expression, control, call);
    else if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
      bind(node.left, control, call);
      fallback(node, node.right, { control, call });
    } else {
      add({ node, category: 'assignments', reason: 'assignment', control, call });
      if (ts.isPropertyAccessExpression(node)) visit(node.expression, control, call);
      if (ts.isElementAccessExpression(node)) { visit(node.expression, control, call); visit(node.argumentExpression, control, call); }
    }
  }
  function visit(node: ts.Node, control: number, call: number): void {
    if (ts.isTypeNode(node) || ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node) || ts.isClassLike(node)) return;
    if (ts.isFunctionLike(node)) {
      if (node.name && ts.isComputedPropertyName(node.name) && ts.isObjectLiteralExpression(node.parent)) visit(node.name.expression, control, call);
      return;
    }
    if (ts.canHaveModifiers(node) && ts.getModifiers(node)?.some(modifier => modifier.kind === ts.SyntaxKind.DeclareKeyword)) return;
    if (ts.isVariableDeclaration(node)) {
      const loop = ts.isVariableDeclarationList(node.parent) && (ts.isForOfStatement(node.parent.parent) || ts.isForInStatement(node.parent.parent));
      if (node.initializer || loop) bind(node.name, control, call);
      if (node.initializer) visit(node.initializer, control, call);
      return;
    }
    if (ts.isIfStatement(node) || ts.isConditionalExpression(node)) {
      add({ node, category: 'branches', reason: ts.isIfStatement(node) ? 'if' : 'conditional', control, call });
      if (ts.isIfStatement(node)) {
        visit(node.expression, control, call); visit(node.thenStatement, control + 1, call);
        if (node.elseStatement) visit(node.elseStatement, control + 1, call);
      } else { visit(node.condition, control, call); visit(node.whenTrue, control + 1, call); visit(node.whenFalse, control + 1, call); }
      return;
    }
    if (ts.isForStatement(node) || ts.isForOfStatement(node) || ts.isForInStatement(node) || ts.isWhileStatement(node) || ts.isDoStatement(node)) {
      add({ node, category: 'branches', reason: 'loop', control, call });
      if (ts.isForOfStatement(node) && node.awaitModifier) add({ node: node.awaitModifier, category: 'branches', reason: 'await iteration', control, call });
      if ((ts.isForOfStatement(node) || ts.isForInStatement(node)) && !ts.isVariableDeclarationList(node.initializer)) {
        bind(node.initializer, control + 1, call); visit(node.expression, control + 1, call); visit(node.statement, control + 1, call);
      } else ts.forEachChild(node, child => visit(child, control + 1, call));
      return;
    }
    if (ts.isCaseClause(node) || ts.isDefaultClause(node)) {
      add({ node, category: 'branches', reason: ts.isCaseClause(node) ? 'case' : 'default case', control, call });
      if (ts.isCaseClause(node)) visit(node.expression, control, call);
      node.statements.forEach(statement => visit(statement, control + 1, call));
      return;
    }
    if (ts.isCatchClause(node)) {
      add({ node, category: 'branches', reason: 'catch', control, call });
      if (node.variableDeclaration) bindingDefaults(node.variableDeclaration.name, control + 1, call);
      visit(node.block, control + 1, call);
      return;
    }
    if (ts.isCallExpression(node) || ts.isNewExpression(node)) {
      add({ node, category: 'calls', reason: ts.isNewExpression(node) ? 'construction' : 'call', control, call });
      if (ts.isCallExpression(node) && node.questionDotToken) add({ node: node.questionDotToken, category: 'branches', reason: 'optional chain', control, call });
      visit(node.expression, control, call + 1);
      node.arguments?.forEach(argument => visit(argument, control, call + 1));
      return;
    }
    if (ts.isTaggedTemplateExpression(node)) {
      add({ node, category: 'calls', reason: 'tagged template', control, call });
      visit(node.tag, control, call + 1); visit(node.template, control, call + 1);
      return;
    }
    if ((ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) && node.questionDotToken) add({ node: node.questionDotToken, category: 'branches', reason: 'optional chain', control, call });
    if (ts.isAwaitExpression(node) || ts.isYieldExpression(node)) {
      add({ node, category: 'branches', reason: ts.isAwaitExpression(node) ? 'await' : 'yield', control, call });
    }
    if (ts.isBinaryExpression(node)) {
      const operator = node.operatorToken.kind;
      const assignment = operator >= ts.SyntaxKind.FirstAssignment && operator <= ts.SyntaxKind.LastAssignment;
      const logical = [ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.AmpersandAmpersandEqualsToken, ts.SyntaxKind.BarBarEqualsToken, ts.SyntaxKind.QuestionQuestionEqualsToken].includes(operator);
      if (assignment) bind(node.left, control, call);
      if (logical) add({ node: node.operatorToken, category: 'branches', reason: 'short circuit', control, call });
      else if (operator !== ts.SyntaxKind.EqualsToken && operator !== ts.SyntaxKind.CommaToken) add({ node: node.operatorToken, category: 'calls', reason: 'operator', control, call });
      if (!assignment) visit(node.left, control, call);
      visit(node.right, logical ? control + 1 : control, call);
      return;
    }
    if (ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node)) {
      if (ts.isPrefixUnaryExpression(node) && (node.operator === ts.SyntaxKind.MinusToken || node.operator === ts.SyntaxKind.PlusToken) && (ts.isNumericLiteral(node.operand) || ts.isBigIntLiteral(node.operand))) {
        const value = Number(node.operand.text.replace(/n$/, '').replaceAll('_', '')) * (node.operator === ts.SyntaxKind.MinusToken ? -1 : 1);
        if (value !== 0 && value !== -1) add({ node, category: 'calls', reason: 'numeric literal', control, call, weight: 0.25 });
        return;
      }
      const update = node.operator === ts.SyntaxKind.PlusPlusToken || node.operator === ts.SyntaxKind.MinusMinusToken;
      if (update) bind(node.operand, control, call);
      add({ node, category: 'calls', reason: 'operator', control, call });
      if (!update) visit(node.operand, control, call);
      return;
    }
    if (ts.isTypeOfExpression(node) || ts.isVoidExpression(node) || ts.isDeleteExpression(node)) add({ node, category: 'calls', reason: 'operator', control, call });
    if ((ts.isNumericLiteral(node) || ts.isBigIntLiteral(node)) && Number(node.text.replace(/n$/, '').replaceAll('_', '')) !== 0) add({ node, category: 'calls', reason: 'numeric literal', control, call, weight: 0.25 });
    if (ts.isPropertyAssignment(node)) {
      if (ts.isComputedPropertyName(node.name)) visit(node.name.expression, control, call);
      visit(node.initializer, control, call);
      return;
    }
    ts.forEachChild(node, child => visit(child, control, call));
  }
  function bindingDefaults(node: ts.Node, control = 0, call = 0): void {
    if (ts.isBindingElement(node)) {
      if (node.propertyName && ts.isComputedPropertyName(node.propertyName)) visit(node.propertyName.expression, control, call);
      if (node.initializer) { bind(node.name, control, call); fallback(node, node.initializer, { control, call }); }
      else bindingDefaults(node.name, control, call);
    } else if (ts.isObjectBindingPattern(node) || ts.isArrayBindingPattern(node)) node.elements.forEach(child => bindingDefaults(child, control, call));
  }
  for (const parameter of fn.parameters) {
    if (parameter.initializer) { bind(parameter.name, 0, 0); fallback(parameter, parameter.initializer, { control: 0, call: 0 }); }
    else bindingDefaults(parameter.name);
    if (parameter.modifiers?.some(modifier => [ts.SyntaxKind.PublicKeyword, ts.SyntaxKind.ProtectedKeyword, ts.SyntaxKind.PrivateKeyword, ts.SyntaxKind.ReadonlyKeyword].includes(modifier.kind))) add({ node: parameter.name, category: 'assignments', reason: 'parameter property', control: 0, call: 0 });
  }
  if (fn.body) visit(fn.body, 0, 0);
  const sum = (category: FlogContribution['category']) => contributions.filter(item => item.category === category).reduce((total, item) => total + item.points, 0);
  const assignments = sum('assignments'), branches = sum('branches'), calls = sum('calls');
  return { version: FLOG_VERSION, score: Math.hypot(assignments, branches, calls), assignments, branches, calls, contributions };
}
