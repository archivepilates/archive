import {regularNov,sourcePrice} from './content.js';
import {privateInput,healthInput} from './privacy.js';
const kst=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Seoul'});
const memberApp='개인 수강권이나 수강 이력은 공개 채팅에서 조회하지 않아요. 스튜디오메이트 회원 앱에 로그인하고 내 수강권 또는 이용내역을 열어 주세요.';
const staff='정확한 적용 여부는 직원에게 확인해 주세요.';
const money=n=>n.toLocaleString('ko-KR')+'원';
const kstDate=now=>kst.format(now);
const fixedBase='고정예약은 한 달치 수업을 미리 예약해 두는 방식이에요. 예약된 수업은 회차별로 취소하거나 변경할 수 없어요. 고정예약 중단을 따로 요청하지 않으면 보유한 수강권의 이용 한도 안에서 다음 달 예약도 이어져요. 신청 접수만으로 수업 자리나 예약이 확정되지는 않아요.';
export const fixedBookingEndIntent=/해지|종료|그만|고정.{0,12}(?:중단|빼)|다음\s*달부터.{0,10}(?:안|못)\s*(?:갈|할|다닐)/u;
const fixedTerm=/고정\s*(?:예약|반|수업)|고정(?=\s+(?:해지|종료|중단))/u;
const dateStart=/(?:오늘|내일|모레|(?:다음|다다음|이번)\s*주|다음\s*달|다다음\s*달|오는\s*달|내달|이번\s*달|이달|[월화수목금토일]요일|\d{1,2}\s*[월일])\s*(?:부터|이후)(?:는|로)?/gu;
const oneClass=/한\s*(?:번(?!\s*에)|수업|회차|건|타임)|(?:^|[^\d])1\s*회(?:차)?|(?:이번|당일)\s*수업|(?:오늘|내일|모레|이번\s*[월화수목금토일]요일)|\d{1,2}\s*일(?!\s*(?:부터|이후))|[월화수목금토일]요일\s*(?:한\s*번|수업|저녁|오전|오후|아침|\d)/u;
const futureMonth=/(?:다음|다다음|오는)\s*달|내달|\d{1,2}\s*월(?!요일)/u;
const futureSeries=/(?:다음|다다음|오는)\s*달|내달|\d{1,2}\s*월(?!요일)|앞으로|(?:이달|이번\s*달)\s*이후/u;
const startsLater=/앞으로/u;
const monthModifiesFixed=/(?:다음\s*달|다다음\s*달|오는\s*달|내달|\d{1,2}\s*월)\s*(?:의\s*)?고정\s*(?:예약|반|수업)/u;
// A policy word inside "don't cancel" is not an instruction to cancel.
const skipEnding=/(?:(?:해지|종료|중단|취소)(?:을|를|은|는|도)?\s*(?:말고|대신|없이|하지\s*(?:않[가-힣]*|말[가-힣]*)|안\s*(?:하[가-힣]*|했[가-힣]*|할[가-힣]*|한[가-힣]*)|(?:하|할)고\s*싶지\s*않[가-힣]*)|(?<![\p{L}\p{N}])안\s*(?:해지|종료|중단|취소)(?:하[가-힣]*|했[가-힣]*|할[가-힣]*)?)/gu;
const temporaryFixedPause=/(?:이번\s*(?:주|수업|회차)|다음\s*주|오늘|내일|모레|한\s*(?:번|주|회차)|\d{1,2}\s*일).{0,9}(?:만\s*)?(?:쉬|빠지|빠질|빼|못\s*갈|못\s*가|취소)|(?:한\s*번|한\s*회차|1\s*회)\s*만/u;
export function fixedBookingKeepIntent(q,context=''){
 if(!fixedTerm.test(q)&&context!=='fixed')return '';
 if(/자유\s*예약|환불|홀딩|일시\s*정지|수강료|가격/u.test(q))return '';
 const remaining=q.replace(skipEnding,' ');
 if(remaining===q||fixedBookingEndIntent.test(remaining))return '';
 if(temporaryFixedPause.test(remaining))return 'pause';
 if(/취소|변경/u.test(remaining))return '';
 return 'keep';
}
export const fixedCancelChoices=['한 회차 취소','다음 달부터 고정예약 중단'];
export function fixedCancellationScope(q,context=''){
 const explicit=fixedTerm.test(q);
 if(!explicit&&context!=='fixed')return '';
 if(/자유\s*예약/u.test(q))return '';
 q=q.replace(skipEnding,' ');
 const withoutStart=q.replace(dateStart,' ');
 const single=oneClass.test(withoutStart);
 if(fixedBookingEndIntent.test(q)&&(!single||/해지|종료/u.test(q)))return 'end';
 if(!/취소|변경/u.test(q))return /한\s*번|이번\s*수업/u.test(q)?'one':'';
 if(single)return 'one';
 if(!/취소/u.test(q))return 'one';
 if(explicit&&(/(?:전체|전부|아예|모두)/u.test(q)||
   q!==withoutStart||futureSeries.test(q)&&(startsLater.test(q)||monthModifiesFixed.test(q)||!futureMonth.test(q))))return 'end';
 return 'clarify';
}
export function fixedPassRenewal(q,context=''){
 return (fixedTerm.test(q)||context==='fixed')&&/수강권|회원권|기간권|횟수권/u.test(q)&&
  /갱신|자동\s*(?:결제|재등록|연장)|끝나면|만료되면|다\s*(?:쓰면|써도|썼(?:어요|는데|을\s*때)|사용하면|사용해도)|소진(?:이|을)?\s*(?:되면|되었|됐|하면|했)|(?:잔여\s*횟수|남은\s*횟수)(?:가|는)?\s*(?:없으면|0\s*회)/u.test(q)&&!/취소|변경|해지|환불|홀딩/u.test(q.replace(skipEnding," "));
}
export function fixedBookingDefinition(q,context=''){
 const mentionsFixed=fixedTerm.test(q);
 if(fixedBookingEndIntent.test(q)||fixedPassRenewal(q,context)||/취소|변경|중단|환불|홀딩|신청|지금|자리|자유\s*예약/u.test(q))return false;
 return mentionsFixed&&/(?:뭐|무슨|무엇|어떤\s*(?:뜻|방식)|설명|뜻|알려|정의|이용\s*방식|어떻게\s*(?:되|돼|운영)|한\s*달|미리|계속|다음\s*달|매달|자동)/u.test(q)
  ||(mentionsFixed||context==='fixed')&&/(?:계속|다음\s*달|매달|자동).{0,20}(?:이어|잡히|잡혀|예약|되나요|돼요|돼)|^(?:그럼\s*)?(?:계속|매달|다음\s*달)(?:은|도|이요|요)?[.?!\s]*$/u.test(q);
}
function fromRule(rules,id,fallback) {
 const found=rules?.rules?.find(x=>x.id===id);
 const url=rules?.sources?.[found?.sourceId]?.url;
 if(typeof found?.text!=='string')return {text:fallback};
 return {text:found.text,...(/^https:\/\/app\.notion\.com\/p\/[a-f0-9]{32}$/.test(url)&&found.sourceId!=='pricing'?{source:url}:{})};
}
function plan(n,now){
 if(kstDate(now)<'2026-11-01'||kstDate(now)>'2026-11-30')return {text:'현재 확인된 수강료가 없어요. 최신 상품과 가격은 직원에게 확인해 주세요.'};
 const fixed=regularNov.find(item=>item.name.startsWith('그룹 기간권')&&item.frequency===n);
 // Give a low-commitment comparison, not a large bundle calculated from weekly visits alone.
 const starter=regularNov.find(item=>item.name==='그룹 횟수권 8회');
 const items=n<=2?[...(fixed?[fixed]:[]),starter]:fixed?[fixed]:[];
 if(!items.length)return {text:'이 방문 횟수에 맞는 수강권은 직원과 확인해 주세요. 시간대와 일정을 알려 주시면 비교하기 쉬워요.'};
 return {text:'11월 정규 수강료 기준이에요. 부가세 포함이며 유효기간은 첫 수업일부터 계산해요.\n'+items.map(x=>x.name+' · '+x.duration+' · '+money(x.price)).join('\n')+'\n실제 판매·등록 가능 여부는 직원에게 확인해 주세요.',source:sourcePrice};
}
export const reusableQuestion=q=>typeof q==="string"&&!privateInput(q)&&!healthInput.test(q);
export function respond(q,{mode='prospect',context='',now=new Date(),rules=null}={}){
 if(typeof q!=='string'||!q.trim())return {text:'궁금한 내용을 입력해 주세요.'};
 if(privateInput(q))return {text:'이름, 연락처, 생년월일은 채팅에 적지 않아도 돼요. 개인 기록은 회원 앱 또는 직원 문의에서 확인해 주세요.'};
 q=q.trim().slice(0,160);
 const expired=/만료|(?:기간|기한)(?:이|은)?\s*(?:끝|지난|지났|지나)|이미\s*끝/.test(q), extension=/연장|홀딩|일시.?정지/.test(q), leftover=/남(?:은|았|아)|잔여|미사용/.test(q);
 if(healthInput.test(q))return {text:'통증이나 회복 상태에 맞는 운동은 여기서 판단하지 않아요. 직원에게 문의해 코치 상담을 받아 주세요.'};
 if(expired&&!/환불/.test(q)&&(extension||leftover)){
   if(/기간권/.test(q))return fromRule(rules,'holding-period','기간권은 유료 기간 연장 대상이 아니에요. 개인 사례는 직원에게 확인해 주세요.');
   const source='https://app.notion.com/p/216d49eae4bf806983abfb9665af7992';
   if(/횟수권/.test(q))return {source,text:'만료된 횟수권에 미사용 횟수가 남았다면 일반 홀딩이 아닌 유료 기간 연장 상담으로 문의해 주세요. 가능한지, 비용이 얼마인지는 담당자가 수강권을 확인한 뒤 안내해요. 연장은 실행되지 않아요. 필요한 경우 별도로 직원에게 문의해 주세요.'};
   return {source,text:'홀딩은 유효기간 안에 사전 신청하는 제도예요. 이미 끝난 수강권에 남은 횟수가 있다면 직원에게 수강권 종류와 기간 연장 가능 여부를 확인해 주세요.'};
 }
 if(/잔여|남(?:은|았)|(?:내|제)\s*수강권|출석|수강\s*이력|이용\s*내역|로그인|회원\s*인증|패스키/.test(q))return {text:memberApp,memberApp:true,memberLookup:true};
 if(mode==='member'&&/재등록/.test(q))return {text:'재등록 상담은 유효한 수강권이 있거나 마지막 실제 출석일로부터 3개월 이내인 경우를 기준으로 확인해요. 예약만 하거나 취소한 수업은 출석에 들어가지 않아요. 개인별 재등록 여부는 카카오톡으로 직원에게 문의해 주세요.',memberApp:true,inquiry:'staff'};
 if(/잘 모르겠/.test(q))return {text:'가입한 수강권이나 예약 유형을 회원 앱에서 먼저 확인하거나, 직원에게 문의해 주세요.'};
 if(/환불/.test(q)&&!/홀딩이나 환불/.test(q))return {text:'개인별 환불 가능 여부와 금액은 직원이 계약·이용 이력을 확인해 안내해요. 여기서 환불을 실행하지 않아요. 직원 문의는 별도로 선택해 주세요.',source:'https://app.notion.com/p/313d49eae4bf80179269f09d02597ede'};
 if(/홀딩이나 환불/.test(q))return {text:'홀딩(일시정지)과 환불 중 무엇을 확인할까요?',context:'hold-choice',choices:['홀딩','환불']};
 const fixed=/고정/.test(q), flex=/자유/.test(q);
 if(fixedPassRenewal(q,context))return {text:'고정예약은 현재 수강권의 남은 횟수와 이용 기간 안에서만 이어져요. 고정예약이 새 수강권을 자동으로 결제하거나 갱신하지는 않아요. 새 수강권 등록 여부는 직원에게 확인해 주세요.',context:'fixed',inquiry:'staff'};
 const keep=fixedBookingKeepIntent(q,context);
 if(keep==='pause'){
   const result=fromRule(rules,'booking-fixed','고정예약 수업은 회차별 취소·변경이 불가해요. 예외 상담이 필요하면 직원에게 문의해 주세요.');
   return {...result,context:'fixed',inquiry:'staff',text:'고정예약 자체는 유지하고 일부 수업만 쉬려는 거군요. '+result.text};
 }
 if(keep==='keep'){
   const result=fromRule(rules,'fixed-base',fixedBase);
   return {...result,context:'fixed',text:'고정예약을 중단하지 않으면 현재 수강권의 이용 한도 안에서 다음 달 예약도 이어져요. 실제 예약 일정은 회원 앱에서 확인해 주세요.'};
 }
 if(fixedBookingDefinition(q,context))return {...fromRule(rules,'fixed-base',fixedBase),context:'fixed',fixedDefinition:true};
 const fixedScope=fixedCancellationScope(q,context);
 if(fixedScope==='clarify')return {text:'예약한 수업 한 회차를 취소하려는 건가요, 아니면 다음 달부터 고정예약 자체를 중단하려는 건가요?',context:'fixed',choices:fixedCancelChoices};
 if(fixedScope==='end'){
   const result=fromRule(rules,'fixed-end','고정예약 해지 마감과 적용월은 데스크에 직접 확인해 주세요.');
   return {...result,context:'fixed',text:result.text+'\n데스크에 직접 요청해 주세요. 카카오톡 문의만으로 접수 기한을 충족했거나 해지가 완료됐다고 볼 수 없으니, 데스크에서 확인해 주세요.'};
 }
 if(fixed||fixedScope==='one'){
   const result=fromRule(rules,'booking-fixed','고정예약 수업 1회 취소·변경은 원칙적으로 불가해요.');
   return {...result,context:'fixed',text:result.text+'\n한 회차의 예외 검토가 필요하면 직원에게 문의해 주세요.'};
 }
 if(flex||context==='flexible'&&/주말|토요일|일요일|공휴일/.test(q)){
   const answer=fromRule(rules,'booking-flexible','자유 예약의 마감은 스튜디오메이트 회원 앱 또는 직원에게 확인해 주세요.');
   return {...answer,context:'flexible'};
 }
 if(/예약|취소|변경/.test(q)||context==='booking')return {text:'고정 예약인가요, 자유 예약인가요?',context:'booking',choices:['고정 예약','자유 예약','잘 모르겠어요']};
 if(/홀딩|일시.?정지/.test(q)||context==='hold'){
  if(/기간권/.test(q))return fromRule(rules,'holding-period',staff);
  if(/횟수권/.test(q))return fromRule(rules,'holding-count',staff);
  return {text:'어떤 수강권에 대한 홀딩인가요?',context:'hold',choices:['기간권','횟수권','잘 모르겠어요']};
 }
 const chooseClass=!/수강권|수강료|가격|등록/.test(q)&&(context==='class'||/어떤 수업|수업.*(?:좋|추천)|(?:추천|맞는).*수업|초보.*(?:좋|추천)/.test(q));
 const hits=q.match(/(?:주(?:당)?\s*([1-7])\s*(?:회|번)|^([1-7])\s*(?:회|번)$)/);
 if(hits&&!chooseClass)return plan(Number(hits[1]||hits[2]),now);
 if(/수강권|수강료|가격|재등록|등록|정책/.test(q)){
   if(kstDate(now)<'2026-11-01'||kstDate(now)>'2026-11-30')return plan(2,now);
   return {text:'일주일에 보통 몇 번 방문할 수 있으세요? 정규 그룹 수강권을 최대 2개 비교해 드려요.',context:'pass',choices:['주 1회','주 2회','주 3회']};
 }
 if(/시간표|휴무/.test(q)&&!(/추천/.test(q)))return {text:'실제 시간표·휴무는 스튜디오메이트 회원 앱의 최신 공지를 확인해 주세요. 아직 회원이 아니라면 가능한 요일과 시간을 직원에게 알려 주세요.'};
 if(/수업|추천|초보|기구/.test(q)||context==='class'){
  if(/오전|오후|저녁|요일|리포머|체어|초보|처음|기초|경험/.test(q)){
   const beginner=/초보|처음|기초|입문/.test(q);
   const known=/리포머|체어|바렐|캐딜락/.test(q);
   const time=q.match(/오전|오후|저녁/)?.[0];
   const freq=hits?.[1]||hits?.[2];
   const compare=time||freq?'\n'+[time?time+'에 가능한 시간':null,freq?'주 '+freq+'회 방문':null].filter(Boolean).join('과 ')+' 기준으로 고르면 좋아요.':'';
   return {text:(beginner?'필라테스가 처음이라면 기본 동작을 설명하는 입문 수준 수업부터 알아보는 게 좋아요.':known?'선호 기구와 비슷한 난이도의 수업이 가능한지 먼저 확인해 보세요.':'가능한 요일과 시간대에 무리 없이 꾸준히 갈 수 있는 수업부터 비교해 보세요.')+compare+'\n실제 개설 여부와 좌석은 확인하지 않았어요. '+(mode==='member'?'회원 앱에서 확인하거나 직원에게 문의해 주세요.':'가능한 요일·시간·기구 경험을 직원에게 알려주시면 맞는 수업을 확인할 수 있어요.')};
  }
  return {text:'가능한 시간대와 필라테스·기구 경험을 알려 주세요. 예: 화요일 오전, 리포머는 처음이에요.',context:'class',choices:['오전 · 처음이에요','저녁 · 기구 수업 경험 있어요']};
 }
 return {text:'어떤 점이 궁금하신지 조금만 더 알려주세요.',unknown:true};
}
