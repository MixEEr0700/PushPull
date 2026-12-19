import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {cycleStats,weeklyStats,cumulativeProgress,UNASSIGNED} from '../model/plan-overview.mjs';
import {initialize,startSession,recordEntry} from '../model/journal.mjs';
import {activate,views,PLAN_ID} from '../model/v2-plan.mjs';
import {newPerformance,flatten} from '../model/performance.mjs';
import {stagePlan,stageActivation} from '../model/plan-import.mjs';

const fixture=()=>JSON.parse(readFileSync(new URL('fixtures/v1.json',import.meta.url)));
const incoming=()=>JSON.parse(readFileSync(new URL('fixtures/plan-v3.json',import.meta.url)));
const EXERCISE_BY_TYPE={'PUSH A':'PUSH-A-1','PULL A':'PULL-A-1','PUSH B':'PUSH-B-1','PULL B':'PULL-B-1'};

function fresh(){
 const d=fixture();
 d.sessions=[];d.entries=[];d.activeId=null;
 d.trainingJournal=initialize('owner');
 return d;
}

async function addV2Session(d,type,date,{kg='20',reps='10',sets=2,exerciseId=EXERCISE_BY_TYPE[type],status='done',skipEntry=false,skipOtherExercises=true}={}){
 const s={id:crypto.randomUUID(),type,date,status,seq:d.sessions.length+1};
 d.sessions.push(s);
 await startSession(d,s,date+'T10:00:00.000Z');
 if(!skipEntry){
  const unitExercises=views(d.trainingJournal.model,d.trainingJournal.activePlanVersionId,type,d);
  const ex=unitExercises.find(e=>e.id===exerciseId);
  if(skipOtherExercises)s.skippedExerciseIds=unitExercises.filter(e=>e.id!==exerciseId).map(e=>e.id);
  const p=newPerformance(ex);
  const side=p.rows[0]?.side??null;
  p.rows=Array.from({length:sets},()=>({
   id:crypto.randomUUID(),setId:null,side,groupId:null,round:null,
   segments:[{id:crypto.randomUUID(),kg:String(kg),reps:String(reps)}]
  }));
  const e={id:crypto.randomUUID(),sessionId:s.id,exerciseId,performance:p,series:flatten(p),kg:String(kg),reps:String(reps)};
  recordEntry(d,e);
  d.entries.push(e);
 }
 return s;
}

function addLegacy(d,type,date,{kg=50,reps=10,sets=2,status='done'}={}){
 const s={id:crypto.randomUUID(),type,date,status,seq:d.sessions.length+1};
 d.sessions.push(s);
 d.entries.push({
  id:crypto.randomUUID(),sessionId:s.id,exerciseId:EXERCISE_BY_TYPE[type]??'EX-1',
  kg:String(kg),reps:String(reps),series:Array.from({length:sets},()=>({kg,reps}))
 });
 return s;
}

test('full cycle completed in 7 days is baseline with no percentage progress',async()=>{
 const d=fresh();activate(d,'2026-10-01T08:00:00.000Z');
 await addV2Session(d,'PUSH A','2026-10-05',{kg:50,reps:10,sets:2});
 await addV2Session(d,'PULL A','2026-10-07',{kg:60,reps:10,sets:2});
 await addV2Session(d,'PUSH B','2026-10-09',{kg:40,reps:10,sets:2});
 await addV2Session(d,'PULL B','2026-10-11',{kg:50,reps:10,sets:2});
 const before=structuredClone(d);
 const r=cycleStats(d,PLAN_ID,{today:'2026-10-12'});
 assert.equal(r.completed.length,1);
 assert.equal(r.incomplete.length,0);
 assert.equal(r.activeIncomplete,null);
 const c=r.completed[0];
 assert.equal(c.number,1);
 assert.equal(c.complete,true);
 assert.equal(c.isBaseline,true);
 assert.equal(c.comparable,false);
 assert.equal(c.from,'2026-10-05');
 assert.equal(c.to,'2026-10-11');
 assert.equal(c.durationDays,7);
 assert.equal(c.workouts,4);
 assert.equal(c.uniqueUnits,4);
 assert.equal(c.targetUnits,4);
 assert.equal(c.tonnage,4000);
 assert.equal(c.sets,8);
 assert.equal(c.reps,80);
 assert.equal(c.tonnagePerSet,500);
 assert.equal(c.delta.tonnage,null);
 assert.equal(c.delta.sets,null);
 assert.deepEqual(d,before);
});

