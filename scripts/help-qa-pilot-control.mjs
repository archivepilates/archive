import { randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';

const require=createRequire(new URL('../firebase/kangsain-functions/functions/package.json',import.meta.url));
const {initializeApp,applicationDefault}=require('firebase-admin/app');
const {getFirestore,Timestamp}=require('firebase-admin/firestore');
const consent='help-quality-2026-11-v1', day=86400000;
const project='archive-pilates';
const [action,...args]=process.argv.slice(2);
if(!['status','retention','enable','report','stop-and-purge','purge-expired'].includes(action)||
  (['enable','stop-and-purge','purge-expired'].includes(action)?args[0]!==project:args.length>0)||
  (action==='enable'?args.length!==2:['stop-and-purge','purge-expired'].includes(action)&&args.length!==1))
  throw Error('Use status/retention/report, enable archive-pilates <ISO end>, or stop-and-purge/purge-expired archive-pilates');
if(process.env.FIRESTORE_EMULATOR_HOST)throw Error('Explicit production-only operator tool; emulator variable is set');
const credential=applicationDefault();
const db=getFirestore(initializeApp({projectId:project,credential}));
const control=db.collection('helpQaPilotControl').doc('active');
const records=db.collection('helpQaPilotSessions');
const now=Date.now();
function summary(snap){
  const d=snap.data();
  return {configured:snap.exists,enabled:d?.enabled===true&&d?.consent===consent&&/^[a-f0-9]{64}$/.test(d?.limiterKey??"")&&d?.endsAt?.toMillis()>now,
    endsAt:d?.endsAt?.toDate().toISOString()??null};
}
async function assertRetentionPolicies(){
  const token=await credential.getAccessToken();
  const expected=['helpQaPilotSessions','helpQaPilotControl'];
  await Promise.all(expected.map(async group=>{
    const resource='projects/'+project+'/databases/(default)/collectionGroups/'+group+'/fields/expireAt';
    const response=await fetch('https://firestore.googleapis.com/v1/'+resource,{
      headers:{Authorization:'Bearer '+token.access_token},signal:AbortSignal.timeout(10000)});
    const field=response.ok?await response.json():null;
    if(field?.name!==resource||field.ttlConfig?.state!=='ACTIVE'){
      throw Error('Pilot TTL is not independently confirmed ACTIVE: '+group);
    }
  }));
}
if(action==='retention'){await assertRetentionPolicies();console.log(JSON.stringify({active:true}));}
if(action==='status')console.log(JSON.stringify(summary(await control.get())));
if(action==='enable'){
  const end=Date.parse(args[1]);
  if(!Number.isFinite(end)||end<=now||end>now+21*day)throw Error('Pilot end must be in the next 21 days');
  await assertRetentionPolicies();
  await db.runTransaction(async tx=>{
    const prev=await tx.get(control), previous=prev.data();
    const continuing=summary(prev).enabled;
    tx.set(control,{enabled:true,consent,limiterKey:continuing?previous.limiterKey:randomBytes(32).toString("hex"),
      startedAt:continuing?previous.startedAt:Timestamp.fromMillis(now),endsAt:Timestamp.fromMillis(end)});
  });
  console.log(JSON.stringify(summary(await control.get())));
}
if(action==='stop-and-purge'||action==='purge-expired'){
  if(action==='stop-and-purge')await control.set({enabled:false,stoppedAt:Timestamp.fromMillis(now)});
  const scope=action==='stop-and-purge'?records:records.where('expireAt','<=',Timestamp.fromMillis(now));
  let removed=0;
  while(true){
    const page=await scope.limit(400).get();
    if(page.empty)break;
    const tx=db.batch();
    for(const doc of page.docs)tx.delete(doc.ref,{lastUpdateTime:doc.updateTime});
    await tx.commit();removed+=page.size;
  }
  console.log(JSON.stringify({removed,remaining:(await scope.count().get()).data().count,...summary(await control.get())}));
}
if(action==='report'){
  let sessions=0,turns=0,clarified=0,fallback=0,consecutiveClarification=0,sampleLimit=false;
  const topics=Object.create(null);
  // Report aggregates by default and never echo user-authored text or IDs.
  const docs=await records.where('expireAt','>',Timestamp.fromMillis(now)).limit(501).get();
  for(const d of docs.docs.slice(0,500)){
    const v=d.data();
    if(v.withdrawn||v.consent!==consent)continue;
    const exchanges=Object.entries(v.turns??{}).sort(([a],[b])=>Number(a)-Number(b)).map(([,v])=>v);
    if(!exchanges.length)continue;
    sessions++;
    let previous=false;
    for(const t of exchanges){
      turns++;
      if(t.clarify)clarified++;
      if(t.clarify&&previous)consecutiveClarification++;
      if(t.mode==='ai-fallback')fallback++;
      if(typeof t.topic==='string'&&/^[a-z]+$/.test(t.topic))topics[t.topic]=(topics[t.topic]??0)+1;
      previous=t.clarify===true;
    }
  }
  sampleLimit=docs.size>500;
  console.log(JSON.stringify({sessions,turns,clarified,fallback,consecutiveClarification,topics,sampleLimit}));
}
