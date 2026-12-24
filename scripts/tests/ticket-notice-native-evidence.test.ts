import assert from "node:assert/strict";
import test from "node:test";
import type { AlimtalkCandidateDoc } from "../../firebase/kangsain-functions/functions/src/types/models";
import { nativeTicketNoticeKey, ticketNoticeNativeBinding, readVerifiedTicketNoticeEvidence, ticketNoticeNativeFactsAgree, NATIVE_TRANSPORT_AGE_MS } from "../../firebase/kangsain-functions/functions/src/alimtalk/ticketNoticeNativeEvidence";
import { selectDailyAlimtalkCandidates } from "../../firebase/kangsain-functions/functions/src/alimtalk/dailyCandidateSelection";

const today="2026-12-24", now=Date.parse(today+"T13:00:00+09:00");
const base={candidateId:"ticket_a",studioId:"5330",memberId:"12345",memberName:"테스트회원",memberPhone:"01012345678",
 type:"ticket_expiring",templateCode:"fake",sourceDate:today,payload:{ticketName:"10주(주2회)",ticketId:"",userTicketId:"",remainingCount:"",remainingDays:"10",expiresAt:"2027. 1. 3.",renewalCaseId:"case1"}} as unknown as AlimtalkCandidateDoc;
const ticket={memberId:"12345",studioId:"5330",userTicketId:"10101",productId:"123",title:"10주(주2회)",availableClassType:"G",availabilityStartAt:"2026-10-26",expireAt:"2027-01-17",active:true,usable:true,cancelled:false,refunded:false,remainingCoupon:null};
const current={...base,payload:{...base.payload,expiresAt:"2027. 1. 3.",remainingDays:"10"}};
const valid={...ticket,expireAt:"2027-01-03"};
const proof=(candidate:AlimtalkCandidateDoc, extra={})=>({version:1,status:"verified",binding:ticketNoticeNativeBinding(candidate),observedAt:new Date(now-500).toISOString(),nativeMemberId:"12345",userTicketId:"10101",productId:"123",...extra});
test("both stale Excel aliases fail current native expiry, not just duplicated row",()=>{
 assert.equal(ticketNoticeNativeFactsAgree(base,ticket),false);
 assert.equal(ticketNoticeNativeFactsAgree({...base,candidateId:"ticket_b",payload:{...base.payload,renewalCaseId:"case2"}},ticket),false);
 assert.equal(ticketNoticeNativeFactsAgree(current,valid),true);
});
test("valid count case with mirror Excel member ID binds to unique native issuance",()=>{
 const c={...base,memberId:"excel_test",type:"remaining_low",payload:{...base.payload,remainingCount:"4"}} as AlimtalkCandidateDoc;
 assert.equal(ticketNoticeNativeFactsAgree(c,{...valid,remainingCoupon:4}),true);
 assert.equal(ticketNoticeNativeFactsAgree(c,{...valid,remainingCoupon:5}),false);
 assert.ok(readVerifiedTicketNoticeEvidence(c,proof(c),now));
});
test("reject wrong member, product, issued ID, terminal, inactive, future, instructor",()=>{
 for(const changed of [{memberId:"999"},{active:false},{usable:false},{cancelled:true},{refunded:true},{availabilityStartAt:"2026-12-25"},{availableClassType:"I"},{title:"강사레슨"}])
   assert.equal(ticketNoticeNativeFactsAgree(base,{...valid,...changed}),false);
 assert.equal(ticketNoticeNativeFactsAgree({...base,payload:{...base.payload,userTicketId:"999"}},valid),false);
 assert.equal(ticketNoticeNativeFactsAgree({...base,payload:{...base.payload,ticketId:"999"}},valid),false);
});
test("native proof is snapshot/day/identity-bound, expires before transport, never accepts mismatch",()=>{
 assert.ok(readVerifiedTicketNoticeEvidence(base,proof(base),now,NATIVE_TRANSPORT_AGE_MS));
 for(const changed of [{status:"mismatch"},{status:"unverified"},{nativeMemberId:"900"},{userTicketId:"excel_abc"},{productId:""},{observedAt:new Date(now+1).toISOString()},{observedAt:new Date(now-120001).toISOString()}])
   assert.equal(readVerifiedTicketNoticeEvidence(base,proof(base,changed),now,NATIVE_TRANSPORT_AGE_MS),undefined);
 assert.equal(readVerifiedTicketNoticeEvidence({...base,payload:{...base.payload,expiresAt:"2027. 1. 5."}},proof(base),now),undefined);
 assert.equal(readVerifiedTicketNoticeEvidence({...base,memberPhone:"01099999999"},proof(base),now),undefined);
 assert.equal(readVerifiedTicketNoticeEvidence({...base,candidateId:"ticket_other"},proof(base),now),undefined);
});
test("native issuance identity survives changed candidate/case/profile, not different issuance",()=>{
 const a=readVerifiedTicketNoticeEvidence(base,proof(base),now)!;
 const other={...base,memberId:"excel_test",candidateId:"ticket_b",payload:{...base.payload,renewalCaseId:"case_other"}};
 const b=readVerifiedTicketNoticeEvidence(other,proof(other),now)!;
 assert.equal(nativeTicketNoticeKey(base,a),nativeTicketNoticeKey(other,b));
 assert.notEqual(nativeTicketNoticeKey(other,b),nativeTicketNoticeKey(other,{...b,userTicketId:"10102"}));
});
test("count and expiry same verified issued ID suppress only one; separate issued IDs not conflated by case",()=>{
 const a={...base,payload:{...base.payload,userTicketId:"10101"}};
 const b={...a,candidateId:"ticket_b",type:"remaining_low",payload:{...a.payload,renewalCaseId:"other"}} as AlimtalkCandidateDoc;
 assert.deepEqual(selectDailyAlimtalkCandidates([a,b]).selected.map(c=>c.candidateId),["ticket_b"]);
 const c={...b,payload:{...b.payload,userTicketId:"10102",renewalCaseId:"case1"}};
 assert.equal(selectDailyAlimtalkCandidates([a,c]).selected.length,2);
});

