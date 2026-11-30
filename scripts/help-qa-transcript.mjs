import { randomUUID } from 'node:crypto';
import { readFileSync, lstatSync, mkdirSync, writeFileSync, realpathSync } from 'node:fs';
import { archiveAutomationPath } from './lib/archive-automation-paths.mjs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { conversationTurn } from '../help/chatbot/conversation.js';

const rules=JSON.parse(readFileSync(new URL('../help/assets/member-inquiry-guidance.json',import.meta.url)));
const before='2026-11-30T14:59:00Z', after='2026-11-30T15:01:00Z';
const data=[
  ['first-visit',before,[
    ['평일에 근무하고 필라테스 수업 들어보려고 하는데','몇 번'],
    ['2','주 2회.*요일'],['월,수','어느 시간대'],['저녁','월요일·수요일 저녁.*주 2회'],
    ['뭐가달라두개가','정해진 주당 횟수.*유효기간 안에 구매한 횟수','홀딩'],
    ['기간권 설명해줘','주 2회 기간권','홀딩'],['횟수권은','횟수권은 정해진 유효기간','홀딩']]],
  ['shift-worker',before,[
    ['야근이 불규칙한데 수강권 추천해줘','달라진다면 횟수권부터'],
    ['날짜가 매주 바뀌면 어느 쪽이 나아요?','달라진다면 횟수권부터']]],
  ['unpublished-fee',before,[
    ['12월 수강료 알려주세요','요청하신 달|12월|확인되지 않은 달','11월|398,000|200,000'],
    ['그럼 가장 저렴한 수강권은?','요청하신 달|12월|확인되지 않은 달','11월|398,000|200,000']]],
  ['month-rollover',after,[
    ['수강료 알려줘','12월|최신|확인','11월|398,000|200,000'],
    ['가장저렴한거','12월|최신|확인','11월|398,000|200,000']]],
  ['unpublished-timetable',after,[
    ['12/2 저녁 시간표','확인된 월간 예정표가 없어요','11월'],
    ['그러면 금요일은요?','확인된 월간 예정표가 없어요','11월']]],
  ['holding',before,[
    ['출장 때문에 잠깐 멈춰둘 수 있나요?','어떤 수강권',null,['기간권','횟수권']],
    ['횟수권이요','7일 단위'],
    ['그럼 2주 정도도 될까요?','2주는.*7일 단위로 두 번.*직원']]],
  ['fixed-booking',before,[
    ['고정예약은 뭐에요','한 달치.*회차별.*다음 달'],
    ['해지 안 하면 다음 달도 계속 잡혀요?','다음 달.*이어','중단 요청은 데스크'],
    ['그럼 이번 주 수업만 취소할 수 있어요?','취소|변경']]],
  ['fixed-booking-pass-end',after,[
    ['고정예약은 뭐예요','한 달치.*다음 달'],
    ['그럼 수강권 다 쓰면?','수강권.*(?:한도|소진|남은|다 쓰)|남은.*횟수','수강권을 최대 2개|보통 몇 번']]],
  ['re-registration',after,[
    ['수강권 기간이 끝났는데 남은 횟수가 좀 있어요. 다시 시작하려면 어떻게 해요?','기간 연장 가능 여부',null,['기간권','횟수권']],
    ['만료된 횟수권이에요','유료 기간 연장 상담.*담당자']]],
  ['confused-visitor',after,[
    ['그건 좀 애매한 것 같은데요','정확히 이해하지 못했어요',null,['수업 시간','수강료','운동 계획']]]],
];

const match=(text,pattern)=>new RegExp(pattern,'su').test(text);
export function runSyntheticQA(evaluate=conversationTurn) {
  return data.map(([scenario,asOf,steps])=>{
    let state={};
    return {scenario,asOf,turns:steps.map(([question,want,avoid,choices],index)=>{
      const result=evaluate(question,state,{now:new Date(asOf),rules});
      state=result.state;
      const failures=[];
      if(!match(result.text,want))failures.push('expected-answer-missing');
      if(avoid&&match(result.text,avoid))failures.push('forbidden-answer-present');
      if(choices&&choices.some(c=>!result.choices?.includes(c)))failures.push('clarification-choices-missing');
      return {index:index+1,question,answer:result.text,choices:result.choices??[],
        hasTimetable:Boolean(result.timetable),hasOfficialLink:Boolean(result.source||result.appGuide),failures};
    })};
  });
}
export function summarize(sessions) {
  const turns=sessions.flatMap(s=>s.turns);
  const findings=sessions.flatMap(s=>s.turns.filter(t=>t.failures.length)
    .map(t=>({scenario:s.scenario,turn:t.index,reasons:t.failures})));
  return {scenarios:sessions.length,turns:turns.length,passed:turns.length-findings.length,findings};
}

function outputDirectory() {
  const parent=archiveAutomationPath('automation','state');
  if(realpathSync(parent)!==parent)throw new Error('QA output parent cannot be a nested symlink');
  const folder=join(parent,'help-synthetic-qa');
  try{mkdirSync(folder,{mode:0o700});}catch(error){if(error.code!=='EEXIST')throw error;}
  const info=lstatSync(folder);
  if(!info.isDirectory()||info.isSymbolicLink()||info.uid!==process.getuid()||(info.mode&0o077))
    throw new Error('QA output requires an owner-only directory');
  return folder;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href) {
  if(process.argv.length!==2)throw new Error('This recorder only accepts its built-in synthetic conversations');
  const sessions=runSyntheticQA(),summary=summarize(sessions),generatedAt=new Date().toISOString();
  writeFileSync(join(outputDirectory(),generatedAt.replaceAll(':','-')+'-'+randomUUID()+'.json'),
    JSON.stringify({version:1,source:'synthetic-basic-engine',generatedAt,summary,sessions},null,2)+'\n',
    {mode:0o600,flag:'wx'});
  console.log(JSON.stringify(summary));
  if(summary.findings.length)process.exitCode=1;
}