test('full cycle completed in 10 days compares cleanly against prior 7-day cycle',async()=>{
 const d=fresh();activate(d,'2026-10-01T08:00:00.000Z');
 // Cycle 1: 7 days, tonnage = 4 * 2 * 50 * 10 = 4000
 for(const [type,date] of [['PUSH A','2026-10-05'],['PULL A','2026-10-07'],['PUSH B','2026-10-09'],['PULL B','2026-10-11']]){
  await addV2Session(d,type,date,{kg:50,reps:10,sets:2});
 }
 // Cycle 2: 10 days, tonnage = 4 * 2 * 60 * 10 = 4800 (+20%)
 for(const [type,date] of [['PUSH A','2026-10-14'],['PULL A','2026-10-17'],['PUSH B','2026-10-20'],['PULL B','2026-10-23']]){
  await addV2Session(d,type,date,{kg:60,reps:10,sets:2});
 }
 const r=cycleStats(d,PLAN_ID,{today:'2026-10-25'});
 assert.equal(r.completed.length,2);
 assert.equal(r.completed[0].durationDays,7);
 assert.equal(r.completed[1].durationDays,10);
 assert.equal(r.completed[1].isBaseline,false);
 assert.equal(r.completed[1].comparable,true);
 assert.equal(r.completed[1].tonnage,4800);
 assert.ok(Math.abs(r.completed[1].delta.tonnage.percent-20)<1e-9);
 assert.ok(Math.abs(r.completed[1].delta.tonnagePerSet.percent-20)<1e-9);
 assert.equal(r.completed[1].delta.sets.percent,0);
 assert.equal(r.completed[1].delta.reps.percent,0);
});

test('cycle crossing weeks, months and years remains one complete cycle',()=>{
 const d={sessions:[],entries:[]};
 addLegacy(d,'PUSH A','2026-12-28',{kg:50,reps:10,sets:2});
 addLegacy(d,'PULL A','2026-12-30',{kg:50,reps:10,sets:2});
 addLegacy(d,'PUSH B','2027-01-02',{kg:50,reps:10,sets:2});
 addLegacy(d,'PULL B','2027-01-05',{kg:50,reps:10,sets:2});
 const r=cycleStats(d,UNASSIGNED,{today:'2027-01-10'});
 assert.equal(r.completed.length,1);
 assert.equal(r.completed[0].from,'2026-12-28');
 assert.equal(r.completed[0].to,'2027-01-05');
 assert.equal(r.completed[0].durationDays,9);
 assert.equal(r.completed[0].tonnage,4000);
 // Weekly stats split this across 2 ISO weeks (2026-W53 and 2027-W01)
 const w=weeklyStats(d,UNASSIGNED,{today:'2027-01-10'});
 assert.equal(w.rows.length,2);
});

test('trailing incomplete cycle is separated and excluded from comparisons',()=>{
 const d={sessions:[],entries:[]};
 addLegacy(d,'PUSH A','2026-11-01',{kg:50,reps:10,sets:2});
 addLegacy(d,'PULL A','2026-11-03',{kg:50,reps:10,sets:2});
 addLegacy(d,'PUSH B','2026-11-05',{kg:50,reps:10,sets:2});
 addLegacy(d,'PULL B','2026-11-07',{kg:50,reps:10,sets:2});
 // Incomplete 2/4
 addLegacy(d,'PUSH A','2026-11-10',{kg:999,reps:10,sets:2});
 addLegacy(d,'PULL A','2026-11-12',{kg:999,reps:10,sets:2});
 const r=cycleStats(d,UNASSIGNED,{today:'2026-11-15'});
 assert.equal(r.completed.length,1);
 assert.equal(r.incomplete.length,1);
 assert.equal(r.activeIncomplete,r.incomplete[0]);
 assert.equal(r.activeIncomplete.complete,false);
 assert.equal(r.activeIncomplete.inProgress,true);
 assert.equal(r.activeIncomplete.uniqueUnits,2);
 assert.equal(r.activeIncomplete.targetUnits,4);
 assert.equal(r.activeIncomplete.comparable,false);
 assert.equal(r.totals.tonnage,4000,'incomplete cycle must not pollute completed totals');
});

test('history starting mid-cycle marks leading fragment incomplete and next full cycle as baseline',()=>{
 const d={sessions:[],entries:[]};
 // Leading partial fragment (2/4)
 addLegacy(d,'PUSH B','2026-10-01',{kg:40,reps:10,sets:2});
 addLegacy(d,'PULL B','2026-10-03',{kg:40,reps:10,sets:2});
 // Real Cycle 1 (4/4)
 addLegacy(d,'PUSH A','2026-10-05',{kg:50,reps:10,sets:2});
 addLegacy(d,'PULL A','2026-10-07',{kg:50,reps:10,sets:2});
 addLegacy(d,'PUSH B','2026-10-09',{kg:50,reps:10,sets:2});
 addLegacy(d,'PULL B','2026-10-11',{kg:50,reps:10,sets:2});
 const r=cycleStats(d,UNASSIGNED,{today:'2026-10-12'});
 assert.equal(r.incomplete.length,1);
 assert.equal(r.incomplete[0].startedMidCycle,true);
 assert.equal(r.incomplete[0].uniqueUnits,2);
 assert.equal(r.activeIncomplete,null);
 assert.equal(r.completed.length,1);
 assert.equal(r.completed[0].number,1);
 assert.equal(r.completed[0].isBaseline,true);
 assert.equal(r.completed[0].delta.tonnage,null);
});

