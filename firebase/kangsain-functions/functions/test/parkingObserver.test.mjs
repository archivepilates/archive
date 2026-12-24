import assert from "node:assert/strict";
import test from "node:test";
import {createRequire} from "node:module";
const { inspect, step } = createRequire(import.meta.url)("../src/parking/parkingObserverProof.ts");
const day = "2030-04-01";
const at = clock => Date.parse(day + "T" + clock + ":00+09:00");
const ts = clock => ({toMillis:() => at(clock)});

function sample(type="staff") {
  const plate = "11가1234";
  const rootId = type === "staff" ? "parking_auto_s_mock" : "parking_auto_m_mock";
  const key = rootId + "_recheck_" + at("10:00");
  const vehicle = {ownerType:type, staffId:"s", memberId:"m", studioId:"5330", status:"active",
    vehicleId:"v", carNumber:plate, carNumberLast4:"1234"};
  const base = {...vehicle, expectedCarNumber:plate, attempts:1, source:"core_parking_scheduler",
    dryRun:false, lessonDate:day};
  const root = {...base, jobId:rootId, id:rootId, bookingId:"b1", lectureId:"l1", lectureStartAt:ts("09:00"),
    createdAt:ts("09:36"), completedAt:ts("09:37"), latestRecheckId:key,
    status:"manual_review", reason:"no_entry", result:{carNumberLast4:"1234", metrics:[{name:"car_search",count:0}]}};
  const receipt = store => ({stor_seq:store,inot_seq:42,discount_key:"unit"+store,disc_name:"2시간 할인",
    purchase_seq:store+100, aply_yn:"Y",sum_count:1});
  const attempt = store => ({hours:2,storeSeq:store,product:{discountKey:"unit"+store,discountName:"2시간 할인"},
    ...store===1 ? {status:"applied",appliedDiscountsBefore:[],appliedDiscountsAfter:[receipt(store)]} :
      {status:"already_applied",appliedDiscounts:[receipt(store)]}});
  const child = {...base, jobId:key, id:key, recheckRootId:rootId, previousParkingJobId:rootId, bookingId:"b2",
    lectureId:"l2",lectureStartAt:ts("10:00"),createdAt:ts("10:36"),completedAt:ts("10:37"),
    status:"success",reason:"applied",requestedDiscountHours:4,result:{requestedDiscountHours:4,discountUnitHours:2,
      appliedHours:2,alreadyAppliedHours:2,totalSatisfiedHours:4,attempts:[attempt(1),attempt(2)],
      car:{carNumber:plate,inotSeq:42,parkSeq:3,enterDatetime:day+" 10:01:00"}}};
  const dayJobs = [root,child];
  const bookings = dayJobs.map(j=>({...j,lectureDate:day,appStatus:"reserved",
    parkingStatus:j.status,parkingReason:j.reason,parkingUpdatedAt:j.completedAt}));
  const io = {details:async()=>({bookings,dayJobs,vehicle}), readReceipt:async a=>[receipt(a.storeSeq)]};
  return {root,child,vehicle,io,bookings,dayJobs,receipt,
    run:(clock="10:39")=>inspect(dayJobs,io,at(clock))};
}

for (const owner of ["staff","member"]) test(owner+": next lesson, unique chain, separate credit and new hours",async()=>{
  const f=sample(owner);
  f.bookings.push({...f.bookings[1], bookingId:"other"});
  const result=await f.run();
  assert.equal(result.verified.applied,2);
  assert.equal(result.verified.previous,2);
  assert.equal(result.verified.count,2);
  assert.equal(step({},result,at("10:39")).done,true);
  assert.ok(!JSON.stringify(result).includes(f.vehicle.carNumber));
});

test("only real absence: alternate plate with exact suffix",async()=>{
  const f=sample();
  f.root.reason="staff_vehicle_not_in_parking";
  f.root.result.metrics[0].count=1;
  f.root.result.candidates=[{carNumber:"22가1234"}];
  assert.ok((await f.run()).verified);
  f.root.result.candidates[0].carNumber="22가1235";
  assert.equal((await f.run()).eligible,0);
});

