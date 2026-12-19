import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {cycleStats,weeklyStats,UNASSIGNED} from '../model/plan-overview.mjs';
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
 assert.equal(r2.completed[1].delta.tonnage,null);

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
 assert.equal(r.completed[1].delta.tonnage,null);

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

test('REGRESSION PR #180 #1: legacy sessions without structure snapshots stay raw-summed but never comparable',()=>{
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
 // Raw totals are preserved (not hidden!)
 assert.equal(r.completed[0].tonnage,4000);
 assert.equal(r.completed[1].tonnage,8000);
 assert.equal(r.completed[0].structureVerified,false);
 assert.equal(r.completed[0].structureSignature,null);
 assert.equal(r.completed[1].structureVerified,false);
 assert.equal(r.completed[1].structureSignature,null);
 // Comparability MUST be false with NO misleading +100% delta
 assert.equal(r.completed[1].comparable,false);
 assert.ok(r.completed[1].incomparableReasons.includes('unverified-structure'));
 assert.equal(r.completed[1].delta.tonnage,null);
 assert.equal(r.completed[1].delta.tonnagePerSet,null);
 assert.equal(r.completed[1].delta.sets,null);
 assert.equal(r.completed[1].delta.reps,null);
});

test('REGRESSION PR #180 #2: session with partial logged exercises flags missing expected exercises and hides percentage',async()=>{
 const d=fresh();activate(d,'2026-10-01T08:00:00.000Z');
 // Cycle 1: complete (all other expected exercises explicitly skipped)
 for(const [type,date] of [['PUSH A','2026-10-01'],['PULL A','2026-10-02'],['PUSH B','2026-10-03'],['PULL B','2026-10-04']]){
  await addV2Session(d,type,date,{kg:50,reps:10,sets:2,skipOtherExercises:true});
 }
 // Cycle 2: PUSH A has 1 logged entry, remaining expected exercises are NOT logged and NOT skipped
 await addV2Session(d,'PUSH A','2026-10-08',{kg:60,reps:10,sets:2,skipOtherExercises:false});
 for(const [type,date] of [['PULL A','2026-10-09'],['PUSH B','2026-10-10'],['PULL B','2026-10-11']]){
  await addV2Session(d,type,date,{kg:60,reps:10,sets:2,skipOtherExercises:true});
 }
 const r=cycleStats(d,PLAN_ID,{today:'2026-10-15'});
 assert.equal(r.completed.length,2);
 // Raw logged tonnage of Cycle 2 is still preserved as descriptive data
 assert.equal(r.completed[1].tonnage,4800);
 assert.ok(r.completed[1].missing.tonnage>0);
 assert.ok(r.completed[1].issues.some(i=>i.reason==='no-results'&&i.date==='2026-10-08'));
 // Comparability MUST be false with NO misleading percentage
 assert.equal(r.completed[1].comparable,false);
 assert.ok(r.completed[1].incomparableReasons.includes('missing-data'));
 assert.equal(r.completed[1].delta.tonnage,null);
 assert.equal(r.completed[1].delta.tonnagePerSet,null);
 assert.equal(r.completed[1].delta.sets,null);
 assert.equal(r.completed[1].delta.reps,null);
});

test('FIX-02 REGRESSION: PUSH-A-1 vs PUSH-A-2 with remaining exercises skipped (4000 vs 8000 kg) has no % progress',async()=>{
 const d=fresh();activate(d,'2026-10-01T08:00:00.000Z');
 // Cycle 1: PUSH-A-1, PULL-A-1, PUSH-B-1, PULL-B-1 at 50 kg x 10 x 2 = 4000 kg
 for(const [type,date] of [['PUSH A','2026-10-01'],['PULL A','2026-10-02'],['PUSH B','2026-10-03'],['PULL B','2026-10-04']]){
  await addV2Session(d,type,date,{kg:50,reps:10,sets:2,skipOtherExercises:true});
 }
 // Cycle 2: PUSH-A-2 (instead of PUSH-A-1!) at 250 kg x 10 x 2 = 5000 kg + 3x1000 kg = 8000 kg
 await addV2Session(d,'PUSH A','2026-10-08',{exerciseId:'PUSH-A-2',kg:250,reps:10,sets:2,skipOtherExercises:true});
 for(const [type,date] of [['PULL A','2026-10-09'],['PUSH B','2026-10-10'],['PULL B','2026-10-11']]){
  await addV2Session(d,type,date,{kg:50,reps:10,sets:2,skipOtherExercises:true});
 }
 const r=cycleStats(d,PLAN_ID,{today:'2026-10-15'});
 assert.equal(r.completed.length,2);
 // Raw totals preserved
 assert.equal(r.completed[0].tonnage,4000);
 assert.equal(r.completed[1].tonnage,8000);
 assert.equal(r.completed[1].sets,8);
 assert.equal(r.completed[1].reps,80);
 // Explicit skips are NOT missing results
 assert.equal(r.completed[0].missing.tonnage,0);
 assert.equal(r.completed[1].missing.tonnage,0);
 assert.deepEqual(r.completed[0].issues,[]);
 assert.deepEqual(r.completed[1].issues,[]);
 // Verified structure, yet NOT comparable due to different performed/skipped exercises
 assert.equal(r.completed[0].structureVerified,true);
 assert.equal(r.completed[1].structureVerified,true);
 assert.equal(r.completed[1].comparable,false);
 assert.deepEqual(r.completed[1].incomparableReasons,['different-exercises']);
 assert.equal(r.completed[1].delta.tonnage,null);
 assert.equal(r.completed[1].delta.tonnagePerSet,null);
 assert.equal(r.completed[1].delta.sets,null);
 assert.equal(r.completed[1].delta.reps,null);
});

