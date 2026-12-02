import {currentPublicMonth} from './content.js';
import {clarification} from './member-plan.js';
import {healthInput,privateInput} from './privacy.js';
import {hasScheduleAnchor,hasScheduleDate,publishedTimetable,unavailableTimetable} from './timetable.js';

const endpoint='/api/public-chat-intent';
const privateTopic=/(?:내|제|저의)\s*(?:이름|성함|수강권|회원권|시간표|홀딩|예약|출석|결제|환불|주소|기록|계정)|다른\s*(?:회원|사람)|(?:몇\s*(?:회|번)|수강권).{0,8}남았|(?:잔여\s*횟수|출석\s*기록|수강\s*이력|이용\s*내역|결제\s*내역|패스키)|회원\s*(?:정보|번호|기록|인증)|전화\s*번호|연락처|생년월일|주민\s*번호|비밀번호|인증\s*(?:번호|코드)|계좌|진단서|질환|약물|알레르기|[@<>]|https?:|\bwww\.|(?:\d[\s.()+-]*){8,}|(?<!\d)\d{6}(?!\d)/iu;
const namePattern=/(?:^|[\s,])([김이박최정강조윤장임한오서신권황안송류전홍유고문양손배백허남심노하곽성차주우구민진엄변천염여추도소석선설마길연방명]?[가-힣]{2,3})(?:\s*(?:님|씨|회원)(?:[\s,.!?은는이가을를]|$))/gu;
const publicNames=new Set(['김기효','배민진','정은영','이초림','정유리','강사','선생','원장','대표','부원장','회원','고객','담당자']);
const identityHint=/(?:제|내|저희)\s*(?:이름|성함|연락처|주소)|(?:이름|성함|주소)\s*[:=]|(?:저는|제가|본인)\s*[김이박최정강조윤장임한오서신권황안송류전홍유고문양손배백허남심노하곽성차주우구민진엄변천염여추도소석선마길연방명][가-힣]{1,3}\s*(?:입니다|이에요|예요)|(?:[가-힣\d]+(?:대로|번길)|[가-힣]+\d+로)\s*\d{1,5}|[가-힣]{2,}로\s+\d{1,5}(?!\d|\s*(?:회|번(?!길)|주|일|월|시|명|원|개))|\d{2,4}\s*(?:동|호)(?=[\s,.!?]|$)/u;
const sources={
  brand:['ARCHIVE PILATES 소개','https://archivepilates.com/'],
  team:['팀아카이브 공식 프로필','https://archivepilates.com/teams'],
  schedule:['명지점 공개 시간표','https://archivepilates.notion.site/#409d49eae4bf800a9bdbdfcc29f1c3cc'],
  pricing:['공식 수강료 안내','https://archivepilates.notion.site/'],
  app:['스튜디오메이트 회원 앱 안내','https://archivepilates.notion.site/studiomate']
};
const dialogueTopics=['general','plan','schedule','pricing','holding','booking'];
const dialogueDays=['월','화','수','목','금','토','일'];
const dialogueTimes=['오전','오후','저녁'];
const nextSteps=['none','frequency','day','time','passType'];
export function validatedDialogue(value){
  if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).sort().join(',')!=='day,frequency,next,time,topic'
    ||!dialogueTopics.includes(value.topic)||!nextSteps.includes(value.next)
    ||(value.frequency!==null&&!(Number.isInteger(value.frequency)&&value.frequency>=1&&value.frequency<=7))
    ||(value.day!==null&&!dialogueDays.includes(value.day))||(value.time!==null&&!dialogueTimes.includes(value.time)))return null;
  return {topic:value.topic,frequency:value.frequency,day:value.day,time:value.time,next:value.next};
}
export function recoveryDialogue(state){
  if(!['plan','pricing'].includes(state?.topic))return null;
  const p=state.plan??{};
  const frequency=Number.isInteger(p.frequency)&&p.frequency>=1&&p.frequency<=7?p.frequency:null;
  const day=dialogueDays.includes(p.day)?p.day:null;
  const time=dialogueTimes.includes(p.time)?p.time:null;
  const next=state.guidedNext==='frequency'?'frequency':
    state.passProducts?'passType':state.topic==='plan'&&frequency?(!day&&!p.band?'day':!time?'time':'none'):'none';
  return validatedDialogue({topic:state.topic,frequency,day,time,next});
}
export async function supportsNaturalChat(fetcher=fetch){
  try{
    const response=await fetcher(endpoint+'?capabilities=natural&version=4',{cache:'no-store',credentials:'omit',signal:AbortSignal.timeout(2000)});
    if(!response.ok)return null;
    const value=await response.json();
    return value.natural===true?(value.version===4?4:3):value.natural===false?0:null;
  }catch{return null;}
}
function publicText(text){
  return Boolean(text)&&!privateInput(text)&&!healthInput.test(text)&&!privateTopic.test(text)&&!identityHint.test(text)
    &&!/[\p{Cc}\p{Cf}]/u.test(text)&&[...text.matchAll(namePattern)].every(m=>publicNames.has(m[1]));
}
export function publicNaturalPacket(question,history,{version=3,dialogue=null}={}){
  const text=question.normalize('NFKC').trim();
  if(text.length>180||!publicText(text))return null;
  return {version,consent:true,question:text,history:history.slice(-4),...(version===4?{dialogue:validatedDialogue(dialogue)}:{})};
}
export function rememberPublicExchange(packet,answer){
  const text=typeof answer==='string'?answer.trim().normalize('NFKC'):'';
  if(text.length>320||!publicText(text))return [];
  return [...packet.history,{role:'user',text:packet.question},{role:'assistant',text}].slice(-4);
}
export async function requestNaturalReply(packet,controller,fetcher=fetch){
  const timeout=setTimeout(()=>controller.abort(),9700);
  try{
    const response=await fetcher(endpoint,{method:'POST',credentials:'omit',cache:'no-store',referrerPolicy:'no-referrer',
      headers:{'Content-Type':'application/json'},body:JSON.stringify(packet),signal:controller.signal});
    if(!response.ok)return null;
    const reply=await response.json();
    if(reply.ok!==true||typeof reply.answer!=='string'||!reply.answer.trim()||reply.answer.length>320
      ||(reply.officialOnly!==undefined&&reply.officialOnly!==true)
      ||!Array.isArray(reply.details)||reply.details.length>5||!reply.details.every(v=>typeof v==='string'&&v.length<=420)
      ||reply.scheduleDay!==null&&!/^[월화수목금토일]$/u.test(reply.scheduleDay)
      ||typeof reply.link!=='string'||!['none','staff','clarify'].includes(reply.link)&&!Object.hasOwn(sources,reply.link))return null;
    const dialogue=reply.dialogue===undefined?null:validatedDialogue(reply.dialogue);
    if((reply.dialogue!==undefined&&!dialogue)||(packet.version===4&&reply.link!=='clarify'&&!dialogue))return null;
    return {answer:reply.answer,link:reply.link,details:reply.details,scheduleDay:reply.scheduleDay,
      officialOnly:reply.officialOnly===true,...(dialogue?{dialogue}:{})};
  }catch{return null;}
  finally{clearTimeout(timeout);}
}
const choicesByStep={frequency:['주 1회','주 2회','주 3회'],day:['월요일','화요일','수요일','목요일','금요일','토요일','일요일'],
  time:['오전','오후','저녁'],passType:['기간권','횟수권','잘 모르겠어요']};
