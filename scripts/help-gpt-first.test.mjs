import assert from 'node:assert/strict';
import test from 'node:test';
import {applyNaturalReply,publicNaturalPacket,rememberPublicExchange,requestNaturalReply,supportsNaturalChat} from '../help/chatbot/public-natural.js';

const context={topic:'plan',frequency:2,day:null,time:'저녁',next:'day'};
const now=new Date('2026-11-30T19:00:00+09:00');

test('negotiates structured version without breaking an older server or basic mode',async()=>{
  for(const [value,expected] of [[{natural:true,version:4},4],[{natural:true},3],[{natural:false},0]]){
    assert.equal(await supportsNaturalChat(async url=>{
      assert.equal(url,'/api/public-chat-intent?capabilities=natural&version=4');
      return Response.json(value);
    }),expected);
  }
});

test('render only bounded public preferences and keep short local fallback working',async()=>{
  const packet=publicNaturalPacket('두 번 정도요',[],{version:4,dialogue:context});
  assert.deepEqual(packet.dialogue,context);
  const safe={ok:true,answer:'주 두 번, 저녁에 다니고 싶으시군요. 어느 요일이 좋아요?',link:'none',details:[],scheduleDay:null,dialogue:context};
  const reply=await requestNaturalReply(packet,new AbortController(),async()=>Response.json(safe));
  const result=applyNaturalReply({},reply,now,packet.question);
  assert.deepEqual(result.state,{topic:'plan',plan:{frequency:2,time:'저녁'},context:''});
  assert(result.choices.includes('수요일'));
  assert.equal(await requestNaturalReply(packet,new AbortController(),async()=>Response.json({...safe,dialogue:{...context,frequency:8}})),null);
  assert.equal(await requestNaturalReply(packet,new AbortController(),async()=>Response.json({...safe,dialogue:undefined})),null);
  assert.equal(publicNaturalPacket('제 연락처는 010-1234-5678',[],{version:4,dialogue:context}),null);
  assert.deepEqual(rememberPublicExchange(packet,'저는 김가람입니다'),[]);
  assert.equal(rememberPublicExchange(packet,safe.answer).length,2);
});

test('a model cannot display a November link or table for December',()=>{
  const reply={answer:'공개 예정표에서 알아볼 수 있어요.',link:'schedule',details:[],scheduleDay:'수',
    dialogue:{...context,topic:'schedule',day:'수',next:'none'}};
  for(const q of ['그럼 수요일은요?','이번 주 수요일','12/2 저녁','12월 2일']){
    const result=applyNaturalReply({},reply,now,q);
    assert.equal(result.source,undefined);
    assert.equal(result.timetable,undefined);
    assert.match(result.text,/확인된 월간 예정표가 없어요/);
  }
});
