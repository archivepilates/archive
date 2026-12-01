import test from 'node:test';
import assert from 'node:assert/strict';
import {conversationTurn} from '../help/chatbot/conversation.js';
import {supportsNaturalChat,applyNaturalReply} from '../help/chatbot/public-natural.js';
const nov=new Date('2026-11-30T20:00:00+09:00'), dec=new Date('2026-12-01T00:01:00+09:00');
const turn=(q,state={},now=nov)=>conversationTurn(q,state,{now});

test('a failed GPT availability check is retryable, an explicit disabled response is not',async()=>{
  assert.equal(await supportsNaturalChat(async()=>{throw new Error('temporary connection failure');}),null);
  assert.equal(await supportsNaturalChat(async()=>new Response('',{status:503})),null);
  assert.equal(await supportsNaturalChat(async()=>Response.json({natural:false})),0);
  assert.equal(await supportsNaturalChat(async()=>Response.json({natural:true,version:4})),4);
});
test('quoted visitor conversation still works entirely in basic mode',()=>{
  const greet=turn('하이하이');
  assert.match(greet.text,/안녕하세요/);
  assert.equal(turn('하이하이 수강료').topic,'pricing');
  const start=turn('운동계획',greet.state);
  const frequency=turn('4',start.state);
  const day=turn('평일',frequency.state);
  assert.match(day.text,/평일.*주 4회.*어느 시간대/su);
  const pricing=turn('수강료',day.state);
  const cheap=turn('가장저렴한거',pricing.state);
  assert.match(cheap.text,/결제 총액.*8회.*200,000원.*주 4회/su);
  assert.match(turn('회당 제일 싼 수강권은?',pricing.state).text,/주 3회.*회당 19,000원/u);
  const value=turn('뭐가 가장 합리적이야',cheap.state);
  assert.match(value.text,/주 4회.*약 16회.*20회권/su);
  const goal=turn('다이어트',value.state);
  assert.match(goal.text,/체중 관리.*평일.*주 4회.*어느 시간대/su);
  assert.doesNotMatch(goal.text,/\d+일 만에|감량해요/u);
});
test('pricing follow-ups do not show expired or unverified month figures',()=>{
  for(const [q,date] of [['수강료',new Date('2027-01-01T00:00:00+09:00')],['12월 수강료',nov],['2027년 수강료',nov]]){
    const base=turn(q,{},date);
    const cheap=turn('가장 저렴한 거',base.state,date);
    assert.match(cheap.text,/현재 적용되는 수강료를 확인하지/u);
    assert.doesNotMatch(cheap.text,/200,000원/u);
  }
});
test('price comparison stays in the requested lesson type',()=>{
  for(const q of ['개인 수강료 중 가장 저렴한 거 알려줘','듀엣 수강료 가장 싼 게 뭐야?']){
    assert.doesNotMatch(turn(q).text,/200,000원|그룹 횟수권 8회/u);
  }
  const scope=turn('듀엣 수강료',{}).state;
  assert.doesNotMatch(turn('가장 저렴한 거',scope).text,/200,000원|그룹 횟수권 8회/u);
  assert.match(turn('그룹 수강권 중 가장 저렴한 거',scope).text,/그룹 횟수권 8회/u);
});
test('AI wording preserves band and weekly frequency when switching topics',()=>{
  const s={topic:'plan',plan:{frequency:4,band:'평일'}};
  const a=applyNaturalReply(s,{answer:'공식 가격을 볼까요?',details:[],link:'pricing',
    dialogue:{topic:'pricing',frequency:null,time:null,day:null,next:'none'}},nov,'수강료');
  assert.deepEqual(a.state.plan,{frequency:4,band:'평일'});
  assert.match(turn('가장 저렴한 거',a.state).text,/주 4회/u);
});