test('manual out-of-order selection is flagged and repeated session marks cycle incomparable',()=>{
 // Out-of-order manual selection
 const d1={sessions:[],entries:[]};
 addLegacy(d1,'PUSH A','2026-10-01',{kg:50,reps:10,sets:2});
 addLegacy(d1,'PUSH B','2026-10-03',{kg:50,reps:10,sets:2});
 addLegacy(d1,'PULL A','2026-10-05',{kg:50,reps:10,sets:2});
 addLegacy(d1,'PULL B','2026-10-07',{kg:50,reps:10,sets:2});
 const r1=cycleStats(d1,UNASSIGNED,{today:'2026-10-10'});
 assert.equal(r1.completed.length,1);
 assert.equal(r1.completed[0].manualOrder,true);
 assert.equal(r1.completed[0].hasRepeats,false);

 // Repeated non-start session inside cycle 2 makes cycle 2 incomparable
 const d2={sessions:[],entries:[]};
 for(const [type,date] of [['PUSH A','2026-10-01'],['PULL A','2026-10-02'],['PUSH B','2026-10-03'],['PULL B','2026-10-04']]){
  addLegacy(d2,type,date,{kg:50,reps:10,sets:2});
 }
 for(const [type,date] of [['PUSH A','2026-10-08'],['PULL A','2026-10-09'],['PULL A','2026-10-10'],['PUSH B','2026-10-11'],['PULL B','2026-10-12']]){
  addLegacy(d2,type,date,{kg:50,reps:10,sets:2});
 }
 const r2=cycleStats(d2,UNASSIGNED,{today:'2026-10-15'});
 assert.equal(r2.completed.length,2);
 assert.equal(r2.completed[1].hasRepeats,true);
 assert.deepEqual(r2.completed[1].repeatedTypes,['PULL A']);
 assert.equal(r2.completed[1].workouts,5);
 assert.equal(r2.completed[1].comparable,false);
 assert.ok(r2.completed[1].incomparableReasons.includes('repeated-session'));
 assert.equal(r2.completed[1].delta.tonnage.percent,25);

 // Repeated start unit (PUSH A) closes incomplete fragment and starts fresh cycle
 const d3={sessions:[],entries:[]};
 for(const [type,date] of [['PUSH A','2026-10-01'],['PULL A','2026-10-02'],['PUSH A','2026-10-05'],['PULL A','2026-10-06'],['PUSH B','2026-10-07'],['PULL B','2026-10-08']]){
  addLegacy(d3,type,date,{kg:50,reps:10,sets:2});
 }
 const r3=cycleStats(d3,UNASSIGNED,{today:'2026-10-10'});
 assert.equal(r3.incomplete.length,1);
 assert.equal(r3.incomplete[0].uniqueUnits,2);
 assert.equal(r3.completed.length,1);
 assert.equal(r3.completed[0].isBaseline,true);
 assert.equal(r3.completed[0].hasRepeats,false);
});

test('editing and deleting historical sessions recomputes cycles dynamically',()=>{
 const d={sessions:[],entries:[]};
 const s1=addLegacy(d,'PUSH A','2026-10-01',{kg:50,reps:10,sets:2});
 addLegacy(d,'PULL A','2026-10-02',{kg:50,reps:10,sets:2});
 const s3=addLegacy(d,'PUSH B','2026-10-03',{kg:50,reps:10,sets:2});
 addLegacy(d,'PULL B','2026-10-04',{kg:50,reps:10,sets:2});
 addLegacy(d,'PUSH A','2026-10-08',{kg:55,reps:10,sets:2});
 addLegacy(d,'PULL A','2026-10-09',{kg:55,reps:10,sets:2});
 addLegacy(d,'PUSH B','2026-10-10',{kg:55,reps:10,sets:2});
 addLegacy(d,'PULL B','2026-10-11',{kg:55,reps:10,sets:2});

 // Edit weight in Cycle 1
 const e1=d.entries.find(e=>e.sessionId===s1.id);
 e1.series[0].kg=100;
 let r=cycleStats(d,UNASSIGNED,{today:'2026-10-15'});
 assert.equal(r.completed[0].tonnage,4500);
 assert.equal(r.completed[1].tonnage,4400);

 // Delete PUSH B from Cycle 1 -> Cycle 1 becomes incomplete 3/4, Cycle 2 becomes new baseline
 d.sessions=d.sessions.filter(s=>s.id!==s3.id);
 d.entries=d.entries.filter(e=>e.sessionId!==s3.id);
 r=cycleStats(d,UNASSIGNED,{today:'2026-10-15'});
 assert.equal(r.incomplete.length,1);
 assert.equal(r.incomplete[0].uniqueUnits,3);
 assert.equal(r.completed.length,1);
 assert.equal(r.completed[0].number,1);
 assert.equal(r.completed[0].isBaseline,true);
 assert.equal(r.completed[0].tonnage,4400);
});

