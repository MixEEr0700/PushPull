/** Read-only plan/session index and calendar aggregates. Never migrates history. */
import {snapshotFor,structuredSnapshot} from './journal.mjs';
import {flatten} from './performance.mjs';
import {PLAN_ID,buildPlan} from './v2-plan.mjs';
import {storedPlanModel} from './plan-import.mjs';
export const SOURCE='@source',UNASSIGNED='@unassigned';
export const METRICS=['tonnage','sets','reps','workouts'];
const DAY=86400000,iso=d=>d.toISOString().slice(0,10);
export function warsawDate(now=new Date()){return new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Warsaw',year:'numeric',month:'2-digit',day:'2-digit'}).format(now);}
function date(value){const d=new Date(value+'T12:00:00Z');if(!/^\d{4}-\d{2}-\d{2}$/.test(value??'')||!Number.isFinite(+d)||iso(d)!==value)throw Error('Nieprawidłowa data zakresu.');return d;}
export function weekOf(value){
 const d=date(value),monday=new Date(+d-((d.getUTCDay()+6)%7)*DAY),thursday=new Date(+monday+3*DAY),year=thursday.getUTCFullYear();
 const jan4=date(year+'-01-04'),firstMonday=new Date(+jan4-((jan4.getUTCDay()+6)%7)*DAY);
 return {id:year+'-W'+String(1+Math.round((monday-firstMonday)/(7*DAY))).padStart(2,'0'),from:iso(monday),to:iso(new Date(+monday+6*DAY))};
}
function recordedVersion(catalog,session){
 const link=catalog?.sessionVersions?.[session?.id];
 return link?.provenance==='session-start'?catalog.planVersions.find(v=>v.id===link.versionId&&v.provenance==='recorded'):null;
}
export function sessionPlanId(data,session,catalog=null){
 if(!session)return UNASSIGNED;
 const snap=snapshotFor(data,session.id);
 if(snap&&snap.id===session.journalSnapshotId)return snap.planVersionId;
 const recorded=!session.journalSnapshotId&&recordedVersion(catalog,session);
 return recorded?'@legacy:'+recorded.id:!session.journalSnapshotId&&Array.isArray(session.sourceExerciseIds)?SOURCE:UNASSIGNED;
}
// Append order records transitions. Invalid/missing timestamps never become dates.
function activationTime(value){
 if(typeof value!=='string'||!/^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|[+-]\d\d:\d\d)$/.test(value))return null;
 try{date(value.slice(0,10));}catch{return null;}
 return Number.isFinite(Date.parse(value))?value:null;
}
export function activationPeriods(data,planId){
 const log=Array.isArray(data.trainingJournal?.activations)?data.trainingJournal.activations:[];
 return log.flatMap((a,i)=>{
  if(a?.planVersionId!==planId)return [];
  const from=activationTime(a.at),next=log[i+1],ongoing=i===log.length-1&&data.trainingJournal.activePlanVersionId===planId;
  let to=activationTime(next?.at);if(from&&to&&Date.parse(to)<Date.parse(from))to=null;
  return [{from,to,ongoing,uncertain:!from||!ongoing&&!to}];
 });
}
/** Actual session dates on the existing exercise plot; no invented observations.
 * A missing ISO week or a known intervening plan activation breaks the line.
 */