function dialogueState(state,dialogue){
  if(!dialogue)return state;
  const topic=dialogue.topic==='general'?'':dialogue.topic;
  if(topic==='schedule')return {...state,topic};
  const plan=topic==='plan'?{
    ...state.plan,
    ...(dialogue.frequency?{frequency:dialogue.frequency}:{}),...(dialogue.day&&!state.plan?.band?{day:dialogue.day}:{}),
    ...(dialogue.time?{time:dialogue.time}:{})
  }:topic===state.topic||topic==='pricing'?state.plan:{};
  return {topic,plan,context:topic==='holding'?'hold':topic===state.topic?state.context:'',
    ...(topic==='holding'&&state.holdingType?{holdingType:state.holdingType}:{}),
    ...(topic==='pricing'&&state.priceUnavailable?{priceUnavailable:true}:{}),
    ...(topic==='pricing'&&state.topic==='pricing'?{
      pricingScope:state.pricingScope,pricingMonth:state.pricingMonth
    }:{}),
    ...(topic==='pricing'&&state.topic==='pricing'&&state.passConsultation?{passConsultation:state.passConsultation}:{}),
    ...(dialogue.next==='frequency'&&['plan','pricing'].includes(topic)?{guidedNext:'frequency'}:{})};
}
export function applyNaturalReply(state,reply,now=new Date(),question=''){
  if(reply.link==='clarify')return {...clarification,state,clarify:true};
  const dialogue=validatedDialogue(reply.dialogue);
  const scheduleLink=reply.link==='schedule';
  const isSchedule=scheduleLink||dialogue?.topic==='schedule';
  const relevantQuestion=hasScheduleDate(question)?question:
    state.topic==='schedule'&&state.scheduleQuestion?state.scheduleQuestion:question;
  const suggestedDay=state.topic==='schedule'&&!hasScheduleDate(question)?
    state.scheduleDay??reply.scheduleDay:reply.scheduleDay;
  const keepUnverified=state.topic==='schedule'&&state.scheduleUnavailable&&!hasScheduleAnchor(question);
  const timetable=isSchedule&&!keepUnverified?publishedTimetable(relevantQuestion,now,{suggestedDay}):null;
  const scheduleState={...dialogueState(state,dialogue),topic:'schedule',scheduleQuestion:relevantQuestion,scheduleDay:timetable?.selectedDay??suggestedDay,scheduleUnavailable:!timetable};
  if(timetable?.closure)return {...timetable.closure,state:scheduleState};
  if(isSchedule&&!timetable)return {...unavailableTimetable,state:scheduleState,localSchedule:true};
  const month=currentPublicMonth(now);
  const source=reply.link==='schedule'&&timetable?[timetable.title,timetable.source]:
    reply.link==='pricing'&&month?['공식 수강료 안내',month.source]:
    Object.hasOwn(sources,reply.link)?sources[reply.link]:null;
  const next=dialogue?.next, choices=Object.hasOwn(choicesByStep,next)?choicesByStep[next]:null;
  const asksForKnown=next==='frequency'&&dialogue.frequency||next==='day'&&dialogue.day||next==='time'&&dialogue.time;
  const productInvitation=dialogue?.topic==='plan'&&(next==='passType'||
    /수강권|회원권|이용권/u.test(reply.answer)&&/비교|추천/u.test(reply.answer));
  return {text:[reply.answer,...reply.details].join('\n\n'),state:isSchedule?scheduleState:{
      ...dialogueState(state,dialogue),...(productInvitation?{passProducts:true}:{})},
    ...(productInvitation?{choices:['기간권과 횟수권 비교','기간권 설명','횟수권 설명']}:
      choices&&!asksForKnown?{choices}:{}),
    aiAssisted:!reply.officialOnly,officialOnly:reply.officialOnly,
    ...(source?{sourceLabel:source[0],source:source[1]}:{}),
    ...(scheduleLink&&timetable?{timetable}:{}),
    ...(reply.link==='staff'?{inquiry:'staff'}:{})};
}
