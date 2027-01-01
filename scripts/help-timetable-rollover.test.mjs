import assert from 'node:assert/strict';
import test from 'node:test';
import {conversationTurn} from '../help/chatbot/conversation.js';
import {applyNaturalReply} from '../help/chatbot/public-natural.js';
import {publicMonths} from '../help/chatbot/content.js';
import {timetables,decemberTimetable} from '../help/chatbot/timetable.js';
import {recommendClasses} from '../help/chatbot/recommendation.js';
import {timetableTimes} from './build-help-public-chat-evidence.mjs';

const eve=new Date('2026-12-31T14:59:59Z'),jan=new Date('2026-12-31T15:01:00Z');
const choices={time:'weekdayEvening',goal:'routine',intensity:'gentle'};
const turn=(q,now=jan)=>conversationTurn(q,{},{now});
const natural=(q,now=jan)=>applyNaturalReply({},{link:'schedule',answer:'20:00',details:[]},now,q);
const price={...publicMonths.find(m=>m.end==='2026-12-31'),start:'2027-01-01',end:'2027-01-31',label:'1월'};
const schedule={...decemberTimetable,endDate:price.end,title:'1월 테스트'};

function fixture(t,months,tables){
  const originalMonths=publicMonths.splice(0,publicMonths.length,...months);
  const originalTables=timetables.splice(0,timetables.length,...tables);
  t.after(()=>{
    publicMonths.splice(0,publicMonths.length,...originalMonths);
    timetables.splice(0,timetables.length,...originalTables);
  });
}

test('price-only month keeps prices and sends both schedule paths and recommendations to app',t=>{
  fixture(t,[price],[decemberTimetable]);
  assert.match(turn('1월 수강료').text,/398,000원/);
  assert.deepEqual(timetableTimes(price.end),[]);
  for(const q of ['오늘 시간표','신정에 수업 있나요?','1월 1일 시간표','1/1 시간표']){
    for(const reply of [turn(q),natural(q)]){
      assert.equal(reply.timetable,undefined);
      assert.equal(reply.scheduleClosed,undefined);
      assert.match(reply.text,/회원 앱/);
      assert.doesNotMatch(reply.text,/20:00|휴무/);
    }
  }
  assert.deepEqual(recommendClasses(choices,jan).classes,[]);
});
test('published months support timetable cards and recommendations without inferring a holiday closure',t=>{
  fixture(t,[price],[schedule]);
  for(const q of ['오늘 시간표','신정 시간표','1월 8일 시간표']){
    assert.equal(turn(q).timetable.selectedDay,'금');
    assert.equal(natural(q).timetable.title,schedule.title);
  }
  assert.equal(timetableTimes(price.end).length,7);
  assert.equal(recommendClasses(choices,jan).classes.length,2);
  for(const q of ['내일 시간표','1월 2일 시간표','신정 시간표'])assert.match(turn(q,eve).text,/회원 앱/);
});
test('confirmed exceptions work alone, including named holidays and across month boundaries',t=>{
  fixture(t,[],[]);
  const now=new Date('2026-11-30T12:00:00Z');
  for(const q of ['12월 25일 시간표','크리스마스에 수업 있나요?','2026-12-25 시간표']){
    for(const reply of [turn(q,now),natural(q,now)]){
      assert.equal(reply.scheduleClosed,true);
      assert.equal(reply.timetable,undefined);
    }
  }
  for(const q of ['12월 18일 시간표','12월 25일 목요일 시간표','12월 25일 또는 12월 26일 시간표']){
    assert.equal(turn(q,now).scheduleClosed,undefined);
  }
});
