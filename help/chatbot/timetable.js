import {currentPublicMonth,sourceDecember} from './content.js';
const days=['일','월','화','수','목','금','토'];
const source='https://archivepilates.notion.site/#409d49eae4bf800a9bdbdfcc29f1c3cc';
const calendar=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Seoul'});
const morning=[
  ['08:00','은영'],['08:30','민진'],['09:00','은영'],['09:30','민진'],['10:00','은영'],['11:00','은영']
];
const tueThu=[
  ['09:00','은영'],['10:00','은영'],['17:30','은영'],['18:30','유리'],['19:00','은영'],['19:30','유리'],['20:30','유리']
];

export const novemberTimetable={
  title:'11월 명지점 시간표',
  period:'2026.11.01~11.30',
  endDate:'2026-11-30',
  image:{src:'/assets/myeongji-timetable-2026-11.jpg',width:1414,height:2000},
  source,
  byDay:{
    월:[...morning,['17:30','유리'],['18:30','은영'],['19:00','민진'],['19:30','은영'],['20:00','민진 · 유리'],['20:30','은영'],['21:00','유리']],
    화:tueThu,
    수:[...morning,['15:00','유리'],['17:30','민진'],['19:00','은영 · 유리'],['20:00','은영 · 유리'],['21:00','유리']],
    목:tueThu,
    금:[...morning,['17:30','유리'],['19:00','은영 · 유리'],['20:00','유리']],
    토:[['09:00','유리'],['10:00','유리'],['11:00','유리']],
    일:[['09:00','민진'],['10:00','민진'],['11:00','민진']]
  }
};

export const decemberTimetable={
  ...novemberTimetable,
  title:'12월 명지점 시간표',
  period:'2026.12.01~12.31',
  endDate:'2026-12-31',
  image:{src:'/assets/myeongji-timetable-2026-12.png',width:1414,height:2000},
  source:sourceDecember,
  byDay:{...novemberTimetable.byDay,
    금:[...morning,['17:30','유리'],['19:00','유리'],['20:00','유리']]
  }
};
export const timetables=[novemberTimetable,decemberTimetable];
const closureSource='https://app.notion.com/p/304d49eae4bf80539052cecbb3f29a98';
const confirmedClosures={
  '2026-12-25':{text:'12월 25일(금)은 크리스마스 휴무라 명지점 수업이 없어요.',source:closureSource,
    sourceLabel:'12월 운영 일정 공지',localSchedule:true,scheduleClosed:true}
};
export const timetableClosure=date=>Object.hasOwn(confirmedClosures,date)?confirmedClosures[date]:null;

const appGuide='https://archivepilates.notion.site/studiomate';
export const unavailableTimetable={
  text:'이 날짜에 적용할 확인된 월간 예정표가 없어요. 명지점 시간표와 남은 자리는 회원 앱의 수업 목록에서 확인해 주세요.',
  appGuide
};
const weekdayPattern=/([월화수목금토일])\s*(?:요일|욜)/u;
const namedWeek=/((?:이번|다음|담|지난|저번))\s*주(?!말)/u;
const relativeDay=/(?:오늘|내일|모레|어제)/u;
const koreanDate=/(?:^|[^\d])(\d{1,2})\s*일(?!요일)/u;
const numericDate=/(?:^|[^\d])(20\d{2}[-/.])?(\d{1,2})\s*[/.-]\s*(\d{1,2})(?![\d/-]|\.\s*\d)/u;
const explicitMonth=/(?:^|[^\d])(\d{1,2})\s*월(?!요일)/u;
const explicitYear=/(20\d{2})\s*년/u;
export function hasScheduleDate(question){
  return hasScheduleAnchor(question)||weekdayPattern.test(question)||/주말/u.test(question);
}