export function exerciseTimeline(data,entries){
 const sessions=new Map(data.sessions.map(s=>[s.id,s]));
 const times=entries.map(e=>{try{return +date(sessions.get(e.sessionId)?.date);}catch{return null;}}),known=times.filter(t=>t!==null),min=Math.min(...known),max=Math.max(...known);
 return entries.map((e,i)=>{
  const previous=entries[i-1],s=sessions.get(e.sessionId),prior=previous&&sessions.get(previous.sessionId);
  let split=!previous||times[i]===null||times[i-1]===null;
  if(!split){
   const a=activationTime(snapshotFor(data,prior.id)?.startedAt),b=activationTime(snapshotFor(data,s.id)?.startedAt),priorPlan=sessionPlanId(data,prior),plan=sessionPlanId(data,s);
   split=+date(weekOf(s.date).from)-date(weekOf(prior.date).from)>7*DAY||priorPlan!==plan;
   if(a&&b)split||=(data.trainingJournal?.activations??[]).some(x=>x.planVersionId!==plan&&activationTime(x.at)&&Date.parse(x.at)>Date.parse(a)&&Date.parse(x.at)<=Date.parse(b));
  }
  return {x:times[i]===null?null:max===min?0.5:(times[i]-min)/(max-min),split};
 });
}
export function plans(data,catalog=null){
 const j=data.trainingJournal,current=j?.activePlanVersionId??SOURCE,rows=new Map();
 function add(version,model){if(rows.has(version.id))return;const observed=version.source?.reference==='observed-at-session-start';rows.set(version.id,{id:version.id,label:observed?'Szkielet źródłowy · '+version.units.map(u=>u.name).join(', '):version.label,version,model,kind:observed?'observed':'version'});}
 for(const v of j?.model.planVersions??[])add(v,j.model);
 for(const s of j?.sessionSnapshots??[]){const v=s.model.planVersions.find(v=>v.id===s.planVersionId);if(v)add(v,s.model);}
 for(const p of j?.importedPlans??[])if(p.planVersion)add(p.planVersion,null);
 if(!rows.has(PLAN_ID)&&j?.hiddenBuiltinV2!==true){const model=buildPlan('preview');add(model.planVersions[0],model);}
 rows.set(SOURCE,{id:SOURCE,label:'Szkielet źródłowy · zapisane ID / bieżące dane',kind:'source',model:null,version:null});
 for(const s of data.sessions){const v=recordedVersion(catalog,s),id=v&&'@legacy:'+v.id;if(v&&sessionPlanId(data,s,catalog)===id)rows.set(id,{id,label:'Szkielet zapisany · '+v.planId+' · '+v.id,kind:'recorded',version:v,model:null});}
 if(data.sessions.some(s=>sessionPlanId(data,s,catalog)===UNASSIGNED))rows.set(UNASSIGNED,{id:UNASSIGNED,label:'Nieprzypisane / historyczne',kind:'unassigned',model:null,version:null});
 return [...rows.values()].map(p=>{
  const stored=p.kind==='version'?storedPlanModel(data,p.id):null;if(stored){p={...p,model:stored,version:stored.planVersions.find(v=>v.id===p.id)};}
  const sessions=data.sessions.filter(s=>sessionPlanId(data,s,catalog)===p.id),activations=(Array.isArray(j?.activations)?j.activations:[]).filter(a=>a?.planVersionId===p.id),periods=activationPeriods(data,p.id);
  const dates=sessions.filter(s=>s.status==='done'&&p.kind!=='unassigned'&&((snapshotFor(data,s.id)&&snapshotFor(data,s.id).id===s.journalSnapshotId)||!s.journalSnapshotId&&recordedVersion(catalog,s))).flatMap(s=>{try{date(s.date);return [s.date];}catch{return [];}}).sort();
  const trainingRange=dates.length?{from:dates[0],to:dates.at(-1)}:null;
  return {...p,current:p.id===current,sessions:sessions.length,activatedAt:activationTime(activations.at(-1)?.at),periods,trainingRange,currentPeriodUnknown:p.id===current&&!periods.some(p=>p.ongoing),status:p.id===current?'current':sessions.length||activations.length?'previous':p.id===PLAN_ID&&!stored&&!j?.model.planVersions.some(v=>v.id===PLAN_ID)?'available':'saved',canActivate:p.kind==='version'&&(!!stored||p.id===PLAN_ID&&!j?.model.planVersions.some(v=>v.id===PLAN_ID)&&!j?.sessionSnapshots.some(s=>s.planVersionId===PLAN_ID))};
 }).filter(p=>p.id!==SOURCE||p.current||p.sessions);
}
/** One execution row = one performed set (L/P separate); drop segments are not extra sets.
 * Unknown legacy series are missing metrics, never inferred from plan targets.
 */
export function entryTotals(data,entry,snapshot=snapshotFor(data,entry.sessionId)){
 const native=structuredSnapshot(snapshot)&&entry.performance?.version===2;
 const segments=native?flatten(entry.performance):entry.series;
 if(!Array.isArray(segments)||!segments.length)return {tonnage:null,sets:null,reps:null};
 const valid=segments.every(s=>Number.isFinite(Number(s.kg))&&Number(s.kg)>=0&&Number.isSafeInteger(Number(s.reps))&&Number(s.reps)>0);
 const basis=native?entry.performance.loadConvention?.basis:null;
 const totals={sets:native?entry.performance.rows.length:segments.length,reps:valid?segments.reduce((n,s)=>n+Number(s.reps),0):null,tonnage:valid?segments.reduce((n,s)=>n+Number(s.kg)*Number(s.reps)*(basis==='per-implement'&&s.side==='both'?2:1),0):null};
 if(native&&basis===null)totals.tonnage=null;
 if(basis==='bodyweight-extra'){totals.additionalLoadTonnage=totals.tonnage;totals.tonnage=null;totals.tonnageKind='additional-load';}
 if(basis==='sled')totals.tonnageKind='recorded-load';
 return totals;
}
const VOLUME_METRICS=['tonnage','sets','reps'];
const WEEK_METRICS=[...METRICS,'tonnagePerSet'];