test('plan isolation and snapshot structure changes prevent misleading comparisons',async()=>{
 let d=fresh();activate(d,'2026-10-01T08:00:00.000Z');
 for(const [type,date] of [['PUSH A','2026-10-01'],['PULL A','2026-10-02'],['PUSH B','2026-10-03'],['PULL B','2026-10-04']]){
  await addV2Session(d,type,date,{kg:50,reps:10,sets:2});
 }
 for(const [type,date] of [['PUSH A','2026-10-08'],['PULL A','2026-10-09'],['PUSH B','2026-10-10'],['PULL B','2026-10-11']]){
  await addV2Session(d,type,date,{kg:60,reps:10,sets:2});
 }
 // Simulate changed planned set count in Cycle 2 snapshot
 const cycle2PushA=d.sessions.find(s=>s.date==='2026-10-08');
 const snap=d.trainingJournal.sessionSnapshots.find(s=>s.sessionId===cycle2PushA.id);
 const pos=snap.model.positions.find(p=>p.planVersionId===snap.planVersionId&&p.unitId==='PUSH A');
 snap.model.sets.push({id:'extra-set-id',positionId:pos.id,order:99,role:'work',reps:null,rir:null,tempo:null,side:null,backoffFromSetId:null,restSeconds:null,source:{kind:'legacy',reference:'test',recordedAt:null}});

 const r=cycleStats(d,PLAN_ID,{today:'2026-10-15'});
 assert.equal(r.completed.length,2);
 assert.equal(r.completed[1].comparable,false);
 assert.ok(r.completed[1].incomparableReasons.includes('structure-changed'));
 // Recorded volume change is still calculated separately from comparability
 assert.ok(Math.abs(r.completed[1].delta.tonnage.percent-20)<1e-9);

 // Separate plan (v3) is completely isolated
 const p=incoming();
 d=stageActivation(stagePlan(d,p,'owner'),p.planVersion.id,'2026-10-20T08:00:00.000Z');
 const v3=cycleStats(d,p.planVersion.id,{today:'2026-10-25'});
 assert.equal(v3.completed.length,0);
 assert.equal(v3.incomplete.length,0);
});

test('empty data and zero tonnage base never produce NaN, Infinity or misleading percentages',async()=>{
 const empty=cycleStats({sessions:[],entries:[]},UNASSIGNED,{today:'2026-10-15'});
 assert.deepEqual(empty.completed,[]);
 assert.deepEqual(empty.incomplete,[]);
 assert.equal(empty.activeIncomplete,null);
 assert.equal(empty.totals.tonnage,0);

 const d=fresh();activate(d,'2026-10-01T08:00:00.000Z');
 for(const [type,date] of [['PUSH A','2026-10-01'],['PULL A','2026-10-02'],['PUSH B','2026-10-03'],['PULL B','2026-10-04']]){
  await addV2Session(d,type,date,{kg:0,reps:10,sets:2});
 }
 for(const [type,date] of [['PUSH A','2026-10-08'],['PULL A','2026-10-09'],['PUSH B','2026-10-10'],['PULL B','2026-10-11']]){
  await addV2Session(d,type,date,{kg:50,reps:10,sets:2});
 }
 const r=cycleStats(d,PLAN_ID,{today:'2026-10-15'});
 assert.equal(r.completed[0].tonnage,0);
 assert.equal(r.completed[0].tonnagePerSet,0);
 assert.equal(r.completed[1].delta.tonnage.percent,null);
 assert.equal(r.completed[1].delta.tonnagePerSet.percent,null);
 assert.ok(r.completed[1].incomparableReasons.includes('zero-base'));
});

test('REGRESSION PR #180 #1: legacy sessions without structure snapshots stay raw-summed and marked unverified-structure',()=>{
 const d={sessions:[],entries:[]};
 // Cycle 1: legacy without snapshots, 1 exercise per unit at 50 kg x 10 x 2 = 4000 kg
 for(const [type,date] of [['PUSH A','2026-10-01'],['PULL A','2026-10-02'],['PUSH B','2026-10-03'],['PULL B','2026-10-04']]){
  addLegacy(d,type,date,{kg:50,reps:10,sets:2});
 }
 // Cycle 2: legacy without snapshots, changed exercise ID & doubled tonnage = 8000 kg
 for(const [type,date] of [['PUSH A','2026-10-08'],['PULL A','2026-10-09'],['PUSH B','2026-10-10'],['PULL B','2026-10-11']]){
  const s={id:crypto.randomUUID(),type,date,status:'done',seq:d.sessions.length+1};
  d.sessions.push(s);
  d.entries.push({
   id:crypto.randomUUID(),sessionId:s.id,exerciseId:type+'-OTHER',
   kg:'100',reps:'10',series:[{kg:100,reps:10},{kg:100,reps:10}]
  });
 }
 const r=cycleStats(d,UNASSIGNED,{today:'2026-10-15'});
 assert.equal(r.completed.length,2);
 assert.equal(r.completed[0].tonnage,4000);
 assert.equal(r.completed[1].tonnage,8000);
 assert.equal(r.completed[0].structureVerified,false);
 assert.equal(r.completed[0].structureSignature,null);
 assert.equal(r.completed[1].structureVerified,false);
 assert.equal(r.completed[1].structureSignature,null);
 // Structure comparability is strictly false (NOT presented as reliable training progress!)
 assert.equal(r.completed[1].comparable,false);
 assert.ok(r.completed[1].incomparableReasons.includes('unverified-structure'));
 // Recorded volume change is separated and still available numerically
 assert.ok(Math.abs(r.completed[1].delta.tonnage.percent-100)<1e-9);
});