test("closed, manual, test, visitor, pre-cutoff and unmatched vehicles do not verify",async()=>{
  for(const change of [f=>f.root.status="success", f=>f.root.manualParkingRecovery=true,
    f=>f.root.test=true,f=>f.vehicle.isTest=true,f=>f.root.ownerType="visitor",f=>f.root.dryRun=true,
    f=>f.root.createdAt={toMillis:()=>1},f=>f.vehicle.carNumber="22가1234",f=>f.vehicle.staffId="other",
    f=>f.bookings[0].appStatus="cancel",f=>f.bookings[1].appStatus="cancel"]) {
    const f=sample(); change(f);
    const s=await f.run();
    assert.ok(!s.verified && !s.review);
  }
});

test("no next lesson, grace and running cases are quiet; delayed missing check needs repeated evidence",async()=>{
  const f=sample();
  f.dayJobs.pop();
  assert.equal((await f.run("10:29")).pending,1);
  assert.equal((await f.run("11:59")).pending,1);
  const missing=await f.run("12:01");
  assert.equal(missing.review.reason,"missing");
  let state=step({},missing,at("12:01"));
  state=step(state,missing,at("12:31"));
  assert.ok(!state.notice);
  assert.equal(step(state,missing,at("13:01")).done,true);
  f.dayJobs.push({...f.child,status:"running"});
  assert.equal((await f.run()).pending,1);
  f.bookings.pop();
  assert.ok(!(await f.run("14:00")).review);
});

test("continued absence notifies once and does not finish",async()=>{
  const f=sample();
  Object.assign(f.child,{status:"manual_review",reason:"no_entry",result:f.root.result});
  Object.assign(f.bookings[1],{parkingStatus:"manual_review",parkingReason:"no_entry"});
  const s=await f.run();
  const a=step({},s,at("10:39"));
  assert.ok(a.notice && !a.done);
  assert.ok(!step(a,s,at("11:09")).notice);
});

test("duplicate, early, wrong account, wrong entry, wrong booking or receipt never prove success",async()=>{
  for(const change of [f=>f.dayJobs.push({...f.child,id:"duplicate"}),f=>f.child.attempts=2,
    f=>f.child.createdAt=ts("10:29"),f=>f.child.staffId="x",f=>f.bookings[1].parkingStatus="error",
    f=>f.io.readReceipt=async a=>[{...f.receipt(a.storeSeq),inot_seq:43}],
    f=>f.io.readReceipt=async a=>[{...f.receipt(a.storeSeq),sum_count:2}],
    f=>f.io.readReceipt=async a=>[{...f.receipt(a.storeSeq),purchase_seq:0}],
    f=>f.io.readReceipt=async()=>{throw Error("sensitive");}]) {
    const f=sample();change(f);
    const s=await f.run();
    assert.ok(s.review && !s.verified);
    assert.ok(!JSON.stringify(s).includes("sensitive"));
  }
});

test("existing credit alone does not prove a new discount",async()=>{
  const f=sample();
  const a=f.child.result.attempts[0];
  a.status="already_applied";
  a.appliedDiscounts=a.appliedDiscountsAfter;
  f.child.reason=f.bookings[1].parkingReason="already_applied";
  Object.assign(f.child.result,{appliedHours:0,alreadyAppliedHours:4});
  const state=await f.run();
  assert.equal(state.alreadyCovered,1);
  assert.ok(!state.verified);
});

test("idle or transient errors produce no alert",()=>{
  const s=step({}, {eligible:0}, at("10:39"));
  assert.ok(!s.notice && !s.done);
  const error={review:{reason:"source"}};
  const first=step(s,error,at("11:09"));
  assert.ok(!first.notice);
  assert.equal(step(first,{eligible:0},at("11:39")).failures,0);
});