function isOpenPosition(position,model){
 if(position.setState==='unspecified')return true;
 // Older plans represented an open position as a single empty main set.
 const sets=model.sets.filter(set=>set.positionId===position.id);
 if(sets.length!==1)return false;
 const [set]=sets;
 return set.role==='main'&&set.reps===null&&set.rir===null&&set.tempo===null&&set.side===null
  &&set.backoffFromSetId===null&&set.restSeconds===null
  &&!model.drops.some(drop=>drop.setId===set.id)
  &&!model.groups.some(group=>group.positionIds.includes(position.id));
}

function inspectSessionResults(data,session,entries,catalog){
 const saved=snapshotFor(data,session.id),snapshot=saved?.id===session.journalSnapshotId?saved:null;
 const positions=snapshot?.model.positions.filter(p=>p.planVersionId===snapshot.planVersionId&&p.unitId===snapshot.unitId)??[];
 const version=!session.journalSnapshotId?recordedVersion(catalog,session):null;
 const legacyExercises=version?.exercises??[];
 const sourceIds=!session.journalSnapshotId&&Array.isArray(session.sourceExerciseIds)?session.sourceExerciseIds:[];
 const source=positions.length?'snapshot':legacyExercises.length?'recorded':sourceIds.length?'source-ids':'unknown';
 const history={type:session.type,seq:session.seq,source,
  version:snapshot?.planVersionId??version?.id??null,
  hasSnapshotRef:!!session.journalSnapshotId};
 const recordedIds=new Set(entries.map(e=>e.exerciseId));
 const skippedIds=new Set(Array.isArray(session.skippedExerciseIds)?session.skippedExerciseIds:[]);
 const positionsById=new Map(positions.map(p=>[p.id,p]));
 const matches=new Map();
 for(const entry of entries){
  const pos=positionsById.get(entry.journalPositionId);
  if(pos&&entry.journalSnapshotId===snapshot.id&&pos.exerciseId===entry.exerciseId&&pos.variantId===entry.journalVariantId)matches.set(entry,pos);
 }
 const boundIds=new Set([...matches.values()].map(p=>p.id));
 const optionalPositions=new Set(positions.filter(p=>isOpenPosition(p,snapshot.model)).map(p=>p.id));
 const issue=(exercise,reason,detail)=>({date:session.date,exercise,reason,history,detail});
 const missing=[];
 if(positions.length){
  // One result can cover only its own historical position, including in supersets.
  for(const pos of positions){
   if(optionalPositions.has(pos.id)||skippedIds.has(pos.exerciseId)||boundIds.has(pos.id))continue;
   const related=entries.filter(e=>e.exerciseId===pos.exerciseId||e.journalPositionId===pos.id);
   const otherPositions=[...new Set(related.map(e=>e.journalPositionId).filter(id=>id&&id!==pos.id))];
   missing.push(issue(pos.label,related.length?'position-result':'no-results',{
    exerciseId:pos.exerciseId,positionId:pos.id,...(otherPositions.length?{otherPositions}:{})
   }));
  }
 }else{
  const expected=source==='recorded'?legacyExercises:source==='source-ids'?sourceIds.map(id=>({id})):[];
  for(const ex of expected){
   if(!recordedIds.has(ex.id)&&!skippedIds.has(ex.id)){
    const label=ex.name??data.exercises?.[session.type]?.find(e=>e.id===ex.id)?.name??ex.id;
    missing.push(issue(label,'no-results',{exerciseId:ex.id}));
   }
  }
  if(source==='unknown'&&!entries.length)missing.push(issue(session.type,'no-session-results'));
 }
 const expectedIds=new Set(positions.length?positions.map(p=>p.exerciseId):
  source==='recorded'?legacyExercises.map(e=>e.id):source==='source-ids'?sourceIds:[]);
 const outside=[];
 for(const entry of entries){
  if(matches.has(entry)||source==='unknown'||!positions.length&&expectedIds.has(entry.exerciseId))continue;
  const label=positions.find(p=>p.exerciseId===entry.exerciseId)?.label
   ??data.exercises?.[session.type]?.find(e=>e.id===entry.exerciseId)?.name??entry.exerciseId;
  outside.push(issue(label,expectedIds.has(entry.exerciseId)||positionsById.has(entry.journalPositionId)?'unbound-result':'outside-plan',{
   exerciseId:entry.exerciseId,positionId:entry.journalPositionId,variantId:entry.journalVariantId,
   otherSnapshot:!!entry.journalSnapshotId&&entry.journalSnapshotId!==snapshot?.id
  }));
 }
 if(source==='unknown'&&entries.length)outside.push(issue(session.type,'unknown-plan'));
 return {snapshot,positions,legacyExercises,history,recordedIds,skippedIds,matches,optionalPositions,missing,outside,issue};
}