test('matching partial V2 cycles expose missing planned results and keep the recorded +10% change',async()=>{
 const d=fresh();activate(d,'2026-10-01T08:00:00.000Z');
 for(const [kg,days] of [[50,[1,2,3,4]],[55,[8,9,10,11]]]){
  for(const [i,type] of Object.keys(EXERCISE_BY_TYPE).entries()){
   const date='2026-10-'+String(days[i]).padStart(2,'0');
   await addV2Session(d,type,date,{kg,skipOtherExercises:false});
  }
 }
 const options={today:'2026-10-15'};
 const before=structuredClone(d);
 const {completed:[first,second]}=cycleStats(d,PLAN_ID,options);
 for(const [cycle,date] of [[first,'2026-10-01'],[second,'2026-10-08']]){
  assert.equal(cycle.issues.filter(i=>i.date===date&&i.reason==='no-results').length,6);
  assert.ok(cycle.issues.every(i=>!['Brzuch','Łydka'].includes(i.exercise)));
 }
 assert.deepEqual([first.tonnage,second.tonnage],[4000,4400]);
 assert.equal(second.tonnageSets,second.sets);
 assert.equal(second.comparable,false);
 assert.deepEqual(second.incomparableReasons,['missing-data']);
 assert.ok(Math.abs(second.delta.tonnage.percent-10)<1e-9);
 const week=weeklyStats(d,PLAN_ID,options).rows.findLast(w=>!w.inProgress);
 assert.deepEqual(week.issues,second.issues);
 assert.equal(week.delta.tonnage,null);
 assert.equal(week.tonnageComparisonBlocker,'results');
 assert.equal(week.tonnageSets,week.sets);
 assert.deepEqual(d,before);

 // Explicitly skipped planned exercises resolve the gaps while open exercises
 // remain unlogged and are not marked as skipped.
 for(const session of d.sessions){
  const snapshot=d.trainingJournal.sessionSnapshots.find(s=>s.id===session.journalSnapshotId);
  session.skippedExerciseIds=snapshot.model.positions
   .filter(p=>p.unitId===snapshot.unitId&&p.setState==='specified'&&p.exerciseId!==EXERCISE_BY_TYPE[session.type])
   .map(p=>p.exerciseId);
 }
 const resolved=cycleStats(d,PLAN_ID,options).completed[1];
 assert.deepEqual(resolved.issues,[]);
 assert.equal(resolved.tonnagePerSet,550);
 assert.equal(resolved.comparable,true);
 assert.deepEqual(weeklyStats(d,PLAN_ID,options).rows.flatMap(w=>w.issues),[]);
});

test('one saved result cannot cover a second historical position of the same exercise',async()=>{
 const d=fresh();activate(d,'2026-10-01T08:00:00.000Z');
 const m=d.trainingJournal.model;
 const original=m.positions.find(p=>p.exerciseId==='PUSH-A-1');
 const second={...original,id:original.id+':second-position',order:100,label:'Druga pozycja w historycznym planie'};
 m.positions.push(second);
 const main=m.sets.find(s=>s.positionId===original.id);
 m.sets.push({...main,id:second.id+':set',positionId:second.id});
 const weekdays=['2026-10-05','2026-10-06','2026-10-07','2026-10-08'];
 for(const [i,type] of Object.keys(EXERCISE_BY_TYPE).entries())await addV2Session(d,type,weekdays[i],{kg:50});
 const before=structuredClone(d);
 const options={today:'2026-10-12'};
 const [cycle]=cycleStats(d,PLAN_ID,options).completed;
 const [week]=weeklyStats(d,PLAN_ID,options).rows;
 for(const aggregate of [cycle,week]){
  assert.equal(aggregate.tonnage,4000);
  assert.equal(aggregate.tonnageSets,aggregate.sets);
  assert.equal(aggregate.issues.length,1);
  const [issue]=aggregate.issues;
  assert.equal(issue.reason,'position-result');
  assert.equal(issue.exercise,second.label);
  assert.deepEqual(issue.detail,{exerciseId:original.exerciseId,positionId:second.id,otherPositions:[original.id]});
  assert.deepEqual(issue.history,{type:'PUSH A',seq:1,source:'snapshot',version:PLAN_ID,hasSnapshotRef:true});
 }
 assert.deepEqual(d,before);
});

