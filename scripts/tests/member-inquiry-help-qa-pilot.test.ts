import test from 'node:test';
import assert from 'node:assert/strict';
import {Timestamp} from '../../firebase/kangsain-functions/functions/node_modules/firebase-admin/lib/firestore';
import {createHelpQaTranscriptHandler,helpQaSource,helpQaClientSource,helpQaStore,parseHelpQaCommand,HELP_QA_CONSENT} from '../../firebase/kangsain-functions/functions/src/memberInquiries/helpQaTranscript';

const now=Date.parse('2026-11-30T14:00:00Z');
const session='6293817a-d577-481c-9243-afb08fbd02ff';
const network='192.0.2.4';
const body={action:'record',consent:HELP_QA_CONSENT,session,step:1,question:'가격은 얼마예요?',answer:'공개 가격이에요.',mode:'official',topic:'pricing',clarify:false};
test('strict voluntary consent schema rejects contact, health, member, authentication and surplus fields',()=>{
  assert.ok(parseHelpQaCommand(body));
  for(const question of ['월요일','화요일','수욜','주 2회','두 번','4회','저녁','월·수']){
    assert.ok(parseHelpQaCommand({...body,question}),question);
  }
  for(const question of ['김가람','123456','010-1234-5678','저는 김가람입니다','거북목이 있는데','내 수강권 며칠 남았어요?','회원 인증할게요','demo@example.com']){
    assert.equal(parseHelpQaCommand({...body,question}),null,question);
  }
  for(const bump of [{consent:false},{session:'member-123'},{step:41},{answer:'개인 수강 이력'},{memberId:'secret'}]){
    assert.equal(parseHelpQaCommand({...body,...bump}),null);
  }
  const schedule={period:'2026.11.01~11.30',day:'월',slots:[{time:'11:30',staff:'EY'}]};
  assert.ok(parseHelpQaCommand({...body,schedule}));
  assert.equal(parseHelpQaCommand({...body,schedule:{...schedule,slots:[{time:'11:30',staff:'강사 이름'}]}}),null);
});
function fakeDb(){
  const docs=new Map<string,any>([['helpQaPilotControl/active',{enabled:true,consent:HELP_QA_CONSENT,startedAt:Timestamp.fromMillis(now-1000),endsAt:Timestamp.fromMillis(now+50000),limiterKey:"ab".repeat(32)}]]);
  const snap=(key:string)=>({exists:docs.has(key),data:()=>docs.get(key),get:(field:string)=>docs.get(key)?.[field]});
  const fake={collection:(name:string)=>({doc:(id:string)=>({key:name+'/'+id,get:async()=>snap(name+'/'+id)})}),
    runTransaction:async (run:any)=>run({get:async(ref:any)=>snap(ref.key),set:(ref:any,value:any,options:any)=>docs.set(ref.key,options?.merge?{...docs.get(ref.key),...value}:value),
      create:(ref:any,value:any)=>{assert.equal(docs.has(ref.key),false);docs.set(ref.key,value);}})};
  return {store:helpQaStore(fake as any),docs};
}
test('never records before a start, idempotently groups turns, and withdrawal removes content and rejects later writes',async()=>{
  const {store,docs}=fakeDb(),key='helpQaPilotSessions/'+session;
  const record=parseHelpQaCommand(body)!;
  assert.equal(await store.apply(record,now,network),'closed');
  assert.equal(await store.apply({action:'start',session},now,network),'started');
  assert.equal(await store.apply(record,now,network),'recorded');
  assert.equal(await store.apply(record,now,network),'duplicate');
  assert.equal(docs.get(key).turns['1'].question,body.question);
  assert.equal(docs.get(key).expireAt.toMillis(),now+20*86400000);
  assert.equal(await store.apply({action:'withdraw',session},now,network),'withdrawn');
  assert.deepEqual(Object.keys(docs.get(key)).sort(),['expireAt','withdrawn']);
  assert.equal(await store.apply(record,now,network),'closed');
  assert.equal((await store.status(now+50001)).active,false);
});
test('HTTP handler declines non same-origin and does not pass sensitive content to Firestore',async()=>{
  const {store}=fakeDb(),handler=createHelpQaTranscriptHandler(store,()=>now);
  const send=async(method:string,value:any,source='same-origin')=>{
    let status=0,result:any;
    const res={set:()=>res,status:(v:number)=>{status=v;return res;},json:(v:any)=>result=v};
    await handler({method,ips:['192.0.2.4'],rawBody:Buffer.from(JSON.stringify(value)),body:value,is:()=>true,
      get:(key:string)=>key==='origin'?'https://help.archivepilates.com':source} as any,res);
    return {status,result};
  };
  assert.equal((await send('GET',{})).result.enabled,true);
  assert.equal((await send('POST',{action:'start',session,consent:HELP_QA_CONSENT},'cross-site')).status,403);
  assert.equal((await send('POST',{...body,answer:'010-1234-5678'})).status,400);
  assert.equal((await send('POST',{action:'start',session,consent:HELP_QA_CONSENT})).status,200);
  assert.equal((await send('POST',body)).status,200);
});


test('normalizes network partitions and keeps one partition and action from exhausting others',async()=>{
  assert.equal(helpQaSource('::ffff:192.0.2.4'),network);
  assert.equal(helpQaSource('::ffff:c000:0204'),network);
  assert.equal(helpQaSource('2001:db8:1234:5678::1'),helpQaSource('2001:db8:1234:5678::2'));
  assert.notEqual(helpQaSource('2001:db8:1234:5678::1'),helpQaSource('2001:db8:1234:5679::1'));
  assert.equal(helpQaSource('not-an-address'),null);
  const sharedHops=['198.51.100.5','203.0.113.9'];
  assert.equal(helpQaClientSource([network,...sharedHops]),network);
  assert.equal(helpQaClientSource(['192.0.2.5',...sharedHops]),'192.0.2.5');
  assert.equal(helpQaClientSource([]),null);
  const {store,docs}=fakeDb();
  const random=(i:number)=>"6293817a-d577-481c-9243-"+String(i).padStart(12,"0");
  for(let i=0;i<16;i++)assert.equal(await store.apply({action:"start",session:random(i)},now,network),"started");
  assert.equal(await store.apply({action:"start",session:random(20)},now,network),"limited");
  assert.equal(await store.apply({action:"start",session:random(21)},now,"192.0.2.5"),"started");
  assert.equal(await store.apply(parseHelpQaCommand({...body,session:random(0)})!,now,network),"recorded");
  assert.equal(await store.apply({action:"withdraw",session:random(0)},now,null),"withdrawn");
  const limits=[...docs.entries()].filter(([key])=>key.includes("/quota_"));
  assert.equal(limits.length,2);
  assert.ok(limits.some(([,v])=>v.starts===16&&v.turns===1));
  assert.ok(!JSON.stringify(limits).includes("192.0.2."));
});
