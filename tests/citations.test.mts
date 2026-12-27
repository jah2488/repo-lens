import test from 'node:test';
import assert from 'node:assert/strict';
import { validateReview } from '../scripts/collect.mts';
import { checkLedger } from '../scripts/fixes-core.mts';
import { buildMap } from '../scripts/map-core.mts';
import { buildTour } from '../scripts/tour-core.mts';
import { conventionReport } from '../scripts/conventions.mts';
import { mapInput } from './map-fixture.mts';
import { fix, storyReport, storyReview, storyTour } from './story-fixture.mts';
import type { Convention, Report } from '../scripts/model.mts';

const {fingerprint,computed,...finding} = storyReview.principles[0];
const previous = {sourceDigest:'old',commit:'abc',generatedAt:'then',findings:[{...finding,fingerprint,computed,state:'measured' as const}]};
const path = 'a.ts', example = {path:'good.ts',line:1};
const rule: Convention = {id:'rule',status:'proposed',statement:'Use A',concern:'A',example,detector:{kind:'judged'}};
const convention = (report:Report,rule:Convention) => conventionReport({local:'rules',raw:undefined,committed:undefined,working:{version:1,rules:[rule]}},report,new Map());
function checks(source:string,line:number) {
  const file = {...storyReport.files[0],source,path}, files = [file,{...file,path:example.path,source:'good'}];
  const report = {...storyReport,files}, loc = {path,line}, evidence = [loc], sourceDigest = report.sourceDigest;
  const verdict = {sourceDigest,note:'Reviewed',state:'met' as const,evidence};
  const step = {...storyTour.chapters[0].steps[0],anchor:{kind:'source' as const,...loc}};
  return {
    finding: () => validateReview({...storyReview,principles:[{...finding,evidence}]},{expectedDigest:sourceDigest,files,tests:[]}),
    resolution: () => validateReview({...storyReview,principles:[],resolved:[{fingerprint,note:'Fixed',evidence}]},{expectedDigest:sourceDigest,files,tests:[],resolutionBase:previous}),
    map: () => buildMap({...mapInput,edges:[],flows:[],dataModel:undefined,nodes:[{...mapInput.nodes[0],files:[{path,startLine:line}]}]},report),
    tour: () => buildTour({...storyTour,chapters:[{...storyTour.chapters[0],steps:[step]}]},report),
    ledger: () => checkLedger({version:1,fixes:[fix('F',{kind:'review',verdict})]},report),
    example: () => convention(report,{...rule,example:loc}),
    deviant: () => convention(report,{...rule,detector:{kind:'judged',verdict:{sourceDigest,note:'Read',conforming:0,deviants:evidence}}}),
  };
}
for (const kind of Object.keys(checks('',1)) as (keyof ReturnType<typeof checks>)[]) {
  test(`${kind} citations end on a source line`, () => {
    assert.doesNotThrow(checks('x\n\n',2)[kind]);
    for (const [source,line] of [['',1],['x\n\n',3]] as const)
      assert.throws(checks(source,line)[kind],/evidence|citation|snapshot|example|location/i,`${kind} accepted line ${line}`);
  });
}