test('historical empty prescriptions are optional and changes in logged optional results count in cycles and weeks',async()=>{
 const packet=JSON.parse(readFileSync(new URL('../plans/PushPull-01.07.2026.json',import.meta.url)));
 const planId=packet.planVersion.id;
 const openIds=['pp260701-u1-p8-pos','pp260701-u2-p8-pos','pp260701-u3-p9-pos','pp260701-u4-p9-pos'];
 assert.ok(openIds.every(id=>packet.positions.find(p=>p.id===id).setState==='specified'));
 const d=stageActivation(stagePlan(fresh(),packet),planId,'2026-11-01T10:00:00.000Z');
 const units=packet.planVersion.units.map(u=>u.id);
 const starts=[9,16,23,30];
 const days=[0,1,2,4];
 function record(session,ex,kg){
  const performance=newPerformance(ex);
  performance.conventionExplicit=true;
  performance.loadConvention.basis='machine-indication';
  performance.rows=[{id:crypto.randomUUID(),setId:null,side:null,groupId:null,round:null,
   segments:[{id:crypto.randomUUID(),kg:String(kg),reps:'10'}]}];
  const entry={id:crypto.randomUUID(),sessionId:session.id,exerciseId:ex.id,kg:String(kg),reps:'10',
   performance,series:flatten(performance)};
  recordEntry(d,entry);
  d.entries.push(entry);
 }
 const mandatory=[];
 for(const [cycle,start] of starts.entries()){
  for(const [i,type] of units.entries()){
   const date=new Date(Date.UTC(2026,10,start+days[i])).toISOString().slice(0,10);
   const session={id:crypto.randomUUID(),type,date,status:'done',seq:d.sessions.length+8};
   d.sessions.push(session);
   await startSession(d,session,date+'T10:00:00.000Z');
   const exercises=views(d.trainingJournal.model,planId,type,d);
   const main=exercises.find(e=>e.sideMode==='bilateral'&&!e.group&&!openIds.includes(e.positionId));
   // Keep the same required scope in each cycle. No skip is written for any open position.
   session.skippedExerciseIds=exercises.filter(e=>e!==main&&!openIds.includes(e.positionId)).map(e=>e.id);
   record(session,main,40);
   mandatory.push(d.entries.at(-1));
   if(cycle===1&&i>0)record(session,exercises.find(e=>e.positionId===openIds[i]),10);
  }
 }
 const options={today:'2026-12-07'};
 const before=structuredClone(d);
 const cycles=cycleStats(d,planId,options).completed;
 const weeks=weeklyStats(d,planId,options).rows.slice(0,4);
 for(const rows of [cycles,weeks]){
  assert.deepEqual(rows.flatMap(r=>r.issues),[]);
  assert.deepEqual(rows.map(r=>[r.tonnage,r.sets,r.reps]),[[1600,4,40],[1900,7,70],[1600,4,40],[1600,4,40]]);
  assert.deepEqual(rows.slice(1).map(r=>r.delta.tonnage.absolute),[300,-300,0]);
  assert.ok(Math.abs(rows[1].delta.tonnage.percent-18.75)<1e-9);
  assert.ok(Math.abs(rows[2].delta.tonnage.percent-100*(1600/1900-1))<1e-9);
  assert.equal(rows[3].delta.tonnage.percent,0);
 }
 assert.ok(cycles.slice(1).every(c=>c.comparable));
 assert.deepEqual(d,before);

 // A missing required position still blocks comparison, unlike an absent open result.
 d.entries.splice(d.entries.indexOf(mandatory.at(-1)),1);
 const incomplete=cycleStats(d,planId,options).completed.at(-1);
 assert.equal(incomplete.comparable,false);
 assert.equal(incomplete.issues.length,1);
 assert.equal(incomplete.issues[0].reason,'no-results');
 assert.equal(incomplete.issues[0].detail.exerciseId,mandatory.at(-1).exerciseId);
 assert.equal(weeklyStats(d,planId,options).rows[3].delta.tonnage,null);

 // If the entire recorded base is zero, only absolute change is defined.
 const required=new Set(mandatory.map(e=>e.id));
 d.entries=d.entries.filter(e=>!required.has(e.id));
 d.sessions.forEach((s,i)=>s.skippedExerciseIds.push(mandatory[i].exerciseId));
 const zeroCycles=cycleStats(d,planId,options).completed;
 const zeroWeeks=weeklyStats(d,planId,options).rows.slice(0,4);
 for(const rows of [zeroCycles,zeroWeeks]){
  assert.deepEqual(rows.map(r=>[r.tonnage,r.sets,r.reps]),[[0,0,0],[300,3,30],[0,0,0],[0,0,0]]);
  assert.deepEqual(rows.slice(1).map(r=>r.delta.tonnage),[
   {absolute:300,percent:null},{absolute:-300,percent:-100},{absolute:0,percent:null}
  ]);
 }
 assert.ok(zeroCycles.slice(1).every(c=>c.comparable));
});

