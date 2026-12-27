import { execFileSync } from 'node:child_process';
import { after } from 'node:test';
import { tmpdir } from 'node:os';
import { rmSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { HistoryConfig } from '../scripts/history.mts';

export function singleFunctionAnalyzer(directory:string,path:string) {
  const program = resolve(directory,'bflog');
  const result = {version:'fixture',skipped:[],findings:[],duplicates:[],functions:[
    {path,name:'fixture',line:1,column:1,endLine:1,cyclomatic:1,cognitive:0,tokens:10,codeLines:1,parameters:0,score:1,assignments:0,branches:0,calls:1},
  ]};
  writeFileSync(program,'#!/usr/bin/env node\nconsole.log(JSON.stringify('+JSON.stringify(result)+'))',{mode:0o755});
  return program;
}

export function historyFixture(): HistoryConfig {
  const directory = mkdtempSync(resolve(tmpdir(),'repo-lens-history-'));
  after(()=>rmSync(directory,{recursive:true,force:true}));
  const bflog = singleFunctionAnalyzer(directory,'src/a.mjs');
  const root = resolve(directory, 'repo');
  mkdirSync(resolve(root, 'src'), { recursive: true }); mkdirSync(resolve(root, 'test'));
  const git = (...args: string[]) => execFileSync('git', ['-C', root, '-c', 'core.hooksPath=/dev/null', ...args], { encoding: 'utf8', stdio: 'pipe' }).trim();
  git('init', '-b', 'main'); git('config', 'user.name', 'Fixture'); git('config', 'user.email', 'fixture@example.invalid');
  writeFileSync(resolve(root, 'src/a.mjs'), 'export function value() { return 1; }\n');
  writeFileSync(resolve(root, 'test/a.test.mjs'), "import test from 'node:test'; import assert from 'node:assert/strict'; import { value } from '../src/a.mjs'; test('value', () => assert.equal(value(), 1));\n");
  writeFileSync(resolve(root, 'src/b.mjs'), 'export const b = 3;\n');
  git('add', '.');
  const commit = (date: string) => execFileSync('git', ['-C', root, '-c', 'core.hooksPath=/dev/null', 'commit', '-m', 'fixture'], { env: { ...process.env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date }, stdio: 'pipe' });
  commit('2026-01-01T12:00:00Z');
  writeFileSync(resolve(root, 'src/a.mjs'), 'export function value() { return 2; }\n'); git('add', '.'); commit('2026-01-08T12:00:00Z');
  return { name: 'Historical fixture', root, output: resolve(directory, 'reports'), workspace: resolve(directory, 'clones'), ref: 'main', from: '2026-01-01', to: '2026-01-08', stepDays: 7, setup: [], pinRefs: ['refs/remotes/origin/main'], audit: { bflog, source: ['src/**'], tests: ['test/**'], scope: 'fixture', limitations: [], sampleSeed: 'history', churnDays: 7, commands: [{ id: 'coverage', argv: [process.execPath, '--test', '--experimental-test-coverage', '--test-reporter=tap', '--test-reporter=lcov', '--test-reporter-destination=stdout', '--test-reporter-destination=.agents/screenshots/coverage.lcov', 'test/a.test.mjs'], artifacts: ['.agents/screenshots/coverage.lcov'], note: 'Historical test', timeoutSeconds: 30 }], coverage: { run: 'coverage', format: 'lcov', path: '.agents/screenshots/coverage.lcov' } } };
}