function resultTotals(data,entry,snapshot,position){
 const native=structuredSnapshot(snapshot)&&entry.performance?.version===2;
 const totals=entryTotals(data,entry,snapshot);
 if(totals.sets===null)return {totals,reason:'series'};
 if(totals.reps===null)return {totals,reason:'invalid-series'};
 if(!native)return {totals,legacy:!position?.loadConvention?.basis};

 const load=entry.performance.loadConvention;
 if(!load?.basis)return {totals:{...totals,tonnage:null},reason:'convention'};
 if(load.unit!=='kg')return {totals:{...totals,tonnage:null},reason:'unit'};
 if(!position||load.unit!==position.loadConvention.unit||
    position.loadConvention.basis!==null&&load.basis!==position.loadConvention.basis&&entry.performance.conventionExplicit!==true){
  return {totals:{...totals,tonnage:null},reason:'binding'};
 }
 // Weekly volume measures external load. A bodyweight-extra result supplies that
 // exact value even though its total load (including body mass) is unavailable.
 if(totals.tonnageKind==='additional-load')totals.tonnage=totals.additionalLoadTonnage;
 return {totals};
}

function weekChangeBlocker(week,previous,metric,provisional){
 if(!previous)return 'first-week';
 if(week.partial&&!provisional)return 'selected-range';
 if(previous.partial)return 'previous-range';
 if(week.missing[metric]||previous.missing[metric]||week[metric]===null||previous[metric]===null)return 'results';
 return null;
}

function weekChange(week,previous,metric,provisional=false){
 if(weekChangeBlocker(week,previous,metric,provisional))return null;
 const value=week[metric],base=previous[metric];
 return {absolute:value-base,percent:base===0?null:100*(value/base-1)};
}