test('FIX-02 REGRESSION: PUSH-A-1 vs PUSH-A-2 with remaining exercises skipped (4000 vs 8000 kg) marks incomparable scope',async()=>{
 const d=fresh();activate(d,'2026-10-01T08:00:00.000Z');
 for(const [type,date] of [['PUSH A','2026-10-01'],['PULL A','2026-10-02'],['PUSH B','2026-10-03'],['PULL B','2026-10-04']]){
  await addV2Session(d,type,date,{kg:50,reps:10,sets:2,skipOtherExercises:true});
 }
 await addV2Session(d,'PUSH A','2026-10-08',{exerciseId:'PUSH-A-2',kg:250,reps:10,sets:2,skipOtherExercises:true});
 for(const [type,date] of [['PULL A','2026-10-09'],['PUSH B','2026-10-10'],['PULL B','2026-10-11']]){
  await addV2Session(d,type,date,{kg:50,reps:10,sets:2,skipOtherExercises:true});
 }
 const r=cycleStats(d,PLAN_ID,{today:'2026-10-15'});
 assert.equal(r.completed.length,2);
 assert.equal(r.completed[0].tonnage,4000);
 assert.equal(r.completed[1].tonnage,8000);
 assert.equal(r.completed[1].tonnageSets,8);
 assert.equal(r.completed[1].tonnagePerSet,1000);
 assert.equal(r.completed[1].missing.tonnage,0);
 assert.deepEqual(r.completed[1].issues,[]);
 assert.equal(r.completed[1].comparable,false);
 assert.deepEqual(r.completed[1].incomparableReasons,['different-exercises']);
 // Recorded volume delta is preserved separately from comparability
 assert.ok(Math.abs(r.completed[1].delta.tonnage.percent-100)<1e-9);
});

test('HOTFIX: tonnageSets excludes basis:null entries in BOTH cycleStats and weeklyStats while preserving warnings',async()=>{
 const d=fresh();activate(d,'2026-10-01T08:00:00.000Z');
 for(const [type,date] of [['PUSH A','2026-10-05'],['PULL A','2026-10-06'],['PUSH B','2026-10-07'],['PULL B','2026-10-08']]){
  const s=await addV2Session(d,type,date,{kg:50,reps:10,sets:2,skipOtherExercises:false});
  if(type==='PUSH B'){
   // Add PUSH-B-6 with default basis: null (no load convention)
   const ex=views(d.trainingJournal.model,PLAN_ID,'PUSH B',d).find(e=>e.id==='PUSH-B-6');
   const p=newPerformance(ex);
   p.rows=Array.from({length:2},()=>({
    id:crypto.randomUUID(),setId:null,side:null,groupId:null,round:null,
    segments:[{id:crypto.randomUUID(),kg:'15',reps:'10'}]
   }));
   const e={id:crypto.randomUUID(),sessionId:s.id,exerciseId:'PUSH-B-6',performance:p,series:flatten(p),kg:'15',reps:'10'};
   recordEntry(d,e);
   d.entries.push(e);
  }
 }
 const c=cycleStats(d,PLAN_ID,{today:'2026-10-12'}).completed[0];
 const w=weeklyStats(d,PLAN_ID,{from:'2026-10-05',to:'2026-10-11',today:'2026-10-12'}).rows[0];
 // 4000 kg across 8 sets with verified convention; 2 sets of PUSH-B-6 excluded from denominator!
 assert.equal(c.tonnage,4000);
 assert.equal(c.sets,10);
 assert.equal(c.tonnageSets,8);
 assert.equal(c.tonnagePerSet,500);
 assert.ok(c.issues.some(i=>i.reason==='convention'));
 assert.equal(w.tonnage,4000);
 assert.equal(w.sets,10);
 assert.equal(w.tonnageSets,8);
 assert.equal(w.tonnagePerSet,500);
 assert.ok(w.issues.some(i=>i.reason==='convention'));
});

test('HOTFIX: load convention change between cycles marks convention-changed while keeping recorded volume delta',async()=>{
 const d=fresh();activate(d,'2026-10-01T08:00:00.000Z');
 // Cycle 1: PUSH-A-1 with machine-indication
 for(const [type,date] of [['PUSH A','2026-10-01'],['PULL A','2026-10-02'],['PUSH B','2026-10-03'],['PULL B','2026-10-04']]){
  await addV2Session(d,type,date,{kg:50,reps:10,sets:2,skipOtherExercises:true});
 }
 // Cycle 2: PUSH-A-1 explicitly changed to per-implement
 for(const [type,date] of [['PUSH A','2026-10-08'],['PULL A','2026-10-09'],['PUSH B','2026-10-10'],['PULL B','2026-10-11']]){
  const s=await addV2Session(d,type,date,{kg:50,reps:10,sets:2,skipOtherExercises:true});
  if(type==='PUSH A'){
   const e=d.entries.find(x=>x.sessionId===s.id);
   e.performance.loadConvention.basis='per-implement';
   e.performance.conventionExplicit=true;
   recordEntry(d,e);
  }
 }
 const r=cycleStats(d,PLAN_ID,{today:'2026-10-15'});
 assert.equal(r.completed.length,2);
 assert.equal(r.completed[1].comparable,false);
 assert.deepEqual(r.completed[1].incomparableReasons,['convention-changed']);
 assert.equal(r.completed[1].tonnage,4000);
 assert.equal(r.completed[1].delta.tonnage.percent,0);
});

