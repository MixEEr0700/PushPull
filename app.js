'use strict';
(async()=>{
document.getElementById('app').textContent='Otwieranie i weryfikowanie bazy danych… Aktualizacja zapisu może potrwać. Nie zamykaj aplikacji.';
const TYPES=['PUSH A','PULL A','PUSH B','PULL B'];
// Dane demonstracyjne: wymagają sprawdzenia z oryginalnym planem.
const raw={
'PUSH A':[['Prostowanie ud obunóż',3,'8–10','105'],['Smith skos 30°',2,'5–7','80'],['Klatka maszyna',2,'5–7 + backoff','102,5'],['Dipy',2,'8–10','90'],['Wznosy bok',3,'10–12 + drop','20'],['Bayesian curl',2,'6–8 + backoff','37,5'],['Triceps sznur zza głowy',3,'8–10','72,5'],['Brzuch',3,'wg planu','']],
'PULL A':[['Uginanie ud',3,'8–10','57,5'],['Odwodzenie ud',2,'10–12','105'],['T-bar row',2,'5–7 + backoff','107,5'],['Drążek górny',2,'8–10','92,5'],['Wiosłowanie jednorącz',2,'10–12','42,5'],['Odwodzenie linką',2,'10–12','25'],['Biceps sznur',2,'6–8 + backoff','75'],['Łydka',3,'wg planu','']],
'PUSH B':[['Prostowanie ud jednonóż',3,'10–12','105'],['Przywodzenie ud',2,'10–12','105'],['Butterfly',2,'8–10','65'],['Smith skos 60/75°',2,'5–7 + backoff','60'],['Skos hantle 30°',2,'6–8','42,5'],['Biceps supinacja',2,'8–10','22,5'],['Cross cable triceps',3,'8–10','32,5'],['Wznosy linka dolna',2,'12 / 15–20','25'],['Brzuch',3,'wg planu','']],
'PULL B':[['Uginanie ud jednonóż',3,'8–10','57,5'],['Odwodzenie ud',2,'10–12','105'],['Wiosłowanie hantlem',2,'8–10','47,5'],['Ściąganie do biodra',3,'8–10','72,5'],['Wiosłowanie maszyna',2,'8–10','80'],['Narciarz + shrugs',2,'8–10','75'],['Odwrotny butterfly',3,'12–15 + drop','35'],['Modlitewnik jednorącz',2,'8–10','17,5'],['Łydka',3,'wg planu','']]};
const initialExercises=Object.fromEntries(Object.entries(raw).map(([type,rows])=>[type,rows.map((r,i)=>({id:type.replace(/ /g,'-')+'-'+(i+1),name:r[0],sets:r[1],target:r[2],initialKg:r[3],tempo:'do uzupełnienia',rir:'do uzupełnienia',notes:''}))]));
const STORE='pushpull_skeleton_v1';const today=()=>new Date().toLocaleDateString('en-CA');const uid=()=>crypto.randomUUID?.()||String(Date.now()+Math.random());
function fresh(){return {version:1,exercises:initialExercises,sessions:[],entries:[],changes:{},nextType:'PUSH A',activeId:null}}
const startupModules=Promise.all(['journal','v2-plan','performance-editor','performance','plan-import','plan-overview'].map(name=>import('./model/'+name+'.mjs')));
// The imports can fail while the database is still opening. Await below still
// reports the error, without an early unhandled rejection.
void startupModules.catch(()=>{});
performance.mark('pushpull-database-start');
let canonicalLocked=false;
function canonicalLocalBlocked(){try{return !!localStorage.getItem('pushpull_canonical_restore_pending')}catch{return true}}
const canonicalGate=await import('./model/canonical-restore-gate.mjs');
if(await canonicalStartupBlocked())return;
async function canonicalStartupBlocked(){try{if(!await canonicalGate.pendingCanonicalRestore())return false;canonicalGate.showCanonicalPending();}catch(error){canonicalGate.showCanonicalPending('Nie można potwierdzić stanu przywracania: '+error.message);}return true;}
const database=await PushPullDB.open(fresh,{training:true});
if(await canonicalStartupBlocked())return;
performance.mark('pushpull-database-ready');
let recoveryError=database.error;
let data=database.value||fresh();
const [journal,v2,rich,performanceAPI,planImport,overview]=await startupModules;
let journalAPI=data.trainingJournal?journal:null;
let dataView='data',selectedPlanId=null,statsView='cycles',weeklyPlanId=null,weeklyWeek=null,weeklyMetric='progress',weeklyStart=null,weeklyReport=null,cycleId=null,cycleMetric='progress',cycleStart=null,cycleReport=null,planCandidate=null,planError='';
let switchPlans=false,switchPlanId=null;
const exercisePlanFilters=new Map();
let overviewRevision=null,overviewCatalog=null;
function planCatalog(){if(overviewRevision!==database.revision){overviewCatalog=database.catalog??database.export().catalog;overviewRevision=database.revision;}return overviewCatalog;}
const sessionExercises=s=>journal.exercisesFor(data,s);
performance.mark('pushpull-drafts-start');
const savedDrafts=await (await import('./model/workout-drafts.mjs')).openDrafts(database);
performance.mark('pushpull-drafts-ready');
if(database.historyDeferred&&savedDrafts.records.some(r=>r.sessionId!==data.activeId)){await database.ensureHistory();data=database.value;}
const draftCollector=await import('./model/draft-collector.mjs');
const draftObserver=draftCollector.openDraftObserver(()=>{canonicalCaptureRevision();return savedDrafts.readEvidence();});
let draftReport=null,draftCollectError='',draftCollecting=false,draftCollectController=null;
let drive=null,driveInitError='',drivePoints=null,backupAdvancedOpen=false,googleOpen=false,googleAdvancedOpen=false,undoOpen=false,technicalOpen=false;
let canonicalExport=null,canonicalExportMetrics=null;
let backupFlow=null,backupSaveStatus='',restoreController=null,restoreCommitting=false,restoreCancelled=false;
try{const {createGoogleDrive}=await import('./model/google-drive.mjs');drive=await (await import('./model/drive-sync.mjs')).openDriveBackup({database,captureCanonical:async({signal}={})=>{const {exportCanonicalLocal}=await import('./model/canonical-export.mjs');if(savedDrafts.error||savedDrafts.readError)throw Error('Nie utrwalono szkiców.');return (await exportCanonicalLocal({getRevision:()=>database.error?null:database.revision,signal})).file;},transport:createGoogleDrive()});}catch(error){driveInitError=error.message;}
function downloadRaw(content,name){const a=document.createElement('a');a.href=URL.createObjectURL(content instanceof Blob?content:new Blob([content],{type:'application/json'}));a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000)}
const handlers=new Map();let actions=Promise.resolve();
// Feedback is volatile UI state. The existing strict commit/CAS path below
// remains the only authority for success. Block further edits while its mutable
// working data is uncommitted; never queue a second submit from a detached form.
let trainingWrite=null;
function trainingWriteFeedback(e){
 const target=e.target;if(!target.closest?.('#app'))return null;
 const button=e.type==='click'?target.closest('[data-act=start],[data-act=finish],[data-finish-save],[data-finish-discard]'):null;
 const form=e.type==='submit'&&target.matches('.performanceForm,.seriesResultForm,#resultForm,.historicalResultForm,.editForm,.v2NoteForm,.changeForm,#historicalDate')?target:null;
 if(!button&&!form)return null;
 const control=button||e.submitter||form.querySelector('[type=submit],button:not([type])');
 const root=document.getElementById('app'),notice=document.createElement('div');
 notice.className='toast';notice.setAttribute('role','status');notice.setAttribute('data-training-pending','');
 notice.textContent=button?.dataset.act==='start'?'Rozpoczynanie treningu… Trwa zapis lokalny.':button?.dataset.act==='finish'?'Kończenie treningu… Trwa zapis lokalny.':'Zapisywanie zmian… Poczekaj na potwierdzenie.';
 const header=form?.closest('[data-active-workout] .exercise-card')?.querySelector('[data-expand]');
 const pending={root,notice,control,header,workout:header?.closest('[data-active-workout]').dataset.activeWorkout,inert:root.inert,disabled:control?.disabled,text:control?.textContent};
 document.querySelector('.toast')?.remove();document.body.append(notice);
 if(control){control.disabled=true;control.textContent='Proszę czekać…';}
 root.inert=true;root.setAttribute('aria-busy','true');return pending;
}
function feedbackFrame(){
 if(document.hidden)return Promise.resolve();
 return new Promise(resolve=>{
  let first,second,task,done=false;
  const finish=()=>{if(done)return;done=true;clearTimeout(timer);clearTimeout(task);cancelAnimationFrame(first);cancelAnimationFrame(second);resolve();};
  // Hidden/suspended frames must not strand an accepted write indefinitely.
  const timer=setTimeout(finish,150);
  first=requestAnimationFrame(()=>{second=requestAnimationFrame(()=>{task=setTimeout(finish,0);});});
 });
}
function clearTrainingWrite(pending){
 pending.notice.remove();pending.root.inert=pending.inert;pending.root.removeAttribute('aria-busy');
 if(pending.control?.isConnected){pending.control.disabled=pending.disabled;pending.control.textContent=pending.text;}
 else if(pending.header&&!pending.header.isConnected&&document.activeElement===document.body){
  const workout=document.querySelector('[data-active-workout]');
  if(workout?.dataset.activeWorkout===pending.workout)workout.querySelector(exerciseToggle(pending.header.dataset.expand))?.focus({preventScroll:true});
 }
 trainingWrite=null;
}
// Volatile code-update information only: never touches workout data or drafts.
const releaseIdPattern=/^[a-f0-9]{24}$/;
const documentRelease=document.querySelector('meta[name="pushpull-release"]')?.content;
const pwaStatus={ready:false,error:'',release:releaseIdPattern.test(documentRelease)?documentRelease:''};let pwaRegistration=null;
function paintPwa(){
 const main=document.querySelector('#app .app');if(!main)return;
 let notice=main.querySelector('[data-pwa-notice]');
 if(!notice){notice=document.createElement('p');notice.className='hint';notice.setAttribute('role','status');notice.setAttribute('data-pwa-notice','');main.prepend(notice);}
 const message=pwaStatus.ready?'Dostępna nowa wersja Dziennika Treningowego. Zapisz bieżące wyniki i zamknij wszystkie okna aplikacji, następnie uruchom ją ponownie.':pwaStatus.error;
 if(notice.textContent!==message)notice.textContent=message;notice.hidden=!message;
 document.querySelectorAll('[data-pwa-version]').forEach(el=>{el.textContent='Wersja aplikacji: '+(pwaStatus.release?pwaStatus.release.slice(0,12):'identyfikator niedostępny');});
}
function pwaInfo(){return `<div class="card stack"><p class="hint" data-pwa-version></p><p class="hint">Wersja dotyczy kodu aplikacji. Historia i szkice są lokalne; aktualizacja nie przenosi danych między urządzeniami.</p>${'serviceWorker' in navigator?'<button class="btn" data-pwa-check>Sprawdź aktualizację</button>':''}</div>`;}
function readPwaWaiting(){
 pwaStatus.ready=!!navigator.serviceWorker?.controller&&pwaRegistration?.waiting?.state==='installed';
 if(pwaStatus.ready)pwaStatus.error='';paintPwa();
}
function pwaFailure(){readPwaWaiting();if(!pwaStatus.ready){pwaStatus.error='Nie udało się pobrać lub zweryfikować aktualizacji. Bieżąca wersja i dane pozostają zachowane. Spróbuj ponownie w Dane.';paintPwa();}}
function identifyPwa(){
 // The document identifies the loaded build even without a controller.
 if(releaseIdPattern.test(documentRelease))return;
 const controller=navigator.serviceWorker.controller;pwaStatus.release='';paintPwa();if(!controller)return;
 const channel=new MessageChannel(),timer=setTimeout(()=>channel.port1.close(),3000);
 channel.port1.onmessage=({data})=>{
  clearTimeout(timer);channel.port1.close();
  if(controller===navigator.serviceWorker.controller&&data?.type==='PUSHPULL_RELEASE'&&releaseIdPattern.test(data.release)){pwaStatus.release=data.release;paintPwa();}
 };
 try{controller.postMessage({type:'PUSHPULL_RELEASE'},[channel.port2]);}
 catch{clearTimeout(timer);channel.port1.close();} // Identity failure must never block opening the journal.
}
function watchPwa(registration){
 if(pwaRegistration===registration){readPwaWaiting();return;}pwaRegistration=registration;
 const track=worker=>{
  if(!worker)return;let installed=worker.state==='installed';
  worker.addEventListener('statechange',()=>{
   if(worker.state==='installed'){installed=true;setTimeout(readPwaWaiting,0);}
   if(worker.state==='redundant'&&!installed)pwaFailure();else readPwaWaiting();
  });
 };
 registration.addEventListener('updatefound',()=>track(registration.installing));
 track(registration.installing);track(registration.waiting);readPwaWaiting();
}
async function registerPwa(){
 // Existing waiting metadata is available offline, without fetching a release.
 const existing=await navigator.serviceWorker.getRegistration();if(existing){watchPwa(existing);if(!navigator.onLine)return;}
 watchPwa(await navigator.serviceWorker.register('./sw.js',{updateViaCache:'none'}));
}

// A full audit belongs to an explicit data operation, never to navigation.
let fullAudit=null;
function paintFullAudit(){
 document.querySelector('[data-full-audit]')?.remove();
 if(fullAudit)(document.querySelector('[data-backup-body]:not([hidden])')||document.querySelector('#app main'))?.insertAdjacentHTML('afterbegin',`<section class="card stack" data-full-audit role="status"><p>${fullAudit.cancelled?'Anulowano operację. Kończenie odczytu…':'Wczytywanie i weryfikowanie pełnych danych…'}</p><button class="btn" data-full-audit-cancel ${fullAudit.cancelled?'disabled':''}>Anuluj operację</button></section>`);
}
async function requireFullData(){
 const operation={cancelled:false};fullAudit=operation;paintFullAudit();
 try{await feedbackFrame();if(operation.cancelled)return false;await database.ensureFull();data=database.value;return !operation.cancelled;}
 finally{fullAudit=null;if(operation.cancelled)render();else paintFullAudit();}
}
function on(event,handler){
 if(!handlers.has(event)){
  handlers.set(event,[]);
  document.addEventListener(event,e=>{
   if(canonicalLocked)return;if(canonicalLocalBlocked()){canonicalLocked=true;canonicalGate.showCanonicalPending();return;}
   if(event==='submit')e.preventDefault();
   // Cancel read-only work immediately, before the action queue can await.
   if(event==='click'&&e.target.closest?.('[data-restore-cancel],[data-backup-flow],[data-tab],[data-view]')&&!restoreCommitting){
    if(restoreBusy||drivePoints||restoreCandidate||e.target.closest('[data-restore-cancel],[data-backup-flow]'))cancelRestore();
   }
   if(event==='click'&&e.target.closest?.('[data-canonical-export]')){startCanonicalExport();return;}
   if(event==='click'&&e.target.closest?.('[data-canonical-cancel],[data-tab],[data-view],[data-backup-flow]'))canonicalExport?.abort();
   const flowButton=event==='click'&&e.target.closest?.('[data-backup-flow]');
   if(flowButton){
    e.preventDefault();
    if(restoreCommitting)return;
    if(fullAudit)fullAudit.cancelled=true;
    backupFlow=backupFlow===flowButton.dataset.backupFlow?null:flowButton.dataset.backupFlow;
    if(backupFlow==='save')restoreCancelled=false;
    render();return;
   }
   if(fullAudit&&e.target.closest?.('#app')){
    if(e.target.closest('[data-full-audit-cancel]')){fullAudit.cancelled=true;paintFullAudit();}
    const nav=e.target.closest('[data-tab]');if(event==='click'&&nav){
     fullAudit.cancelled=true;
     if(nav.dataset.tab==='calendar')actions=actions.then(async()=>{try{await database.ensureHistory();data=database.value;tab='calendar';historicalId=null;panel=null;render();}catch(error){alert(error.message)}});
     else {tab=nav.dataset.tab;dataView='data';historicalId=null;panel=null;render();}
    }
    return;
   }
   if(trainingWrite&&e.target.closest?.('#app'))return;
   if(event==='change'&&e.target.id==='importFile'){startLocalRestore(e);return;}
   if(event==='click'){
    const point=e.target.closest?.('[data-ppc1-list],[data-ppc1-point]');
    if(point){startDriveRestore(point);return;}
   }
   if(event==='input'){try{for(const callback of handlers.get(event))callback(e)}catch(error){render();alert('Operacja przerwana. '+error.message)}return;}
   const pending=trainingWriteFeedback(e);if(pending)trainingWrite=pending;
   actions=actions.then(async()=>{
    try{
     // A previous success must never acknowledge a newly queued data operation.
     if(event==='click'&&e.target.closest('[data-plan-save],[data-plan-activate],[data-switch-activate],[data-enable-journal],[data-restore-confirm],[data-backup-export]')||event==='change'&&e.target.matches('#importFile'))document.querySelector('.toast')?.remove();
     if(pending){await feedbackFrame();if(!e.target.isConnected)return;}
     const fullOperation=event==='click'&&e.target.closest('[data-plan-save],[data-backup-export],[data-load-backups],[data-restore-confirm]');
     if(fullOperation&&!(event==='click'&&e.target.closest('[data-restore-confirm]')&&restoreCandidate?.canonical)&&!recoveryError&&database.archivesDeferred&&!await requireFullData())return;
     const needsHistory=event==='submit'&&!e.target.matches('.performanceForm,.seriesResultForm,#resultForm,.historicalResultForm,.editForm,#driveConfig,.v2NoteForm')||event==='click'&&e.target.closest('[data-tab=calendar],[data-panel=history],[data-panel=stats],[data-view="weekly"],[data-view="plans"]');
     if(needsHistory&&database.historyDeferred){await database.ensureHistory();data=database.value;}
     for(const callback of handlers.get(event))await callback(e);
    }catch(error){
     render();alert('Operacja przerwana. '+error.message);
    }
    finally{if(pending)clearTrainingWrite(pending);}
   });
  });
 }
 handlers.get(event).push(handler);
}
const closedEditors=new Set();
function defaultPanel(ex,s,historical=false){return s&&!closedEditors.has(draftKey(ex.id,s.id))?(historical?'historicalResult':'result'):null;}
function closeEditor(id,sid){const s=data.sessions.find(s=>s.id===sid),ex=s&&sessionExercises(s).find(x=>x.id===id||x.members?.some(m=>m.id===id));closedEditors.add(draftKey(ex?.id||id,sid));}
let expandedExercise=null;
let tab='training',month=today().slice(0,7),selectedDay=today(),panel=null,editing=null,draftDate=today(),chosenType=null,toastTimer;
data.changes ||= {};
// Dopiski nie zmieniają nazwy ani identyfikatora ćwiczenia.
const exampleDescriptions={
 'PUSH A-5':'Dropset w każdej serii, np. 20 kg × 12 → 12 kg × maks.',
 'PUSH A-7':'Siedząc tyłem do wyciągu, ławka skos 60°',
 'PULL B-5':'Wariant maszyny / ustawienie do doprecyzowania',
 'PULL A-3':'Seria główna + back-off'
};

// Robocze serie nie są zapisywane przed kliknięciem Zapisz.
const resultDrafts=new Map(),quickInputs=new WeakMap();
const draftKey=(exId,sid)=>sid+'::'+exId;
function getDraft(ex,sid,entry){const key=draftKey(ex.id,sid);const restored=savedDrafts.take(sid,ex.id);if(restored?.kind==='legacy')resultDrafts.set(key,restored.value);if(resultDrafts.has(key))return resultDrafts.get(key);const previous=entry||lastFor(ex);const kg=String(previous?.kg??ex.initialKg??'');const reps=String(previous?.reps??'');const source=entry?.series||previous?.series;const series=source?.length?source.map(x=>({...x,kg:String(x.kg),reps:String(x.reps)})):Array.from({length:ex.sets},()=>({kg,reps}));if(!entry)series.forEach(x=>{delete x.id;delete x.setId});const d={kg,reps,series,open:false,custom:!!source?.length&&source.some(x=>String(x.kg)!==kg||String(x.reps)!==reps)||false};resultDrafts.set(key,d);return d}
function resultEditor(ex,sid,entry){if(ex.members)return ex.members.map(m=>resultEditor(m,sid,data.entries.find(e=>e.sessionId===sid&&e.exerciseId===m.id))).join('');if(ex.v2){const restored=savedDrafts.take(sid,ex.id);if(restored?.kind==='v2')rich.restore(ex.id,sid,restored.value);return rich.editor(ex,sid,entry,lastFor(ex));}const d=getDraft(ex,sid,entry);const total=d.series.reduce((a,x)=>a+(Number(String(x.kg).replace(',','.'))||0)*(Number(x.reps)||0),0);return `<div class="panel result-panel"><form class="seriesResultForm" data-id="${ex.id}" data-session="${sid}"><div class="grid2 quick-result"><input aria-label="Powtórzenia" placeholder="powtórzenia" data-main="reps" inputmode="numeric" value="${esc(d.reps)}" required><input aria-label="Ciężar (kg)" placeholder="kg" data-main="kg" inputmode="decimal" value="${esc(d.kg)}" required></div><div class="series-details compact-series" ${d.open?'':'hidden'}>${seriesRows(d)}</div><div class="series-total sr-only">Tonaż: <strong>${total.toLocaleString('pl-PL')} kg</strong></div><div class="result-controls"><div class="result-buttons"><button class="btn primary" type="submit">${d.open?'Zapisz korektę':'Zapisz wynik'}</button><button class="btn" type="button" data-series-toggle="${esc(draftKey(ex.id,sid))}">✎ ${d.open?'Zwiń serie':'Edytuj serie'}</button></div><div class="result-secondary"><button type="button" class="btn" data-panel="history" data-id="${esc(ex.id)}">Historia</button><button type="button" class="btn" data-panel="stats" data-id="${esc(ex.id)}">Statystyki</button></div></div></form></div>`}
function seriesRows(d){return `${d.series.map((x,i)=>`<div class="series-line" data-compact-row><span aria-hidden="true">${i+1}</span><input aria-label="Powtórzenia serii ${i+1}" data-series-index="${i}" data-field="reps" inputmode="numeric" value="${esc(x.reps)}"><input aria-label="Ciężar serii ${i+1}" data-series-index="${i}" data-field="kg" inputmode="decimal" value="${esc(x.kg)}"><button type="button" class="btn flat" aria-label="Usuń serię ${i+1}" data-series-remove="${i}"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M6 7l1 14h10l1-14M10 11v6m4-6v6"/></svg></button></div>`).join('')}<div class="series-add-actions"><button type="button" class="btn" data-series-add="1">+ Dodaj serię</button><button type="button" class="btn" disabled title="Stary zapis nie ma struktury segmentów dropsetu">+ Dodaj dropset</button></div><p class="hint">Ten starszy zapis nie obsługuje segmentów dropsetu.</p>`}
function refreshSeriesForm(form,d,rows=true){if(rows){form.querySelector('.series-details').innerHTML=seriesRows(d);form.querySelector('.series-details').hidden=!d.open}form.querySelector('.series-total strong').textContent=d.series.reduce((a,x)=>a+(Number(String(x.kg).replace(',','.'))||0)*(Number(x.reps)||0),0).toLocaleString('pl-PL')+' kg';for(const field of ['kg','reps'])form.querySelector(`[data-main="${field}"]`).value=d[field]}
let statMetric='tonnage';const $=s=>document.querySelector(s), esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
async function persist(){try{await database.commit(data);data=database.value;journalAPI=data.trainingJournal?journal:null;}catch(error){data=database.value||fresh();journalAPI=data.trainingJournal?await import('./model/journal.mjs'):null;data.changes ||= {};throw error}}
async function persistResult(entry){
 const resultDate=today();
 if(!database.saveResult){
  const s=data.sessions.find(s=>s.id===entry.sessionId),old=data.entries.find(e=>e.id===entry.id);
  const previous=old??entriesFor(entry.exerciseId).find(e=>{
   const prior=data.sessions.find(s=>s.id===e.sessionId);
   return prior.status==='done'&&journal.calendarOrder(s,prior)<0&&e.journalPositionId===entry.journalPositionId&&e.journalVariantId===entry.journalVariantId;
  });
  if(performanceAPI.resultChanged(data,entry,previous))entry.resultChangedOn=s.status==='active'?resultDate:s.date;
  if(old)data.entries=data.entries.map(e=>e.id===entry.id?entry:e);else data.entries.push(entry);await persist();return;
 }
 const ack=await database.saveResult({sessionId:entry.sessionId,exerciseId:entry.exerciseId,entry,resultDate,...database.resultContext(entry.sessionId,entry.exerciseId)});
 const index=data.entries.findIndex(e=>e.id===ack.entry.id);if(index<0)data.entries.push(structuredClone(ack.entry));else data.entries[index]=structuredClone(ack.entry);
}
function toast(msg,detail=''){document.querySelector('.toast')?.remove();let e=document.createElement('div');e.className='toast';if(detail)e.innerHTML='<span>'+esc(msg)+'</span><div class="small">'+esc(detail)+'</div>';else e.textContent=msg;document.body.append(e);clearTimeout(toastTimer);toastTimer=setTimeout(()=>e.remove(),2400)}
function session(){return data.sessions.find(s=>s.id===data.activeId)}
function typeIndex(t){return TYPES.indexOf(t)}
function entriesFor(id){const sessions=new Map(data.sessions.map(s=>[s.id,s]));return data.entries.filter(e=>e.exerciseId===id).sort((a,b)=>{let sa=sessions.get(a.sessionId),sb=sessions.get(b.sessionId);return (sb?.date||'').localeCompare(sa?.date||'')||(sb?.seq||0)-(sa?.seq||0)})}
function positionContext(ex,e){return !ex.positionId||journal.snapshotFor(data,e.sessionId)?.planVersionId!==ex.planVersionId||e.journalPositionId===ex.positionId}
function sameContext(ex,e){return positionContext(ex,e)&&(ex.journalVariantId?e.journalVariantId===ex.journalVariantId:!e.journalVariantId)&&(!ex.v2||(ex.loadConvention.basis===null||e.performance?.loadConvention?.basis===ex.loadConvention.basis||e.performance?.conventionExplicit===true)&&e.performance?.loadConvention?.unit===ex.loadConvention.unit)}
function lastFor(ex){return entriesFor(ex.id).find(e=>(ex.journalVariantId?e.journalVariantId===ex.journalVariantId:!e.journalVariantId)&&(!ex.v2||e.performance?.loadConvention?.unit===ex.loadConvention.unit)&&(!ex.positionId||e.journalPositionId===ex.positionId)&&(!ex.planVersionId||journal.snapshotFor(data,e.sessionId)?.planVersionId===ex.planVersionId))}
// Zwarta prezentacja ostatniego wyniku; różne serie są pokazywane oddzielnie.
function resultSummary(entry, suffix='',compact=false){
 if(!entry)return '<span class="detail last-result">Brak zapisanego wyniku</span>';
 const snapshot=journal.snapshotFor(data,entry.sessionId);
 if(entry.performance&&journal.structuredSnapshot(snapshot))return rich.summary(entry,snapshot.model.sets.filter(t=>t.positionId===entry.journalPositionId).map(t=>({...t,drop:snapshot.model.drops.some(d=>d.setId===t.id)})),!!pairCardNames[entry.exerciseId],compact);
 const rows=Array.isArray(entry.series)&&entry.series.length?entry.series:[{kg:entry.kg,reps:entry.reps}];
 const same=performanceAPI.identicalSeries(rows);
 if(compact)return rich.adaptiveResult((same?rows.slice(0,1):rows).map(r=>`${r.reps}×${r.kg}`));
 const label=suffix?`<span class="last-meta">${esc(suffix)}</span>`:'';
 if(same)return `<span class="detail last-result">${esc(rows[0].reps)} × ${esc(rows[0].kg)} kg${suffix?' · '+esc(suffix):''}</span>`;
 return `<span class="last-series"><span class="last-series-title">Ostatni wynik${suffix?' · '+esc(suffix):''}:</span>${rows.map((r,i)=>`<span class="last-series-row"><span class="last-series-number">${i+1}.</span><span>${esc(r.reps)} × ${esc(r.kg)} kg</span></span>`).join('<span class="result-separator" aria-hidden="true"> | </span>')}</span>`;
}
function cardResult(entry,exerciseId){
 const result=resultSummary(entry,'',true),date=today();
 const marker=performanceAPI.latestExerciseChange(data.changes[exerciseId],date);
 const changedOn=data.activeId&&(entry?.sessionId===data.activeId?entry:data.entries.find(e=>e.sessionId===data.activeId&&e.exerciseId===exerciseId))?.resultChangedOn;
 if(!entry&&!marker)return result;
 let label,title;
 if(changedOn&&changedOn<=date&&(!marker||changedOn>marker.date)){
  label=performanceAPI.exerciseChangeLabel(changedOn,date);
  title=changedOn+' · Zmiana zapisanego wyniku w bieżącym treningu';
 }else if(marker){
  label=performanceAPI.exerciseChangeLabel(marker.date,date);
  title=marker.date+' · '+marker.kind+': '+marker.text;
 }else{
  const repeated=entry.journalPositionId&&(data.trainingJournal?.model.positions.filter(p=>p.exerciseId===entry.exerciseId).length??0)>1;
  label=performanceAPI.resultChangeLabel(repeated?null:database.historyDeferred?database.changeAge(entry):performanceAPI.resultChangeAge(data,entry));
  title='Poprzednie porównywalne wykonania w zakończonych sesjach; bez szkiców i bieżącego treningu';
 }
 return `<span class="detail">${result.replace('class="detail last-result"','class="last-result"')}<span class="hint" data-result-change title="${esc(title)}"> · ${esc(label)}</span></span>`;
}
function main(){let s=session(),type=s?.type||chosenType||journal.nextType(data),previous=journal.lastCompleted(data);let exs=s?sessionExercises(s):journalAPI?journalAPI.previewExercises(data,type):journal.sourceExercises(data,type);const approved=exs.some(ex=>ex.v2);
return `<div class="eyebrow">${approved?esc('DZIENNIK · '+(exs[0]?.imported?exs[0].planLabel:'V2')):'PLAN ŹRÓDŁOWY · SZKIELET'}</div><h1>Trening</h1>${restoreResult()}${finishPanel()}${draftRecoveryPanel()}<div class="cycle four">${journal.units(data,s).map(u=>{const t=u.id;return `<button data-type="${esc(t)}" class="${t===type?'current':''}" ${s?'disabled':''}><strong>${esc(u.name)}</strong>${t===type?'<small>Aktualny</small>':''}</button>`}).join('')}</div><div class="card"><div class="controls"><label>Data treningu<input id="trainingDate" type="date" value="${esc(s?.date||draftDate)}" ${s?'disabled':''}></label>${s?`<span class="pill">Sesja #${s.seq}</span>`:`<button class="btn primary" data-act="start">Rozpocznij</button>`}</div><div class="hint spaced">${s?'Trening trwa. Rozwiń ćwiczenie, żeby zobaczyć notatki i zapisać wynik.':`Ostatni zakończony: ${previous?esc(previous.type+' · '+previous.date):'brak'}. Wybierz trening powyżej.`}${approved?'':'<span class="hint warning" data-source-plan-hint><br>Szkielet źródłowy — nie jest pełnym planem V2. Zatwierdzony plan: Dane → Plany treningowe → wybierz V2 → aktywuj. Bieżąca sesja zachowa swój plan. W nowych sesjach PULL B para ma osobne karty 6A/6B; stare wspólne wyniki pozostają w historii poprzednich sesji.</span>'}</div></div><h2 class="section-title">Ćwiczenia · ${esc(journal.unitLabel(data,s||{type}))}</h2>${exs.map((ex,i)=>exercise(ex,i,s)).join('')}${s?`<div class="card"><button class="btn primary wide" data-act="finish">✓ Zakończ trening</button></div>`:''}`}
// Card copy only: preserve stored names, snapshots and draft bindings.
const pairCardNames={'PULL-B-6-SKI':'Narciarz','PULL-B-6-SHRUGS':'Szrugsy'};
function exercise(ex,i,s){if(ex.v2)return v2Exercise(ex,i,s,false);const description=ex.description??exampleDescriptions[ex.id]??'';let last=lastFor(ex),opened=expandedExercise===ex.id,p=panel?.id===ex.id?panel.kind:defaultPanel(ex,s);return `<section class="card exercise-card"><div class="exercise-heading"><button class="exercise-toggle" data-expand="${ex.id}" aria-expanded="${opened}"><span class="num">${esc(ex.displayNumber||i+1)}</span><span class="grow"><span class="name">${esc(ex.imported?ex.name:pairCardNames[ex.id]||ex.name)}</span>${description&&!pairCardNames[ex.id]?`<span class="exercise-description">${esc(description)}</span>`:''}<span class="detail">${esc(rich.parameters(ex))}</span>${cardResult(last,ex.id)}</span><span class="chevron">${opened?'⌃':'⌄'}</span></button>${noteToggle(ex,opened)}</div>${opened?`<div class="expanded">${ex.journalVariantId?'<p class="hint">Parametry źródłowe, niezweryfikowane. Historia i statystyki rozdzielają konteksty; nowy plan V2 nie został aktywowany.</p>':''}${notesBlock(ex,personalNote(ex))}${p?renderPanel(ex,p,s):''}${skipControl(ex,s)}<div class="actions idle-controls"><button class="btn primary result-opener" data-panel="result" data-id="${ex.id}" ${!s?'disabled':''}>Zapisz wynik</button><button type="button" class="btn" data-open-series="${esc(ex.id)}" ${!s?'disabled':''}>Edytuj serie</button>${(p==='result')?'':`<button class="btn" data-panel="history" data-id="${ex.id}">Historia</button><button class="btn" data-panel="stats" data-id="${ex.id}">Statystyki</button>`}</div></div>`:''}</section>`}
function renderPanel(ex,kind,s){if(ex.members)return ex.members.map(m=>`<h3>${esc(m.name)}</h3>${renderPanel(m,kind,s)}`).join('');if(kind==='stats')return statsPanel(ex,s);let last=lastFor(ex);if(kind==='result')return resultEditor(ex,s.id,data.entries.find(e=>e.sessionId===s.id&&e.exerciseId===ex.id));
if(kind==='notes')return notesBlock(ex,personalNote(ex));
let list=entriesFor(ex.id).filter(e=>positionContext(ex,e));return `<div class="panel"><h3>Historia wyników</h3>${list.length?list.map(e=>{let ss=data.sessions.find(x=>x.id===e.sessionId),edit=editing===e.id;return `<div class="entry"><div class="grow">${resultSummary(e)}${data.trainingJournal?`<div class="hint">${e.journalVariantId?'Zapis z wersją planu · '+(e.journalVariantId===ex.journalVariantId?'ten sam kontekst':'inny kontekst'):'Historyczny wynik · wariant nieustalony'}</div>`:''}<div class="small muted">${esc(ss?.date||'?')} · ${esc(ss?.type||'')}</div>${edit?`<form class="editForm spaced" data-entry="${e.id}"><div class="grid2"><label>kg<input name="kg" value="${esc(e.kg)}" required></label><label>Powt.<input name="reps" value="${esc(e.reps)}" required></label></div><button class="btn primary spaced">Zapisz korektę</button></form>`:''}</div><button class="btn flat" data-act="openEntrySession" data-entry="${e.id}" title="Edytuj serie w kalendarzu">✎</button></div>`}).join(''):'<div class="hint">Brak zapisów.</div>'}</div>`}

function statsPanel(ex,s){
 const filterKey=ex.id+'::'+(ex.journalVariantId||'')+'::'+(ex.planVersionId||''),allEntries=entriesFor(ex.id).filter(e=>sameContext(ex,e)),ids=[...new Set(allEntries.map(e=>overview.sessionPlanId(data,data.sessions.find(s=>s.id===e.sessionId),planCatalog())))],selected=exercisePlanFilters.has(filterKey)?exercisePlanFilters.get(filterKey):ex.planVersionId||'',contextEntries=allEntries.filter(e=>!selected||overview.sessionPlanId(data,data.sessions.find(s=>s.id===e.sessionId),planCatalog())===selected);const basis=contextEntries[0]?.performance?.loadConvention?.basis??null;const es=contextEntries.filter(e=>!ex.v2||(e.performance?.loadConvention?.basis??null)===basis).slice().reverse();const ss=es.map(e=>({date:data.sessions.find(s=>s.id===e.sessionId)?.date||'',kg:Number(e.kg)||0,reps:Number(e.reps)||0,tonnage:e.performance?overview.entryTotals(data,e).tonnage:Array.isArray(e.series)&&e.series.length?e.series.reduce((sum,r)=>sum+(Number(r.kg)||0)*(Number(r.reps)||0),0):null}));
 const metrics=[['tonnage','Tonaż','kg'],['weight','Ciężar','kg'],['reps','Powtórzenia','powt.'],['pace','Tempo progresji','% / sesję']];
 const values=ss.map((r,i)=>({date:r.date,tonnage:r.tonnage,weight:r.kg,reps:r.reps,pace:i&&ss[i-1].tonnage!=null&&r.tonnage!=null&&ss[i-1].tonnage>0?100*(r.tonnage/ss[i-1].tonnage-1):null}));
 const key=statMetric==='weight'?'weight':statMetric;const chosen=metrics.find(x=>x[0]===key)||metrics[0];const valid=values.map(x=>x[key]).filter(x=>Number.isFinite(x));const low=valid.length?Math.min(...valid):0,high=valid.length?Math.max(...valid):1;
 const changes=(data.changes[ex.id]||[]).slice().sort((a,b)=>a.date.localeCompare(b.date));
 const timeline=overview.exerciseTimeline(data,es);
 const coords=values.map((v,i)=>({x:32+282*(timeline[i].x??0.5),split:timeline[i].split,y:Number.isFinite(v[key])?130-(v[key]-low)/(high-low||1)*105:null}));
 const segments=[];let segment=[];for(const p of coords){if(p.split||p.y===null){if(segment.length)segments.push(segment);segment=[];}if(p.y!==null)segment.push(p);}if(segment.length)segments.push(segment);
 const changeDots=changes.map(c=>{let i=values.findIndex(v=>v.date>=c.date);let x=i<0?314:coords[i]?.x||32;return `<line x1="${x}" y1="10" x2="${x}" y2="137" stroke="#dfa44d" stroke-dasharray="4 4"/><circle cx="${x}" cy="12" r="5" fill="#dfa44d"><title>${esc(c.date+' · '+c.kind+': '+c.text)}</title></circle>`}).join('');
 return `<div class="panel stats"><h3>Statystyki · ${esc(ex.name)}</h3>${ids.length>1||ids.some(id=>ex.planVersionId&&id!==ex.planVersionId)?`<label>Plan wyników<select data-exercise-plan="${esc(filterKey)}"><option value="">Cała historia tego wariantu</option>${overview.plans(data,planCatalog()).filter(p=>ids.includes(p.id)||p.id===ex.planVersionId).map(p=>`<option value="${esc(p.id)}" ${p.id===selected?'selected':''}>${esc(p.label)}</option>`).join('')}</select></label>`:''}${ex.v2?`<p class="hint">Tylko ten sam wariant i konwencja ostatniego wyniku: ${esc(basis||'nieokreślona')}. Tonaż to suma zapisanych segmentów i stron, bez mnożnika ×2. Nowa maszyna wymaga odrębnego wariantu; same znaczniki nie przeliczają wyników.</p>`:''}<div class="stat-grid">${metrics.map(([k,n,u])=>{let last=values.at(-1)?.[k];return `<button type="button" class="stat-tile ${key===k?'selected':''}" data-metric="${k}"><small>${n}</small><strong>${Number.isFinite(last)?last.toLocaleString('pl-PL',{maximumFractionDigits:1})+' '+u:'Brak danych'}</strong></button>`}).join('')}</div><h3>Wykres: ${chosen[1]}</h3><svg class="stat-chart" viewBox="0 0 340 165" role="img" aria-label="Wykres ${chosen[1]}">${[0,1,2,3].map(i=>`<line x1="25" y1="${25+i*35}" x2="330" y2="${25+i*35}" stroke="#34445c"/>`).join('')}${changeDots}${segments.map(g=>`<polyline points="${g.map(p=>p.x+','+p.y).join(' ')}" fill="none" stroke="#42e88b" stroke-width="2.5"/>`).join('')}${coords.map((p,i)=>p.y===null?'':`<circle cx="${p.x}" cy="${p.y}" r="4" fill="#42e88b"><title>${esc(values[i].date+' · '+values[i][key])}</title></circle>`).join('')}${coords.filter((p,i)=>i===0||i===coords.length-1).map(p=>`<text x="${p.x}" y="156" fill="#b4c0d0" font-size="10" text-anchor="middle">${esc(values[coords.indexOf(p)].date)}</text>`).join('')}</svg><div class="hint">Niebieskie punkty: wyniki sesji. Pomarańczowe: zmiany ćwiczenia. Dotknij punktu, aby zobaczyć opis (zależnie od przeglądarki).</div><div class="stat-table"><div class="stat-row"><b>Data</b><b>${chosen[1]}</b></div>${values.map(v=>`<div class="stat-row"><span>${esc(v.date)}</span><span>${Number.isFinite(v[key])?v[key].toLocaleString('pl-PL',{maximumFractionDigits:1})+' '+chosen[2]:'Brak danych'}</span></div>`).join('')||'<p class="hint">Brak zapisanych wyników.</p>'}</div><h3>Historia zmian w ćwiczeniu</h3>${changes.map(c=>`<div class="change-item"><b>● ${esc(c.date)} · ${esc(c.kind)}</b><div>${esc(c.text)}</div></div>`).join('')||'<p class="hint">Nie oznaczono jeszcze zmian.</p>'}<details><summary class="btn">＋ Oznacz zmianę</summary><form class="changeForm" data-id="${ex.id}"><label>Data<input name="date" type="date" value="${s?.date||today()}" required></label><label>Rodzaj<select name="kind"><option>Poprawa techniki</option><option>Zmiana maszyny</option><option>Zmiana ustawienia</option><option>Zmiana planu</option><option>Inna zmiana</option></select></label><label>Opis zmiany<textarea name="text" rows="2" required placeholder="Np. klatka wyżej, barki niżej"></textarea></label><button class="btn primary wide">Zapisz znacznik</button></form></details><p class="hint warning">Szkic: tonaż dostępny dopiero po zapisaniu wszystkich serii. Starsze pojedyncze wyniki nie są sztucznie mnożone przez liczbę serii.</p></div>`;
}

async function deleteCompletedSession(id){
 if(!confirm('Usunąć wybrany trening i wszystkie jego wyniki? Przed zmianą zostanie zachowana kopia ratunkowa.'))return;
 if(!await requireFullData())return;
 if(database.historyDeferred){await database.ensureHistory();data=database.value;}
 const current=data.sessions.find(s=>s.id===id);
 if(!current||current.status!=='done'||data.activeId===id)throw Error('Można usunąć tylko zakończony trening.');
 await savedDrafts.reload();if(savedDrafts.readError||savedDrafts.records.some(d=>d.corrupt))throw Error('Nie można sprawdzić wszystkich szkiców.');
 const drafts=await database.readDrafts();if([...drafts,...savedDrafts.records,...savedDrafts.readEvidence().map(e=>e.record).filter(Boolean)].some(d=>d.sessionId===id))throw Error('Ten trening ma niezapisany szkic. Wróć do edycji i rozstrzygnij szkic przed usunięciem.');
 const revision=database.revision,next=structuredClone(data),catalog=structuredClone(database.catalog);
 const j=next.trainingJournal;
 next.sessions=next.sessions.filter(s=>s.id!==id);next.entries=next.entries.filter(e=>e.sessionId!==id);
 if(j){j.sessionSnapshots=j.sessionSnapshots.filter(s=>s.sessionId!==id);for(const a of j.activations??[])if(a.ongoingSessionId===id)delete a.ongoingSessionId;}
 delete catalog.sessionVersions[id];
 journal.advance(next);
 await database.commit(next,{backupBefore:true,importedCatalog:catalog,expectedRevision:revision});data=database.value;journalAPI=data.trainingJournal?journal:null;historicalId=null;panel=null;render();toast('Trening usunięty');
}
function calendar(){let [y,m]=month.split('-').map(Number),first=(new Date(y,m-1,1).getDay()+6)%7,last=new Date(y,m,0).getDate(),days=[...Array(first).fill(null),...Array.from({length:last},(_,i)=>i+1)],ss=data.sessions.filter(s=>s.date===selectedDay);return `<div class="eyebrow">PUSH / PULL V2</div><h1>Kalendarz</h1><div class="row between card"><button class="btn flat" data-act="prevMonth">‹</button><strong>${new Date(y,m-1,1).toLocaleDateString('pl-PL',{month:'long',year:'numeric'})}</strong><button class="btn flat" data-act="nextMonth">›</button></div><div class="calendar">${['Pn','Wt','Śr','Cz','Pt','So','Nd'].map(d=>`<div class="dow">${d}</div>`).join('')}${days.map(d=>{let date=d?month+'-'+String(d).padStart(2,'0'):null,marked=data.sessions.some(s=>s.date===date);return `<button class="day ${!d?'empty':''} ${marked?'mark':''} ${date===selectedDay?'selected':''}" data-day="${date||''}" ${!d?'disabled':''}>${d||''}</button>`}).join('')}</div><h2 class="section-title">${esc(selectedDay)}</h2>${ss.length?ss.map(s=>`<div class="card"><div class="row between"><div><strong>${esc(journal.unitLabel(data,s))}</strong><div class="small muted">Sesja #${s.seq} · ${s.status==='done'?'Zakończona':'W trakcie'}</div></div><div class="row"><button class="btn" data-act="openSession" data-id="${esc(s.id)}">Otwórz</button>${s.status==='done'?`<button class="btn" data-act="deleteSession" data-id="${esc(s.id)}">Usuń</button>`:''}</div></div><div class="hint spaced">Wyniki: ${data.entries.filter(e=>e.sessionId===s.id).length} zapisanych ćwiczeń</div></div>`).join(''):'<div class="card muted small">Brak treningu w wybranym dniu.</div>'}<div class="hint warning spaced">Otwierając zakończony trening, edytujesz jego zapis. Nie przesuwasz kolejności następnych sesji.</div>`}
function historical(){let s=data.sessions.find(x=>x.id===historicalId);if(!s){historicalId=null;return calendar()}let exs=sessionExercises(s);return `<div class="row between"><button class="btn" data-act="backCalendar">‹ Kalendarz</button><span class="pill">Sesja #${s.seq}</span></div><h1>${esc(journal.unitLabel(data,s))}</h1><div class="card"><form id="historicalDate" data-id="${s.id}"><div class="controls"><label>Data sesji<input name="date" type="date" value="${esc(s.date)}" required></label><button class="btn">Zapisz datę</button></div></form></div>${exs.map((ex,i)=>historicalExercise(ex,i,s)).join('')}`}
function historicalExercise(ex,i,s){if(ex.v2)return v2Exercise(ex,i,s,true);const description=ex.description??exampleDescriptions[ex.id]??'';let entry=data.entries.find(e=>e.exerciseId===ex.id&&e.sessionId===s.id),opened=expandedExercise===ex.id,p=panel?.id===ex.id?panel.kind:defaultPanel(ex,s,true);return `<section class="card exercise-card"><div class="exercise-heading"><button class="exercise-toggle" data-expand="${ex.id}" aria-expanded="${opened}"><span class="num">${esc(ex.displayNumber||i+1)}</span><span class="grow"><span class="name">${esc(ex.imported?ex.name:pairCardNames[ex.id]||ex.name)}</span>${description&&!pairCardNames[ex.id]?`<span class="exercise-description">${esc(description)}</span>`:''}<span class="detail">${esc(rich.parameters(ex))}</span>${resultSummary(entry,entry?'zapis tej sesji':'')}</span><span class="chevron">${opened?'⌃':'⌄'}</span></button>${noteToggle(ex,opened)}</div>${opened?`<div class="expanded">${ex.journalVariantId?'<p class="hint">Parametry źródłowe, niezweryfikowane. Historia i statystyki rozdzielają konteksty; nowy plan V2 nie został aktywowany.</p>':''}${notesBlock(ex,personalNote(ex))}${p==='historicalResult'?resultEditor(ex,s.id,entry):(p==='history'||p==='stats')?renderPanel(ex,p,s):''}${skipControl(ex,s)}<div class="actions idle-controls"><button class="btn primary result-opener" data-panel="historicalResult" data-id="${ex.id}">Zapisz wynik</button><button type="button" class="btn" data-open-series="${esc(ex.id)}" >Edytuj serie</button>${(p==='historicalResult')?'':`<button class="btn" data-panel="history" data-id="${ex.id}">Historia</button><button class="btn" data-panel="stats" data-id="${ex.id}">Statystyki</button>`}</div></div>`:''}</section>`}
const noteEditors=new Set(),noteMemory=new Map(),noteReceipts=new Map(),noteViews=new Map();
const noteTab=uid(),notePrefix='pushpull-note-ui-v1:';
const ownNote=ex=>v2.userNoteBinding(data.trainingJournal?.model,ex.planVersionId,ex.id,ex.journalVariantId);
const noteContext=ex=>notePrefix+JSON.stringify([data.trainingJournal?.model.ownerId||'local',ownNote(ex)?.context||ex.planVersionId||ex.journalVariantId||'source',ex.id]);
const noteKey=ex=>noteContext(ex)+':'+noteTab;
function noteToggle(ex,opened){
 if(!opened)return '';
 const context=noteContext(ex),open=noteViews.get(context)??!!ownNote(ex);
 return `<button type="button" class="btn flat note-toggle" data-note-toggle="${esc(context)}" aria-label="Notatki ćwiczenia" aria-expanded="${open}" aria-controls="${esc('exercise-notes-'+ex.id)}"><svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><rect x="5" y="3" width="15" height="18" rx="2"/><path d="M3 7h4M3 12h4M3 17h4m4-9h5m-5 4h5m-5 4h3"/></svg></button>`;
}
function notesBlock(ex,content){return `<div id="${esc('exercise-notes-'+ex.id)}" class="exercise-notes" aria-label="Notatki" ${(noteViews.get(noteContext(ex))??!!ownNote(ex))?'':'hidden'}>${content}</div>`;}
on('click',e=>{const b=e.target.closest('[data-note-toggle]');if(!b)return;const key=b.dataset.noteToggle;noteViews.set(key,b.getAttribute('aria-expanded')!=='true');render();});
function noteDraft(ex){
 const key=noteKey(ex),context=noteContext(ex);if(noteMemory.has(key))return noteMemory.get(key);
 const sources=[];try{for(let i=0;i<localStorage.length;i++){const k=localStorage.key(i);if(!k?.startsWith(context+':'))continue;try{const d=JSON.parse(localStorage.getItem(k));if(d.context===context&&typeof d.base==='string'&&typeof d.text==='string'&&typeof d.token==='string'&&!localStorage.getItem(notePrefix+'retired:'+d.token))sources.push(d);}catch{}}}catch{}
 if(!sources.length)return null;
 const same=sources.every(d=>d.base===sources[0].base&&d.text===sources[0].text);
 const d={key,context,base:same?sources[0].base:null,text:same?sources[0].text:sources.map((d,i)=>'Wersja '+(i+1)+':\n'+d.text).join('\n\n'),sources};noteMemory.set(key,d);return d;
}
function personalNote(ex){
 const binding=ownNote(ex);
 if(!binding)return `<p class="hint" data-note-unbound>Brak jednoznacznego przypisania notatki do wersji planu i wariantu. Dawne teksty pozostają w danych źródłowych.</p>${noteDraft(ex)?`<button type="button" class="btn" data-unbound-note-download="${esc(noteKey(ex))}">Pobierz wcześniejszy szkic</button>`:''}`;
 const key=noteKey(ex),draft=noteDraft(ex),base=binding.text,conflict=!!draft&&draft.base!==base,open=noteEditors.has(key)||!!draft;
 const text=draft?.text??base,form='class="v2NoteForm"';
 return `<details class="personal-note" data-personal-note ${open?'open':''}><summary class="btn flat" aria-label="${base?'Edytuj moją notatkę':'Dodaj moją notatkę'}">${base?`<span class="note-text">${esc(base)}</span><span aria-hidden="true">✎</span>`:'<span aria-hidden="true">＋</span>'}</summary>${conflict?'<p class="hint warning" data-note-conflict>Notatka zmieniła się od rozpoczęcia szkicu. Zachowano oba teksty; zapisz szkic do pliku przed ręcznym uzgodnieniem.</p>':''}<form ${form} data-id="${esc(ex.id)}" data-note-key="${esc(key)}" data-note-base="${esc(base)}" data-note-id="${esc(binding.id)}" data-note-version="${esc(ex.planVersionId)}" data-note-variant="${esc(ex.journalVariantId)}" data-note-revision="${binding.revision}"><label><span class="sr-only">Notatki</span><textarea class="notes-large" name="notes" rows="1" ${conflict?'readonly':''}>${esc(text)}</textarea></label><p class="hint" data-note-status>${draft?'Szkic notatki — jeszcze niezatwierdzony.':''}</p><div class="row"><button type="submit" class="btn" ${conflict?'disabled':''}>Zapisz notatki</button><button type="button" class="btn" data-note-cancel>Anuluj</button><button type="button" class="btn" data-note-download>Pobierz szkic</button></div></form></details>`;
}
on('click',e=>{const b=e.target.closest('[data-unbound-note-download]');if(b)downloadRaw(JSON.stringify(noteMemory.get(b.dataset.unboundNoteDownload),null,2),'pushpull-szkic-notatki.json');});
function completeNote(f){const key=f.dataset.noteKey;if(!key)return;const d=noteMemory.get(key);try{for(const source of [...(d?.sources||[]),d].filter(Boolean))if(source.token)localStorage.setItem(notePrefix+'retired:'+source.token,'1');}catch{}noteMemory.delete(key);noteReceipts.delete(key);noteEditors.delete(key);}
on('input',e=>{const f=e.target.closest('[data-note-key]');if(!f)return;const key=f.dataset.noteKey,prior=noteMemory.get(key),d={key,context:key.slice(0,key.lastIndexOf(':')),base:f.dataset.noteBase,text:f.elements.notes.value,token:uid(),sources:prior?.sources||[]};noteMemory.set(key,d);noteEditors.add(key);let status='Szkic notatki tylko na tym urządzeniu — nie jest jeszcze częścią kopii wyników.';try{const {sources,...record}=d;const raw=JSON.stringify(record);localStorage.setItem(key,raw);noteReceipts.set(key,{token:d.token,raw})}catch{status='Nie zapisano szkicu na urządzeniu. Pobierz szkic przed zamknięciem.'}f.querySelector('[data-note-status]').textContent=status;});
on('click',e=>{const f=e.target.closest('[data-note-key]');if(!f)return;if(e.target.closest('[data-note-download]'))downloadRaw(JSON.stringify(noteMemory.get(f.dataset.noteKey)||{text:f.elements.notes.value},null,2),'pushpull-szkic-notatki.json');if(e.target.closest('[data-note-cancel]')){if(f.elements.notes.readOnly&&!confirm('Odrzucić pokazane wersje szkicu? Wcześniej możesz je pobrać do pliku.'))return;completeNote(f);f.closest('details').open=false;f.elements.notes.value=f.dataset.noteBase;f.querySelector('[data-note-status]').textContent='';}});
document.addEventListener('toggle',e=>{if(!e.target.matches?.('[data-personal-note]')||!e.target.isConnected)return;const f=e.target.querySelector('form'),t=f?.elements.notes;if(!t)return;if(e.target.open){noteEditors.add(f.dataset.noteKey);growNotes(t);}else noteEditors.delete(f.dataset.noteKey);},true);
function v2Instructions(ex){
 const records=ex.instructionSources||[],coach=[],other=[];
 for(const r of records){
  if(!r.text.trim())continue;
  // Mixed C1/C2/D2 legacy text has no trustworthy per-fragment provenance.
  // Keep it verbatim as source material rather than relabeling it as coach-only.
  (r.source?.kind==='trainer'?coach:other).push(r.text);
 }
 const block=(title,text,kind)=>text.length?`<div class="coach-note" data-instructions="${kind}"><p class="small note-text">${esc(text.join('\n'))}</p></div>`:'';
 return block('Trener',coach,'coach')+block('Źródło · autorstwo nieustalone lub mieszane',other.length?other:!records.length&&ex.instructions?[ex.instructions]:[],'source')+(ex.sharedNotes?`<div class="coach-note" data-instructions="historical"><p class="note-text">${esc(ex.sharedNotes)}</p></div>`:'');
}
function v2Notes(ex){if(ex.members)return ex.members.map(m=>`<div class="member-notes"><span class="hint">${esc(m.name)}</span>${v2Notes(m)}</div>`).join('');return notesBlock(ex,personalNote(ex));}
function v2Exercise(ex,i,s,historical){const description=ex.description;const opened=expandedExercise===ex.id,kind=panel?.id===ex.id?panel.kind:defaultPanel(ex,s,historical);const members=ex.members||[ex];return `<section class="card exercise-card"><div class="exercise-heading"><button class="exercise-toggle" data-expand="${ex.id}" aria-expanded="${opened}"><span class="num">${esc(ex.displayNumber||i+1)}</span><span class="grow"><span class="name">${esc(ex.imported?ex.name:pairCardNames[ex.id]||ex.name)}</span><span class="detail">${esc(rich.parameters(ex))}</span>${description&&!pairCardNames[ex.id]?`<span class="exercise-description">${esc(description)}</span>`:''}${members.map(m=>`${ex.members?`<span class="detail">${esc(m.name)}</span>`:''}${historical?resultSummary(data.entries.find(e=>e.exerciseId===m.id&&e.sessionId===s.id)):cardResult(lastFor(m),m.id)}`).join('')}</span><span class="chevron">${opened?'⌃':'⌄'}</span></button>${noteToggle(ex,opened)}</div>${opened?`<div class="expanded">${v2Notes(ex)}${kind==='result'||kind==='historicalResult'?resultEditor(ex,s.id,data.entries.find(e=>e.exerciseId===ex.id&&e.sessionId===s.id)):kind?renderPanel(ex,kind,s):''}${skipControl(ex,s)}<div class="actions idle-controls"><button class="btn primary result-opener" data-panel="${historical?'historicalResult':'result'}" data-id="${ex.id}" ${!s?'disabled':''}>Zapisz wynik</button><button type="button" class="btn" data-open-series="${esc(ex.id)}" ${!s?'disabled':''}>Edytuj serie</button>${(kind==='result'||kind==='historicalResult')?'':`<button class="btn" data-panel="history" data-id="${ex.id}">Historia</button><button class="btn" data-panel="stats" data-id="${ex.id}">Statystyki</button>`}</div></div>`:''}</section>`;}
function planDetails(p){
 if(p.kind==='recorded')return `<p class="hint">Parametry zapisane przy rozpoczęciu sesji. Nie oznaczają zatwierdzonego planu trenera; brak daty aktywacji.</p>${p.version.exercises.map(e=>`<p><b>${esc(e.name)}</b> · ${esc(e.sets)} serie · ${esc(e.target)} · RIR ${esc(e.rir)} · tempo ${esc(e.tempo)}</p>`).join('')}`;
 if(p.kind==='unassigned')return '<p class="hint">Brak zachowanej wersji planu. Nie przypisujemy dawnych wyników do obecnego V2 ani nie odtwarzamy zaleceń z nazw.</p>';
 if(p.kind==='source')return p.current?`<p class="hint">Bieżący rejestr szkieletu, nie rekonstrukcja historycznego planu. Dawne sesje bez snapshotów pozostają nieprzypisane.</p>${TYPES.map(t=>`<details><summary class="btn">${t}</summary>${journal.sourceExercises(data,t).map(e=>`<p>${esc(e.name)} · ${esc(e.sets)} serie · ${esc(e.target)} · RIR ${esc(e.rir)} · tempo ${esc(e.tempo)}</p>`).join('')}</details>`).join('')}`:'<p class="hint">Sesje zachowały ID ćwiczeń szkieletu, ale nie pełne parametry planu. Nie zastępujemy ich dzisiejszym rejestrem.</p>';
 if(!p.model)return '<p class="hint">Brak kompletnej, zgodnej definicji do podglądu i aktywacji.</p>';
 const {model:m,version:v}=p;
 return v.units.slice().sort((a,b)=>a.order-b.order).map(u=>`<details data-plan-unit="${esc(u.id)}"><summary class="btn">${esc(u.name)}</summary>${m.positions.filter(x=>x.planVersionId===v.id&&x.unitId===u.id).slice().sort((a,b)=>a.order-b.order).map(pos=>{
  const variant=m.variants.find(x=>x.id===pos.variantId),sets=m.sets.filter(t=>t.positionId===pos.id).slice().sort((a,b)=>a.order-b.order),group=m.groups.find(g=>g.positionIds.includes(pos.id)),instructions=m.coachInstructions.filter(i=>i.planVersionId===v.id&&(i.positionId===null||i.positionId===pos.id));
  return `<div data-plan-exercise="${esc(pos.exerciseId)}"><p><b>${esc(pos.label)}</b><br>Wariant: ${esc(variant?.label??'nieustalony')}<br>${esc([variant?.machine,variant?.grip,variant?.support,variant?.execution].filter(Boolean).join(' · '))}<br>Strony: ${esc(pos.sideMode??'nieustalone')} · Ciężar: ${esc(pos.loadConvention.description??pos.loadConvention.basis??'konwencja nieustalona')}</p>${pos.legacyExercise?`<p class="hint">Zaobserwowane parametry szkieletu: ${esc(pos.legacyExercise.sets)} serie · ${esc(pos.legacyExercise.target)} · RIR ${esc(pos.legacyExercise.rir)} · tempo ${esc(pos.legacyExercise.tempo)}</p>`:''}${sets.map(t=>`<p class="hint">Seria ${t.order+1}${t.role==='backoff'?' · back-off':''}${m.drops.some(d=>d.setId===t.id)?' · dropset (osobne segmenty)':''} · ${esc(v2.rangeText(t.reps))} powt. · RIR ${esc(v2.rangeText(t.rir))} · tempo ${esc(v2.tempoText(t.tempo))} · strona ${esc(t.side??'nieokreślona')} · przerwa ${esc(t.restSeconds??'nieokreślona')} s</p>${m.drops.filter(d=>d.setId===t.id).map(d=>d.segments===null?'<p class="hint">Segmenty dropsetu: elastyczna liczba, cele nieokreślone.</p>':d.segments.slice().sort((a,b)=>a.order-b.order).map((s,i)=>`<p class="hint">Segment ${i+1}: ${esc(v2.rangeText(s.reps))} powt. · RIR ${esc(v2.rangeText(s.rir))} · tempo ${esc(v2.tempoText(s.tempo))}</p>`).join('')).join('')}`).join('')||'<p class="hint">Liczba serii nieokreślona · RIR nieokreślone · tempo nieokreślone</p>'}${group?`<p class="hint">Ćwiczenia łączone: ${group.positionIds.map(id=>esc(m.positions.find(x=>x.id===id)?.label)).join(' / ')} · rundy: ${esc(group.rounds??'nieokreślone')} · między członami: ${esc(group.betweenMembersSeconds??'nieokreślone')} s · po rundzie: ${esc(group.afterRoundSeconds??'nieokreślone')} s</p>`:''}${data.trainingJournal?.model.planVersions.some(x=>x.id===v.id)?personalNote({id:pos.exerciseId,planVersionId:v.id,journalVariantId:pos.variantId}):''}${instructions.map(i=>`<p class="small">${esc(i.text).replace(/\n/g,'<br>')}<br><span class="hint">Źródło: ${esc(i.source?.reference??'nieustalone')} · ${esc(i.confirmation)}</span></p>`).join('')}</div>`;
 }).join('')}</details>`).join('');
}
function planUsage(p){
 const day=value=>value.split('-').reverse().join('.'),instant=value=>day(overview.warsawDate(new Date(value)));
 const known=p.periods.filter(x=>!x.uncertain).map(x=>x.ongoing?'Używany: od '+instant(x.from):'Używany: '+instant(x.from)+' – '+instant(x.to));
 if(!p.periods.length||p.periods.some(x=>x.uncertain)||p.currentPeriodUnknown)known.push(p.trainingRange?'Okres aktywacji nieustalony; treningi od '+day(p.trainingRange.from)+' do '+day(p.trainingRange.to):'Brak wiarygodnych dat');
 return `${p.periods.length>1?`<p class="hint">Używany w ${p.periods.length} okresach</p>`:''}${known.map(text=>`<p class="hint" data-plan-period>${esc(text)}</p>`).join('')}`;
}
function planScreen(){
 const all=overview.plans(data,planCatalog()),active=all.find(p=>p.current),selected=all.find(p=>p.id===selectedPlanId)??active;selectedPlanId=selected.id;
 const choices=all.filter(p=>p.canActivate&&!p.current&&p.status!=='available');if(!choices.some(p=>p.id===switchPlanId))switchPlanId=null;
 const picker=switchPlans?`<div class="stack" data-plan-switcher>${choices.length?`<label>Zapisany plan<select id="switchPlanId"><option value="">Wybierz plan</option>${choices.map(p=>`<option value="${esc(p.id)}" ${p.id===switchPlanId?'selected':''}>${esc(p.label)} · wersja ${esc(p.version.number??'nieustalona')}</option>`).join('')}</select></label><button class="btn" data-switch-preview ${switchPlanId?'':'disabled'}>Podgląd wybranego planu</button><button class="btn primary" data-switch-activate data-plan-id="${esc(switchPlanId)}" ${switchPlanId?'':'disabled'}>Aktywuj wybrany plan dla następnych treningów</button>`:'<p class="hint">Brak innych gotowych do aktywacji wersji planu. Historyczny szkielet lub same ID treningów nie są pełnym planem V1. Aby korzystać z takiego planu, jednorazowo zaimportuj jego kompletną, zatwierdzoną definicję poniżej.</p>'}<button class="btn" data-switch-cancel>Anuluj</button></div>`:'';
 const row=p=>`<div class="spaced" data-plan-row="${esc(p.id)}"><strong>${esc(p.label)}</strong><p class="hint">${p.version?.number!=null?'Wersja '+p.version.number+' · ':''}${p.activatedAt?'Aktywacja: '+esc(new Date(p.activatedAt).toLocaleString('pl-PL',{timeZone:'Europe/Warsaw'})):p.kind==='version'&&p.current?'Data aktywacji nieznana':'Bez nowej aktywacji'} · Sesje: ${p.sessions}</p>${planUsage(p)}<button class="btn" data-select-plan="${esc(p.id)}">Podgląd</button>${!p.current&&p.kind==='version'?` <button class="btn" data-plan-delete="${esc(p.id)}">Usuń</button>`:''}</div>`;
 return `<button class="btn" data-view="data">‹ Dane</button><h1>Plany treningowe</h1><div class="card"><h2>Aktualny plan</h2>${row(active)}<button class="btn" data-plan-switch>Zmień plan</button>${picker}</div>${[['Poprzednie plany',all.filter(p=>!p.current&&(p.status==='previous'||p.kind==='unassigned'))],['Zapisane / dostępne plany',all.filter(p=>!p.current&&p.status!=='previous'&&p.kind!=='unassigned')]].map(([title,ps])=>ps.length?`<div class="card"><h2>${title}</h2>${ps.map(row).join('')}</div>`:'').join('')}<div class="card stack"><label>Wersja do podglądu<select id="importedPlanId">${all.map(p=>`<option value="${esc(p.id)}" ${p.id===selected.id?'selected':''}>${esc(p.label)}${p.current?' · Aktualny plan':''}</option>`).join('')}</select></label><div data-selected-plan><h3>${esc(selected.label)}</h3>${planDetails(selected)}</div>${selected.current?'<p class="hint" data-current-plan>Ten plan jest aktywny. Sam podgląd nie zapisuje danych; notatkę zatwierdź osobno.</p>':selected.canActivate?'<button class="btn primary" data-plan-activate>Aktywuj dla przyszłych treningów</button>':''}${data.trainingJournal?.importedPlans?.some(p=>p.planVersion.id===selected.id)?'<button class="btn" data-plan-export>Eksportuj plik planu</button>':''}</div>${importedPlanPanel()}`;
}
const weeklyTiles=[['tonnage','Tonaż tygodniowy','kg'],['tonnagePerSet','Tonaż na serię','kg'],['sets','Liczba serii',''],['reps','Liczba powtórzeń','']];
const weeklyModes={tonnage:'Tonaż',progress:'Progres %',tonnagePerSet:'Na serię',sets:'Serie',reps:'Powtórzenia'};
const weeklyNumber=new Intl.NumberFormat('pl-PL',{maximumFractionDigits:1,useGrouping:'always'});
const weeklyPercent=new Intl.NumberFormat('pl-PL',{style:'percent',maximumFractionDigits:1,signDisplay:'exceptZero'});
const weeklyDate=value=>value.slice(5).split('-').reverse().join('.');
const weeklyDates=week=>{
 const fromYear=week.from.slice(0,4),toYear=week.to.slice(0,4);
 return weeklyDate(week.from)+(fromYear===toYear?'':'.'+fromYear)+' – '+weeklyDate(week.to)+'.'+toYear;
};
const weekLabel=week=>week.number===null?'Bieżący tydzień':'Tydzień '+week.number;
const weekPercent=value=>weeklyPercent.format(value/100).replace('-','−');
const weekTone=value=>value>0?'up':value<0?'down':'neutral';
function recordedMetricValue(aggregate,key){
 const value=aggregate?.[key];
 if(value==null)return null;
 if(aggregate.missing[key]&&value===0){
  if(key==='sets'||key==='reps'||key==='tonnage'&&!aggregate.tonnageSets)return null;
 }
 return value;
}
function weekValue(week,key,unit=''){
 const value=recordedMetricValue(week,key);
 if(value===null)return '—';
 return (key!=='tonnagePerSet'&&week.missing[key]?'≥ ':'')+weeklyNumber.format(value)+(unit?' '+unit:'');
}
function tonnageSetScope(aggregate,key){
 if(key!=='tonnagePerSet'||aggregate?.tonnagePerSet==null)return '';
 const counts=aggregate.missing.tonnagePerSet
  ?` · ${weeklyNumber.format(aggregate.tonnageSets)}/${weeklyNumber.format(aggregate.sets)} zapisanych serii`:'';
 return `<small>Średnia z serii z policzalnym tonażem${counts}</small>`;
}
const weeklyPlural=new Intl.PluralRules('pl-PL');
const weeklyCountLabels={sets:{one:'seria',few:'serie',many:'serii'},workouts:{one:'trening',few:'treningi',many:'treningów'}};
const weekCount=(week,key)=>weekValue(week,key)+' '+weeklyCountLabels[key][weeklyPlural.select(week[key])];
const weekDeltaRecord=(week,key)=>(week?.inProgress?week.provisionalDelta:week?.delta)?.[key]??null;
const weekDelta=(week,key)=>weekDeltaRecord(week,key)?.percent??null;
const cumulativePercent=new Intl.NumberFormat('pl-PL',{style:'percent',maximumFractionDigits:2,signDisplay:'exceptZero'});
const cumulativeFormat=value=>value===null?'—':cumulativePercent.format(value/100).replace('-','−');
function cumulativeFor(scope){
 const rows=scope==='weekly'?weeklyReport?.rows??[]:cycleReport?.completed??[];
 return new Map(overview.cumulativeProgress(rows,{scope}).map(p=>[p.id,p]));
}
function cumulativeLabel(row,scope){
 const point=cumulativeFor(scope).get(row?.id);
 if(!point||point.value===null)return '—';
 return cumulativeFormat(point.value)+(scope==='weekly'&&row.inProgress?' (tymczasowo)':'');
}
const chartKey=()=>weeklyMetric==='progress'?'tonnage':weeklyMetric;
const chartUnit=()=>chartKey()==='tonnage'||chartKey()==='tonnagePerSet'?'kg':'';
const weekChartTone=(week,change)=>week.inProgress?'ongoing':weekTone(change);
function statsChangeText(delta,key){
 if(!delta)return '—';
 if(delta.percent!==null)return weekPercent(delta.percent);
 const unit=key==='tonnage'||key==='tonnagePerSet'?' kg':'';
 const absolute=weeklyNumber.format(delta.absolute).replace('-','−');
 return (delta.absolute>0?'+':'')+absolute+unit+' (od zera)';
}
function weekChangeText(week,key){
 const delta=weekDeltaRecord(week,key);
 return statsChangeText(delta,key)+(week.inProgress&&delta?' (tymczasowo)':'');
}
const weeklyReasons={
 'no-results':'brak wyniku i jawnego pominięcia dla tej pozycji',
 'position-result':'jest powiązany zapis, ale jego odwołania nie potwierdzają tej pozycji planu',
 'unbound-result':'wynik nie ma zgodnych odwołań do zapisanego planu, pozycji, ćwiczenia i wariantu',
 'outside-plan':'zapisane ćwiczenie nie odpowiada żadnej pozycji tej sesji',
 'unknown-plan':'brak potwierdzonej listy pozycji tej sesji',
 'no-session-results':'trening bez zapisanych wyników',
 'series':'brak listy wykonanych serii',
 'invalid-series':'niepełny ciężar lub powtórzenia w serii',
 'convention':'brak zapisanej konwencji ciężaru',
 'unit':'zapisana jednostka obciążenia jest inna niż kg lub nieustalona',
 'binding':'konwencja wyniku bez potwierdzenia w zapisie lub w historycznym planie'
};

const resultIssueLabels={
 'no-results':'Brak wyników zaplanowanych ćwiczeń',
 'position-result':'Niepotwierdzone dopasowanie wyniku do pozycji planu',
 'unbound-result':'Niezgodne powiązanie zapisanego wyniku',
 'outside-plan':'Wynik spoza zapisanego planu sesji',
 'unknown-plan':'Niepotwierdzony plan sesji',
 'no-session-results':'Trening bez zapisanych wyników',
 'series':'Brak listy wykonanych serii',
 'invalid-series':'Brak ciężaru lub powtórzeń w serii',
 'convention':'Brak konwencji ciężaru',
 'unit':'Niepotwierdzona jednostka kg',
 'binding':'Niepotwierdzone powiązanie konwencji z planem'
};

function resultIssueSummary(aggregate){
 return [...new Set(aggregate.issues.map(issue=>issue.reason))].map(reason=>resultIssueLabels[reason]).join(' · ');
}

const historySourceLabels={
 snapshot:'Plan zapisany przy sesji',
 recorded:'Historyczna wersja planu',
 'source-ids':'Lista ćwiczeń zapisana przy sesji',
 unknown:'Brak potwierdzonej struktury'
};

function statsIssues(week){
 if(!week.issues.length)return '';
 const sessions=new Map();
 for(const issue of week.issues){
  if(!sessions.has(issue.history))sessions.set(issue.history,[]);
  sessions.get(issue.history).push(issue);
 }
 return `<details class="weekly-issues"><summary>${resultIssueSummary(week)}</summary>
 ${[...sessions].map(([history,issues])=>`<div data-stats-session>
  <strong>${esc(history.type)} · ${esc(issues[0].date)} · sesja nr ${esc(history.seq??'—')}</strong>
  <div>${historySourceLabels[history.source]}${history.version?` · ${esc(history.version)}`:''}${history.source==='unknown'&&history.hasSnapshotRef?' · niedostępny zapis planu':''}</div>
  <ul>${issues.map(({exercise,reason,detail})=>{
   const references=[detail?.exerciseId&&`ćwiczenie ${detail.exerciseId}`,detail?.positionId&&`pozycja ${detail.positionId}`,
    detail?.variantId&&`wariant ${detail.variantId}`,detail?.otherSnapshot&&'odwołanie do innego zapisu planu',
    detail?.otherPositions?.length&&`zapisane odwołania do innych pozycji ${detail.otherPositions.join(', ')}`].filter(Boolean);
   return `<li><strong>${esc(exercise)}</strong><br>${weeklyReasons[reason]}${references.length?`<br><small>${esc(references.join(' · '))}</small>`:''}</li>`;
  }).join('')}</ul>
 </div>`).join('')}</details>`;
}

function weeklyCurrent(week,previous){
 const ratio=previous?.tonnage>0&&!previous.missing.tonnage&&!week.missing.tonnage?week.tonnage/previous.tonnage*100:null;
 const unavailable=weeklyProgressBlocker(week,'Bieżący tydzień')??'Brak podstawy porównania.';
 const attainment=ratio===null?'—':weeklyNumber.format(ratio)+'%';
 return `<section class="card weekly-current" aria-labelledby="weekly-current-title">
  <div class="weekly-heading"><h2 id="weekly-current-title">Bieżący tydzień</h2>${week.number===null?'':`<span>${weekLabel(week)}</span>`}</div>
  <div class="weekly-date">${weeklyDates(week)}</div>
  <div class="weekly-current-total"><strong>${weekValue(week,'tonnage','kg')}</strong><span>${weekCount(week,'workouts')} · ${weekCount(week,'sets')}</span></div>
  <div class="weekly-target-label"><span>Tonaż poprzedniego tygodnia</span><strong>${attainment}</strong></div>
  ${ratio===null?`<p class="hint">${unavailable}</p>`:`<progress max="100" value="${Math.min(ratio,100)}" aria-label="Realizacja tonażu poprzedniego tygodnia" aria-valuetext="${attainment}"></progress><small>${weekValue(previous,'tonnage','kg')}</small>`}
  ${statsIssues(week)}
 </section>`;
}

function weeklyChartValue(week){
 return weeklyMetric==='progress'?cumulativeLabel(week,'weekly'):weekValue(week,chartKey(),chartUnit());
}

function weeklyProgressBlocker(week,selectedLabel='Wybrany tydzień'){
 const blocker=week.tonnageComparisonBlocker;
 if(blocker==='results'){
  const previous=weeklyReport.rows[weeklyReport.rows.indexOf(week)-1];
  return [
   week.missing.tonnage&&`${selectedLabel} (${resultIssueSummary(week)})`,
   previous.missing.tonnage&&`Poprzedni tydzień (${resultIssueSummary(previous)})`
  ].filter(Boolean).join(' · ');
 }
 return ({
  'first-week':'Brak poprzedniego tygodnia w historii',
  'selected-range':'Zakres obejmuje tylko część wybranego tygodnia',
  'previous-range':'Zakres obejmuje tylko część poprzedniego tygodnia',
  'zero-base':'Tonaż poprzedniego tygodnia wynosi 0 kg'
 })[blocker];
}

function weeklyChartDetail(week){
 if(!week)return '<p class="hint">Brak treningów w historii.</p>';
 const key=chartKey(),change=weekDelta(week,key),progress=weeklyMetric==='progress';
 const point=progress?cumulativeFor('weekly').get(week.id):null;
 const blocker=progress&&point?.value===null?weeklyProgressBlocker(week):null;
 const activity=week.workouts?weekCount(week,'workouts')+' · '+weekCount(week,'sets'):'Brak treningów';
 let status=activity;
 if(week.missing[key]&&!blocker){
  const recorded={sets:'Zapisane serie',reps:'Zapisane powtórzenia',tonnage:'Zapisany tonaż'};
  status=recorded[key]&&recordedMetricValue(week,key)!==null?`${recorded[key]} · zakres niepełny`:resultIssueSummary(week);
 }
 const comparison=progress
  ?(point?.isBase?`Baza 0% (${weeklyNumber.format(point.baseTonnage)} kg)`:point?.value!=null?`Skumulowana zmiana względem bazy (${weeklyNumber.format(point.baseTonnage)} kg)`:'Brak porównania skumulowanego')
  :!weekDeltaRecord(week,key)?'Brak porównania z poprzednim tygodniem':weekChangeText(week,key);
 const valueTone=progress?(week.inProgress?'ongoing':point?.value!=null?'up':'neutral'):weekChartTone(week,change);
 return `<div class="weekly-detail-row"><span><strong>${weekLabel(week)}</strong> · ${weeklyDates(week)}</span><strong class="weekly-${valueTone}">${weeklyChartValue(week)}</strong></div>
 <div class="weekly-detail-row"><span>${status}${week.inProgress?' · W trakcie':''}</span><span>${comparison}</span></div>
 ${blocker?`<div class="weekly-no-workouts">${blocker}</div>`:''}
 ${tonnageSetScope(week,key)}`;
}

function statsScale(values,key,line,includeZero=false){
 let low=Infinity,high=-Infinity;
 for(const value of values){if(value===null)continue;low=Math.min(low,value);high=Math.max(high,value);}
 if(low===Infinity){low=0;high=1;}
 if(includeZero){
  low=Math.min(0,low);
  high=Math.max(0,high);
 }
 if(line){
  const padding=(high-low||Math.max(1,high*.02))*.15;
  low=includeZero?low-(low<0?padding:0):Math.max(0,low-padding);
  high+=padding;
 }else{
  low=Math.min(0,low);
  high=Math.max(0,high);
  if(low===high)high=1;
 }
 const interval=(high-low)/5,magnitude=10**Math.floor(Math.log10(interval));
 const step=Math.max(key==='sets'||key==='reps'?1:0,magnitude*([1,2,5,10].find(factor=>factor*magnitude>=interval)??10));
 const first=Math.floor(low/step),last=Math.ceil(high/step);
 return Array.from({length:last-first+1},(_,i)=>Number(((first+i)*step).toPrecision(12)));
}

function statsPlot(rows,scope,metric,selectedId){
 const weekly=scope==='weekly';
 if(!rows.length)return weekly?'':'<p class="hint">Brak zakończonych cykli do wyświetlenia na wykresie.</p>';
 const progress=metric==='progress',key=progress?'tonnage':metric,line=progress||key==='tonnage'||key==='tonnagePerSet';
 const delta=weekly?weekDelta:cycleDelta,tone=weekly?weekChartTone:cycleTone;
 const label=weekly?weekLabel:cycleLabel,valueText=weekly?weeklyChartValue:cycleChartValue;
 const cumMap=progress?cumulativeFor(scope):null;
 const points=progress?rows.map(row=>cumMap.get(row.id)??null):null;
 const values=rows.map((row,i)=>{
  if(progress)return points[i]?.value??null;
  if(line&&weekly&&!row.workouts&&!row.inProgress)return null;
  return recordedMetricValue(row,key);
 });
 const ticks=statsScale(values,key,line,progress),min=ticks[0],max=ticks.at(-1);
 const height=150,top=10,bottom=136,slot=40,width=slot*rows.length;
 const y=value=>bottom-(value-min)/(max-min)*(bottom-top);
 const x=i=>(i+0.5)*slot;
 const axisNumber=new Intl.NumberFormat('pl-PL',{maximumFractionDigits:Math.min(8,Math.max(1,-Math.floor(Math.log10(ticks[1]-min)))),useGrouping:'always'});
 const axisLabel=value=>axisNumber.format(value)+(progress?'%':'');
 const marks=values.map((value,i)=>{
  const row=rows[i],previous=rows[i-1];
  if(value===null){
   if(row.missing[key]||!weekly&&row.incomparableReasons.length)return `<path class="weekly-gap" d="M${x(i)-3} ${bottom-2}l6 -6m-6 0l6 6"/>`;
   return '';
  }
  const pointTone=progress?(weekly&&row.inProgress?'ongoing':'up'):!progress&&row.missing[key]?'ongoing':tone(row,delta(row,key));
  if(!line){
   const zero=y(0),barHeight=Math.max(3,Math.abs(y(value)-zero));
   return `<rect class="weekly-${pointTone}" x="${x(i)-9}" y="${value<0?zero:zero-barHeight}" width="18" height="${barHeight}" rx="2"/>`;
  }
  const join=progress
   ? (i>0&&values[i-1]!=null&&points[i]?.join===true)
   : (values[i-1]!=null&&!row.missing[key]&&!previous.missing[key]&&(weekly||row.comparable));
  const lineClass=weekly&&row.inProgress?'weekly-line weekly-line-ongoing':progress?'weekly-line weekly-line-progress':'weekly-line';
  return `${join?`<line class="${lineClass}" x1="${x(i-1)}" x2="${x(i)}" y1="${y(values[i-1])}" y2="${y(value)}"/>`:''}<circle class="weekly-${pointTone}" cx="${x(i)}" cy="${y(value)}" r="4.5"/>`;
 }).join('');
 const noComparisons=progress&&values.every(value=>value===null);
 const hasZeroLine=ticks.includes(0)&&(progress||!line);
 return `<div class="weekly-plot">
  <div class="weekly-axis" aria-hidden="true">${ticks.map(value=>`<span style="top:${y(value)}px">${axisLabel(value)}</span>`).join('')}</div>
  <div class="weekly-swipe" data-${scope}-swipe><div class="weekly-track" style="--weeks:${rows.length}">
   <svg viewBox="0 0 ${width} ${height}" preserveAspectRatio="none" aria-hidden="true">
    ${ticks.map(value=>`<line class="${value===0&&hasZeroLine?'weekly-zero':'weekly-grid'}" x2="${width}" y1="${y(value)}" y2="${y(value)}"/>`).join('')}${marks}
   </svg>
   <div class="weekly-week-buttons">${rows.map(row=>{
    const pointLabel=weekly&&row.number!==null?'Tydz. '+row.number:weekly?'Teraz':label(row);
    return `<button type="button" class="weekly-week-button${weekly&&row.inProgress?' weekly-ongoing':''}" data-${scope}-point="${row.id}" aria-pressed="${row.id===selectedId}" aria-label="${label(row)}, ${weeklyDates(row)}, ${valueText(row)}${weekly&&row.inProgress?', w trakcie':''}"><span>${pointLabel}</span><small>${weeklyDate(weekly?row.from:row.to)}</small></button>`;
   }).join('')}</div>
  </div></div>
 </div>${noComparisons?`<p class="hint">Brak porównań procentowych w tym zakresie. Wybierz ${weekly?'tydzień':'cykl'}, aby sprawdzić przyczynę.</p>`:''}`;
}

const weeklyWindowSize=8;
const weeklyLastStart=()=>Math.max(0,weeklyReport.rows.length-weeklyWindowSize);
const weeklyWindowStart=()=>Math.min(weeklyStart??weeklyLastStart(),weeklyLastStart());
const weeklyWindowLabel=weeks=>weeks.length===1?weekLabel(weeks[0]):`Tygodnie ${weeks[0].number}–${weeks.at(-1).number}`;

function weeklyChart(weeks){
 const start=weeklyWindowStart(),end=weeklyLastStart(),label=weeklyWindowLabel(weeks);
 return `<div class="weekly-switch" role="group" aria-label="Wskaźnik wykresu">${Object.entries(weeklyModes).map(([id,name])=>`<button class="btn" type="button" data-weekly-mode="${id}" aria-pressed="${id===weeklyMetric}">${name}</button>`).join('')}</div>
 <div data-weekly-plot>${statsPlot(weeks,'weekly',weeklyMetric,weeklyWeek)}</div>
 <div class="weekly-window">
  <span data-weekly-window-label>${label}</span>
  ${end>0?`<div class="weekly-window-controls" role="group" aria-label="Przesuwanie historii">
   <button class="btn" type="button" data-weekly-shift="-8" aria-label="Osiem tygodni wstecz" ${start===0?'disabled':''}>←</button>
   <input type="range" min="0" max="${end}" step="1" value="${start}" aria-label="Zakres tygodni" aria-valuetext="${label}" data-weekly-range>
   <button class="btn" type="button" data-weekly-shift="8" aria-label="Osiem tygodni naprzód" ${start===end?'disabled':''}>→</button>
  </div><button class="btn weekly-latest" type="button" data-weekly-latest ${start===end?'disabled':''}>Najnowsze tygodnie</button>`:''}
 </div>
 <div class="weekly-detail" data-weekly-detail role="status">${weeklyChartDetail(weeks.find(w=>w.id===weeklyWeek))}</div>`;
}

function weeklyHistory(weeks){
 const progress=weeklyMetric==='progress',key=chartKey();
 if(!weeks.length)return '<p class="hint">Brak zakończonych tygodni w historii.</p>';
 return `${progress?'<p class="hint">Zmiana tonażu względem poprzedniego tygodnia</p>':''}
 ${[...weeks].reverse().map(w=>{
  const change=weekDelta(w,key);
  return `<article class="weekly-history-row" data-week="${w.id}">
   <div class="weekly-detail-row"><span><strong>${weekLabel(w)}</strong> · ${weeklyDates(w)}</span><strong class="weekly-${weekChartTone(w,change)}">${weeklyChartValue(w)}</strong></div>
   <div class="weekly-detail-row"><span>${w.workouts?weekCount(w,'workouts'):'Brak treningów'} · ${weekCount(w,'sets')}${w.inProgress?' · W trakcie':''}</span>${progress?'':`<span class="weekly-${weekChartTone(w,change)}" aria-label="Zmiana względem poprzedniego tygodnia">${weekChangeText(w,key)}</span>`}</div>
   ${tonnageSetScope(w,key)}${w.unknownConvention?'<div class="weekly-no-workouts">Starsze serie · zapisane kg</div>':''}${statsIssues(w)}
  </article>`;
 }).join('')}`;
}

function visibleWeeks(){
 const start=weeklyWindowStart(),weeks=weeklyReport.rows.slice(start,start+weeklyWindowSize);
 if(!weeks.some(w=>w.id===weeklyWeek)){
  const newest=weeks.at(-1);
  weeklyWeek=(newest?.inProgress?weeks.at(-2)??newest:newest)?.id??null;
 }
 return weeks;
}

function refreshWeeklyWindow(){
 const weeks=visibleWeeks(),week=weeks.find(w=>w.id===weeklyWeek);
 $('[data-weekly-plot]').innerHTML=statsPlot(weeks,'weekly',weeklyMetric,weeklyWeek);
 $('[data-weekly-detail]').innerHTML=weeklyChartDetail(week);
 $('[data-weekly-history]').innerHTML=weeklyHistory(weeks);
 $('[data-weekly-summary]').innerHTML=weeklySummary(week);
 const label=weeklyWindowLabel(weeks),start=weeklyWindowStart(),end=weeklyLastStart();
 $('[data-weekly-window-label]').textContent=label;
 const slider=$('[data-weekly-range]');
 if(slider){
  slider.value=start;
  slider.setAttribute('aria-valuetext',label);
  $('[data-weekly-shift="-8"]').disabled=start===0;
  $('[data-weekly-shift="8"]').disabled=start===end;
  $('[data-weekly-latest]').disabled=start===end;
 }
}

function moveWeeklyWindow(target){
 const end=weeklyLastStart(),start=Math.min(end,Math.max(0,target));
 if(start===weeklyWindowStart())return;
 weeklyStart=start===end?null:start;
 refreshWeeklyWindow();
}

function bindWeeklyControls(root){
 let contact=null,suppressClick=false;
 root.addEventListener('pointerdown',event=>{
  const plot=event.target.closest('[data-weekly-swipe]');
  if(!plot||!event.isPrimary)return;
  suppressClick=false;
  if(event.pointerType==='touch'||event.pointerType==='pen'){
   contact={id:event.pointerId,x:event.clientX,y:event.clientY,width:plot.clientWidth,plot};
  }
 });
 root.addEventListener('pointercancel',event=>{
  if(contact?.id===event.pointerId)contact=null;
 });
 root.addEventListener('pointerup',event=>{
  if(contact?.id!==event.pointerId)return;
  const {x,y,width,plot}=contact;
  contact=null;
  if(!plot.isConnected)return;
  const dx=event.clientX-x,dy=event.clientY-y;
  if(Math.abs(dx)<28||Math.abs(dx)<Math.abs(dy)*1.3)return;
  suppressClick=true;
  const weeks=Math.max(1,Math.round(Math.abs(dx)/(width/weeklyWindowSize)));
  moveWeeklyWindow(weeklyWindowStart()-Math.sign(dx)*weeks);
 });
 root.addEventListener('input',event=>{
  if(event.target.matches('[data-weekly-range]'))moveWeeklyWindow(event.target.valueAsNumber);
 });
 root.addEventListener('click',event=>{
  const mode=event.target.closest('[data-weekly-mode]'),point=event.target.closest('[data-weekly-point]');
  const arrow=event.target.closest('[data-weekly-shift]'),latest=event.target.closest('[data-weekly-latest]');
  if(point){
   if(suppressClick&&event.detail!==0){suppressClick=false;return;}
   weeklyWeek=point.dataset.weeklyPoint;
   const week=visibleWeeks().find(w=>w.id===weeklyWeek);
   for(const button of $('[data-weekly-plot]').querySelectorAll('[data-weekly-point]'))button.setAttribute('aria-pressed',String(button===point));
   $('[data-weekly-detail]').innerHTML=weeklyChartDetail(week);
   $('[data-weekly-summary]').innerHTML=weeklySummary(week);
  }else if(mode){
   weeklyMetric=mode.dataset.weeklyMode;
   for(const button of $('[data-weekly-chart]').querySelectorAll('[data-weekly-mode]'))button.setAttribute('aria-pressed',String(button===mode));
   refreshWeeklyWindow();
  }else if(arrow||latest){
   moveWeeklyWindow(latest?weeklyLastStart():weeklyWindowStart()+Number(arrow.dataset.weeklyShift));
   if((arrow??latest).disabled)$('[data-weekly-range]')?.focus({preventScroll:true});
  }
 });
}

function weeklySummary(week){
 const title=week?.inProgress?'Bieżący tydzień':week&&week!==weeklyReport.rows.at(-2)?'Wybrany tydzień':'Ostatni zakończony tydzień';
 return `<div class="weekly-heading"><h2 id="weekly-summary-title">${title}</h2>${week?`<span>${weekLabel(week)}</span>`:''}</div>
 <div class="weekly-date">${week?weeklyDates(week)+(week.inProgress?' · zmiany tymczasowe':' · zmiana tydzień do tygodnia'):'Brak zakończonych tygodni w historii'}</div>
 <div class="stat-grid">${weeklyTiles.map(([key,label,unit])=>{
  const change=weekDelta(week,key);
  return `<div class="stat-tile weekly-tile" data-weekly-metric="${key}"><small>${label}</small><strong>${weekValue(week,key,unit)}</strong><span class="weekly-${weekChartTone(week,change)}">${statsChangeText(weekDeltaRecord(week,key),key)}</span>${tonnageSetScope(week,key)}</div>`;
 }).join('')}</div>
 ${week&&!week.workouts?'<p class="hint">Brak treningów w tym tygodniu.</p>':''}${week?statsIssues(week):''}`;
}

function statsModeSwitch(){
 return `<div class="stats-view-switch" role="group" aria-label="Widok statystyk">
  <button class="btn" type="button" data-stats-view="cycles" aria-pressed="${statsView==='cycles'}">Cykle</button>
  <button class="btn" type="button" data-stats-view="weekly" aria-pressed="${statsView==='weekly'}">Tygodnie</button>
 </div>`;
}

const cycleTiles=[['tonnage','Tonaż cyklu','kg'],['tonnagePerSet','Tonaż na serię','kg'],['sets','Liczba serii',''],['reps','Liczba powtórzeń','']];
const cycleReasons={
 'repeated-session':'powtórzony typ sesji',
 'unverified-structure':'niepotwierdzona historyczna struktura planu',
 'structure-changed':'zmiana planu, ćwiczeń lub liczby serii',
 'different-exercises':'różny zestaw wykonanych ćwiczeń',
 'convention-changed':'zmiana konwencji ciężaru',
 'zero-base':'zerowy tonaż w cyklu bazowym'
};
const cycleIncomparable=cycle=>cycle.incomparableReasons.some(r=>r!=='zero-base');
const cycleLabel=cycle=>cycle.complete?'Cykl '+cycle.number:'Nieukończony cykl';
const cycleDates=cycle=>weeklyDates(cycle);
const cycleProgressCount=cycle=>`${cycle.uniqueUnits}/${cycle.targetUnits} ${weeklyCountLabels.workouts[weeklyPlural.select(cycle.targetUnits)]}`;
const cycleWorkoutNote=cycle=>{
 if(!cycle.complete)return cycleProgressCount(cycle)+(cycle.startedMidCycle?' · start w środku cyklu':'');
 return cycle.hasRepeats?`${weekCount(cycle,'workouts')} (${cycle.uniqueUnits}/${cycle.targetUnits} · powtórzono: ${cycle.repeatedTypes.join(', ')})`:cycleProgressCount(cycle);
};
const cycleDelta=(cycle,key)=>cycle?.complete&&!cycle.isBaseline?cycle.delta?.[key]?.percent??null:null;
const cycleChartKey=()=>cycleMetric==='progress'?'tonnage':cycleMetric;
const cycleChartUnit=()=>cycleChartKey()==='tonnage'||cycleChartKey()==='tonnagePerSet'?'kg':'';
const cycleChangeText=(cycle,key)=>{
 if(!cycle)return '—';
 if(!cycle.complete)return 'Nieukończony';
 if(cycle.isBaseline)return 'Cykl bazowy';
 const d=cycle.delta?.[key];
 if(!d)return cycleIncomparable(cycle)?'Nieporównywalny':'—';
 return statsChangeText(d,key)+(cycleIncomparable(cycle)?' (zakres nieporównywalny)':'');
};
const cycleTone=(cycle,change)=>!cycle?.complete?'ongoing':cycle.isBaseline?'neutral':cycleIncomparable(cycle)?'ongoing':weekTone(change);
const cycleChartValue=cycle=>cycleMetric==='progress'?cumulativeLabel(cycle,'cycle'):weekValue(cycle,cycleChartKey(),cycleChartUnit());
const cycleMetaNotes=cycle=>{
 const notes=[];
 if(cycle.isBaseline)notes.push('Cykl bazowy (bez % progresu)');
 if(cycle.manualOrder)notes.push('Zmieniona kolejność');
 if(cycleIncomparable(cycle)){
  const reasons=cycle.incomparableReasons.filter(reason=>reason!=='zero-base'&&reason!=='missing-data').map(reason=>cycleReasons[reason]);
  if(cycle.incomparableReasons.includes('missing-data')){
   const previous=cycleReport.completed[cycle.number-2];
   for(const compared of [cycle,previous]){
    const issues=resultIssueSummary(compared);
    if(issues)reasons.push(`${cycleLabel(compared)} (${issues})`);
   }
  }
  const label=cycleDelta(cycle,'tonnage')===null?'Nieporównywalny zakres':'Zmiana zapisanej objętości · nieporównywalny zakres';
  notes.push([label,...reasons].join(' · '));
 }
 return notes;
};

function cycleIncompleteCard(cycle){
 if(!cycle)return '';
 const types=cycle.types.join(' → ');
 return `<section class="card weekly-current cycle-incomplete" aria-labelledby="cycle-current-title">
  <div class="weekly-heading"><h2 id="cycle-current-title">Nieukończony cykl</h2><span>${cycleProgressCount(cycle)}</span></div>
  <div class="weekly-date">${cycleDates(cycle)}${cycle.startedMidCycle?' · start w środku cyklu':''}</div>
  <div class="weekly-current-total"><strong>${weekValue(cycle,'tonnage','kg')}</strong><span>${weekCount(cycle,'workouts')} · ${weekCount(cycle,'sets')}</span></div>
  <p class="hint cycle-types">${esc(types)}</p>
  <p class="hint">Nieukończony cykl nie jest uwzględniany w porównaniach zakończonych cykli.</p>
  ${statsIssues(cycle)}
 </section>`;
}

function cycleSummary(cycle){
 if(!cycle){
  return `<div class="weekly-heading"><h2 id="cycle-summary-title">Brak pełnych cykli</h2></div>
  <div class="weekly-date">Ukończ pełny cykl (${esc((cycleReport?.unitOrder??['PUSH A','PULL A','PUSH B','PULL B']).join(' → '))}), aby zobaczyć statystyki porównawcze.</div>
  <div class="stat-grid">${cycleTiles.map(([key,label])=>`<div class="stat-tile weekly-tile" data-cycle-metric="${key}"><small>${label}</small><strong>—</strong><span class="weekly-neutral">—</span></div>`).join('')}</div>`;
 }
 const latest=cycleReport.completed.at(-1);
 const title=cycle===latest?'Ostatni pełny cykl':'Wybrany cykl';
 const notes=cycleMetaNotes(cycle);
 return `<div class="weekly-heading"><h2 id="cycle-summary-title">${title}</h2><span>${cycleLabel(cycle)}</span></div>
 <div class="weekly-date">${cycleDates(cycle)} · ${cycleWorkoutNote(cycle)} · ${cycle.durationDays} ${cycle.durationDays===1?'dzień':'dni'}</div>
 <div class="stat-grid">${cycleTiles.map(([key,label,unit])=>{
  const change=cycleDelta(cycle,key);
  return `<div class="stat-tile weekly-tile" data-cycle-metric="${key}"><small>${label}</small><strong>${weekValue(cycle,key,unit)}</strong><span class="weekly-${cycleTone(cycle,change)}">${cycleChangeText(cycle,key)}</span>${tonnageSetScope(cycle,key)}</div>`;
 }).join('')}</div>
 ${notes.length?`<p class="hint cycle-meta">${esc(notes.join(' · '))}</p>`:''}
 ${statsIssues(cycle)}`;
}

function cycleChartDetail(cycle){
 if(!cycle)return '<p class="hint">Brak zakończonych cykli w historii.</p>';
 const key=cycleChartKey(),change=cycleDelta(cycle,key),progress=cycleMetric==='progress';
 const point=progress?cumulativeFor('cycle').get(cycle.id):null;
 const notes=cycleMetaNotes(cycle);
 const comparison=progress
  ?(point?.isBase?`Baza 0% (${weeklyNumber.format(point.baseTonnage)} kg)`:point?.value!=null?`Skumulowana zmiana względem bazy (${weeklyNumber.format(point.baseTonnage)} kg)`:'Brak porównania skumulowanego')
  :cycle.isBaseline?'Cykl bazowy · bez procentowego progresu':
  cycleIncomparable(cycle)?(!cycle.delta[key]?'Nieporównywalny zakres danych':'Zmiana zapisanej objętości (nieporównywalny zakres danych)'):
  !cycle.delta[key]?'Brak porównania z poprzednim pełnym cyklem':statsChangeText(cycle.delta[key],key);
 const valueTone=progress?(point?.value!=null?'up':'neutral'):cycleTone(cycle,change);
 return `<div class="weekly-detail-row"><span><strong>${cycleLabel(cycle)}</strong> · ${cycleDates(cycle)}</span><strong class="weekly-${valueTone}">${cycleChartValue(cycle)}</strong></div>
 <div class="weekly-detail-row"><span>${cycleWorkoutNote(cycle)} · ${weekCount(cycle,'sets')}</span><span>${comparison}</span></div>
 ${tonnageSetScope(cycle,key)}
 ${notes.length?`<div class="weekly-no-workouts">${esc(notes.join(' · '))}</div>`:''}`;
}

const cycleWindowSize=8;
const cycleLastStart=()=>Math.max(0,cycleReport.completed.length-cycleWindowSize);
const cycleWindowStart=()=>Math.min(cycleStart??cycleLastStart(),cycleLastStart());
const cycleWindowLabel=cycles=>!cycles.length?'Brak cykli':cycles.length===1?cycleLabel(cycles[0]):`Cykle ${cycles[0].number}–${cycles.at(-1).number}`;

function visibleCycles(){
 const start=cycleWindowStart(),cycles=cycleReport.completed.slice(start,start+cycleWindowSize);
 if(!cycles.some(c=>c.id===cycleId))cycleId=cycles.at(-1)?.id??null;
 return cycles;
}

function cycleChart(cycles){
 const start=cycleWindowStart(),end=cycleLastStart(),label=cycleWindowLabel(cycles);
 return `<div class="weekly-switch" role="group" aria-label="Wskaźnik wykresu cykli">${Object.entries(weeklyModes).map(([id,name])=>`<button class="btn" type="button" data-cycle-mode="${id}" aria-pressed="${id===cycleMetric}">${name}</button>`).join('')}</div>
 <div data-cycle-plot>${statsPlot(cycles,'cycle',cycleMetric,cycleId)}</div>
 <div class="weekly-window">
  <span data-cycle-window-label>${label}</span>
  ${end>0?`<div class="weekly-window-controls" role="group" aria-label="Przesuwanie historii cykli">
   <button class="btn" type="button" data-cycle-shift="-8" aria-label="Osiem cykli wstecz" ${start===0?'disabled':''}>←</button>
   <input type="range" min="0" max="${end}" step="1" value="${start}" aria-label="Zakres cykli" aria-valuetext="${label}" data-cycle-range>
   <button class="btn" type="button" data-cycle-shift="8" aria-label="Osiem cykli naprzód" ${start===end?'disabled':''}>→</button>
  </div><button class="btn weekly-latest" type="button" data-cycle-latest ${start===end?'disabled':''}>Najnowsze cykle</button>`:''}
 </div>
 <div class="weekly-detail" data-cycle-detail role="status">${cycleChartDetail(cycles.find(c=>c.id===cycleId))}</div>`;
}

function cycleHistory(cycles){
 const progress=cycleMetric==='progress',key=cycleChartKey();
 const pastIncomplete=cycleReport.incomplete.filter(c=>c!==cycleReport.activeIncomplete);
 const completedHtml=cycles.length?`${progress?'<p class="hint">Zmiana tonażu względem poprzedniego pełnego cyklu</p>':''}
  ${[...cycles].reverse().map(c=>{
   const change=cycleDelta(c,key),notes=cycleMetaNotes(c);
   return `<article class="weekly-history-row" data-cycle="${c.id}">
    <div class="weekly-detail-row"><span><strong>${cycleLabel(c)}</strong> · ${cycleDates(c)}</span><strong class="weekly-${cycleTone(c,change)}">${cycleChartValue(c)}</strong></div>
    <div class="weekly-detail-row"><span>${cycleWorkoutNote(c)} · ${weekCount(c,'sets')} · ${c.durationDays} ${c.durationDays===1?'dzień':'dni'}</span>${progress?'':`<span class="weekly-${cycleTone(c,change)}" aria-label="Zmiana względem poprzedniego pełnego cyklu">${cycleChangeText(c,key)}</span>`}</div>
    ${notes.length?`<div class="weekly-no-workouts">${esc(notes.join(' · '))}</div>`:''}
    ${tonnageSetScope(c,key)}${c.unknownConvention?'<div class="weekly-no-workouts">Starsze serie · zapisane kg</div>':''}${statsIssues(c)}
   </article>`;
  }).join('')}`:'<p class="hint">Brak zakończonych cykli w historii.</p>';
 const incompleteHtml=pastIncomplete.length?`<div class="cycle-incomplete-history"><h3>Nieukończone fragmenty</h3><p class="hint">Pominięte w porównaniach zakończonych cykli.</p>${[...pastIncomplete].reverse().map(c=>`<article class="weekly-history-row cycle-incomplete-row" data-cycle-incomplete="${c.id}">
  <div class="weekly-detail-row"><span><strong>Nieukończony</strong> · ${cycleDates(c)}</span><strong class="weekly-ongoing">${cycleProgressCount(c)}</strong></div>
  <div class="weekly-detail-row"><span>${esc(c.types.join(' → '))}</span><span>${weekValue(c,'tonnage','kg')} · ${weekCount(c,'sets')}</span></div>
  ${c.startedMidCycle?'<div class="weekly-no-workouts">Start w środku cyklu</div>':''}${statsIssues(c)}
 </article>`).join('')}</div>`:'';
 return completedHtml+incompleteHtml;
}

function refreshCycleWindow(){
 const cycles=visibleCycles(),cycle=cycles.find(c=>c.id===cycleId);
 const plotEl=$('[data-cycle-plot]');if(!plotEl)return;
 plotEl.innerHTML=statsPlot(cycles,'cycle',cycleMetric,cycleId);
 $('[data-cycle-detail]').innerHTML=cycleChartDetail(cycle);
 $('[data-cycle-history]').innerHTML=cycleHistory(cycles);
 $('[data-cycle-summary]').innerHTML=cycleSummary(cycle);
 const label=cycleWindowLabel(cycles),start=cycleWindowStart(),end=cycleLastStart();
 $('[data-cycle-window-label]').textContent=label;
 const slider=$('[data-cycle-range]');
 if(slider){
  slider.value=start;
  slider.setAttribute('aria-valuetext',label);
  $('[data-cycle-shift="-8"]').disabled=start===0;
  $('[data-cycle-shift="8"]').disabled=start===end;
  $('[data-cycle-latest]').disabled=start===end;
 }
}

function moveCycleWindow(target){
 const end=cycleLastStart(),start=Math.min(end,Math.max(0,target));
 if(start===cycleWindowStart())return;
 cycleStart=start===end?null:start;
 refreshCycleWindow();
}

function bindCycleControls(root){
 let contact=null,suppressClick=false;
 root.addEventListener('pointerdown',event=>{
  const plot=event.target.closest('[data-cycle-swipe]');
  if(!plot||!event.isPrimary)return;
  suppressClick=false;
  if(event.pointerType==='touch'||event.pointerType==='pen'){
   contact={id:event.pointerId,x:event.clientX,y:event.clientY,width:plot.clientWidth,plot};
  }
 });
 root.addEventListener('pointercancel',event=>{
  if(contact?.id===event.pointerId)contact=null;
 });
 root.addEventListener('pointerup',event=>{
  if(contact?.id!==event.pointerId)return;
  const {x,y,width,plot}=contact;
  contact=null;
  if(!plot.isConnected)return;
  const dx=event.clientX-x,dy=event.clientY-y;
  if(Math.abs(dx)<28||Math.abs(dx)<Math.abs(dy)*1.3)return;
  suppressClick=true;
  const count=Math.max(1,Math.round(Math.abs(dx)/(width/cycleWindowSize)));
  moveCycleWindow(cycleWindowStart()-Math.sign(dx)*count);
 });
 root.addEventListener('input',event=>{
  if(event.target.matches('[data-cycle-range]'))moveCycleWindow(event.target.valueAsNumber);
 });
 root.addEventListener('click',event=>{
  const mode=event.target.closest('[data-cycle-mode]'),point=event.target.closest('[data-cycle-point]');
  const arrow=event.target.closest('[data-cycle-shift]'),latest=event.target.closest('[data-cycle-latest]');
  const switchBtn=event.target.closest('[data-stats-view]');
  if(switchBtn){
   const next=switchBtn.dataset.statsView;
   if(next!==statsView){statsView=next;render();}
   return;
  }
  if(point){
   if(suppressClick&&event.detail!==0){suppressClick=false;return;}
   cycleId=point.dataset.cyclePoint;
   const cycle=visibleCycles().find(c=>c.id===cycleId);
   for(const button of $('[data-cycle-plot]').querySelectorAll('[data-cycle-point]'))button.setAttribute('aria-pressed',String(button===point));
   $('[data-cycle-detail]').innerHTML=cycleChartDetail(cycle);
   $('[data-cycle-summary]').innerHTML=cycleSummary(cycle);
  }else if(mode){
   cycleMetric=mode.dataset.cycleMode;
   for(const button of $('[data-cycle-chart]').querySelectorAll('[data-cycle-mode]'))button.setAttribute('aria-pressed',String(button===mode));
   refreshCycleWindow();
  }else if(arrow||latest){
   moveCycleWindow(latest?cycleLastStart():cycleWindowStart()+Number(arrow.dataset.cycleShift));
   if((arrow??latest).disabled)$('[data-cycle-range]')?.focus({preventScroll:true});
  }
 });
}

function cycleScreenContent(all,plan,catalog){
 cycleReport=overview.cycleStats(data,plan.id,{catalog});
 const cycles=visibleCycles();
 return `<div class="weekly-page">
  <h1>Statystyki cykli</h1>
  ${statsModeSwitch()}
  <label class="weekly-plan">Plan<select id="weeklyPlan">${all.map(p=>`<option value="${esc(p.id)}" ${p.id===plan.id?'selected':''}>${esc(p.label)}${p.current?' · Aktualny plan':''}</option>`).join('')}</select></label>
  <section class="card weekly-summary" data-cycle-summary aria-labelledby="cycle-summary-title">
   ${cycleSummary(cycles.find(c=>c.id===cycleId))}
  </section>
  <section class="card weekly-chart" aria-labelledby="cycle-chart-title">
   <h2 id="cycle-chart-title">Wykres cykli</h2><div data-cycle-chart>${cycleChart(cycles)}</div>
  </section>
  ${cycleIncompleteCard(cycleReport.activeIncomplete)}
  <details class="card weekly-history">
   <summary>Szczegółowa tabela cykli</summary>
   <div data-cycle-history>${cycleHistory(cycles)}</div>
  </details>
  <details class="weekly-method"><summary>Jak liczymy cykle</summary>
   <p class="hint">Pełny cykl obejmuje wszystkie jednostki rotacji planu (${esc(cycleReport.unitOrder.join(' → '))}), niezależnie od dat, tygodni, miesięcy i lat.</p>
   <p class="hint">Pierwszy pełny cykl jest bazowy (bez procentowego progresu). Kolejne pełne cykle porównujemy wyłącznie z poprzednim pełnym cyklem. Nieukończone cykle i fragmenty ze środka cyklu prezentujemy osobno na pomarańczowo, bez udziału w porównaniach.</p>
   <p class="hint">Przy różnicach w strukturze lub brakach danych oznaczamy zmianę zapisanej objętości wprost. Procent wymaga niezerowej podstawy.</p>
   <p class="hint">Tonaż to zapisane obciążenie zewnętrzne × powtórzenia, bez masy ciała i masy sanek. ≥ oznacza znaną część wyniku. Kreska oznacza brak podstawy do obliczenia wskaźnika lub zmiany.</p>
  </details>
  ${cycleReport.invalidDates?'<p class="hint" role="status">Pominięto sesje z nieprawidłową datą.</p>':''}
 </div>`;
}

function weeklyScreen(){
 const catalog=planCatalog(),all=overview.plans(data,catalog),plan=all.find(p=>p.id===weeklyPlanId)??all.find(p=>p.current);
 weeklyPlanId=plan.id;
 if(statsView==='cycles'){
  return `<button class="btn" data-view="data">‹ Dane</button>${cycleScreenContent(all,plan,catalog)}`;
 }
 weeklyReport=overview.weeklyStats(data,plan.id,{catalog});
 weeklyReport.rows.forEach((week,index)=>{week.number=weeklyReport.totals.workouts?index+1:null;});
 const weeks=visibleWeeks(),current=weeklyReport.rows.at(-1),last=weeklyReport.rows.at(-2);
 return `<button class="btn" data-view="data">‹ Dane</button>
 <div class="weekly-page">
  <h1>Statystyki tygodniowe</h1>
  ${statsModeSwitch()}
  <label class="weekly-plan">Plan<select id="weeklyPlan">${all.map(p=>`<option value="${esc(p.id)}" ${p.id===plan.id?'selected':''}>${esc(p.label)}${p.current?' · Aktualny plan':''}</option>`).join('')}</select></label>
  <section class="card weekly-summary" data-weekly-summary aria-labelledby="weekly-summary-title">
   ${weeklySummary(weeks.find(w=>w.id===weeklyWeek))}
  </section>
  <section class="card weekly-chart" aria-labelledby="weekly-chart-title">
   <h2 id="weekly-chart-title">Wykres tygodniowy</h2><div data-weekly-chart>${weeklyChart(weeks)}</div>
  </section>
  ${weeklyCurrent(current,last)}
  <details class="card weekly-history">
   <summary>Szczegółowa tabela tygodniowa</summary>
   <div data-weekly-history>${weeklyHistory(weeks)}</div>
  </details>
  <details class="weekly-method"><summary>Jak liczymy tonaż</summary>
   <p class="hint">Tygodnie ISO od poniedziałku do niedzieli według dat treningów w Europe/Warsaw. Zmiany dotyczą sąsiednich tygodni z pełnymi wynikami i niezerową podstawą. Porównanie trwającego tygodnia jest tymczasowe.</p>
   <p class="hint">Tonaż to zapisane obciążenie zewnętrzne × powtórzenia, bez masy ciała i masy sanek. Dwie strony mnożą ciężar tylko przy jawnym zapisie obu stron i ciężarze jednego przyrządu. Starsze serie sumujemy według zapisanych kg, bez przeliczania stron. Osobne zapisy L/P i back-offy liczą się oddzielnie. Segmenty dropsetu zwiększają tonaż i powtórzenia jednej serii. Większy tonaż może wynikać z większej liczby treningów lub serii. Sam tonaż nie wystarcza do potwierdzenia wzrostu siły.</p>
   <p class="hint">≥ oznacza znaną część wyniku. Kreska oznacza brak podstawy do obliczenia wskaźnika lub zmiany.</p>
  </details>
  ${weeklyReport.invalidDates?'<p class="hint" role="status">Pominięto sesje z nieprawidłową datą.</p>':''}
 </div>`;
}
let historicalId=null;
let rescuePoints=null,rescueOperation=null,rescuePreview=null,rescueError='',rescueKey='',rescueRevision=null,rescueLegacyRaw=null;
function backupControls({preview=true}={}){
 if(database.archivesDeferred)return '<div class="card stack"><button class="btn" data-load-backups>Pokaż zachowane kopie danych</button></div>';
 const backups=database.backups();
 const panel=preview?`<button class="btn" data-rescue-preview ${rescueOperation?'disabled':''}>Podgląd kopii</button>${rescueOperation?'<p role="status">Weryfikowanie kopii…</p><button class="btn" data-rescue-cancel>Anuluj</button>':''}${rescueError?`<p role="alert">${esc(rescueError)}</p>`:''}${rescuePreview&&rescueRevision===database.revision&&rescueLegacyRaw===database.raw&&!database.error?`<p role="status" data-rescue-result tabindex="-1">Podgląd bez przywracania: plany ${rescuePreview.plans.length} · treningi ${rescuePreview.sessions} · wyniki ${rescuePreview.results} · snapshoty ${rescuePreview.snapshots}</p>`:''}`:'';
 return backups.length?`<div class="card stack"><label>Zachowane kopie danych<select id="backupKey">${backups.map((key,i)=>`<option value="${esc(key)}" ${preview&&key===rescueKey?'selected':''}>${i+1}. ${esc(database.backupLabel(key))}</option>`).join('')}</select></label>${panel}<button class="btn" data-backup-export>↓ Pobierz punkt lub materiał ratunkowy</button><p class="hint">Punkt cofnięcia w pliku PPC1 możesz otworzyć przez „Przywróć kopię → Z pliku”. Starsze pliki z danymi ratunkowymi zachowaj do diagnostyki.</p></div>`:'';
}
function driveStatusText(){return drive?.status.detail||'Zapis lokalny działa.'+(driveInitError?' Drive niedostępny: '+driveInitError:'');}
const {drivePresentation}=await import('./model/drive-status.mjs');
function driveSummaryText(){return drive?drivePresentation(drive.status).summary:'Kopie lokalne działają. Google Drive jest niedostępny.';}
let driveReminder=null;
function paintDrive(){void driveReminder?.refresh();document.querySelectorAll('[data-drive-operation-detail]').forEach(el=>el.hidden=!(drive&&drivePresentation(drive.status).detail));document.querySelectorAll('[data-drive-detail],[data-drive-global],[data-drive-operation-detail]').forEach(el=>el.textContent=driveStatusText());document.querySelectorAll('[data-auto-ppc1]').forEach(el=>el.checked=drive.automatic);document.querySelectorAll('[data-drive-status]').forEach(el=>el.textContent=driveSummaryText());document.querySelectorAll('[data-drive-action="connect"]').forEach(el=>el.hidden=!!drive?.config.connected);document.querySelectorAll('[data-ppc1-list]').forEach(el=>el.disabled=!drive||restoreBusy||!!drive.status.busy);}
function draftCollectorPanel(){return `<div class="card stack"><button class="btn" data-collect-drafts ${draftCollecting?'disabled':''}>Sprawdź szkice do kopii (testowo)</button>${draftCollecting?'<p role="status" data-draft-collecting>Odczytywanie szkiców…</p><button class="btn" data-collect-cancel>Anuluj</button>':''}${draftCollectError?`<p role="alert" data-draft-collect-error>${esc(draftCollectError)}</p>`:''}${draftReport?`<p class="hint" data-draft-collect-report>Zaobserwowane źródła: ${draftReport.diagnostics.sources} · Konflikty: ${draftReport.diagnostics.conflicts} · Kwarantanna: ${draftReport.diagnostics.quarantined}<br>Odpowiadające inne karty: ${draftReport.coverage.respondingTabs}. Stan pozostałych kart jest nieznany. Nie potwierdzono kompletności urządzenia ani atomowości wielu pamięci. Nie zapisano ani nie pobrano kopii.</p>`:''}</div>`;}
on('click',e=>{
 if(e.target.closest('[data-collect-cancel]')){draftCollectController?.abort();return;}
 if(!e.target.closest('[data-collect-drafts]')||draftCollecting)return;
 const controller=new AbortController();draftCollectController=controller;draftCollecting=true;draftCollectError='';draftReport=null;render();
 void draftCollector.collectDrafts({database,getMemory:()=>savedDrafts.readEvidence(),peers:draftObserver,signal:controller.signal}).then(result=>{draftReport={diagnostics:result.diagnostics,coverage:result.coverage};}).catch(error=>{draftCollectError=error.name==='AbortError'?'Anulowano.':'Nie odczytano stabilnego zestawu szkiców ('+(error.code||'source-error')+'). Niczego nie usunięto.';}).finally(()=>{draftCollecting=false;draftCollectController=null;render();});
});
let restoreCandidate=null,restoreError='',restoreBusy=false,restoreSequence=0,restoreSuccess='';
let restoredNotice=null;try{restoredNotice=sessionStorage.getItem('pushpull-canonical-restored');if(restoredNotice)sessionStorage.removeItem('pushpull-canonical-restored')}catch{}if(restoredNotice){tab='settings';backupFlow='restore';try{const n=JSON.parse(restoredNotice);restoreSuccess='Przywrócono kopię i potwierdzono pełny odczyt. Treningi: '+n.sessions+' · Wyniki: '+n.results+' · Szkice: '+n.drafts+' · Bufory: '+n.buffers+' · Czas: '+n.ms+' ms. Poprzedni stan: Dane → Narzędzia serwisowe → Punkty cofnięcia.'+(drive?.automatic?' Połącz Google na tym urządzeniu, aby wznowić automatyczne kopie.':'');}catch{}}
const backupAPI=await import('./model/legacy-model.mjs');
function restoreResult(){return restoreSuccess?`<p class="hint" role="status" data-restore-success>${esc(restoreSuccess)}</p>`:'';}
const restoreSectionLabels={
 sessions:'Treningi',results:'Wyniki',snapshots:'Snapshoty treningów',sessionVersions:'Wersje przypisane do treningów',
 plans:'Plany',planVersions:'Wersje planów',currentExercises:'Parametry ćwiczeń',planModel:'Model planów',
 notes:'Notatki użytkownika',technique:'Zmiany techniki',journal:'Ustawienia i aktywacje dziennika',
 other:'Pozostałe dane',drafts:'Szkice',buffers:'Bufory edycji',preferences:'Preferencje',drive:'Konfiguracja Drive'
};
function restoreReviewPanel(p){
 const sections=p.review?.sections??(p.comparison?{sessions:p.comparison.sessions,results:p.comparison.results}:null);
 if(!sections)return '';
 const rows=Object.entries(sections).filter(([,r])=>r.localOnly||r.changed||r.copyOnly);
 return `<section class="stack" data-restore-comparison><strong>Porównanie zawartości</strong>
 ${rows.length?`<ul class="hint">${rows.map(([key,r])=>`<li><b>${restoreSectionLabels[key]}</b> · tylko lokalnie ${r.localOnly} · tylko w kopii ${r.copyOnly} · zmienione ${r.changed}</li>`).join('')}</ul>`:
 `<p class="hint">${(p.review?.sameContent??p.comparison?.identical)?'Zawartość danych jest identyczna.':'Brak różnic w porównanych rekordach.'}</p>`}
 ${p.risky?`<p class="hint warning" data-restore-warning>Wybrana kopia pomija lub zmienia lokalne dane. Przywrócenie jest zablokowane do czasu świadomej zgody na zastąpienie.</p>
 <label><input type="checkbox" data-restore-allow-loss ${p.lossAccepted?'checked':''} ${restoreBusy?'disabled':''}> Zgadzam się zastąpić dane mimo pokazanych różnic</label>`:''}</section>`;
}
function restorePanel(){
 const p=restoreCandidate;
 const describe=(s,label)=>`<div><strong>${label}</strong>${s?`<p class="hint">Data kopii: ${s.createdAt?esc(new Date(s.createdAt).toLocaleString('pl-PL',{timeZone:'Europe/Warsaw'})):'nieustalona'}<br>Aktywny plan: ${esc(s.activePlan)}<br>Zapisane wersje (${s.plans.length}; kompletne: ${s.completePlans}): ${s.plans.map(x=>esc(x.label)+(x.complete?'':' (niekompletna)')).join(', ')||'brak pełnych wersji; szkielet źródłowy'}<br>Treningi: ${s.sessions} (zakończone: ${s.completed}, rozpoczęte: ${s.ongoing})<br>Wyniki: ${s.results} · Snapshoty: ${s.snapshots} · Aktywacje: ${s.activations}<br>Ostatnia data treningu: ${esc(s.latestSession||'brak')}</p>`:'<p class="hint warning">Baza nie została odczytana poprawnie. Jej dostępne dane zostaną zabezpieczone przed przywróceniem.</p>'}</div>`;
 const compact=(s,label)=>`<div><strong>${label}</strong><p class="hint">${s?`Plany: ${s.plans.length}<br>Treningi: ${s.sessions}<br>Wyniki: ${s.results}`:'Baza wymaga odzyskania'}</p></div>`;
 return `${restoreBusy?`<section class="stack" data-restore-flow tabindex="-1"><p class="hint" role="status" data-restore-busy>Trwa weryfikowanie lub przywracanie kopii… Poczekaj na potwierdzenie zakończenia.</p>${restoreCommitting?'':'<button class="btn" data-restore-cancel>Anuluj podgląd</button>'}</section>`:''}${restoreError?`<p class="hint warning" role="alert" data-restore-error>${esc(restoreError)}</p>`:''}${p?`<section class="stack" data-restore-preview data-restore-flow tabindex="-1"><h3>2. Podgląd przed przywróceniem</h3>${p.canonical?`<p class="hint" data-canonical-preview>Kopia zapasowa: historia, plany i ustawienia. Szkice: ${p.canonicalCounts.drafts} · Bufory: ${p.canonicalCounts.buffers}. Przed zastąpieniem utworzymy i zweryfikujemy punkt cofnięcia. Ustawienia: ${p.currentCounts?.preferences??0} → ${p.canonicalCounts.preferences}. Szkice lokalne: ${p.currentCounts?.drafts??0}; bufory lokalne: ${p.currentCounts?.buffers??0}.</p>`:p.format==='PPC1'?`<p class="hint" data-ppc1-preview>PPC1: zweryfikowano kontener i model. Archiwa: ${p.source.archives.length}. Archiwa raw pozostają nieinterpretowane. Zewnętrzne szkice i ustawienia nie są importowane; lokalne szkice pozostają na urządzeniu.</p>`:''}<div class="grid2">${compact(p.current,'Na tym urządzeniu')}${compact(p.summary,'W wybranej kopii')}</div>${p.canonical?'<p class="hint warning">Przywrócenie obejmie także szkice i ustawienia. Obecny stan pozostanie w oddzielnym punkcie ratunkowym. Przywrócenie zastępuje historię i odłącza stare kolejki Drive. Punkt zabezpiecza utrwalone dane i bufory. Przed przywróceniem zakończ edycję w pozostałych kartach, ponieważ aplikacja może sprawdzić tylko karty, które odpowiadają.</p>':'<p class="hint warning">Przywrócenie ZASTĄPI lokalną bazę — nie scala historii. Zachowamy kopię obecnej bazy.</p><p class="hint">Szkice pozostaną lokalnie; nie są zawarte w kopii i mogą wymagać osobnego odzyskania.</p>'}${restoreReviewPanel(p)}<strong>3. Potwierdź przywrócenie</strong><div class="grid2"><button class="btn primary" data-restore-confirm ${restoreBusy||p.risky&&!p.lossAccepted?'disabled':''}>Przywróć wybraną kopię</button><button class="btn" data-restore-cancel ${restoreBusy?'disabled':''}>Anuluj</button></div><details><summary class="btn">Szczegóły kopii i porównania</summary><div class="grid2">${describe(p.current,'Na tym urządzeniu')}${describe(p.summary,'W wybranej kopii')}</div><p class="hint">Data kopii nie gwarantuje, że zawiera nowsze lub pełniejsze dane.</p></details></section>`:''}`;
}
function focusRestore(){if(tab!=='settings'&&!recoveryError)return;const flow=document.querySelector('[data-restore-preview]')||document.querySelector('[data-restore-flow]');if(flow){flow.focus({preventScroll:true});flow.scrollIntoView({block:'start'});}}
const drivePointDate=new Intl.DateTimeFormat('pl-PL',{dateStyle:'long',timeStyle:'short',timeZone:'Europe/Warsaw'});
function drivePointsPanel(){
 if(!drivePoints)return '';
 if(!drivePoints.length)return '<p role="status" data-ppc1-points>Brak kopii zapasowych na Google Drive.</p>';
 return `<section class="stack" data-ppc1-points data-restore-flow tabindex="-1">
  <h3>Wybierz kopię</h3><p class="hint">Godziny w czasie polskim. Najnowszy zapis na Drive może zawierać mniej danych niż starsza kopia. Liczbę treningów i wyników sprawdzisz w podglądzie.</p>
  ${drivePoints.map((point,i)=>`<button class="btn" data-ppc1-point="${esc(point.id)}">${i===0&&Number.isFinite(Date.parse(point.createdTime))?'Najnowszy zapis · ':''}${Number.isFinite(Date.parse(point.createdTime))?esc(drivePointDate.format(new Date(point.createdTime))):'Data nieznana'}</button>`).join('')}
  <button class="btn" data-restore-cancel>Zamknij listę</button></section>`;
}

async function inspectForRestore(raw,current,signal,starter){
 signal?.throwIfAborted();
 if(typeof Worker==='undefined'){if(raw instanceof Blob)throw Error('Podgląd PPC1 wymaga obsługi workerów. Nie zmieniono danych.');return backupAPI.inspectFullBackup(raw,current);}
 return new Promise((resolve,reject)=>{
  const worker=new Worker(new URL(raw instanceof Blob?'./model/compact-backup-restore.mjs':'./model/legacy-model.mjs',location.href),{type:'module'});
  const cleanup=()=>{worker.terminate();signal?.removeEventListener('abort',abort);};
  const abort=()=>{cleanup();reject(new DOMException('Anulowano podgląd.','AbortError'));};
  signal?.addEventListener('abort',abort,{once:true});
  worker.onmessage=({data})=>{cleanup();data.error?reject(Error(data.error)):resolve(data.preview);};
  worker.onerror=()=>{cleanup();reject(Error('Nie udało się zweryfikować kopii. Nie zmieniono danych; spróbuj ponownie.'));};
  try{worker.postMessage({raw,current,starter});}catch(error){cleanup();reject(error);}
 });
}
function cancelRestore(){
 if(restoreCommitting)return;
 if(restoreBusy||restoreCandidate||drivePoints)restoreCancelled=true;
 restoreSequence++;restoreController?.abort();restoreController=null;restoreCandidate=null;drivePoints=null;restoreError='';restoreBusy=false;
}
function beginRestore(){
 cancelRestore();backupFlow='restore';restoreCancelled=false;restoreSuccess='';restoreBusy=true;
 const controller=new AbortController();restoreController=controller;
 return {sequence:restoreSequence,revision:database.revision,legacyRaw:database.raw,signal:controller.signal};
}
async function prepareRestore(file,op){
 const {sequence,revision,legacyRaw,signal}=op;
 if(sequence!==restoreSequence)return;
 const preview=await inspectForRestore(file,null,signal);
 if(sequence!==restoreSequence)return;
 let candidate;
 if(preview.canonical){
  if(database.error)throw Error('Przywracanie PPC1 wymaga zweryfikowanej bazy IndexedDB v2. '+database.error.message);
  const {exportCanonicalLocal}=await import('./model/canonical-export.mjs');
  const expected=(await exportCanonicalLocal({getRevision:canonicalCaptureRevision,signal})).file;
  const starterData=fresh(),starter={data:starterData,catalog:PushPullDB.catalogFor(starterData,null,true)};
  const detailed=await inspectForRestore(file,expected,signal,starter);
  candidate={raw:file,expected,starter,...detailed,current:detailed.currentSummary,risky:detailed.review?.risky??true};
 }else{
  // Existing compact and portable rescue files use the established importer.
  if(!recoveryError&&database.archivesDeferred){await database.ensureFull();data=database.value;}
  if(sequence!==restoreSequence)return;
  const current=database.value;
  const detailed=await inspectForRestore(file,current,signal);
  if(sequence===restoreSequence&&database.auditExport)await database.auditExport();
  const comparison=detailed.comparison;
  candidate={raw:file,...detailed,current:backupAPI.backupSummary(current),risky:!!comparison&&[comparison.sessions,comparison.results].some(row=>row.localOnly||row.changed)};
 }
 if(sequence!==restoreSequence)return;
 if(database.revision!==revision||database.raw!==legacyRaw)throw Error('Dane zmieniły się podczas odczytu kopii. Otwórz podgląd ponownie.');
 restoreCandidate={...candidate,revision,legacyRaw};
 restoreBusy=false;render();focusRestore();
}
function legacyJournalControls(){return !data.trainingJournal?'<details data-journal-advanced><summary class="btn">Opcje zaawansowane</summary><div class="stack"><p class="hint">Tylko starsza baza bez wersjonowania. Przed zmianą zachowamy lokalny punkt ratunkowy. Nie aktywuje V2 i nie przenosi historii.</p><button class="btn" data-enable-journal>Włącz zapis z wersją planu</button></div></details>':'';}
let backupSizeOperation=null,backupSizeReport=null,backupSizePartial=null,backupSizeRevision=null,backupSizeError='';
function backupSizePanel(){
 const current=backupSizeRevision===database.revision&&!database.error,valid=backupSizeReport&&current,partialValid=backupSizePartial&&current;
 const stale=(backupSizeReport||backupSizePartial)&&!current;
 const bytes=n=>n.toLocaleString('pl-PL')+' B ('+(n/1048576).toFixed(2)+' MiB)';
 const rows=(values,labels)=>Object.entries(labels).map(([key,label])=>`<p class="hint">${label}: <strong>${bytes(values[key])}</strong></p>`).join('');
 return `<section class="stack" data-backup-size><button class="btn" data-backup-size-check ${backupSizeOperation?'disabled':''}>Sprawdź rozmiar kopii</button>${backupSizeOperation?'<p role="status">Odczytywanie i liczenie rozmiaru… Możesz korzystać z nawigacji.</p><button class="btn" data-backup-size-cancel>Anuluj pomiar</button>':''}${backupSizeError||stale?`<p role="status">${esc(stale?'Dane zmieniły się. Wykonaj pomiar ponownie.':backupSizeError)}</p>`:''}${partialValid?`<div data-backup-size-incomplete role="status"><strong>Raport diagnostyczny NIEPEŁNY</strong><p class="hint">Pełny pomiar nie został wykonany. Poniższe liczniki pochodzą z metadanych bazy; nie przeliczono całej zawartości. Nie jest to rozmiar kopii ani potwierdzenie integralności.</p><p class="hint">Zadeklarowane sesje: ${backupSizePartial.metadata.sessions} · Wyniki: ${backupSizePartial.metadata.results} · Snapshoty: ${backupSizePartial.metadata.snapshots} · Archiwa: ${backupSizePartial.metadata.archives} · Rekordy protokołu: ${backupSizePartial.metadata.protocolRecords}</p><p class="hint">Budżet obiektów i checkpointów wg metadanych: ${bytes(backupSizePartial.metadata.allocatedBytes)}. Największy obiekt wg metadanych: ${bytes(backupSizePartial.metadata.largestObjectBytes)}. Tych wartości nie sumujemy jako kopii.</p><p class="hint">Odczytane klucze: co najmniej ${backupSizePartial.progress.enumeratedRecordsAtLeast}. W pełni policzone obiekty: ${backupSizePartial.progress.scannedObjects}. Czas: ${backupSizePartial.timingsMs.elapsed} ms.</p><button class="btn" data-backup-size-partial-download>Pobierz NIEPEŁNY raport diagnostyczny</button></div>`:''}${valid?`<div data-backup-size-report role="status"><p>Sesje: ${backupSizeReport.counts.sessions} · Wyniki: ${backupSizeReport.counts.results} · Snapshoty: ${backupSizeReport.counts.snapshots} · Wersje planów modelu: ${backupSizeReport.counts.plans} · Archiwa: ${backupSizeReport.counts.archives}</p><p class="hint">Plany katalogu: ${backupSizeReport.counts.catalogPlans} · Wersje katalogu: ${backupSizeReport.counts.catalogVersions}. Liczniki tych reprezentacji nie są sumowane.</p><strong>Rozłączne części źródła kopii (JSON v2)</strong>${rows(backupSizeReport.sourceBytes,{history:'Historia',snapshots:'Snapshoty',archives:'Archiwa',model:'Model, plany i stan dziennika',catalog:'Katalog',other:'Pozostałe pola',structure:'Klucze i struktura JSON',total:'Razem źródło'})}<strong>Ponowne reprezentacje — nie dodawaj do sumy źródła</strong>${rows(backupSizeReport.representationBytes,{uniqueReferencedObjects:'Unikalne obiekty źródła',repeatedReferencedObjects:'Powtórne użycia tych samych obiektów',referenceEnvelope:'Klucze i kontenery źródła ponad obiektami',sourceAsJsonString:'Źródło zapisane jako tekst JSON',sourceEscapingOverhead:'Narzut pierwszego kodowania tekstu',sourceAsJsonStringAgain:'Ten tekst zakodowany ponownie',sourceReescapingOverhead:'Dodatkowy narzut drugiego kodowania',sourcePretty:'Źródło z wcięciem 2',sourceFormattingOverhead:'Sam narzut formatowania'})}<strong>Osobny inwentarz rekordów protokołu IndexedDB v2</strong>${rows(backupSizeReport.storedBytes,{activeObjects:'Obiekty używane przez źródło',retainedObjects:'Zachowane wcześniejsze obiekty i kotwica',checkpoints:'Checkpointy / materiał ratunkowy',protocolRows:'Indeksy, referencje i stan protokołu',total:'Razem JSON rekordów protokołu'})}<p class="hint">Czas: ${backupSizeReport.timingsMs.total} ms. To pomiar bajtów źródła i rekordów protokołu, nie rozmiar pliku v3 ani żądania Drive, audyt integralności lub rozmiar pliku bazy na dysku. Nie odczytano localStorage ani osobnych ustawień/szkiców meta i starszych tabel. Nie rozwijano zagnieżdżonych archiwów. Materiał ratunkowy jest liczony w osobnym inwentarzu; nie dodawaj go do źródła kopii.</p><button class="btn" data-backup-size-report-download>Pobierz anonimowy raport rozmiaru</button></div>`:''}</section>`;
}
function paintBackupSize(){const el=document.querySelector('[data-backup-size]');if(el)el.outerHTML=backupSizePanel();}
on('click',e=>{
 if(e.target.closest('[data-backup-size-cancel]')){backupSizeOperation?.controller.abort();backupSizeOperation=null;backupSizeReport=null;backupSizePartial=null;backupSizeError='Anulowano pomiar. Raport nie został opublikowany.';paintBackupSize();return;}
 if(e.target.closest('[data-backup-size-report-download],[data-backup-size-partial-download]')){
  const partial=!!e.target.closest('[data-backup-size-partial-download]'),report=partial?backupSizePartial:backupSizeReport;
  if(!report||backupSizeRevision!==database.revision||database.error){backupSizeReport=null;backupSizePartial=null;backupSizeError='Dane zmieniły się. Wykonaj pomiar ponownie.';paintBackupSize();return;}
  downloadRaw(JSON.stringify(report,null,2),partial?'pushpull-rozmiar-raport-niepelny.json':'pushpull-rozmiar-raport.json');return;
 }
 if(!e.target.closest('[data-backup-size-check]')||backupSizeOperation)return;
 const operation={controller:new AbortController(),revision:database.revision};backupSizeOperation=operation;backupSizeReport=null;backupSizePartial=null;backupSizeError='';paintBackupSize();
 void(async()=>{let diagnostics;try{
  if(database.error)throw Error();
  diagnostics=await import('./model/backup-size.mjs');
  const report=await diagnostics.measureBackupSize({signal:operation.controller.signal,revision:operation.revision});
  if(backupSizeOperation!==operation)return;
  if(database.error||database.revision!==operation.revision){backupSizeError='Dane zmieniły się podczas pomiaru. Wykonaj go ponownie.';return;}
  backupSizeReport=report;backupSizeRevision=operation.revision;
 }catch(error){if(backupSizeOperation===operation){
  if(database.error||database.revision!==operation.revision||error.code==='changed')backupSizeError='Dane zmieniły się podczas pomiaru. Wykonaj go ponownie.';
  else if(error.code==='limit'&&diagnostics&&error.refusal){
   backupSizeError=diagnostics.refusalMessage(error.refusal);
   if(error.partial){backupSizePartial=error.partial;backupSizeRevision=operation.revision;}
   else backupSizeError+=' Brak potwierdzonych liczników do raportu niepełnego.';
  }else backupSizeError='Nie można wykonać pełnego pomiaru. Nie utworzono raportu ani nie zmieniono danych.';
 }}
 finally{if(backupSizeOperation===operation){backupSizeOperation=null;paintBackupSize();}}
 })();
});
function canonicalCaptureRevision(){if(savedDrafts.error||savedDrafts.readError)throw Error('Nie utrwalono wszystkich szkiców. Zachowaj je przed eksportem.');for(const [key,note] of noteMemory){if(!note.token)continue;const receipt=noteReceipts.get(key);if(receipt?.token!==note.token||localStorage.getItem(key)!==receipt.raw)throw Error('Notatka nie ma potwierdzonego bufora lokalnego.');}return database.error?null:database.revision;}
function startCanonicalExport(){
 if(canonicalExport||recoveryError||restoreCommitting)return;
 const controller=new AbortController();canonicalExport=controller;backupSaveStatus='Odczyt danych kopii…';render();
 void(async()=>{try{
  const {exportCanonicalLocal}=await import('./model/canonical-export.mjs');
  const exportRevision=canonicalCaptureRevision;
  const result=await exportCanonicalLocal({getRevision:exportRevision,signal:controller.signal,onProgress:phase=>{if(canonicalExport!==controller)return;backupSaveStatus=({read:'Odczyt danych kopii…',validate:'Walidacja kopii…',encode:'Kodowanie kopii…',verify:'Weryfikacja odczytu kopii…'})[phase]||'Przygotowywanie kopii…';const status=document.querySelector('[data-backup-save-status]');if(status)status.textContent=backupSaveStatus;}});
  if(canonicalExport!==controller||controller.signal.aborted)return;
  const a=document.createElement('a'),url=URL.createObjectURL(result.file);a.href=url;a.download='pushpull-canonical-'+today()+'.ppc1';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  canonicalExportMetrics=result.metrics;backupSaveStatus='Zlecono pobranie kopii: '+result.metrics.bytes+' B; '+Math.round(result.metrics.totalMs??result.metrics.ms)+' ms łącznie. Dostępne przywracanie z punktem cofnięcia.';
 }catch(error){if(canonicalExport===controller)backupSaveStatus=error.name==='AbortError'?'Anulowano eksport kopii.':'Nie zlecono pobrania kopii. '+error.message;}
 finally{if(canonicalExport===controller){canonicalExport=null;if(tab==='settings')render();}}
 })();
}
function drivePanel(){
 const connection=drive?`<button class="btn" data-drive-action="connect" ${drive.config.connected?'hidden':''}>Połącz Google</button>`:'';
 const status=`<p class="hint" role="status" data-drive-status>${esc(driveSummaryText())}</p><p class="hint" data-drive-detail data-drive-operation-detail>${esc(driveStatusText())}</p>${connection}`;
 return `<div class="card stack"><strong>Kopia zapasowa</strong><p class="hint">Trening i szkice zapisują się lokalnie, także offline. Kopia zawiera zatwierdzone dane; niezapisane formularze pozostają na urządzeniu.</p><div class="stack" data-primary-backups>
 <details data-data-section="save" ${backupFlow==='save'?'open':''}><summary class="btn" data-backup-flow="save" aria-disabled="${restoreCommitting}" aria-expanded="${backupFlow==='save'}" aria-controls="backup-save">Zapisz kopię</summary>
 <section class="stack" id="backup-save" data-backup-body="save" ${backupFlow==='save'?'':'hidden'}>
 <button class="btn" data-canonical-export ${canonicalExport?'disabled':''}>Pobierz kopię na urządzenie</button><p class="hint">Kopia zapasowa obejmuje trwałe szkice i bufory. Przywracanie zabezpiecza obecne dane punktem cofnięcia.</p>${canonicalExport?'<p role="status">Kodowanie kopii… Możesz zmienić zakładkę.</p><button class="btn" data-canonical-cancel>Anuluj eksport kopii</button>':''}
 ${drive?'<button class="btn" data-ppc1-send>Zapisz kopię na Google Drive</button>':''}${backupSaveStatus?`<p role="status" data-backup-save-status>${esc(backupSaveStatus)}</p>`:''}</section>
 </details><details data-data-section="restore" ${backupFlow==='restore'?'open':''}><summary class="btn" data-backup-flow="restore" aria-expanded="${backupFlow==='restore'}" aria-controls="backup-restore" aria-disabled="${restoreCommitting}">Przywróć kopię</summary>
 <section class="stack" id="backup-restore" data-backup-body="restore" ${backupFlow==='restore'?'':'hidden'}>
 <label class="btn backup-import">Z pliku<input type="file" id="importFile" accept="application/octet-stream,.ppc1,.ppc1.txt" ${restoreCommitting?'disabled':''}></label>
 <button class="btn" data-ppc1-list ${!drive||restoreBusy?'disabled':''}>Przywróć z Google Drive</button>
 ${drivePointsPanel()}${restorePanel()}${restoreCancelled?'<p class="hint" role="status" data-restore-cancelled>Anulowano podgląd. Nie przywrócono danych.</p>':''}${restoreResult()}</section></details></div>
 <details data-data-section="google" ${googleOpen?'open':''}><summary class="btn">Google Drive</summary><div class="stack spaced">${drive?`<label><input type="checkbox" data-auto-ppc1 ${drive.automatic?'checked':''}> Automatyczna kopia zapasowa po treningu</label>`:''}${status}</div></details>
 <details data-data-section="service" data-backup-advanced ${backupAdvancedOpen?'open':''}><summary class="btn">Narzędzia serwisowe</summary><div class="stack spaced">
 ${drive?`<details data-data-section="google-advanced" ${googleAdvancedOpen?'open':''}><summary class="btn">Opcje zaawansowane Google</summary><form id="driveConfig" class="stack"><label>Identyfikator klienta Google OAuth<input name="clientId" value="${esc(drive.config.clientId)}" placeholder="…apps.googleusercontent.com" required></label><button class="btn">Zapisz konfigurację</button></form><p class="hint">${esc(drive.config.label)}</p>${drive.config.selected?'<button class="btn" data-drive-action="disconnect">Odłącz Google</button>':''}</details>`:''}
 <details data-data-section="undo" ${undoOpen?'open':''}><summary class="btn">Punkty cofnięcia</summary><div class="stack spaced"><button class="btn" data-rescue-points>Pokaż punkty cofnięcia</button><div class="stack" data-rescue-points-list>${rescuePointsPanel()}</div><section><h3>Zachowane kopie ratunkowe</h3>${backupControls()}</section></div></details>
 <section><h3>Diagnostyka kopii</h3>${backupSizePanel()}</section><details data-technical ${technicalOpen?'open':''}><summary class="btn">Narzędzia techniczne</summary>${draftCollectorPanel()}${legacyJournalControls()}</details></div></details></div>`;
}
function settings(){if(dataView==='plans')return planScreen();if(dataView==='weekly')return weeklyScreen();return `<div class="eyebrow">DANE</div><h1>Dane i kopia zapasowa</h1><div class="card stack"><button class="btn" data-view="plans">Plany treningowe</button><button class="btn" data-view="weekly">Statystyki</button></div>${drivePanel()}${pwaInfo()}`;}

function importedPlanPanel(){
 const saved=data.trainingJournal?.importedPlans??[];
 let preview='';
 if(planCandidate){try{const p=planCandidate,diff=planImport.previewPlan(data,p),list=(title,rows)=>`<p><b>${title} (${rows.length})</b><br>${rows.map(esc).join('<br>')||'Brak'}</p>`;
 preview=`<div data-plan-preview><h3>${esc(p.planVersion.label)}</h3><p class="hint">Zatwierdzenie w pliku: ${esc(p.approval.reference)} · ${esc(p.approval.approvedAt)}. Sprawdź kompletność przed zapisem.</p>${list('Dodane ćwiczenia',diff.added)}${list('Usunięte z przyszłego planu',diff.removed)}${list('Zmienione parametry / kontekst',diff.changed)}${diff.details.length?`<details><summary class="btn">Porównanie przed / po</summary><pre style="white-space:pre-wrap;overflow-wrap:anywhere">${esc(JSON.stringify(diff.details,null,2))}</pre></details>`:''}${list('Nieokreślone parametry',diff.unresolved)}<p class="hint">Historia pozostaje bez zmian. Tylko ten sam ID ćwiczenia, wariantu i konwencja ciężaru pozwalają porównywać wyniki. Zamiana i nowa maszyna nie dziedziczą ciężarów.</p>${p.continuity.map(c=>`<p class="hint">${esc(p.positions.find(x=>x.id===c.positionId).label)} · ${esc(c.relation)} · ${esc(c.reason)}</p>`).join('')}${p.planVersion.units.slice().sort((a,b)=>a.order-b.order).map(u=>`<details><summary class="btn">${esc(u.name)}</summary>${v2.views(diff.model,p.planVersion.id,u.id,data).map(ex=>`<p><b>${esc(ex.displayNumber)} · ${esc(ex.name)}</b><br>${esc(ex.sets)} serie · ${esc(ex.target)} | RIR ${esc(ex.rir)} · tempo ${esc(ex.tempo)}<br>${esc(ex.loadConvention.description||'Konwencja nieokreślona')}</p>${v2Instructions(ex)}`).join('')}</details>`).join('')}<details><summary class="btn">Pełne parametry, ID i źródła</summary><pre style="white-space:pre-wrap;overflow-wrap:anywhere">${esc(JSON.stringify(p,null,2))}</pre></details>${saved.some(x=>x.planVersion.id===p.planVersion.id)?'':'<button class="btn primary" data-plan-save>Zapisz plan bez aktywacji</button>'}<button class="btn" data-plan-cancel>Anuluj podgląd</button></div>`;
 }catch(error){planError=error.message;}}
 return `<div class="card stack"><strong>Importuj nowy plan</strong><p class="hint">Plik planu pushpull-plan v1 jest osobny od kopii historii. Wczytanie pokazuje podgląd. Zapis nie zmienia aktywnego planu ani rozpoczętej sesji.</p><label>Plan JSON<input id="planFile" type="file" accept="application/json,.json,application/octet-stream,.ppc1"></label>${planError?`<p role="alert" data-plan-error>${esc(planError)}</p>`:''}${preview}</div>`;
}
on('click',e=>{
 if(e.target.closest('[data-load-backups]'))render();
 const view=e.target.closest('[data-view]'),plan=e.target.closest('[data-select-plan]');
 if(view){switchPlans=false;switchPlanId=null;dataView=view.dataset.view;if(dataView==='weekly'){statsView='cycles';weeklyPlanId=null;weeklyWeek=null;weeklyMetric='progress';weeklyStart=null;cycleId=null;cycleMetric='progress';cycleStart=null;}render();}
 if(plan){selectedPlanId=plan.dataset.selectPlan;render();}
});
bindWeeklyControls($('#app'));
bindCycleControls($('#app'));
function refreshWeeklyDate(){
 const report=statsView==='cycles'?cycleReport:weeklyReport;
 if(tab==='settings'&&dataView==='weekly'&&report?.to!==overview.warsawDate()){
  const historyOpen=$('.weekly-history')?.open;
  render();
  if(historyOpen&&$('.weekly-history'))$('.weekly-history').open=true;
 }
}
document.addEventListener('visibilitychange',()=>{if(!document.hidden)refreshWeeklyDate();});
setInterval(refreshWeeklyDate,30000);
on('click',e=>{if(e.target.closest('[data-plan-switch]')){switchPlans=true;switchPlanId=null;render();}if(e.target.closest('[data-switch-cancel]')){switchPlans=false;switchPlanId=null;render();}if(e.target.closest('[data-switch-preview]')&&switchPlanId){selectedPlanId=switchPlanId;render();document.querySelector('[data-selected-plan]').scrollIntoView({block:'start'});}});
on('change',e=>{if(e.target.id==='switchPlanId'){switchPlanId=e.target.value||null;render();}if(e.target.id==='importedPlanId'){selectedPlanId=e.target.value;render();}if(e.target.id==='weeklyPlan'){weeklyPlanId=e.target.value;weeklyWeek=null;weeklyStart=null;cycleId=null;cycleStart=null;render();$('#weeklyPlan')?.focus({preventScroll:true});}if(e.target.matches('[data-exercise-plan]')){exercisePlanFilters.set(e.target.dataset.exercisePlan,e.target.value);render();}});
async function commitPlan(next){await database.commit(next,{backupBefore:true});data=database.value;journalAPI=journal;}
on('change',async e=>{if(e.target.id!=='planFile')return;planCandidate=null;planError='';const file=e.target.files[0];if(!file)return;try{const p=planImport.parsePlan(await file.text());planImport.previewPlan(data,p);planCandidate=p;}catch(error){planError=error.message;}render();});
on('click',async e=>{
 const deletion=e.target.closest('[data-plan-delete]');
 if(deletion){
  const id=deletion.dataset.planDelete,target=overview.plans(data,planCatalog()).find(p=>p.id===id);
  if(!target||target.current)throw Error('Nie można usunąć aktywnego planu.');
  if(!confirm('Usunąć plan „'+target.label+'”? Przed zmianą zostanie zachowana kopia ratunkowa.'))return;
  if(!await requireFullData())return;
  if(database.historyDeferred){await database.ensureHistory();data=database.value;}
  const verified=overview.plans(data,database.catalog).find(p=>p.id===id);
  if(!verified||verified.current||verified.sessions)throw Error('Plan jest aktywny lub powiązany z historią treningów.');
  const revision=database.revision,next=planImport.removeInactivePlan(data,id);
  await database.commit(next,{backupBefore:true,expectedRevision:revision});data=database.value;journalAPI=journal;
  selectedPlanId=null;switchPlanId=null;render();toast('Plan usunięty');return;
 }
 if(e.target.closest('[data-plan-cancel]')){planCandidate=null;planError='';render();}
 if(e.target.closest('[data-plan-save]')){
  const ownerId=data.trainingJournal?.model.ownerId||database.model?.model.ownerId||uid();
  const next=planImport.stagePlan(data,planCandidate,ownerId);
  if(!data.trainingJournal){const raw=JSON.stringify(database.export(),null,2);await database.prepareModel({backupText:raw,ownerId});}
  await commitPlan(next);selectedPlanId=planCandidate.planVersion.id;planCandidate=null;planError='';render();toast('Plan zapisany bez aktywacji');
 }
 if(e.target.closest('[data-plan-export]')){const p=data.trainingJournal.importedPlans.find(p=>p.planVersion.id===$('#importedPlanId').value);downloadRaw(JSON.stringify(p,null,2),'plan.json');}
 if(e.target.closest('[data-plan-activate],[data-switch-activate]')){
  const id=e.target.closest('[data-plan-activate],[data-switch-activate]').dataset.planId||selectedPlanId;
  if(id===data.trainingJournal?.activePlanVersionId){toast('Ten plan jest aktywny');return;}
  const target=overview.plans(data,planCatalog()).find(p=>p.id===id);if(!target?.canActivate)return;
  const first=target.version.units.slice().sort((a,b)=>a.order-b.order)[0];
  if(!confirm('Aktywować „'+target.label+'” dla przyszłych treningów? Rozpoczniesz nowy okres używania i wrócisz do pierwszej jednostki „'+first.name+'”. Poprzednie wyniki i statystyki tej wersji pozostają dostępne i będą kontynuowane. Zachowamy lokalny punkt ratunkowy. Rozpoczęta sesja zachowa swój plan, szkice i snapshot; historia i wyniki pozostaną bez zmian.'))return;
  if(database.archivesDeferred&&!await requireFullData())return;
  let next;
  if(id===v2.PLAN_ID&&target.status==='available'){
   if(!data.trainingJournal){const raw=JSON.stringify(database.export(),null,2),ownerId=database.model?.model.ownerId||uid();await database.prepareModel({backupText:raw,ownerId});next=structuredClone(data);next.trainingJournal=journal.initialize(ownerId);}
   else {next=structuredClone(data);}
   v2.activate(next,new Date().toISOString());
  }else {next=planImport.stageActivation(data,id,new Date().toISOString());}
  await commitPlan(next);switchPlans=false;switchPlanId=null;selectedPlanId=id;chosenType=null;render();toast('Plan aktywny dla przyszłych treningów');
 }
});
function recovery(){return `<main class="app"><h1>Dane wymagają odzyskania</h1>${draftRecoveryPanel()}<div class="card stack" role="alert"><p>Zapis został zablokowany. Aplikacja nie wyzerowała historii ani nie nadpisała oryginalnego zapisu localStorage. Pobierz je przed próbą odzyskania. Jeśli dane zmieniono w innej karcie lub pamięć jest niedostępna, odśwież stronę po zabezpieczeniu kopii.</p><p>${esc(recoveryError.message)}</p><button class="btn" data-recovery-current>↓ Pobierz historię z IndexedDB</button><button class="btn" data-recovery-export>↓ Pobierz oryginalne dane</button><label>Przywróć kopię z pliku<input type="file" id="importFile" accept="application/octet-stream,.ppc1,.ppc1.txt"></label></div>${restorePanel()}${backupControls({preview:false})}</main>`}
// details.toggle is queued; capture DOM state before replacing the drawer.
const resultWidths=new WeakMap();
function fitResultWidth(el,width){
 if(!el.isConnected||width===0||resultWidths.get(el)===width)return;
 resultWidths.set(el,width);el.classList.remove('result-stacked');
 el.classList.toggle('result-stacked',el.scrollWidth>el.clientWidth+1);
}
const resultWidthObserver=new ResizeObserver(entries=>{
 for(const {target,contentRect} of entries)fitResultWidth(target,contentRect.width);
});
// Font loading/zoom can change content without changing the outer card width.
document.fonts?.addEventListener('loadingdone',()=>{document.querySelectorAll('[data-adaptive-result]').forEach(el=>{resultWidths.delete(el);resultWidthObserver.unobserve(el);resultWidthObserver.observe(el);});});
const exerciseToggle=id=>`[data-expand="${CSS.escape(id)}"]`;
const headerViewportTop=header=>header.getBoundingClientRect().top-(window.visualViewport?.offsetTop??0);
function render(clickedHeader){
 const current=tab==='training'?session():null;
 const previous=document.querySelector('[data-active-workout]');
 const header=current&&previous?.dataset.activeWorkout===current.id
  ?clickedHeader??previous.querySelector('[data-expand][aria-expanded="true"]')
  :null;
 const top=header?.isConnected?headerViewportTop(header):null;
 const focused=header===document.activeElement;
 renderApp(current?.id);
 if(top===null)return;
 const replacement=document.querySelector(`[data-active-workout] ${exerciseToggle(header.dataset.expand)}`);
 if(!replacement)return;
 if(focused)replacement.focus({preventScroll:true});
 // Finish adaptive wraps before restoring the anchor. A later wrap in
 // a preceding card could otherwise move the header after compensation.
 document.querySelectorAll('[data-active-workout] [data-adaptive-result]').forEach(el=>fitResultWidth(el,el.getBoundingClientRect().width));
 const shift=headerViewportTop(replacement)-top;
 if(Math.abs(shift)>0.5)window.scrollBy({top:shift,behavior:'instant'});
}
function renderApp(activeWorkout){if(canonicalLocked)return;if(canonicalLocalBlocked()){canonicalLocked=true;canonicalGate.showCanonicalPending();return;}resultWidthObserver.disconnect();let app=$('#app');const drawer=app.querySelector('[data-backup-advanced]');if(drawer)backupAdvancedOpen=drawer.open;const google=app.querySelector('[data-data-section="google"]');if(google)googleOpen=google.open;const googleAdvanced=app.querySelector('[data-data-section="google-advanced"]');if(googleAdvanced)googleAdvancedOpen=googleAdvanced.open;const undo=app.querySelector('[data-data-section="undo"]');if(undo)undoOpen=undo.open;const technical=app.querySelector('[data-technical]');if(technical)technicalOpen=technical.open;if(recoveryError){app.innerHTML=recovery();paintPwa();return}app.innerHTML=`<main class="app" ${activeWorkout?`data-active-workout="${esc(activeWorkout)}"`:''}>${tab==='training'?main():tab==='calendar'?(historicalId?historical():calendar()):settings()}</main><p class="hint" role="status" data-drive-global ${tab==='settings'?'hidden':''}>${esc(driveStatusText())}</p><nav class="bottom"><div class="inner"><button class="btn ${tab==='training'?'active':''}" data-tab="training"><svg class="nav-icon" data-nav-icon="training" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 6 12 12M3 8l5-5m8 18 5-5M1 6l5-5m12 22 5-5M4 11l7-7m2 16 7-7"/></svg><span>Trening</span></button><button class="btn ${tab==='calendar'?'active':''}" data-tab="calendar"><svg class="nav-icon" data-nav-icon="calendar" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 11h18m-13 4h2m4 0h2m-8 3h2"/></svg><span>Kalendarz</span></button><button class="btn ${tab==='settings'?'active':''}" data-tab="settings"><svg class="nav-icon" data-nav-icon="settings" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M3 5v14c0 4 18 4 18 0V5M3 12c0 4 18 4 18 0"/></svg><span>Dane</span></button></div></nav>`;paintPwa();paintFullAudit();paintDrive();document.querySelectorAll('[data-adaptive-result]').forEach(el=>resultWidthObserver.observe(el))}
let finishing=null;
const finishRecords=sid=>savedDrafts.records.filter(r=>r.sessionId===sid);
const finishTokens=rows=>JSON.stringify(rows.map(r=>[r.id,r.token,r.sequence]).sort((a,b)=>String(a[0]).localeCompare(String(b[0]))));
function finishPanel(){return finishing?`<section class="card stack" data-finish-panel role="region" aria-label="Zakończenie treningu"><strong>Zakończenie treningu</strong>${finishing.error?`<p class="warning" role="alert">${esc(finishing.error)}</p>`:''}<p>Szkice: ${finishing.count}. Zakończenie nastąpi dopiero po potwierdzonym zapisie wszystkich wyników.</p>${!finishing.error?'<button class="btn primary" data-finish-save>Zapisz wyniki i zakończ</button>':''}<button class="btn" data-finish-back>Wróć do edycji</button><button class="btn" data-finish-discard>Odrzuć szkice i zakończ…</button></section>`:'';}
function draftEntry(record){
 if(!/^[A-Za-z0-9_.-]+$/.test(record.id))throw Error('Niepoprawny identyfikator szkicu.');
 if(typeof record.updatedAt!=='string'||!Number.isFinite(Date.parse(record.updatedAt)))throw Error('Niepoprawna data szkicu.');
 const s=session();if(!s||s.id!==record.sessionId)throw Error('Szkic dotyczy innej sesji.');
 const ex=sessionExercises(s).find(e=>e.id===record.exerciseId);if(!ex)throw Error('Brak ćwiczenia w sesji.');
 const binding=bindingFor(s.id,ex.id);
 if(!performanceAPI.sameResult(record.context,binding.context))throw Error('Zmieniony kontekst sesji lub planu.');
 const entry={...(record.baseline||{id:'draft-result-'+record.id,sessionId:s.id,exerciseId:ex.id,createdAt:record.updatedAt})};
 if(record.baseline)entry.correctedAt=record.updatedAt;
 if(ex.v2){if(record.kind!=='v2')throw Error('Niezgodny rodzaj szkicu.');entry.performance=rich.performanceValue(record.value);entry.series=performanceAPI.flatten(entry.performance);}
 else {if(record.kind!=='legacy')throw Error('Niezgodny rodzaj szkicu.');entry.series=structuredClone(record.value.series);for(const [i,r] of entry.series.entries()){r.kg=String(r.kg).trim().replace(',','.');r.reps=String(r.reps).trim();if(!/^\d+(\.\d+)?$/.test(r.kg)||!Number.isFinite(Number(r.kg))||!/^[1-9]\d*$/.test(r.reps)||!Number.isSafeInteger(Number(r.reps)))throw Error('Seria '+(i+1)+': uzupełnij kg i powtórzenia.');}if(!entry.series.length)throw Error('Brak serii.');}
 entry.kg=entry.series[0].kg;entry.reps=entry.series[0].reps;
 if(journalAPI)journalAPI.recordEntry(data,entry);
 const current=data.entries.find(e=>e.sessionId===s.id&&e.exerciseId===ex.id);
 // The durable write may have added a change date to this same draft result.
 if(current?.resultChangedOn)entry.resultChangedOn=current.resultChangedOn;
 const already=!!current&&performanceAPI.sameResult(current,entry);
 if(!already&&!savedDrafts.compatible(record,binding))throw Error('Konflikt szkicu z zatwierdzonym wynikiem.');
 return {record,entry,already};
}
function finishPlan(){
 if(savedDrafts.readError||savedDrafts.records.some(r=>r.corrupt))throw Error('Nie można odczytać wszystkich szkiców. Pobierz dane do odzyskania.');
 const order=sessionExercises(session()).map(ex=>ex.id),records=finishRecords(session().id).sort((a,b)=>order.indexOf(a.exerciseId)-order.indexOf(b.exerciseId)),seen=new Set();
 return records.map(r=>{try{if(seen.has(r.exerciseId))throw Error('Kilka wersji szkicu — uzgodnij je ręcznie.');seen.add(r.exerciseId);return draftEntry(r);}catch(e){const error=Error((sessionExercises(session()).find(ex=>ex.id===r.exerciseId)?.name||r.exerciseId||'Szkic')+': '+e.message);error.exerciseId=r.exerciseId;throw error;}});
}
function skipControl(ex,s){if(ex.members)return ex.members.map(m=>skipControl(m,s)).join('');return s&&s.status==='active'&&!historicalId?`<button type="button" class="btn flat" data-skip-exercise="${esc(ex.id)}" aria-pressed="${(s.skippedExerciseIds??[]).includes(ex.id)}">${(s.skippedExerciseIds??[]).includes(ex.id)?'Pominięto ✓':'Pominięto'}</button>`:'';}
on('click',async e=>{const b=e.target.closest('[data-skip-exercise]');if(!b)return;const sid=session()?.id,id=b.dataset.skipExercise;if(!sid)return;await savedDrafts.flush();await savedDrafts.reload();if(finishRecords(sid).some(r=>r.exerciseId===id)||data.entries.some(r=>r.sessionId===sid&&r.exerciseId===id))throw Error('Najpierw rozstrzygnij szkic lub zapisany wynik tego ćwiczenia.');await database.ensureHistory();data=database.value;if(session()?.id!==sid)throw Error('Sesja zmieniła się.');const next=structuredClone(data),ss=next.sessions.find(x=>x.id===sid),ids=ss.skippedExerciseIds??[];ss.skippedExerciseIds=ids.includes(id)?ids.filter(v=>v!==id):[...ids,id];await database.commit(next);data=database.value;render();});
async function completeSession(omit=[]){
 await database.ensureHistory();data=database.value;const s=session();if(!s)return;
 const {repeatResults}=await import('./model/repeat-results.mjs'),repeated=repeatResults(data,s,sessionExercises(s),{omit});
 for(const entry of repeated.entries)await persistResult(entry);
 performance.mark('pushpull-finish-session-start');if(database.finishSession){await database.finishSession({id:s.id});data=database.value;}else{s.status='done';data.activeId=null;journal.advance(data,s);await persist();}performance.mark('pushpull-finish-session-durable');chosenType=null;panel=null;finishing=null;render();performance.mark('pushpull-finish-ui-ready');toast('Trening zakończony',repeated.missing.length?'Bez porównywalnego wyniku: '+repeated.missing.join(', '):'');if(drive)void drive.queueCanonical().catch(error=>drive.report(error));}
async function finish(){
 const s=session();if(!s)return;performance.mark('pushpull-finish-start');
 performance.mark('pushpull-finish-drafts-start');await savedDrafts.flush();await savedDrafts.reload();performance.mark('pushpull-finish-drafts-ready');
 if(finishRecords(s.id).length||savedDrafts.readError||savedDrafts.records.some(r=>r.corrupt)){
  finishing={count:finishRecords(s.id).length,error:''};try{performance.mark('pushpull-finish-validation-start');finishPlan();}catch(e){finishing.error=e.message;finishing.exerciseId=e.exerciseId;}finally{performance.mark('pushpull-finish-validation-end');}render();return;
 }
 if(!confirm('Zakończyć '+s.type+' z dnia '+s.date+'? Wyniki będzie można poprawić w kalendarzu.'))return;await completeSession();
}
on('click',async e=>{
 if(e.target.closest('[data-finish-back]')){const id=finishing?.exerciseId,records=finishRecords(session()?.id).filter(r=>r.exerciseId===id);if(records.length===1&&savedDrafts.compatible(records[0],bindingFor(session().id,id))){savedDrafts.resume(records[0],bindingFor(session().id,id));expandedExercise=id;panel={id,kind:'result'};}finishing=null;render();return;}
 if(!e.target.closest('[data-finish-save],[data-finish-discard]'))return;
 try{
  const sid=session()?.id;if(!sid)throw Error('Sesja nie jest już aktywna.');
  await savedDrafts.flush();await savedDrafts.reload();
  const records=finishRecords(sid),tokens=finishTokens(records);
  if(e.target.closest('[data-finish-discard]')){
   if(savedDrafts.readError||savedDrafts.records.some(r=>r.corrupt))throw Error('Nie można potwierdzić kompletu szkiców.');
   if(!confirm('Odrzucić '+records.length+' szkiców bez zapisywania wyników i zakończyć trening? Niezapisane wartości nie zostaną dodane. Wyniki już zatwierdzone pozostaną w historii.'))return;
  }else{
   performance.mark('pushpull-finish-validation-start');let plan;try{plan=finishPlan();}finally{performance.mark('pushpull-finish-validation-end');}
   performance.mark('pushpull-finish-results-start');for(const p of plan)if(!p.already){try{await persistResult(p.entry);}catch(cause){throw Error(p.entry.exerciseId+': '+cause.message);}}performance.mark('pushpull-finish-results-durable');
  }
  await savedDrafts.flush();await savedDrafts.reload();if(savedDrafts.readError||savedDrafts.records.some(r=>r.corrupt))throw Error('Nie można potwierdzić aktualnego stanu szkiców.');if(tokens!==finishTokens(finishRecords(sid)))throw Error('Szkice zmieniły się podczas zapisu. Sprawdź nowe wpisy przed zakończeniem.');
  await completeSession(e.target.closest('[data-finish-discard]')?records.map(r=>r.exerciseId):[]);
  for(const record of records){await savedDrafts.discard(record);rich.discard(record.exerciseId,sid);resultDrafts.delete(draftKey(record.exerciseId,sid));}
  render();
 }catch(error){if(!session()){finishing=null;render();toast('Trening zakończony. Nie usunięto wszystkich szkiców — zachowano je do odzyskania.');}else{finishing={count:finishRecords(session().id).length,error:error.message,exerciseId:error.exerciseId};render();}}
});
async function submitResult(exId,kg,reps,sid,series=null){savedDrafts.assertCurrent(bindingFor(sid,exId));const draftTicket=savedDrafts.ticket(sid,exId);kg=kg.trim().replace(',','.');reps=reps.trim();if(!/^\d+(\.\d+)?$/.test(kg)||!/^\d+$/.test(reps)||Number(reps)<1){toast('Podaj poprawny ciężar i liczbę powtórzeń');return}const old=data.entries.find(e=>e.sessionId===sid&&e.exerciseId===exId);let found;if(old){found={...old,kg,reps,correctedAt:new Date().toISOString()};if(series)found.series=series;}else found={id:uid(),sessionId:sid,exerciseId:exId,kg,reps,series,createdAt:new Date().toISOString()};if(journalAPI)journalAPI.recordEntry(data,found);await persistResult(found);await savedDrafts.confirmed(sid,exId,draftTicket);closeEditor(exId,sid);panel=null;render();toast('Wynik zapisany')}
on('click',e=>{
 const b=e.target.closest('[data-open-series]');if(!b)return;
 expandedExercise=b.dataset.openSeries;panel={id:expandedExercise,kind:historicalId?'historicalResult':'result'};render();
 document.querySelectorAll('.expanded .performanceForm,.expanded .seriesResultForm').forEach(form=>{
  const rows=form.querySelector('[data-rich-details],.series-details');
  if(rows?.hidden)form.querySelector('[data-rich-action="toggle"],[data-series-toggle]').click();
 });
});
on('input',rich.input);on('change',e=>{const f=e.target.closest('.performanceForm'),chooser=e.target.matches('[data-drop-target],[data-execution-choice]');rich.change(e);if(f&&chooser)captureDraft({target:f});});
on('click',e=>{
 // Rebuilding rows detaches the clicked node. Retain the live form reference
 // so structural edits become drafts even without a subsequent keystroke.
 const action=e.target.closest('[data-rich-action]'),form=action?.closest('.performanceForm');
 const edited=rich.click(e);if(edited!==false&&form&&!['toggle','exception-done'].includes(action.dataset.richAction))captureDraft({target:form});
});
on('submit',async e=>{
 const f=e.target;
 if(f.classList.contains('v2NoteForm')){
  if(f.elements.notes.readOnly)throw Error('Notatka ma konflikt. Zachowaj szkic.');
  if(!database.saveUserNote)throw Error('Zapis notatki wymaga aktualnego protokołu. Zachowaj szkic i uruchom aplikację ponownie.');
  const ack=await database.saveUserNote({versionId:f.dataset.noteVersion,exerciseId:f.dataset.id,variantId:f.dataset.noteVariant,noteId:f.dataset.noteId,base:f.dataset.noteBase,revision:Number(f.dataset.noteRevision),text:f.elements.notes.value,recordedAt:new Date().toISOString()});
  const notes=data.trainingJournal.model.userNotes,index=notes.findIndex(n=>n.id===ack.note.id);
  if(index<0)notes.push(structuredClone(ack.note));else notes[index]=structuredClone(ack.note);
  completeNote(f);render();toast('Notatka zapisana');
 }
 if(!f.classList.contains('performanceForm'))return;
 f.inert=true;const draftBinding=bindingFor(f.dataset.session,f.dataset.id);savedDrafts.assertCurrent(draftBinding);const draftTicket=savedDrafts.ticket(f.dataset.session,f.dataset.id);
 const sid=f.dataset.session,exId=f.dataset.id,performance=rich.performanceFor(exId,sid),series=performanceAPI.flatten(performance);
 const old=data.entries.find(e=>e.sessionId===sid&&e.exerciseId===exId),entry={...(old||{id:uid(),sessionId:sid,exerciseId:exId,createdAt:new Date().toISOString()}),performance,series,kg:series[0].kg,reps:series[0].reps};
 if(old)entry.correctedAt=new Date().toISOString();
 journalAPI.recordEntry(data,entry);
 await persistResult(entry);await savedDrafts.confirmed(sid,exId,draftTicket);rich.forget(exId,sid);closeEditor(exId,sid);panel=null;render();toast('Wynik zapisany');
});
on('change',e=>{if(e.target.matches('[data-main]'))quickInputs.delete(e.target.closest('form'))});
on('input',e=>{let form=e.target.closest('.seriesResultForm');if(!form)return;const d=resultDrafts.get(draftKey(form.dataset.id,form.dataset.session));if(!d)return;const el=e.target;if(el.dataset.main){const field=el.dataset.main;const value=el.value;d.quickLocks=Array.from({length:d.series.length},(_,i)=>d.quickLocks?.[i]??{});d.series.forEach((r,i)=>{if(r[field]!==''&&String(r[field])!==String(d[field]))d.quickLocks[i][field]=true;});rich.updateQuick(d.series,field,value,d[field],d.series.map((_,i)=>!!d.quickLocks?.[i]?.[field]));d[field]=value;d.custom=true;refreshSeriesForm(form,d)}else if(el.dataset.seriesIndex!==undefined){quickInputs.delete(form);const i=Number(el.dataset.seriesIndex);d.series[i][el.dataset.field]=el.value;d.quickLocks=Array.from({length:d.series.length},(_,i)=>d.quickLocks?.[i]??{});(d.quickLocks[i]??={})[el.dataset.field]=true;if(d.series.every(r=>String(r[el.dataset.field])===el.value)){d[el.dataset.field]=el.value;for(const locks of d.quickLocks)if(locks)delete locks[el.dataset.field];}d.custom=true;refreshSeriesForm(form,d,false)}});
on('click',e=>{let b=e.target.closest('[data-series-toggle],[data-series-add],[data-series-remove]');if(!b)return;const form=b.closest('.seriesResultForm'),d=resultDrafts.get(draftKey(form.dataset.id,form.dataset.session));if(!d)return;if(b.hasAttribute('data-series-toggle')){d.open=!d.open;form.querySelector('.series-details').hidden=!d.open;b.textContent=d.open?'✎ Zwiń serie':'✎ Edytuj serie';form.querySelector('[type=submit]').textContent=d.open?'Zapisz korektę':'Zapisz wynik'}else if(b.hasAttribute('data-series-add')){const row={...d.series.at(-1)||{kg:d.kg,reps:d.reps}};delete row.id;delete row.setId;d.series.push(row);d.quickLocks=Array.from({length:d.series.length},(_,i)=>d.quickLocks?.[i]??{});d.custom=true;refreshSeriesForm(form,d)}else if(b.hasAttribute('data-series-remove')){d.series.splice(Number(b.dataset.seriesRemove),1);d.quickLocks?.splice(Number(b.dataset.seriesRemove),1);d.kg=d.series[0]?.kg??'';d.reps=d.series[0]?.reps??'';d.custom=true;refreshSeriesForm(form,d)}if(!b.hasAttribute('data-series-toggle'))captureDraft({target:form});});
on('click',async e=>{let b=e.target.closest('[data-tab],[data-panel],[data-act],[data-day],[data-type],[data-expand],[data-metric]');if(!b)return;if(b.dataset.metric){statMetric=b.dataset.metric;render();return}if(b.dataset.expand){closedEditors.clear();expandedExercise=expandedExercise===b.dataset.expand?null:b.dataset.expand;panel=null;render(b);return}if(b.dataset.type&&!session()){chosenType=b.dataset.type;expandedExercise=null;panel=null;render();return}if(b.dataset.tab){tab=b.dataset.tab;if(tab==='settings')dataView='data';historicalId=null;panel=null;render();return}if(b.dataset.day){selectedDay=b.dataset.day;render();return}if(b.dataset.panel){let id=b.dataset.id,kind=b.dataset.panel;panel=panel?.id===id&&panel.kind===kind?null:{id,kind};expandedExercise=id;render();return}let act=b.dataset.act;if(!act)return;let s=session();if(act==='next'&&!s){const us=journal.units(data);chosenType=us[(us.findIndex(u=>u.id===(chosenType||journal.nextType(data)))+1)%us.length].id}if(act==='previous'&&!s){const us=journal.units(data);chosenType=us[(us.findIndex(u=>u.id===(chosenType||journal.nextType(data)))+us.length-1)%us.length].id}if(act==='start'&&!s){let d=$('#trainingDate').value;if(!d){toast('Wybierz datę');return}let type=chosenType||journal.nextType(data);if(type==='PULL B'&&!data.trainingJournal?.activePlanVersionId&&!data.sessions.some(s=>s.sourceExerciseIds)&&!confirm('Rozpocząć PULL B z osobnymi kartami 6A Narciarz i 6B Szrugsy? Stare wspólne wyniki i szkice pozostaną przy poprzednich sesjach. To nie aktywuje V2.'))return;if(database.startSession){await database.startSession({id:uid(),type,date:d,startedAt:new Date().toISOString()});data=database.value;}else{let seq=Math.max(0,...data.sessions.map(s=>s.seq))+1;let ns={id:uid(),seq,type,date:d,status:'active'};data.sessions.push(ns);data.activeId=ns.id;journal.prepareSourceSession(data,ns);if(journalAPI)await journalAPI.startSession(data,ns,new Date().toISOString());await persist();}panel=null}if(act==='finish'){await finish();return}if(act==='prevMonth'||act==='nextMonth'){let [y,m]=month.split('-').map(Number);month=new Date(Date.UTC(y,m-1+(act==='nextMonth'?1:-1),1)).toISOString().slice(0,7);selectedDay=month+'-01'}if(act==='deleteSession'){await deleteCompletedSession(b.dataset.id);return}if(act==='openSession'){historicalId=b.dataset.id;panel=null}if(act==='backCalendar'){historicalId=null;panel=null}if(act==='openEntrySession'){let e=data.entries.find(x=>x.id===b.dataset.entry);if(e){historicalId=e.sessionId;tab='calendar';const ss=data.sessions.find(s=>s.id===e.sessionId),card=sessionExercises(ss).find(x=>x.id===e.exerciseId||x.members?.some(m=>m.id===e.exerciseId));expandedExercise=card?.id||e.exerciseId;panel={id:expandedExercise,kind:'historicalResult'};render();return}}render()});
on('submit',async e=>{e.preventDefault();let f=e.target;if(f.classList.contains('changeForm')){const id=f.dataset.id,changes=data.changes[id]??[];
 const change={date:f.elements.date.value,kind:f.elements.kind.value,text:f.elements.text.value.trim()};
 if(!performanceAPI.isNewExerciseChange(changes,change)){toast('Brak nowej zmiany');return;}
 const next={...data,changes:{...data.changes,[id]:[...changes,change]}};
 await database.commit(next);data=database.value;render();toast('Zmiana oznaczona');return}if(f.classList.contains('seriesResultForm')){const key=draftKey(f.dataset.id,f.dataset.session),d=resultDrafts.get(key);if(!d)return;const normalized=d.series.map(x=>({...x,kg:String(x.kg).trim().replace(',','.'),reps:String(x.reps).trim()}));if(!normalized.length||normalized.some(x=>!/^(?:\d+(?:\.\d+)?)$/.test(x.kg)||!/^[1-9]\d*$/.test(x.reps))){toast('Sprawdź ciężary i powtórzenia we wszystkich seriach');return}f.inert=true;await submitResult(f.dataset.id,normalized[0].kg,normalized[0].reps,f.dataset.session,normalized);resultDrafts.delete(key)}else if(f.id==='resultForm'){let s=session();if(s)await submitResult(f.dataset.id,f.elements.kg.value,f.elements.reps.value,s.id)}else if(f.classList.contains('historicalResultForm'))await submitResult(f.dataset.id,f.elements.kg.value,f.elements.reps.value,f.dataset.session);else if(f.classList.contains('editForm')){let entry=data.entries.find(x=>x.id===f.dataset.entry);if(entry){await submitResult(entry.exerciseId,f.elements.kg.value,f.elements.reps.value,entry.sessionId);editing=null}}else if(f.id==='historicalDate'){let s=data.sessions.find(x=>x.id===f.dataset.id);if(s){s.date=f.elements.date.value;journal.advance(data);await persist();render();toast('Data zmieniona')}}});
async function restoreCompactBackup(p){
 const incoming=PushPullDB.parseBackup(p.source);
 if(database.revision!==p.revision)throw Error('Dane zmieniły się podczas odczytu pliku. Spróbuj ponownie.');
 await database.commit(incoming.data,{importing:true,importedCatalog:incoming.catalog,importedArchives:incoming.archives,expectedRevision:p.revision,expectedLegacyRaw:p.legacyRaw,portableBundle:p.portableBundle??null});
 data=database.value;journalAPI=data.trainingJournal?journal:null;data.changes ||= {};recoveryError=null;resultDrafts.clear();rich.clear();await savedDrafts.reset();
 tab='settings';backupFlow='restore';dataView='data';switchPlans=false;switchPlanId=null;selectedPlanId=null;weeklyPlanId=null;exercisePlanFilters.clear();historicalId=null;panel=null;expandedExercise=null;chosenType=null;editing=null;
 const summary=backupAPI.backupSummary(data);
 restoreSuccess='Przywrócono: '+summary.plans.map(p=>p.label).join(', ')+'; aktywny plan: '+summary.activePlan+'; treningi: '+summary.sessions+'; wyniki: '+summary.results+'. Szkice pozostają lokalnie.';restoreCandidate=null;
 render();toast('Dane zaimportowane');
}
on('change',e=>{if(e.target.id==='trainingDate')draftDate=e.target.value;});
function startLocalRestore(e){
 const file=e.target.files?.[0];if(!file||restoreCommitting)return;
 const op=beginRestore();document.querySelector('.toast')?.remove();render();
 void(async()=>{try{
  const header=new Uint8Array(await file.slice(0,4).arrayBuffer());
  if(op.sequence!==restoreSequence)return;
  if(header.length!==4||String.fromCharCode(...header)!=='PPC1')throw Error('Wybierz plik kopii zapasowej PPC1. Starsze kopie JSON nie są obsługiwane.');
  if(database.raw!==op.legacyRaw)throw Error('Dane zmieniły się podczas odczytu kopii. Otwórz podgląd ponownie.');
  await prepareRestore(file,op);
 }catch(error){if(op.sequence===restoreSequence){restoreBusy=false;restoreError=error.message;if(tab==='settings'||recoveryError)render();}}
 finally{if(op.sequence===restoreSequence)restoreController=null;e.target.value='';}
 })();
}
on('change',e=>{
 if(!e.target.matches('[data-restore-allow-loss]')||!restoreCandidate||!e.target.isConnected)return;
 restoreCandidate.lossAccepted=e.target.checked;
 document.querySelector('[data-restore-confirm]').disabled=!restoreCandidate.lossAccepted;
});
on('click',async e=>{
 if(e.target.closest('[data-restore-cancel]')){render();return;}
 if(!e.target.closest('[data-restore-confirm]')||!restoreCandidate)return;
 const p=restoreCandidate;if(p.risky&&!p.lossAccepted)return;restoreCommitting=true;restoreBusy=true;restoreError='';render();
 try{
  if(p.canonical){
   canonicalCaptureRevision();const peers=await draftObserver?.observe();if(peers?.some(p=>p.error))throw Error('Nie utrwalono edycji w innej karcie. Zachowaj jej szkice i wróć do podglądu.');
   if(database.revision!==p.revision||database.raw!==p.legacyRaw)throw Error('Dane zmieniły się od podglądu.');if(!confirm('ZASTĄPIĆ obecną historię, szkice i ustawienia wybraną kopią zapasową? Najpierw zweryfikujemy punkt cofnięcia. Historie nie zostaną scalone.'))return;drive?.pauseForRestore();
   const {restoreCanonicalFile}=await import('./model/canonical-restore.mjs');
   const result=await restoreCanonicalFile(p.raw,{starter:p.starter,previewLegacyRaw:p.legacyRaw,revision:p.revision,expected:p.expected,allowLoss:p.lossAccepted===true});
   try{sessionStorage.setItem('pushpull-canonical-restored',JSON.stringify(result))}catch{}location.reload();return;
  }
  await savedDrafts.flush();await savedDrafts.reload();
  if(database.revision!==p.revision||database.raw!==p.legacyRaw)throw Error('Dane zmieniły się od podglądu. Otwórz kopię ponownie.');
  if(!confirm('Przywrócić wybraną kopię? ZASTĄPI ona lokalną bazę, nie scali historii. Zachowamy kopię sprzed przywrócenia. Lokalne szkice ('+savedDrafts.records.length+') pozostaną na urządzeniu i mogą wymagać osobnego odzyskania.'))return;
  await restoreCompactBackup(p);
 }catch(error){restoreError=error.message;if(p.canonical){let pending=true;try{pending=!!await canonicalGate.pendingCanonicalRestore()}catch{}if(pending){canonicalLocked=true;canonicalGate.showCanonicalPending(error.message);return;}}throw error;}finally{restoreCommitting=false;restoreBusy=false;render();}
});
// Explicit cloud operations never hold the workout event queue or local writes.
on('submit',async e=>{if(e.target.id==='driveConfig'&&drive){try{await drive.configure(e.target.elements.clientId.value);cancelRestore();if(tab==='settings')render();}catch(error){drive.report(error)}}});
on('click',e=>{const button=e.target.closest('[data-drive-action]');if(!button||!drive)return;
 void (async()=>{
  if(button.dataset.driveAction==='connect'){await drive.connect();void drive.retryCanonical();}
  if(button.dataset.driveAction==='disconnect'){await drive.disconnect();cancelRestore();}
  if(tab==='settings')render();else paintDrive();
 })().catch(error=>drive.report(error));
});
on('click',e=>{
 if(!e.target.isConnected)return;
 if(e.target.closest('[data-rescue-cancel]')){rescueOperation?.abort();rescueOperation=null;rescuePreview=null;rescueError='';render();document.querySelector('[data-rescue-preview]')?.focus({preventScroll:true});return;}
 if(!e.target.closest('[data-rescue-preview]')||rescueOperation)return;
 const key=$('#backupKey')?.value;if(!key)return;
 const controller=new AbortController(),revision=database.revision,legacyRaw=database.raw;rescueKey=key;rescueOperation=controller;rescuePreview=null;rescueError='';render();document.querySelector('[data-rescue-cancel]')?.focus({preventScroll:true});
 void(async()=>{try{const raw=await database.readBackup(key);if(!database.error&&database.value)data=database.value;if(controller.signal.aborted)return;const result=await inspectForRestore(raw,null,controller.signal);if(controller.signal.aborted)return;if(database.auditExport)await database.auditExport();if(controller.signal.aborted)return;if(database.error||database.revision!==revision||database.raw!==legacyRaw)throw Error('Dane zmieniły się podczas podglądu. Spróbuj ponownie.');rescuePreview=result.summary;rescueRevision=revision;rescueLegacyRaw=legacyRaw;}catch(error){if(!controller.signal.aborted)rescueError='Nie można zweryfikować tej kopii: '+error.message;}finally{if(rescueOperation===controller){rescueOperation=null;if(recoveryError||tab==='settings'&&dataView==='data'){render();document.querySelector('[data-rescue-result],[data-rescue-preview]')?.focus({preventScroll:true});}}}})();
});
on('change',e=>{if(e.target.id==='backupKey'){rescueKey=e.target.value;rescueOperation?.abort();rescueOperation=null;rescuePreview=null;rescueError='';render();document.querySelector('#backupKey')?.focus({preventScroll:true});}});
on('click',async e=>{
 if(e.target.closest('[data-enable-journal]')){
  if(!confirm('Włączyć zapis z wersją planu dla przyszłych sesji? Zachowamy lokalny punkt ratunkowy. Bieżący plan i stare treningi pozostaną bez zmian. To nie aktywuje nowego V2.'))return;
  if(database.archivesDeferred&&!await requireFullData())return;
  const backupText=JSON.stringify(database.export(),null,2);
  const ownerId=database.model?.model.ownerId||uid();await database.prepareModel({backupText,ownerId});
  journalAPI=await import('./model/journal.mjs');data.trainingJournal=journalAPI.initialize(ownerId);await persist();render();toast('Nowy zapis włączony');
 }
 if(e.target.closest('[data-recovery-export]')){
  if(typeof database.raw!=='string')throw Error('Odczyt pamięci niedostępny. Odblokuj pamięć i odśwież stronę.');
  downloadRaw(database.raw,'pushpull-oryginalne-dane.json');
 }
 if(e.target.closest('[data-recovery-current]')){const copy=database.recoveryEvidence?await database.recoveryEvidence():database.recovery();if(!copy)throw Error('Brak odczytanej bazy IndexedDB.');downloadRaw(JSON.stringify(copy,null,2),'pushpull-odzyskiwanie-indexeddb.json')}
 if(e.target.closest('[data-backup-export]')){
  const key=$('#backupKey').value;if(key){const file=await database.readBackup(key);downloadRaw(file,file instanceof Blob?'pushpull-przed-zmiana.ppc1':'pushpull-material-ratunkowy.json');}
 }
});

function bindingFor(sid,eid){
 const session=data.sessions.find(s=>s.id===sid),ex=session&&sessionExercises(session).find(e=>e.id===eid),snap=journalAPI?.snapshotFor(data,sid);
 return {context:{sessionId:sid,exerciseId:eid,sessionType:session?.type??null,status:session?.status??null,snapshotId:snap?.id??null,planVersionId:snap?.planVersionId??null,positionId:ex?.positionId??null,variantId:ex?.journalVariantId??null,legacyDefinition:ex?.v2?null:ex?{id:ex.id,name:ex.name,sets:ex.sets,target:ex.target,tempo:ex.tempo,rir:ex.rir}:null},baseline:data.entries.find(e=>e.sessionId===sid&&e.exerciseId===eid)??null};
}
function draftRecoveryPanel(){
 const records=savedDrafts.records;if(!records.length&&!savedDrafts.readError)return '';
 return `<div class="card"><strong>Niedokończone wpisy · szkice lokalne</strong>${savedDrafts.readError?'<p class="hint warning">Nie udało się odczytać wszystkich szkiców. Nie usunięto danych. Odśwież aplikację po przywróceniu dostępu do pamięci.</p>':''}<p class="hint">Szkice nie są zatwierdzonymi wynikami i nie wpływają na statystyki. Wznów wpis albo pobierz kopię do odzyskania.</p>${records.map((r,i)=>{const compatible=!recoveryError&&savedDrafts.compatible(r,bindingFor(r.sessionId,r.exerciseId));return `<div class="spaced"><b>${esc(r.exerciseId||'Nieczytelny szkic')}</b><div class="hint">${compatible?'Możesz wznowić wpis.':'Konflikt lub inna sesja/wersja/wynik. Nie zastosowano szkicu.'}</div>${compatible?`<button class="btn primary" data-draft-resume="${esc(r.id)}" data-draft-token="${esc(r.token)}">Wznów szkic</button>`:''}<button class="btn" data-draft-download="${esc(r.id)}" data-draft-token="${esc(r.token)}">↓ Pobierz szkic</button><button class="btn" data-draft-discard="${esc(r.id)}" data-draft-token="${esc(r.token)}">Odrzuć szkic</button></div>`}).join('')}</div>`;
}
function draftStatus(){
 document.querySelectorAll('.performanceForm,.seriesResultForm').forEach(form=>{
  const text=savedDrafts.status(form.dataset.session,form.dataset.id);let el=form.querySelector('[data-draft-status]');
  if(!text){el?.remove();return;}if(!el){el=document.createElement('p');el.className='hint';el.dataset.draftStatus='';el.setAttribute('role','status');form.insertBefore(el,form.querySelector('.result-controls'));}el.textContent=text;
  let download=form.querySelector('[data-download-working-draft]');
  if(text.startsWith('Nie utrwalono')&&!download){download=document.createElement('button');download.type='button';download.className='btn';download.dataset.downloadWorkingDraft='';download.textContent='↓ Pobierz nieutrwalony szkic';form.insertBefore(download,form.querySelector('.result-controls'));}
  if(!text.startsWith('Nie utrwalono'))download?.remove();
 });
}
savedDrafts.onchange=draftStatus;
if(drive){
 const {openDriveReminder}=await import('./model/drive-reminder.mjs');
 driveReminder=openDriveReminder({drive,safe:()=>!canonicalLocked&&!canonicalLocalBlocked()&&!database.error&&!data.activeId&&!historicalId&&!trainingWrite&&!restoreBusy&&!restoreCandidate&&!restoreCommitting&&!canonicalExport&&!fullAudit&&!document.querySelector('.performanceForm,.seriesResultForm,.historicalResultForm,.editForm,dialog[open]:not([data-drive-reminder])')});
 document.addEventListener('visibilitychange',()=>void driveReminder.refresh());
 addEventListener('storage',()=>void driveReminder.refresh());
 drive.onchange=paintDrive;addEventListener('online',()=>void drive.retryCanonical());void drive.retryCanonical();void driveReminder.refresh();
}
// Run synchronously after each editor input, before yielding back to the browser.
function captureDraft(event){
 const form=event.target.closest('.performanceForm,.seriesResultForm');if(!form)return;
 const sid=form.dataset.session,eid=form.dataset.id;
 if(form.classList.contains('performanceForm')){const value=rich.state(eid,sid);if(value)savedDrafts.capture(bindingFor(sid,eid),'v2',value);}
 else {const value=resultDrafts.get(draftKey(eid,sid));if(value){value.series.forEach(r=>r.id??=uid());savedDrafts.capture(bindingFor(sid,eid),'legacy',value);}}
}
on('input',captureDraft);
on('change',e=>{if(e.target.matches('[data-load-basis]'))captureDraft(e)});

on('click',async e=>{
 const working=e.target.closest('[data-download-working-draft]');
 if(working){const f=working.closest('form'),ticket=savedDrafts.ticket(f.dataset.session,f.dataset.id);if(ticket?.record)downloadRaw(JSON.stringify(ticket.record,null,2),'pushpull-szkic-do-odzyskania.json');return;}
 const button=e.target.closest('[data-draft-resume],[data-draft-download],[data-draft-discard]');if(!button)return;
 const id=button.dataset.draftResume??button.dataset.draftDownload??button.dataset.draftDiscard,record=savedDrafts.records.find(r=>r.id===id&&String(r.token??'')===button.dataset.draftToken);if(!record){render();return;}
 if(button.hasAttribute('data-draft-download')){downloadRaw(record.raw||JSON.stringify(record,null,2),'pushpull-szkic-'+(record.exerciseId||'odzyskiwanie')+'.json');return;}
 if(button.hasAttribute('data-draft-discard')){
  if(!confirm('Odrzucić ten szkic? Zatwierdzone wyniki pozostaną bez zmian.'))return;
  await savedDrafts.discard(record);resultDrafts.delete(draftKey(record.exerciseId,record.sessionId));rich.discard(record.exerciseId,record.sessionId);render();return;
 }
 savedDrafts.resume(record,bindingFor(record.sessionId,record.exerciseId));
 const ss=data.sessions.find(s=>s.id===record.sessionId);historicalId=ss.id===data.activeId?null:ss.id;tab=historicalId?'calendar':'training';expandedExercise=record.exerciseId;panel={id:record.exerciseId,kind:historicalId?'historicalResult':'result'};render();
});

function growNotes(t){if(!t.getClientRects().length)return;t.style.height='auto';t.style.height=(t.scrollHeight+t.offsetHeight-t.clientHeight)+'px'}
on('input',e=>{if(e.target.matches('textarea.notes-large'))growNotes(e.target)});new MutationObserver(()=>document.querySelectorAll('textarea.notes-large').forEach(growNotes)).observe(document.getElementById('app'),{childList:true,subtree:true});render();
if(!recoveryError)performance.mark('pushpull-training-ready');
if('serviceWorker'in navigator&&location.protocol!=='file:'){
 navigator.serviceWorker.addEventListener('controllerchange',()=>{identifyPwa();readPwaWaiting();});
 identifyPwa();void registerPwa().catch(pwaFailure);
}
on('click',e=>{if(e.target.closest('[data-pwa-check]')){pwaStatus.error='';paintPwa();if(!navigator.onLine){pwaFailure();return;}void (pwaRegistration?pwaRegistration.update():registerPwa()).catch(pwaFailure);}});

database.onchange=error=>{recoveryError=error;if(error&&restoreBusy&&!restoreCommitting){cancelRestore();restoreError=error.message;}render()};
window.addEventListener('pagehide',()=>{draftCollectController?.abort();draftObserver?.close();drive?.close();database.close()});
window.addEventListener('pageshow',e=>{if(e.persisted)location.reload()});

on('change',e=>{if(e.target.matches('[data-auto-ppc1]')&&drive)void drive.setAutomatic(e.target.checked).catch(error=>drive.report(error));});
on('click',e=>{
 if(!drive)return;
 if(e.target.closest('[data-ppc1-send]'))void drive.queueCanonical({manual:true}).catch(error=>drive.report(error));
});
function startDriveRestore(button){
 if(!drive||!button.isConnected||restoreBusy||restoreCommitting)return;
 const op=beginRestore();render();focusRestore();
 const isCurrent=()=>op.sequence===restoreSequence;
 void (async()=>{
  try{
   if(button.hasAttribute('data-ppc1-list')){
    const points=await drive.canonicalPoints({signal:op.signal,isCurrent});
    if(!isCurrent())return;
    drivePoints=points;restoreBusy=false;render();focusRestore();
   }else{
    const result=await drive.canonicalPoint(button.dataset.ppc1Point,{signal:op.signal,isCurrent});
    if(isCurrent())await prepareRestore(result.file,op);
   }
  }catch(error){
   if(isCurrent()){restoreBusy=false;restoreError=error.message;render();focusRestore();}
  }finally{if(isCurrent())restoreController=null;}
 })();
}


function rescuePointsPanel(){
 if(!rescuePoints)return '';
 if(!rescuePoints.length)return '<p class="hint">Brak punktów cofnięcia.</p>';
 return rescuePoints.map(point=>`<div><span>${esc(point.createdAt)}</span><button class="btn" data-rescue-load="${esc(point.id)}">Podgląd i przywrócenie</button><button class="btn" data-rescue-file="${esc(point.id)}">Pobierz kopię</button></div>`).join('');
}
on('click',e=>{
 if(e.target.closest('[data-rescue-points]'))void import('./model/canonical-rescue.mjs').then(m=>m.listRescues()).then(rows=>{
  rescuePoints=rows;
  const host=document.querySelector('[data-rescue-points-list]');
  if(host)host.innerHTML=rescuePointsPanel();
 }).catch(error=>toast(error.message));
 const b=e.target.closest('[data-rescue-load],[data-rescue-file]');if(!b)return;
 if(b.hasAttribute('data-rescue-file')){
  void import('./model/canonical-rescue.mjs').then(m=>m.loadRescueFile(b.dataset.rescueFile)).then(point=>downloadRaw(point.file,'pushpull-cofniecie.ppc1')).catch(error=>toast(error.message));
  return;
 }
 if(restoreCommitting||restoreBusy||!b.isConnected)return;
 const op=beginRestore();render();focusRestore();
 void(async()=>{
  try{
   const {loadRescueFile}=await import('./model/canonical-rescue.mjs');
   const point=await loadRescueFile(b.dataset.rescueLoad);
   await prepareRestore(point.file,op);
  }catch(error){if(op.sequence===restoreSequence){restoreBusy=false;restoreError=error.message;render();focusRestore();}}
  finally{if(op.sequence===restoreSequence)restoreController=null;}
 })();
});
})().catch(error=>{document.getElementById('app').textContent='Nie udało się otworzyć bazy. Nie wyczyszczono historii. '+error.message});