export function weeklyStats(data,planId,{from,to,today=warsawDate(),catalog=null}={}){
 date(today);
 const boundTo=to??today;
 date(boundTo);
 if(from!==undefined){
  date(from);
  if(from>boundTo)throw Error('Początek zakresu musi poprzedzać koniec.');
 }
 const sessions=[];
 let invalidDates=0,firstWeek=null;
 for(const session of data.sessions){
  if(session.status!=='done'||sessionPlanId(data,session,catalog)!==planId)continue;
  let week;
  try{week=weekOf(session.date);}catch{invalidDates++;continue;}
  if(session.date>today||session.date>boundTo||from!==undefined&&session.date<from)continue;
  sessions.push({session,week});
  if(firstWeek===null||week.from<firstWeek)firstWeek=week.from;
 }

 // The default range starts with the first saved completed workout. An empty
 // history still has a current week, but no invented historical rows.
 const rows=[],byWeek=new Map(),start=from??firstWeek??weekOf(boundTo).from,end=date(boundTo);
 for(let d=date(weekOf(start).from);d<=end;d=new Date(+d+7*DAY)){
  const w={...weekOf(iso(d)),tonnage:0,tonnageSets:0,sets:0,reps:0,workouts:0,tonnagePerSet:null,
   missing:Object.fromEntries(WEEK_METRICS.map(k=>[k,0])),issues:[],unknownConvention:0,
   additionalLoadTonnage:0,recordedSledTonnage:0};
  w.inProgress=w.from<=today&&today<=w.to;
  w.partial=w.from<start||w.to>boundTo||w.to>=today;
  rows.push(w);
  byWeek.set(w.id,w);
 }
 const entriesBySession=new Map(sessions.map(({session})=>[session.id,[]]));
 for(const entry of data.entries)entriesBySession.get(entry.sessionId)?.push(entry);
 for(const {session,week} of sessions){
  const w=byWeek.get(week.id),entries=entriesBySession.get(session.id);
  const {snapshot,positions,legacyExercises,matches,missing,outside,issue}=inspectSessionResults(data,session,entries,catalog);
  w.workouts++;
  if(missing.length)for(const k of VOLUME_METRICS)w.missing[k]++;
  w.issues.push(...missing,...outside);
  for(const entry of entries){
   const position=matches.get(entry);
   const historicalName=position?.label??positions.find(p=>p.exerciseId===entry.exerciseId)?.label??legacyExercises.find(e=>e.id===entry.exerciseId)?.name??data.exercises?.[session.type]?.find(e=>e.id===entry.exerciseId)?.name;
   const {totals,reason,legacy}=resultTotals(data,entry,snapshot,position);
   if(reason)w.issues.push(issue(historicalName??entry.exerciseId,reason,{exerciseId:entry.exerciseId,positionId:entry.journalPositionId}));
   if(legacy)w.unknownConvention++;
   if(totals.tonnageKind==='additional-load'&&totals.tonnage!==null)w.additionalLoadTonnage+=totals.tonnage;
   if(totals.tonnageKind==='recorded-load'&&totals.tonnage!==null)w.recordedSledTonnage+=totals.tonnage;
   if(totals.tonnage!==null&&totals.sets!==null&&totals.sets>0)w.tonnageSets+=totals.sets;
   for(const k of VOLUME_METRICS){
    if(totals[k]===null)w.missing[k]++;
    else w[k]+=totals[k];
   }
  }
 }
 rows.forEach(w=>{
  w.missing.tonnagePerSet=w.missing.tonnage+w.missing.sets;
  if(w.tonnageSets>0)w.tonnagePerSet=w.tonnage/w.tonnageSets;
 });
 rows.forEach((w,i)=>{
  const previous=rows[i-1];
  w.delta=Object.fromEntries(WEEK_METRICS.map(k=>[k,weekChange(w,previous,k)]));
  const provisional=w.inProgress&&w.from>=start&&boundTo>=today;
  if(provisional){
   w.provisionalDelta=Object.fromEntries(WEEK_METRICS.map(k=>[k,weekChange(w,previous,k,true)]));
  }
  w.tonnageComparisonBlocker=weekChangeBlocker(w,previous,'tonnage',provisional)
   ??(previous.tonnage===0?'zero-base':null);
 });
 const totals=Object.fromEntries(METRICS.map(k=>[k,rows.reduce((n,w)=>n+w[k],0)]));
 const missing=Object.fromEntries(METRICS.map(k=>[k,rows.reduce((n,w)=>n+w.missing[k],0)]));
 return {from:start,to:boundTo,rows,totals,missing,invalidDates};
}

const DEFAULT_ROTATION=['PUSH A','PULL A','PUSH B','PULL B'];

function cycleUnitOrder(data,planId,catalog){
 const plan=plans(data,catalog).find(p=>p.id===planId);
 if(plan?.kind==='version'&&Array.isArray(plan.version?.units)&&plan.version.units.length){
  return plan.version.units.slice().sort((a,b)=>a.order-b.order).map(u=>u.id);
 }
 return DEFAULT_ROTATION;
}

function sessionStructureKey(snapshot,positions,legacyExercises,optionalPositions){
 if(snapshot){
  if(!positions.length)return null;
  const setCounts=new Map();
  for(const s of snapshot.model.sets??[])setCounts.set(s.positionId,(setCounts.get(s.positionId)??0)+1);
  if(positions.some(p=>!setCounts.has(p.id)&&p.setState!=='unspecified'))return null;
  return positions.map(p=>p.exerciseId+':'+(optionalPositions.has(p.id)?'open':setCounts.get(p.id))).sort().join(',');
 }
 if(legacyExercises.length&&legacyExercises.every(e=>Number.isInteger(Number(e.sets))&&Number(e.sets)>0)){
  return legacyExercises.map(e=>e.id+':'+Number(e.sets)).sort().join(',');
 }
 return null;
}

