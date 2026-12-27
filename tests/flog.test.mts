import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeJavaScript } from '../scripts/js-metrics.mts';

const metric = (source: string, name = 'f', path = 'fixture.ts') => analyzeJavaScript(path, source).find(fn => fn.name === name)!.flog!;
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-10, `${a} != ${b}`);

test('Flog TS explains a hand-calculated assignment/call/control vector', () => {
  const score = metric('function f(x) { let y = fetchValue(x); if (x) y = save(y); return y; }');
  assert.equal(score.version, 'flog-ts/1');
  near(score.assignments, 2.1);
  near(score.branches, 1);
  near(score.calls, 2.1);
  near(score.score, Math.sqrt(9.82));
  assert.equal(score.contributions.length, 5);
});

test('Flog TS is invariant to types, identifiers, comments and formatting', () => {
  const plain = metric('function f(x) { const y = load(x); return y; }');
  const typed = metric('function f<T>(renamed: T): T {\n // comment\n const result: T = load<T>(renamed) as T; return result; }');
  assert.equal(typed.score, plain.score);
  assert.equal(metric('function f() { type X = { a: 42 }; interface Y { method(): 9 }; return 0; }').score, 0);
});

test('nested calls and control retain additive depth premiums', () => {
  near(metric('function f() { return outer(inner(0)); }').calls, 2.2);
  const flat = metric('function f(a,b) { if(a) work(); if(b) work(); }');
  const nested = metric('function f(a,b) { if(a) { if(b) work(); } }');
  near(flat.calls, 2.2);
  near(nested.calls, 1.2);
  near(nested.branches, 2.1);
});

test('nested callbacks have independent scores including their defaults', () => {
  const source = 'function f(callback = (x = load()) => x ? yes() : no()) { return callback(); }';
  const outer = metric(source);
  near(outer.assignments, 1);
  near(outer.branches, 1);
  near(outer.calls, 1);
  const nested = analyzeJavaScript('a.ts', source).find(fn => fn.name !== 'f')!.flog!;
  near(nested.assignments, 1);
  near(nested.branches, 2);
  near(nested.calls, 3.2);
});

test('destructuring, compound assignments and updates retain actual targets', () => {
  const result = metric('function f(input) { const {a,b} = input; let x; x += a; x++; [x] = [b]; return x; }');
  near(result.assignments, 5);
  near(result.calls, 2);
});

test('optional chains and async suspension expose separate contributions', () => {
  const result = metric('async function f(client) { return await client?.fetch?.(); }');
  near(result.branches, 3.2); // Receiver guard is inside a call expression, so it contributes 1.2.
  assert.equal(result.contributions.filter(item => item.reason === 'optional chain').length, 2);
  assert.equal(result.contributions.filter(item => item.reason === 'await').length, 1);
});

test('updates evaluate computed assignment targets once', () => {
  const result = metric('function f(box) { box[key()]++; }');
  near(result.assignments, 1);
  near(result.calls, 2);
});

test('transparent wrappers preserve calls in assignment targets', () => {
  for (const target of ['box[key()]', '(box[key()])', '(box[key()] as number)', 'box[key()]!']) {
    const result = metric(`function f(box) { ${target}++; }`);
    near(result.assignments, 1);
    near(result.calls, 2);
  }
});

test('computed object method names execute in the enclosing function', () => {
  for (const member of ['[key()]() { return inner(); }', 'get [key()]() { return inner(); }']) {
    const result = metric(`function f() { return { ${member} }; }`);
    near(result.calls, 1);
    assert.equal(result.contributions[0].reason, 'call');
  }
});

test('destructured parameter defaults do not absorb nested function defaults', () => {
  const source = 'function f({ callback = (x = load()) => x }) { return callback; }';
  const result = metric(source);
  near(result.assignments, 1);
  near(result.branches, 1);
  near(result.calls, 0);
});

test('numeric literals and TSX expressions contribute, type literals and markup do not', () => {
  near(metric('function f() { return 0; }').calls, 0);
  near(metric('function f() { return -1; }').calls, 0);
  near(metric('function f() { return 42; }').calls, 0.25);
  const result = metric('const f = ({ok}: {ok:boolean}) => <div title="hi">{ok ? work() : null}</div>;', 'f', 'fixture.tsx');
  near(result.calls, 1.1);
  near(result.branches, 1);
});

test('every contribution reconciles and has physical source positions', () => {
  const source = 'function f(xs) {\n const label = "a\u2028b";\n for (const x of xs) {\n if (x > 2) send(x);\n }\n}';
  const result = metric(source);
  for (const category of ['assignments', 'branches', 'calls'] as const) near(result[category], result.contributions.filter(item => item.category === category).reduce((total, item) => total + item.points, 0));
  near(result.score, Math.hypot(result.assignments, result.branches, result.calls));
  const call = result.contributions.find(item => item.reason === 'call')!;
  assert.equal(call.line, 4);
  assert.equal(source.split('\n')[call.line - 1].slice(call.column - 1, call.endColumn - 1), 'send(x)');
});

test('loop, switch and catch components agree with independent arithmetic', () => {
  const result = metric('function f(xs,flag) { for(let i=0;i<xs.length;i++){if(flag)continue;break;} switch(flag){case true:work();break;default:other();} try{work();}catch(error){recover();} }');
  near(result.assignments, 2.2);
  near(result.branches, 5.1);
  near(result.calls, 6.5);
});

test('catch binding defaults and computed keys execute inside catch control depth', () => {
  const score = metric('function f() { try { work(); } catch ({ message = repair() }) { return message; } }');
  near(score.calls, 2.1);
  near(score.branches, 2.1);
  near(score.assignments, 1.1);
  assert.equal(score.contributions.filter(item => item.reason === 'binding default').length, 1);
  const computed = metric('function f() { try { work(); } catch ({ [key()]: value }) { return value; } }');
  near(computed.calls, 2.1);
  const nested = metric('function f() { try { work(); } catch ({ callback = (value = inner()) => value }) { return callback; } }');
  near(nested.calls, 1);
  near(nested.branches, 2.1);
});

test('async iteration records its suspension and bigint literals follow numeric policy', () => {
  const result = metric('async function f(xs) { for await (const item of xs) consume(item); }');
  near(result.branches, 2);
  near(metric('function f() { return 42n; }').calls, 0.25);
  near(metric('function f() { return -1n; }').calls, 0);
});