import { selectVerifiedTicketNoticeCohort, claimNativeTicketNoticeTransport } from "../../firebase/kangsain-functions/functions/src/alimtalk/ticketNoticeNativeGuard";
import { db } from "../../firebase/kangsain-functions/functions/src/config/firebase";
import { refs } from "../../firebase/kangsain-functions/functions/src/firestore/refs";
test("roster drops two unverifiable rows, preserves distinct real passes and selects only one verified alias",()=>{
 const alias={...base,memberId:"excel_test",candidateId:"ticket_b",payload:{...base.payload,renewalCaseId:"case2"}};
 const c={...base,candidateId:"ticket_c",payload:{...base.payload,renewalCaseId:"case3"}};
 const survey={...base,candidateId:"survey",type:"group_survey"} as AlimtalkCandidateDoc;
 const map=new Map([[base.candidateId,readVerifiedTicketNoticeEvidence(base,proof(base),now)!],
 [alias.candidateId,readVerifiedTicketNoticeEvidence(alias,proof(alias),now)!],
 [c.candidateId,readVerifiedTicketNoticeEvidence(c,proof(c,{userTicketId:"10102"}),now)!]]);
 const selected=selectVerifiedTicketNoticeCohort([base,alias,c,survey],map);
 assert.deepEqual(selected.selected.map(x=>x.candidateId),["ticket_a","ticket_c","survey"]);
 assert.deepEqual(selectVerifiedTicketNoticeCohort([base,alias,survey],new Map()).selected.map(x=>x.candidateId),["survey"]);
});
test("transaction serializes same issuance across count/expiry aliases and blocks stale or wrong leases",async()=>{
 const rows = new Map<string,any>();
 const oldRun=db.runTransaction, oldCandidates=refs.alimtalkCandidates, oldCollection=db.collection, oldNow=Date.now;
 const doc=(path:string)=>({path});
 const collection=(name:string)=>({doc:(id:string)=>doc(name+"/"+id)});
 const a={...base,status:"processing" as const,queueLeaseId:"lease1"};
 const b={...a,candidateId:"ticket_b",memberId:"excel_test",queueLeaseId:"lease2",type:"remaining_low" as const,payload:{...a.payload,renewalCaseId:"case2"}};
 const c={...b,candidateId:"ticket_c",queueLeaseId:"lease3"};
 const save=(row:typeof a,extra={})=>{rows.set("alimtalkCandidates/"+row.candidateId,row);rows.set("alimtalkTicketNoticeNativeEvidence/"+row.candidateId,proof(row,extra));};
 let tail=Promise.resolve<unknown>(null);
 try {
  Date.now=()=>now; refs.alimtalkCandidates=(()=>collection("alimtalkCandidates")) as any; db.collection=collection as any;
  db.runTransaction=((fn:any)=>{const next=tail.then(()=>fn({
   get:async(ref:{path:string})=>({exists:rows.has(ref.path),data:()=>rows.get(ref.path)}),
   create:(ref:{path:string},value:unknown)=>{assert.ok(!rows.has(ref.path));rows.set(ref.path,value);}
  }));tail=next.catch(()=>null);return next;}) as any;
  save(a);save(b);
  const result=await Promise.allSettled([claimNativeTicketNoticeTransport(a),claimNativeTicketNoticeTransport(b)]);
  assert.equal(result.filter(r=>r.status==="fulfilled").length,1);
  assert.match(String((result.find(r=>r.status==="rejected") as PromiseRejectedResult).reason),/already_claimed/);
  save(c,{userTicketId:"10102",observedAt:new Date(now-120001).toISOString()});
  await assert.rejects(claimNativeTicketNoticeTransport(c),/source_unverified/);
  save(c,{userTicketId:"10102"});
  await assert.rejects(claimNativeTicketNoticeTransport({...c,queueLeaseId:"wrong"} as typeof c),/source_unverified/);
  await claimNativeTicketNoticeTransport(c);
 } finally {db.runTransaction=oldRun;refs.alimtalkCandidates=oldCandidates;db.collection=oldCollection;Date.now=oldNow;}
});