function aggregateCycleSessions(data,group,unitOrder,catalog,entriesBySession){
 const cycle={
  id:'',number:null,complete:group.complete,inProgress:group.inProgress,
  startedMidCycle:group.startedMidCycle,manualOrder:group.manualOrder,
  hasRepeats:group.hasRepeats,repeatedTypes:[...new Set(group.repeatedTypes)],
  uniqueUnits:group.seenTypes.size,targetUnits:unitOrder.length,
  from:group.sessions[0].date,to:group.sessions.at(-1).date,
  durationDays:Math.round((+date(group.sessions.at(-1).date)-date(group.sessions[0].date))/DAY)+1,
  types:group.sessions.map(s=>s.type),
  sessionIds:group.sessions.map(s=>s.id),
  tonnage:0,tonnageSets:0,sets:0,reps:0,workouts:0,tonnagePerSet:null,
  missing:Object.fromEntries(WEEK_METRICS.map(k=>[k,0])),
  issues:[],unknownConvention:0,additionalLoadTonnage:0,recordedSledTonnage:0,
  isBaseline:false,comparable:true,incomparableReasons:[],
  structureVerified:true,unverifiedCompleteness:false,hasInvalidData:false,
  structureSignature:null,executionSignature:null,performedSignature:null,conventionSignature:null,optionalConventions:null,
  delta:Object.fromEntries(WEEK_METRICS.map(k=>[k,null]))
 };
 const unitSigs=new Map(),unitExec=new Map(),unitConv=new Map(),optionalConventions=new Map();
 for(const session of group.sessions){
  const entries=entriesBySession.get(session.id)??[];
  const {snapshot,positions,legacyExercises,history,recordedIds,skippedIds,matches,optionalPositions,missing,outside,issue}=
   inspectSessionResults(data,session,entries,catalog);
  const sig=sessionStructureKey(snapshot,positions,legacyExercises,optionalPositions);
  if(sig===null)cycle.structureVerified=false;
  else if(!unitSigs.has(session.type))unitSigs.set(session.type,sig);
  if(!unitExec.has(session.type)){
   const requiredIds=new Set(entries.filter(entry=>!optionalPositions.has(matches.get(entry)?.id)).map(entry=>entry.exerciseId));
   unitExec.set(session.type,{
    required:[...requiredIds].sort().join(','),
    performed:[...recordedIds].sort().join(','),
    skipped:[...skippedIds].sort().join(',')
   });
  }
  cycle.workouts++;
  if(history.source==='unknown'||outside.length)cycle.unverifiedCompleteness=true;
  // A partial log can still show its recorded volume change.
  if(!entries.length&&missing.length)cycle.hasInvalidData=true;
  for(const k of VOLUME_METRICS)cycle.missing[k]+=missing.length;
  cycle.issues.push(...missing,...outside);
  const convPairs=[];
  for(const entry of entries){
   const position=matches.get(entry);
   const historicalName=position?.label??positions.find(p=>p.exerciseId===entry.exerciseId)?.label??legacyExercises.find(e=>e.id===entry.exerciseId)?.name??data.exercises?.[session.type]?.find(e=>e.id===entry.exerciseId)?.name;
   const {totals,reason,legacy}=resultTotals(data,entry,snapshot,position);
   const basis=structuredSnapshot(snapshot)&&entry.performance?.version===2?(entry.performance.loadConvention?.basis??'null'):'legacy';
   if(optionalPositions.has(position?.id)){
    if(!optionalConventions.has(position.id))optionalConventions.set(position.id,new Set());
    optionalConventions.get(position.id).add(basis);
   }else convPairs.push(entry.exerciseId+':'+basis);
   if(reason){
    cycle.issues.push(issue(historicalName??entry.exerciseId,reason,{exerciseId:entry.exerciseId,positionId:entry.journalPositionId}));
    if(reason==='series'||reason==='invalid-series')cycle.hasInvalidData=true;
   }
   if(legacy)cycle.unknownConvention++;
   if(totals.tonnageKind==='additional-load'&&totals.tonnage!==null)cycle.additionalLoadTonnage+=totals.tonnage;
   if(totals.tonnageKind==='recorded-load'&&totals.tonnage!==null)cycle.recordedSledTonnage+=totals.tonnage;
   if(totals.tonnage!==null&&totals.sets!==null&&totals.sets>0)cycle.tonnageSets+=totals.sets;
   for(const k of VOLUME_METRICS){
    if(totals[k]===null)cycle.missing[k]++;
    else cycle[k]+=totals[k];
   }
  }
  if(!unitConv.has(session.type))unitConv.set(session.type,convPairs.sort().join(','));
 }
 cycle.missing.tonnagePerSet=cycle.missing.tonnage+cycle.missing.sets;
 if(cycle.tonnageSets>0)cycle.tonnagePerSet=cycle.tonnage/cycle.tonnageSets;
 cycle.structureSignature=cycle.structureVerified?unitOrder.map(u=>u+'='+(unitSigs.get(u)??'')).join('|'):null;
 cycle.performedSignature=unitOrder.map(u=>u+'='+(unitExec.get(u)?.required??'')).join('|');
 cycle.executionSignature=unitOrder.map(u=>{const ex=unitExec.get(u);return u+'='+(ex?ex.performed+'~'+ex.skipped:'');}).join('|');
 cycle.conventionSignature=unitOrder.map(u=>u+'='+(unitConv.get(u)??'')).join('|');
 cycle.optionalConventions=Object.fromEntries([...optionalConventions].map(([id,bases])=>[id,[...bases].sort().join(',')]));
 return cycle;
}

