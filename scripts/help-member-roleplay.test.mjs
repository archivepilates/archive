import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {conversationTurn} from '../help/chatbot/conversation.js';
import {applyNaturalReply,publicNaturalPacket} from '../help/chatbot/public-natural.js';
const now=new Date('2026-11-30T19:00:00+09:00');
const dec=new Date('2026-12-01T00:01:00+09:00');
const rules=JSON.parse(fs.readFileSync(new URL('../help/assets/member-inquiry-guidance.json',import.meta.url)));
const turn=(q,state={},date=now)=>conversationTurn(q,state,{rules,now:date});
const noHolding=text=>assert.doesNotMatch(text,/홀딩|유료 기간 연장|어떤 종류를 이용 중|398,000/u);

test('new visitor: two weekdays survive; compare, then explain each product without inventing a booking',()=>{
  const start=turn('수업 추천해줘');
  const frequency=turn('2',start.state);
  const weekday=turn('월,수',frequency.state);
  const reply=applyNaturalReply(weekday.state,{answer:'어느 시간대가 편하세요?',details:[],link:'none',
    dialogue:{topic:'plan',day:'월',time:null,frequency:2,next:'time'}},now,'월,수');
  assert.deepEqual(reply.state.plan.days,['월','수']);
  const fallback=turn('저녁',reply.state);
  assert.match(fallback.text,/월요일·수요일 저녁.*주 2회/u);
  assert.equal(fallback.localPlanReady,true);
  assert.equal(fallback.state.passProducts,true);
  const invitation=applyNaturalReply(fallback.state,{answer:'주 2회에 맞는 이용권을 비교해드릴까요?',details:[],link:'none',
    dialogue:{topic:'plan',day:'월',time:'저녁',frequency:2,next:'none'}},now,'저녁');
  assert.deepEqual(invitation.choices,['기간권과 횟수권 비교','기간권 설명','횟수권 설명']);
  const comparison=turn('뭐가달라두개가',invitation.state);
  assert.equal(comparison.localProduct,true);
  assert.match(comparison.text,/정해진 주당 횟수.*유효기간 안에 구매한 횟수/su);
  noHolding(comparison.text);
  const fixed=turn('기간권 설명해줘',comparison.state);
  assert.match(fixed.text,/주 2회 기간권/u);
  noHolding(fixed.text);
  const count=turn('횟수권은',fixed.state);
  assert.match(count.text,/횟수권은 정해진 유효기간 안에/u);
  noHolding(count.text);
  const rollover=turn('기간권과 횟수권의 차이',{},dec);
  assert.equal(rollover.localProduct,true);
  assert.doesNotMatch(rollover.text,/11월|원\b/u);
});
test('shift worker: recommend flexibility rather than assuming a fixed booking or forcing a weekday',()=>{
  const first=turn('야근이 불규칙한데 수강권 추천해줘');
  assert.equal(first.localProduct,true);
  assert.match(first.text,/달라진다면 횟수권부터/u);
  const second=turn('주 2회',first.state);
  assert.equal(second.localProduct,true);
  const third=turn('날짜가 매주 바뀌면 어느 쪽이 나아요?',second.state);
  assert.equal(third.localProduct,true);
  assert.match(third.text,/달라진다면 횟수권부터/u);
  noHolding(third.text);
});
test('prospect opening works from start to comparison even when GPT is unavailable',()=>{
  const begin=turn('평일에 근무하고 필라테스 수업 들어보려고 하는데');
  assert.equal(begin.localPlanReady,true);
  assert.match(begin.text,/몇 번/u);
  const frequency=turn('2',begin.state);
  assert.equal(frequency.localPlanReady,true);
  assert.match(frequency.text,/주 2회.*요일/u);
  const weekdays=turn('월,수',frequency.state);
  assert.equal(weekdays.localPlanReady,true);
  assert.deepEqual(weekdays.state.plan.days,['월','수']);
  const time=turn('저녁',weekdays.state);
  assert.match(time.text,/월요일·수요일 저녁.*주 2회/u);
  assert.equal(turn('뭐가달라두개가',time.state).localProduct,true);
});
test('existing holder: ticket type after holding still selects policy, not a purchase',()=>{
  const first=turn('출장 때문에 잠깐 멈춰둘 수 있나요?');
  const second=turn('횟수권이요',first.state);
  assert.equal(second.localProduct,undefined);
  assert.match(second.text,/7일 단위/u);
  const duration=turn('그럼 2주 정도도 될까요?',second.state);
  assert.match(duration.text,/2주는.*7일 단위로 두 번.*직원/u);
  assert.equal(duration.localPolicy,true);
  assert.equal(turn('기간권 홀딩은 어떻게 해요?',{}).state.topic,'holding');
});
test('an introduction does not displace the actual cancellation, trial or directions question',()=>{
  const cancellation=turn('수업 들어보려고 하는데 당일 예약 취소는 어떻게 해요?');
  assert.match(cancellation.text,/고정 예약인가요, 자유 예약인가요/u);
  assert.equal(cancellation.localPolicy,true);
  const trial=turn('필라테스 수업 들어보고 싶은데 체험할 수 있을까요?');
  assert.equal(trial.inquiry,'staff');
  assert.equal(trial.state.topic,'trial');
  const route=turn('필라테스 수업 들어보려고 하는데 어디로 가면 돼요?');
  assert.equal(route.source,'https://archivepilates.com/');
  for(const result of [cancellation,trial,route]){
    assert.equal(result.localPlanReady,undefined);
    assert.doesNotMatch(result.text,/몇 번/u);
  }
  const workingHours=turn('퇴근 시간이 고정이라 필라테스 수업 들어보려고 하는데');
  assert.equal(workingHours.localPlanReady,true);
  assert.match(workingHours.text,/몇 번/u);
});
test('returning member: expired product clarification keeps the renewal context without promising an extension',()=>{
  const first=turn('수강권 기간이 끝났는데 남은 횟수가 좀 있어요. 다시 시작하려면 어떻게 해요?');
  assert.equal(first.localRenewal,true);
  assert.deepEqual(first.choices,['기간권','횟수권']);
  const second=turn('만료된 횟수권이에요',first.state);
  assert.match(second.text,/유료 기간 연장 상담.*담당자/u);
  assert.equal(second.inquiry,'staff');
  assert.match(turn('기간권이요',first.state).text,/유료 기간 연장 대상이 아니/u);
  for(const q of ['내 수강권은 횟수권인데 만료일을 확인하고 싶어요','기간권 만료일은 어디서 확인하나요?']){
    const lookup=turn(q);
    assert.equal(lookup.localRenewal,undefined,q);
    assert.equal(lookup.memberLookup,true,q);
  }
});
test('private records remain local and uncovered December dates do not inherit November slots',()=>{
  const q='내 수강권 잔여 횟수 확인해줘';
  assert.equal(publicNaturalPacket(q,[]),null);
  const first=turn('12/2 저녁 시간표');
  const second=turn('그러면 금요일은요?',first.state);
  assert.equal(second.timetable,undefined);
  assert.match(second.text,/회원 앱/u);
});
