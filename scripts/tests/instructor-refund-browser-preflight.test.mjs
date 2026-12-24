import test from "node:test";
import assert from "node:assert/strict";
import {previewBoundInstructorRefundDialog, identifyInstructorRefundPaymentRow} from "../lib/instructor-lesson-cancellation-browser.mjs";

test("previews and dismisses the exact form; never clicks confirm", async () => {
  const clicks=[];
  const mk = (role,name) => ({ count: async()=>1, click:async()=> {assert.notEqual(name,"확인"); clicks.push(name);} });
  const form={count:async()=>1,waitFor:async()=>{},getByRole:(role,{name,exact})=>{assert.equal(exact,true); return mk(role,name);}};
  const ticket={count:async()=>1,getByRole:(role,{name,exact})=>{assert.equal(name,"환불");assert.equal(exact,true);return mk(role,name);}};
  const page={getByRole:(role,opts)=>role==="heading"?opts.name:{filter:({has})=>has==="수강권 환불"?form:ticket}};
  assert.deepEqual(await previewBoundInstructorRefundDialog(page,{memberName:"테스트"}, "123"),{userTicketId:"123",formOpened:true,submitted:false});
  assert.deepEqual(clicks,["환불","취소"]);
});

test("receipt proof needs exactly one exact matching issuance and timely card refund", () => {
  const a=["2026.12.01 13:00:00","발급","카드","80,000","0"];
  const b=["2026.12.18 00:46:54","환불","카드","-80,000","0"];
  const check=(rows,since="2026-12-17T15:46:54.650Z")=>identifyInstructorRefundPaymentRow(rows,"123",80000,since);
  assert.equal(check([a,b]).evidenceKey, check([b,a]).evidenceKey);
  assert.equal(check([a,b,b]),null);
  assert.equal(check([a,[...b.slice(0,4),"1"]]),null);
  assert.equal(check([a,b],"2026-12-17T15:46:55Z"),null);
});
