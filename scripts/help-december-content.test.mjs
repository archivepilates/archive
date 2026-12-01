import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {conversationTurn} from '../help/chatbot/conversation.js';
import {applyNaturalReply} from '../help/chatbot/public-natural.js';
import {publishedTimetable} from '../help/chatbot/timetable.js';
import {sourceDecember} from '../help/chatbot/content.js';

const nov=new Date('2026-11-30T14:59:59Z'), dec=new Date('2026-11-30T15:00:00Z');
const late=new Date('2026-12-31T14:59:59Z'), jan=new Date('2026-12-31T15:00:00Z');
const turn=(q,now=dec,state={})=>conversationTurn(q,state,{now});

test('December prices and promotion terms are separate and use the exact public page',()=>{
  const regular=turn('12월 수강료 알려줘');
  assert.match(regular.text,/12월 명지점 정규 그룹 수강료.*398,000원/su);
  assert.doesNotMatch(regular.text,/198,000|870,000/u);
  assert.equal(regular.source,sourceDecember);
  for(const now of [dec,late]){
    const promo=turn('12월 프로모션 있나요?',now);
    assert.equal(promo.localProduct,true);
    assert.equal(promo.source,sourceDecember);
    assert.match(promo.text,/198,000원.*6주.*90일 이상.*선착순 10명.*570,000원.*4개월.*2027년 1월 31일.*14일.*직원/su);
    assert.doesNotMatch(promo.text,/870,000|선착순 20명/u);
  }
  assert.match(turn('겨울 루틴 30회 가격').text,/570,000원/u);
  assert.doesNotMatch(turn('겨울 루틴 30회 가격').text,/198,000원/u);
  assert.doesNotMatch(turn('듀엣 프로모션').text,/198,000|570,000/u);
  for(const question of ['11월 프로모션','블랙프라이데이 가격','1월 수강료','12월과 1월 수강료']){
    const reply=turn(question);
    assert.equal(reply.source,undefined);
    assert.doesNotMatch(turn('그럼 가장 저렴한 건?',dec,reply.state).text,/198,000|200,000|398,000/u);
  }
  assert.equal(turn('12월 프로모션',nov).source,undefined);
  assert.equal(turn('12월 프로모션',jan).source,undefined);
});

test('the December timetable is the published image and new Friday list, not November availability',()=>{
  const reply=turn('12월 시간표 보여줘');
  assert.equal(reply.source,sourceDecember);
  assert.equal(reply.timetable.title,'12월 명지점 시간표');
  const friday=turn('금요일엔요?',dec,reply.state);
  assert.deepEqual(friday.timetable.byDay.금.slice(-3),[['17:30','유리'],['19:00','유리'],['20:00','유리']]);
  assert.equal(friday.timetable.selectedDay,'금');
  assert.match(reply.text,/예정표.*남은 자리.*회원 앱/u);
  assert.equal(publishedTimetable('11월 시간표',dec),null);
  assert.equal(publishedTimetable('12월 32일 시간표',late),null);
  assert.equal(publishedTimetable('내일 시간표',late),null);
  assert.equal(publishedTimetable('오늘 시간표',jan),null);
  const raw=readFileSync(new URL('../help'+reply.timetable.image.src,import.meta.url));
  assert.equal(createHash('sha256').update(raw).digest('hex'),'4b77a642e70c79c535f424332a6eeef6c4ae3ef4341afe065a584262c595968f');
  const answer=applyNaturalReply({}, {link:'schedule',scheduleDay:'수',details:[],answer:'공개 시간표예요.'},dec,'12월 2일 시간표');
  assert.equal(answer.source,sourceDecember);
  assert.equal(answer.timetable.selectedDay,'수');
});

test('Christmas closure overrides dated timetable and follow-ups but leaves other Fridays intact',()=>{
  const now=new Date('2026-12-02T00:00:00Z');
  const control=turn('12월 18일 금요일 시간표 알려줘',now);
  assert.equal(control.timetable.byDay.금.length,9);
  for(const q of ['12월 25일 시간표 알려줘','2026-12-25 금요일 시간표','그럼 25일은요?']){
    const reply=turn(q,now,control.state);
    assert.equal(reply.scheduleClosed,true);
    assert.equal(reply.timetable,undefined);
    assert.match(reply.text,/12월 25일.*휴무.*수업이 없어요/);
    const ai=applyNaturalReply(control.state,{link:'schedule',scheduleDay:'금',details:['20:00'],answer:'열어요.'},now,q);
    assert.equal(ai.scheduleClosed,true);
    assert.equal(ai.timetable,undefined);
    assert.doesNotMatch(ai.text,/20:00|열어요/);
    assert.equal(ai.source,reply.source);
  }
  assert.equal(turn('오늘 시간표',new Date('2026-12-24T15:00:00Z')).scheduleClosed,true);
  assert.equal(turn('내일 시간표',new Date('2026-12-24T00:00:00Z')).scheduleClosed,true);
  assert.equal(turn('크리스마스에 수업 있나요?',now).scheduleClosed,true);
  assert.equal(turn('12월 25일에 수업 있나요?',now).scheduleClosed,true);
  assert.equal(turn('성탄절에 쉬나요?',now).scheduleClosed,true);
  assert.equal(turn('12월 크리스마스에 수업 있나요?',now).scheduleClosed,true);
  assert.equal(turn('12월 성탄절에 쉬나요?',now).scheduleClosed,true);
  assert.equal(turn('2027년 12월 크리스마스에 수업 있나요?',now).scheduleClosed,undefined);
  assert.equal(turn('크리스마스 이브 12월 24일 시간표',now).scheduleClosed,undefined);
  assert.equal(turn('12월 24일 시간표',now).timetable.selectedDay,'목');
  assert.equal(turn('12월 시간표',new Date('2026-12-24T15:00:00Z')).timetable.title,'12월 명지점 시간표');
});
