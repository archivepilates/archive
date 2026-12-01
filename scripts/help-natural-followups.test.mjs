import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import {conversationTurn} from '../help/chatbot/conversation.js';
import {applyNaturalReply,publicNaturalPacket} from '../help/chatbot/public-natural.js';
import {publishedTimetable} from '../help/chatbot/timetable.js';

const last=new Date('2026-11-30T14:59:59Z');
const next=new Date('2026-11-30T15:00:00Z');
const tuesday=new Date('2026-11-24T03:00:00Z');
const rules=JSON.parse(fs.readFileSync(new URL('../help/assets/member-inquiry-guidance.json',import.meta.url)));
const turn=(q,state={},now=last)=>conversationTurn(q,state,{now,rules});
const mockSchedule={link:'schedule',scheduleDay:'수',answer:'수요일 공개 시간표를 확인해 주세요.',details:[]};
const appOnly=x=>{
  assert.equal(x.timetable,undefined);
  assert.equal(x.source,undefined);
  assert.equal(x.appGuide,'https://archivepilates.notion.site/studiomate');
  assert.doesNotMatch(x.text,/11월|수요일 공개 시간표를 확인/);
};

test('late November dates and short weekdays cannot show an uncovered month',()=>{
  const cases=['수요일은요?','수욜','이번 주 수요일','다음 주 수요일','12월 2일 저녁','12/2 수요일',
    '12. 2. 수요일','2026-12-02','모레','다음 달 시간표','주말','12월 일정','12-02','11월 31일'];
  for(const q of cases){
    assert.equal(publishedTimetable(q,last),null,q);
    appOnly(applyNaturalReply({},mockSchedule,last,q));
  }
  assert.equal(publishedTimetable('11/30',last).selectedDay,'월');
  assert.equal(publishedTimetable('11월 수요일 예정표',last).selectedDay,'수');
  assert.equal(publishedTimetable('지난 주 수요일',last).selectedDay,'수');
  assert.equal(publishedTimetable('오늘 수요일',last),null);
  assert.equal(publishedTimetable('수요일',next)?.title,'12월 명지점 시간표');
  appOnly(applyNaturalReply({},mockSchedule,new Date('2027-01-01T00:00:00+09:00'),'언제 갈 수 있어요?'));
});

test('a natural schedule answer establishes safe context for short follow-ups',()=>{
  const monday=applyNaturalReply({}, {...mockSchedule,scheduleDay:'월'},last,'저녁밥 먹기 전에 들를 만한 게 있을까요?');
  assert.equal(monday.state.topic,'schedule');
  assert.equal(monday.timetable.selectedDay,'월');
  assert.equal(turn('몇 시부터요?',monday.state).timetable.selectedDay,'월');
  for(const q of ['그러면 수요일은요?','그럼 수요일 저녁엔요?','수욜은요?']){
    const result=turn(q,monday.state);
    appOnly(result);
    assert.equal(result.localSchedule,true);
  }
  const explicit=turn('12월 2일 시간표',{},tuesday);
  for(const q of ['그럼 금요일은요?','저녁은요?'])appOnly(turn(q,explicit.state,tuesday));
  assert.equal(turn('오늘은요?',explicit.state,tuesday).timetable.selectedDay,'화');
  assert.equal(turn('그럼 목요일은요?',turn('시간표',{},tuesday).state,tuesday).timetable.selectedDay,'목');
});

test('shorthand frequency and time preferences advance the guided plan',()=>{
  for(const q of ['수업 추천해줘','뭘 먼저 들어야 할까요?','처음에 뭐부터 시작하면 좋을까요?']){
    const first=turn(q);
    assert.match(first.text,/몇 번/);
    for(const short of ['2','두 번','2회 정도요']){
      const second=turn(short,first.state);
      assert.match(second.text,/주 2회.*어느 요일/);
      const third=turn('화요일이요',second.state);
      assert.deepEqual(third.choices,['오전','오후','저녁']);
      const fourth=turn('퇴근 후요',third.state);
      assert.match(fourth.text,/화요일 저녁.*주 2회/);
      assert.ok(fourth.appGuide);
    }
  }
  assert.equal(turn('2').clarify,true);
  assert.deepEqual(turn('그건 좀 애매한 것 같은데요').choices,['수업 시간','수강료','운동 계획']);
});

test('natural packets still exclude member identity, other records, health and authentication data',()=>{
  for(const q of ['내 수강권 몇 회 남았어요?','다른 회원 출석을 볼 수 있어요?',
    '제 이름은 테스트예요','전화번호 010-0000-0000','허리 통증에 좋은 수업','인증번호 112233']){
    assert.equal(publicNaturalPacket(q,[]),null,q);
  }
  const q='그럼 2주도 될까요?';
  const h=[{role:'user',text:'출장 때문에 잠깐 못 가는데 멈출 수 있나요?'},{role:'assistant',text:'수강권 종류에 따라 달라요.'}];
  assert.deepEqual(publicNaturalPacket(q,h),{version:3,consent:true,question:q,history:h});
});

test('calendar corrections and Korean shorthand never display a different month',()=>{
  for(const q of ['담주 월요일은요?','11월 30일이 아니라 12월 2일이요','11월 30일 또는 12월 2일','11/30 또는 12/2']){
    assert.equal(publishedTimetable(q,last),null,q);
    appOnly(applyNaturalReply({},mockSchedule,last,q));
  }
  assert.equal(publishedTimetable('12월 2일 말고 11월 30일이요',last).selectedDay,'월');
  assert.equal(publishedTimetable('저번주 금욜',last).selectedDay,'금');
  const prior=applyNaturalReply({},mockSchedule,tuesday,'12/2 저녁 시간표');
  appOnly(applyNaturalReply(prior.state,mockSchedule,tuesday,'금요일은요?'));
  appOnly(turn('금요일은요?',prior.state,tuesday));
  assert.equal(applyNaturalReply(prior.state,mockSchedule,tuesday,'오늘은요?').timetable.selectedDay,'화');
  const starter=turn('시간표',{},last);
  appOnly(turn('담주 월요일은요?',starter.state,last));
  const baseSchedule=turn('시간표',{},tuesday);
  for(const month of ['저번 달은요?','십이 월은요?','2027년은요?']){
    appOnly(turn(month,baseSchedule.state,tuesday));
    appOnly(applyNaturalReply(baseSchedule.state,mockSchedule,tuesday,month));
  }
});
