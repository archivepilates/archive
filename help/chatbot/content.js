export const sourcePrice='https://app.notion.com/p/3ebd49eae4bf8198ba47c4cb222d7c69';
export const regularNov=[
{name:'그룹 기간권 주 2회',price:398000,duration:'10주',frequency:2},
{name:'그룹 기간권 주 3회',price:570000,duration:'10주',frequency:3},
{name:'그룹 횟수권 8회',price:200000,duration:'2개월',frequency:8/(60/7)},
{name:'그룹 횟수권 20회',price:450000,duration:'5개월',frequency:20/(150/7)},
{name:'그룹 횟수권 50회',price:1000000,duration:'10개월',frequency:50/(300/7)}
];
export const promotionNov=[
  {kind:'group',name:'그룹레슨 50회',price:870000,duration:'6개월',sessions:50},
  {kind:'duet',name:'듀엣레슨 20회 (강사)',price:600000,duration:'100일',sessions:20,perPerson:true},
  {kind:'duet',name:'듀엣레슨 20회 (부원장)',price:660000,duration:'100일',sessions:20,perPerson:true}
];
export const sourceDecember='https://archivepilates.notion.site/3ebd49eae4bf8198ba47c4cb222d7c69';
export const promotionDec=[
  {kind:'group',name:'처음 시작 그룹레슨 10회',price:198000,duration:'6주',sessions:10,newOrReturningOnly:true,
    conditions:'첫 유료 등록 또는 마지막 수업 후 90일 이상이고 유효한 수강권이 없는 복귀 회원. 1인 1회, 선착순 10명.'},
  {kind:'group',name:'겨울 루틴 그룹레슨 30회',price:570000,duration:'4개월',sessions:30,
    conditions:'신규·기존 회원 모두 등록 가능. 기존 회원은 기존 수강권 소진 또는 만료 후 시작, 등록 시 시작일 확정(최종 2027년 1월 31일).'}
];
export const publicMonths=[
  {start:'2026-11-01',end:'2026-11-30',label:'11월',source:'https://archivepilates.notion.site/',regular:regularNov,promotions:promotionNov,
    promotionNotice:'공개 프로모션 기준이에요. 부가세 포함, 첫 수업일부터 유효기간이 적용돼요. 선착순 20명 조건의 잔여와 판매 여부는 직원에게 확인해 주세요.'},
  {start:'2026-12-01',end:'2026-12-31',label:'12월',source:sourceDecember,regular:regularNov,promotions:promotionDec,
    promotionNotice:'12월 1~31일 판매, 부가세 포함이에요. 새로 시작하는 수강권은 등록 후 14일 안에 첫 수업을 시작해요. 유효기간은 첫 수업일부터이고 미사용 횟수는 만료돼요. 실제 판매 여부와 남은 혜택은 직원에게 확인해 주세요.'}
];
const calendar=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Seoul'});
export const currentPublicMonth=now=>{
  const day=calendar.format(now);
  return publicMonths.find(m=>m.start<=day&&day<=m.end)??null;
};
const explicitMonthPattern=/(?<!\d)(\d{1,2})\s*월(?!요일)/gu;
const explicitYearPattern=/(20\d{2})\s*년/gu;
const otherPeriod=/(?:다음|지난|저번)\s*(?:달|월)|내년|작년/u;
const namedDecember=/십이\s*월/u;
export function pricingWindow(question,now){
  const month=currentPublicMonth(now);
  if(!month)return {month:null,valid:false,explicitCurrent:false};
  const months=[...question.matchAll(explicitMonthPattern)].map(m=>Number(m[1]));
  if(namedDecember.test(question))months.push(12);
  const years=[...question.matchAll(explicitYearPattern)].map(m=>m[1]);
  const valid=!otherPeriod.test(question)&&months.every(m=>m===Number(month.start.slice(5,7)))
    &&years.every(y=>y===month.start.slice(0,4))&&(month.label==='11월'||!/블랙\s*프라이데이/u.test(question));
  return {month,valid,explicitCurrent:valid&&(months.length>0||/지금\s*기준|현재(?:\s*기준)?|이번\s*달|당월/u.test(question))};
}
export const prompts={
 member:[['예약·변경·취소','예약 취소가 궁금해요'],['수강권·재등록','재등록이 궁금해요'],['홀딩·환불','홀딩이나 환불이 궁금해요'],['시간표·휴무','시간표가 궁금해요'],['내 잔여·출석','내 잔여 횟수나 출석을 알고 싶어요']],
 prospect:[['수강권 비교','수강권 추천해 주세요'],['처음 듣는 수업','수업을 추천해 주세요'],['이용 정책','예약과 이용 정책이 궁금해요']]
};
