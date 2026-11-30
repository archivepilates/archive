import test from 'node:test';
import assert from 'node:assert/strict';
import {testTurn} from '../help/chatbot/qa-pilot.js';

test('public test capture keeps rendered answer and mode but rejects protected turns',()=>{
  assert.deepEqual(testTurn('가장 저렴한 수강권은?',{text:'공개 가격을 확인해 주세요.',state:{topic:'pricing'},officialOnly:true}),
    {question:'가장 저렴한 수강권은?',answer:'공개 가격을 확인해 주세요.',topic:'pricing',mode:'official',clarify:false});
  for(const q of ['저는 김가람입니다','제 전화 010-1234-5678입니다','거북목에 도움 되나요','내 수강권 몇 회 남았어요?','인증번호 123456']){
    assert.equal(testTurn(q,{text:'확인해 주세요.'}),null,q);
  }
  for(const flag of ['hideInput','memberPrivate','memberLookup','memberIntent']){
    assert.equal(testTurn('시간표',{text:'공개 답변',[flag]:true}),null,flag);
  }
});


test('stores schedule period, selected day, times and authorized public instructor codes only',()=>{
  const turn=testTurn('월요일 시간표',{text:'명지점 월간 예정표예요.',timetable:{
    selectedDay:'월',period:'2026.11.01~11.30',byDay:{월:[['17:30','은영 · 유리'],['18:30','알 수 없는 이름']]}}});
  assert.deepEqual(turn.schedule,{period:'2026.11.01~11.30',day:'월',slots:[{time:'17:30',staff:'EY'},{time:'18:30',staff:''}]});
  assert.ok(!JSON.stringify(turn).includes('알 수 없는 이름'));
});