test('FIX-02 POSITIVE: identical performed and skipped exercises with verified structure allow valid % progress (even with manual order)',async()=>{
 const d=fresh();activate(d,'2026-10-01T08:00:00.000Z');
 // Cycle 1 (standard order): 4000 kg
 for(const [type,date] of [['PUSH A','2026-10-01'],['PULL A','2026-10-02'],['PUSH B','2026-10-03'],['PULL B','2026-10-04']]){
  await addV2Session(d,type,date,{kg:50,reps:10,sets:2,skipOtherExercises:true});
 }
 // Cycle 2 (manual order PUSH A -> PUSH B -> PULL A -> PULL B, identical exercises): 5000 kg (+25%)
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

test('FIX-02: different skips across multiple units and missing-vs-skipped distinction',async()=>{
 const d=fresh();activate(d,'2026-10-01T08:00:00.000Z');
 for(const [type,date] of [['PUSH A','2026-10-01'],['PULL A','2026-10-02'],['PUSH B','2026-10-03'],['PULL B','2026-10-04']]){
  await addV2Session(d,type,date,{kg:50,reps:10,sets:2,skipOtherExercises:true});
 }
 // Cycle 2: different exercise in both PUSH A and PULL B (all others skipped)
 await addV2Session(d,'PUSH A','2026-10-08',{exerciseId:'PUSH-A-2',kg:50,reps:10,sets:2,skipOtherExercises:true});
 await addV2Session(d,'PULL A','2026-10-09',{kg:50,reps:10,sets:2,skipOtherExercises:true});
 await addV2Session(d,'PUSH B','2026-10-10',{kg:50,reps:10,sets:2,skipOtherExercises:true});
 await addV2Session(d,'PULL B','2026-10-11',{exerciseId:'PULL-B-2',kg:50,reps:10,sets:2,skipOtherExercises:true});
 const r=cycleStats(d,PLAN_ID,{today:'2026-10-15'});
 assert.equal(r.completed[1].tonnage,4000);
 assert.equal(r.completed[1].missing.tonnage,0);
 assert.equal(r.completed[1].comparable,false);
 assert.deepEqual(r.completed[1].incomparableReasons,['different-exercises']);
 assert.equal(r.completed[1].delta.tonnage,null);

 // Cycle 3: same exercise as Cycle 2, but missing (not skipped) exercises -> missing-data
 await addV2Session(d,'PUSH A','2026-10-15',{exerciseId:'PUSH-A-2',kg:50,reps:10,sets:2,skipOtherExercises:false});
 await addV2Session(d,'PULL A','2026-10-16',{kg:50,reps:10,sets:2,skipOtherExercises:true});
 await addV2Session(d,'PUSH B','2026-10-17',{kg:50,reps:10,sets:2,skipOtherExercises:true});
 await addV2Session(d,'PULL B','2026-10-18',{exerciseId:'PULL-B-2',kg:50,reps:10,sets:2,skipOtherExercises:true});
 const r2=cycleStats(d,PLAN_ID,{today:'2026-10-20'});
 assert.equal(r2.completed[2].tonnage,4000);
 assert.ok(r2.completed[2].missing.tonnage>0);
 assert.equal(r2.completed[2].comparable,false);
 assert.deepEqual(r2.completed[2].incomparableReasons,['missing-data']);
 assert.equal(r2.completed[2].delta.tonnage,null);
});