/** Read-only progression aggregates grouped by full training rotation cycles.
 * Never groups mechanically by 4 sessions; respects rotation order, manual
 * selections, repeated session types, plan snapshots, and missing data.
 */
export function cycleStats(data,planId,{from,to,today=warsawDate(),catalog=null}={}){
 date(today);
 const boundTo=to??today;
 date(boundTo);
 if(from!==undefined){
  date(from);
  if(from>boundTo)throw Error('Początek zakresu musi poprzedzać koniec.');
 }
 const unitOrder=cycleUnitOrder(data,planId,catalog);
 const targetCount=unitOrder.length;
 const qualifying=[];
 let invalidDates=0;
 for(const session of data.sessions){
  if(session.status!=='done'||sessionPlanId(data,session,catalog)!==planId)continue;
  try{date(session.date);}catch{invalidDates++;continue;}
  if(session.date>today||session.date>boundTo||from!==undefined&&session.date<from)continue;
  if(!unitOrder.includes(session.type))continue;
  qualifying.push(session);
 }
 // Chronological ascending order (exact inverse of journal calendarOrder)
 qualifying.sort((a,b)=>a.date.localeCompare(b.date)||(a.seq??0)-(b.seq??0)||b.id.localeCompare(a.id));

 const entriesBySession=new Map(qualifying.map(s=>[s.id,[]]));
 for(const entry of data.entries)entriesBySession.get(entry.sessionId)?.push(entry);

 const rawGroups=[];
 let current=null;
 const startGroup=session=>{
  const idx=unitOrder.indexOf(session.type);
  return {
   sessions:[session],seenTypes:new Set([session.type]),repeatedTypes:[],
   hasRepeats:false,manualOrder:false,startedMidCycle:idx!==0,
   lastUnitIndex:idx,expectedIndex:idx+1,complete:false,inProgress:false
  };
 };
 for(const session of qualifying){
  const idx=unitOrder.indexOf(session.type);
  if(!current){
   current=startGroup(session);
  }else if(idx===0){
   // A new cycle-start unit closes any incomplete fragment before it.
   rawGroups.push({...current,complete:false,inProgress:false});
   current=startGroup(session);
  }else if(current.seenTypes.has(session.type)){
   // Repeated non-start unit inside an open cycle marks it as containing repeats.
   current.sessions.push(session);
   current.repeatedTypes.push(session.type);
   current.hasRepeats=true;
  }else{
   if(idx!==current.expectedIndex)current.manualOrder=true;
   current.sessions.push(session);
   current.seenTypes.add(session.type);
   current.lastUnitIndex=idx;
   current.expectedIndex=idx+1;
  }
  if(!current.startedMidCycle&&current.seenTypes.size===targetCount){
   rawGroups.push({...current,complete:true,inProgress:false});
   current=null;
  }
 }
 if(current){
  rawGroups.push({...current,complete:false,inProgress:true});
 }

 let completedNumber=0,incompleteIndex=0,previousComplete=null;
 const completed=[],incomplete=[],rows=[];
 for(const group of rawGroups){
  const cycle=aggregateCycleSessions(data,group,unitOrder,catalog,entriesBySession);
  if(cycle.complete){
   completedNumber++;
   cycle.number=completedNumber;
   cycle.id='cycle-'+completedNumber;
   if(!previousComplete){
    cycle.isBaseline=true;
    cycle.comparable=false;
   }else{
    if(cycle.hasRepeats||previousComplete.hasRepeats)cycle.incomparableReasons.push('repeated-session');
    if(!cycle.structureVerified||!previousComplete.structureVerified||!cycle.structureSignature||!previousComplete.structureSignature)cycle.incomparableReasons.push('unverified-structure');
    else if(cycle.structureSignature!==previousComplete.structureSignature)cycle.incomparableReasons.push('structure-changed');
    if(cycle.hasInvalidData||previousComplete.hasInvalidData||cycle.unverifiedCompleteness||previousComplete.unverifiedCompleteness||cycle.missing.tonnage>0||previousComplete.missing.tonnage>0){
     cycle.incomparableReasons.push('missing-data');
    }
    if(cycle.performedSignature!==previousComplete.performedSignature)cycle.incomparableReasons.push('different-exercises');
    else if(cycle.conventionSignature!==previousComplete.conventionSignature||
     Object.entries(cycle.optionalConventions).some(([id,basis])=>
      Object.hasOwn(previousComplete.optionalConventions,id)&&previousComplete.optionalConventions[id]!==basis)){
     cycle.incomparableReasons.push('convention-changed');
    }
    cycle.comparable=cycle.incomparableReasons.length===0;

    for(const k of WEEK_METRICS){
     const value=cycle[k],base=previousComplete[k];
     if(cycle.hasInvalidData||previousComplete.hasInvalidData||value===null||base===null){
      cycle.delta[k]=null;
      continue;
     }
     if(base===0){
      if(k==='tonnage'&&!cycle.incomparableReasons.includes('zero-base'))cycle.incomparableReasons.push('zero-base');
      cycle.delta[k]={absolute:value-base,percent:null};
     }else{
      cycle.delta[k]={absolute:value-base,percent:100*(value/base-1)};
     }
    }
   }
   previousComplete=cycle;
   completed.push(cycle);
  }else{
   incompleteIndex++;
   cycle.id='incomplete-'+incompleteIndex;
   cycle.comparable=false;
   incomplete.push(cycle);
  }
  rows.push(cycle);
 }

 const activeIncomplete=rawGroups.at(-1)?.complete===false?rows.at(-1):null;
 const totals=Object.fromEntries(METRICS.map(k=>[k,completed.reduce((n,c)=>n+c[k],0)]));
 const missing=Object.fromEntries(METRICS.map(k=>[k,completed.reduce((n,c)=>n+c.missing[k],0)]));
 return {unitOrder,targetUnits:targetCount,from:qualifying[0]?.date??boundTo,to:boundTo,rows,completed,incomplete,activeIncomplete,totals,missing,invalidDates};
}

