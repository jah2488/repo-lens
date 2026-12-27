import { isDeepStrictEqual } from 'node:util';
import { scopedPaths } from './inventory.mts';
import type { AuditConfig, ReadLog, ReadRecord, SourceFile } from './model.mts';
import { measureReads } from './reads-core.mts';
import { readState, writeState } from './state.mts';
import { parseWorkspace, receiptKey } from './workspace.mts';

const strings = (r:ReadRecord) => [r.path,r.sha256,r.reader,r.rules].every(s => typeof s === 'string' && s.trim());
const range = (r:ReadRecord) => Number.isSafeInteger(r.start) && Number.isSafeInteger(r.end) && r.start >= 1 && r.end >= r.start;
const dates = (r:ReadRecord) => [r.recordedAt,r.mergedAt].every(s => typeof s === 'string' && Number.isFinite(Date.parse(s)));
const identity = (r:ReadRecord) => JSON.stringify([r.reader,receiptKey(r)]);
function checkLog(log:ReadLog) {
  if (log.version !== 1 || !Array.isArray(log.reads)) throw Error('Read log must be version 1 with a reads array');
  if (!log.reads.every(r => r && strings(r) && range(r) && dates(r) && ['findings','no-findings'].includes(r.outcome))) throw Error('Invalid recorded read');
  if (new Set(log.reads.map(identity)).size !== log.reads.length) throw Error('Duplicate recorded read');
}

function readLog(config:AuditConfig,files:readonly SourceFile[]) {
  const state = readState<ReadLog>(config,{files},'reads.json');
  if (scopedPaths(config,[state.local]).length) throw Error('Exclude '+state.local+' from the source scope.');
  if (state.working) checkLog(state.working);
  if (state.committed) {
    checkLog(state.committed);
    if (!isDeepStrictEqual(state.working?.reads.slice(0,state.committed.reads.length),state.committed.reads)) throw Error('Read log lost or changed a recorded read. History is append-only.');
  }
  return state;
}

export function importReads(config:AuditConfig,files:readonly SourceFile[]) {
  const {working,committed} = readLog(config,files);
  if (!working) return {reads:null};
  return {reads:{committed:!!committed,files:measureReads(files,working.reads)},readReceiptKeys:[...new Set(working.reads.map(receiptKey))]};
}

export function recordReads(config:AuditConfig,files:readonly SourceFile[],{value,reader}:Readonly<{value:unknown;reader:string}>) {
  const workspace = parseWorkspace(value,config.root), state = readLog(config,files);
  const reads = [...state.working?.reads ?? []], keys = new Set(reads.map(identity));
  const mergedAt = new Date().toISOString();
  for (const {path,sha256,start,end,outcome,rules,recordedAt} of workspace.records) {
    const record = {path,sha256,start,end,outcome,rules,recordedAt,reader,mergedAt};
    const key = identity(record);
    if (!keys.has(key)) { reads.push(record); keys.add(key); }
  }
  measureReads(files,reads);
  writeState(config,'reads.json',{value:{version:1,reads},expected:state.raw});
}