test('FIX-02 POSITIVE: identical performed exercises with verified structure allow valid % progress (even with manual order)',async()=>{
 const d=fresh();activate(d,'2026-10-01T08:00:00.000Z');
 for(const [type,date] of [['PUSH A','2026-10-01'],['PULL A','2026-10-02'],['PUSH B','2026-10-03'],['PULL B','2026-10-04']]){
  await addV2Session(d,type,date,{kg:50,reps:10,sets:2,skipOtherExercises:true});
 }
 for(const [type,date] of [['PUSH A','2026-10-08'],['PUSH B','2026-10-09'],['PULL A','2026-10-10'],['PULL B','2026-10-11']]){
  await addV2Session(d,type,date,{kg:62.5,reps:10,sets:2,skipOtherExercises:true});
 }
 const r=cycleStats(d,PLAN_ID,{today:'2026-10-15'});
 assert.equal(r.completed[1].manualOrder,true);
 assert.equal(r.completed[1].missing.tonnage,0);
 assert.deepEqual(r.completed[1].issues,[]);
 assert.equal(r.completed[1].structureVerified,true);
 assert.equal(r.completed[1].comparable,true);
 assert.deepEqual(r.completed[1].incomparableReasons,[]);
 assert.ok(Math.abs(r.completed[1].delta.tonnage.percent-25)<1e-9);
 assert.ok(Math.abs(r.completed[1].delta.tonnagePerSet.percent-25)<1e-9);
});

test('FIX-07: cumulativeProgress calculates 0% -> 2% -> 3.02% for 100000 -> 102000 -> 103020 kg',()=>{
 const mk=(id,tonnage,reasons=[])=>({
  id,complete:true,hasRepeats:false,structureVerified:true,hasInvalidData:false,
  unverifiedCompleteness:false,missing:{tonnage:0},incomparableReasons:reasons,tonnage
 });
 const series=cumulativeProgress([
  mk('cycle-1',100000),
  mk('cycle-2',102000),
  mk('cycle-3',103020)
 ],{scope:'cycle'});
 assert.deepEqual(series.map(p=>[p.id,Number(p.value.toFixed(6)),p.isBase,p.join]),[
  ['cycle-1',0,true,false],
  ['cycle-2',2,false,true],
  ['cycle-3',3.02,false,true]
 ]);
});

test('FIX-07: cumulativeProgress handles regression, zero base, incomplete cycles, and structure change breaks',()=>{
 const mk=(id,tonnage,opts={})=>({
  id,complete:true,hasRepeats:false,structureVerified:true,hasInvalidData:false,
  unverifiedCompleteness:false,missing:{tonnage:0},incomparableReasons:[],tonnage,...opts
 });
 // Regression drops below 0%
 const reg=cumulativeProgress([mk('c1',100000),mk('c2',105000),mk('c3',98000)],{scope:'cycle'});
 assert.deepEqual(reg.map(p=>Number(p.value.toFixed(6))),[0,5,-2]);
 assert.deepEqual(reg.map(p=>p.join),[false,true,true]);

 // Zero base skipped until first nonzero comparable period
 const zero=cumulativeProgress([mk('c1',0),mk('c2',100000,{incomparableReasons:['zero-base']}),mk('c3',110000)],{scope:'cycle'});
 assert.equal(zero[0].value,null);
 assert.equal(zero[0].reason,'zero-base');
 assert.equal(zero[1].value,0);
 assert.equal(zero[1].isBase,true);
 assert.equal(zero[1].join,false);
 assert.ok(Math.abs(zero[2].value-10)<1e-9);
 assert.equal(zero[2].join,true);

 // Incomplete cycle excluded and never linked
 const inc=cumulativeProgress([mk('c1',100000),mk('inc',50000,{complete:false}),mk('c2',102000)],{scope:'cycle'});
 assert.equal(inc[1].value,null);
 assert.equal(inc[1].join,false);
 assert.equal(inc[2].join,false);

 // Structure change breaks the line (join: false) and resets baseline to 0%
 const changed=cumulativeProgress([
  mk('c1',100000),
  mk('c2',102000),
  mk('c3',80000,{incomparableReasons:['structure-changed']}),
  mk('c4',84000)
 ],{scope:'cycle'});
 assert.deepEqual(changed.map(p=>[Number(p.value.toFixed(6)),p.isBase,p.join]),[
  [0,true,false],
  [2,false,true],
  [0,true,false],
  [5,false,true]
 ]);

 // Weekly scope: inProgress week cannot become baseline; missing week breaks line
 const w=[
  {id:'w1',partial:true,inProgress:true,missing:{tonnage:0},tonnage:5000},
  {id:'w2',partial:false,inProgress:false,missing:{tonnage:0},tonnage:10000},
  {id:'w3',partial:false,inProgress:false,missing:{tonnage:1},tonnage:8000},
  {id:'w4',partial:false,inProgress:false,missing:{tonnage:0},tonnage:12000}
 ];
 const ws=cumulativeProgress(w,{scope:'weekly'});
 assert.equal(ws[0].value,null);
 assert.equal(ws[1].value,0);
 assert.equal(ws[1].isBase,true);
 assert.equal(ws[2].value,null);
 assert.equal(ws[3].join,false);
 assert.equal(ws[3].isBase,true);
 assert.equal(ws[3].value,0);
});