/** Derived cumulative volume progress series relative to the first comparable
 * nonzero period (0%). Breaks the line across incomparable periods, missing
 * tonnage, or structural/convention changes. Never mutates source records.
 */
export function cumulativeProgress(rows,{scope='cycle'}={}){
 const weekly=scope==='weekly';
 let base=null,previous=null,previousValue=null;
 return rows.map(row=>{
  const partial=weekly&&row.partial&&!row.inProgress;
  const valid=weekly
   ? !partial&&!row.missing.tonnage&&row.tonnage!==null
   : row.complete&&!row.hasRepeats&&row.structureVerified&&!row.hasInvalidData&&!row.unverifiedCompleteness&&!row.missing.tonnage&&row.tonnage!==null;
  if(!valid){
   previous=row;
   previousValue=null;
   return {id:row.id,value:null,baseId:null,baseTonnage:null,isBase:false,join:false,reason:row.missing.tonnage?'missing':'incomparable'};
  }
  const canStartBase=row.tonnage>0&&(!weekly||!row.inProgress);
  if(!base){
   if(!canStartBase){
    previous=row;
    previousValue=null;
    return {id:row.id,value:null,baseId:null,baseTonnage:null,isBase:false,join:false,reason:row.tonnage===0?'zero-base':'in-progress'};
   }
   base=row;
   previous=row;
   previousValue=0;
   return {id:row.id,value:0,baseId:base.id,baseTonnage:base.tonnage,isBase:true,join:false,reason:null};
  }
  const comparableWithPrev=weekly
   ? previous&&!previous.missing.tonnage&&(!previous.partial)
   : previous&&!row.incomparableReasons.some(r=>r!=='zero-base');
  if(!comparableWithPrev){
   if(!canStartBase){
    base=null;
    previous=row;
    previousValue=null;
    return {id:row.id,value:null,baseId:null,baseTonnage:null,isBase:false,join:false,reason:'incomparable'};
   }
   base=row;
   previous=row;
   previousValue=0;
   return {id:row.id,value:0,baseId:base.id,baseTonnage:base.tonnage,isBase:true,join:false,reason:'reset'};
  }
  const value=100*(row.tonnage/base.tonnage-1);
  const join=previousValue!==null;
  previous=row;
  previousValue=value;
  return {id:row.id,value,baseId:base.id,baseTonnage:base.tonnage,isBase:false,join,reason:null};
 });
}
