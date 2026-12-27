#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { analyzeJavaScript } from './js-metrics.mts';
import { FLOG_VERSION } from './flog-score.mts';

const args = process.argv.slice(2);
if (args.includes('--help') || !args.length) {
  process.stdout.write('Usage: node flog-ts.mts [--json] FILE...\nRank JS/TS functions by explained weighted complexity. Read-only; explicit files only.\n--json includes each contribution and its source location. Errors exit 1.\nScores use flog-ts/1 units; compare within this version, not with Ruby Flog.\n');
  if (!args.length) process.exitCode = 1;
} else {
  const paths = args.filter(arg => arg !== '--json');
  if (!paths.length || paths.some(path => path.startsWith('-'))) throw new Error('Supply explicit source files; only --json and --help are supported.');
  const files = paths.map(path => {
    try {
      if (!/\.[cm]?[jt]sx?$/.test(path)) throw new Error('Expected a JavaScript or TypeScript source file.');
      const source = readFileSync(path,'utf8');
      const error = ts.transpileModule(source,{fileName:path,reportDiagnostics:true,compilerOptions:{target:ts.ScriptTarget.Latest,jsx:ts.JsxEmit.Preserve}}).diagnostics?.find(d=>d.category===ts.DiagnosticCategory.Error);
      if (error) throw Error('Parsing error: '+ts.flattenDiagnosticMessageText(error.messageText,' '));
      return { path, functions: analyzeJavaScript(path, source).map(fn => ({ name: fn.name, line: fn.line, endLine: fn.endLine, ...fn.flog })), error: null };
    } catch (error) { return { path, functions: [], error: String(error) }; }
  });
  if (args.includes('--json')) process.stdout.write(`${JSON.stringify({ version: FLOG_VERSION, files }, null, 2)}\n`);
  else {
    process.stdout.write(`${FLOG_VERSION}  score = sqrt(assignments² + branches² + calls²)\n`);
    for (const { path, fn } of files.flatMap(file => file.functions.map(fn => ({ path: file.path, fn }))).toSorted((a, b) => b.fn.score - a.fn.score)) {
      process.stdout.write(`${fn.score.toFixed(2).padStart(8)}  A=${fn.assignments.toFixed(2)} B=${fn.branches.toFixed(2)} C=${fn.calls.toFixed(2)}  ${path}:${fn.line}  ${fn.name}\n`);
    }
    for (const file of files.filter(file => file.error)) process.stderr.write(`${file.path}: ${file.error}\n`);
  }
  if (files.some(file => file.error)) process.exitCode = 1;
}