export const hasScheduleAnchor=question=>/신정|크리스마스|성탄절|오늘|내일|모레|어제|(?:이번|다음|담|지난|저번)\s*주(?!말)|(?:다음|지난|저번)\s*(?:달|월)|십이\s*월|내년|작년|20\d{2}\s*년|(?<!\d)\d{1,2}\s*[월일](?!요일)|(?<!\d)(?:20\d{2}[-/.])?\d{1,2}\s*[-/.]\s*\d{1,2}(?![\d/-]|[.~]\s*\d|\s*(?:회|번))/u.test(question);
export function publishedTimetable(question,now,{suggestedDay=null}={}){
  const corrected=question.split(/(?:이|가)?\s*(?:아니라|말고|아니[,，])/u);
  const rest=corrected.at(-1)?.trim()??'';
  if(corrected.length>1&&hasScheduleAnchor(rest))question=rest;
  question=question.replace(/십이\s*월/gu,'12월');
  const holidayMonth=question.match(explicitMonth)?.[1];
  if(/크리스마스|성탄절/u.test(question)&&!/(?:크리스마스|성탄절)\s*(?:이브|전날|다음\s*날|다음\s*날짜|다음날|이후|이전|전까지|부터|연휴)/u.test(question)&&
    !numericDate.test(question)&&!koreanDate.test(question)&&(!holidayMonth||Number(holidayMonth)===12)&&!relativeDay.test(question)){
    question=(holidayMonth?'25일 ':'12월 25일 ')+question;
  }
  if(/신정/u.test(question)&&!numericDate.test(question)&&!koreanDate.test(question)){
    if(relativeDay.test(question)||holidayMonth&&Number(holidayMonth)!==1||
      /신정\s*(?:전날|다음|이후|이전|전까지|부터|연휴)/u.test(question))return null;
    question=(holidayMonth?'1일 ':'1월 1일 ')+question;
  }
  const latest=question;
  const numericCandidates=latest.match(/(?<!\d)(?:20\d{2}[-/.])?\d{1,2}\s*[-/.]\s*\d{1,2}(?![\d/-]|[.~]\s*\d|\s*(?:회|번))/gu)??[];
  const months=latest.match(/(?<!\d)\d{1,2}\s*월(?!요일)/gu)??[];
  const monthDays=latest.match(/(?<!\d)\d{1,2}\s*일(?!요일)/gu)??[];
  if(numericCandidates.length+Math.max(months.length,monthDays.length)>1)return null;
  const today=calendar.format(now);
  if(/(?:다음|지난|저번)\s*(?:달|월)|내년|작년/u.test(question))return null;
  const numeric=question.match(numericDate);
  const month=numeric?.[2]??question.match(explicitMonth)?.[1];
  const year=numeric?.[1]?.slice(0,4)??question.match(explicitYear)?.[1];


  const relative=question.match(relativeDay)?.[0];
  const explicitDay=numeric?.[3]??question.match(koreanDate)?.[1];
  const week=question.match(namedWeek)?.[1];
  const namedDay=question.match(weekdayPattern)?.[1]??(/주말/u.test(question)?'토':null);
  const [y,m,d]=today.split('-').map(Number);
  // Only exact dates can resolve an exception outside the current publication window.
  const targetMonth=Number(month??m);
  const targetYear=Number(year??(m===12&&targetMonth===1?y+1:y));
  if((targetMonth!==m||targetYear!==y)&&explicitDay===undefined)return null;
  // Represent the Seoul civil date on a UTC-only calendar; never use host-local setters.
  const target=new Date(Date.UTC(y,m-1,d,12));
  if(week){
    if(!namedDay||month||explicitDay||relative)return null;
    const offset={이번:0,다음:7,담:7,지난:-7,저번:-7}[week];
    const mondayIndex=day=>(day+6)%7;
    target.setUTCDate(d-mondayIndex(target.getUTCDay())+offset+mondayIndex(days.indexOf(namedDay)));
  }else if(explicitDay!==undefined){
    if(relative)return null;
    target.setUTCFullYear(targetYear,targetMonth-1,Number(explicitDay));
    if(target.getUTCMonth()+1!==targetMonth)return null;
    if(target.getUTCDate()!==Number(explicitDay))return null;
  }else if(relative){
    target.setUTCDate(d+{오늘:0,내일:1,모레:2,어제:-1}[relative]);
  }else if(!month&&(namedDay||days.includes(suggestedDay))){
    const requested=days.indexOf(namedDay??suggestedDay);
    target.setUTCDate(d+(requested-target.getUTCDay()+7)%7);
  }
  const dateDay=days[target.getUTCDay()];
  if((relative||explicitDay!==undefined||week)&&namedDay&&namedDay!==dateDay)return null;
  const selectedDate=target.toISOString().slice(0,10);
  const closure=(relative||explicitDay!==undefined||week||namedDay&&!month)?timetableClosure(selectedDate):null;
  if(closure)return {closure,selectedDate,selectedDay:dateDay};
  if(selectedDate.slice(0,7)!==today.slice(0,7))return null;
  const published=currentPublicMonth(now);
  const timetable=published&&timetables.find(t=>t.endDate===published.end);
  const selectedDay=namedDay??(relative||explicitDay!==undefined?dateDay:
    days.includes(suggestedDay)?suggestedDay:dateDay);
  if(!Array.isArray(timetable?.byDay?.[selectedDay]))return null;
  return {...timetable,selectedDate,closure:null,selectedDay};
}
