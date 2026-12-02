import {chatQuestion,clarification,planFrequency} from './member-plan.js';
import { pricingWindow, sourcePrice } from './content.js';
import { fixedBookingDefinition, fixedBookingKeepIntent, fixedCancellationScope, fixedPassRenewal, respond, reusableQuestion } from './engine.js';
import { hasScheduleAnchor, hasScheduleDate, publishedTimetable, unavailableTimetable } from './timetable.js';
import { explicitPricingScope, passPriceSelector, promotionAudience, publicPassConsultation, publicPassExplanation,
  publicPromotionReply, quotedPassReply, regularPassSessions, resolveQuotedPass } from './pass-consultation.js';

const appGuide='https://archivepilates.notion.site/studiomate';
const timing={오전:'오전',아침:'오전',오후:'오후',저녁:'저녁',퇴근:'저녁'};
const counts={한:1,두:2,세:3,네:4,다섯:5,여섯:6,일곱:7};
const weekly=/(?:일주일(?:에)?|주당|주(?:에)?)\s*([1-7]|한|두|세|네|다섯|여섯|일곱)\s*(?:회|번)/u;
const monthly=/한\s*달|4\s*주|월\s*몇\s*(?:회|번)/u;
const hold=/홀딩|일시\s*(?:정지|중지)|(?:수강권|회원권).{0,26}(?:멈추|멈출|멈춰|쉬|정지)|(?:여행|출장|휴가).{0,34}(?:멈추|멈출|멈춰|쉬|정지|얼려)/u;
const scheduleAsk=/시간표|스케줄|수업\s*일정|수업\s*목록|오늘\s*수업|빈\s*자리|실시간\s*좌석|몇\s*시.{0,7}수업|자리\s*(?:남|있)/u;
const rateAsk=/수강료|가격|비용|얼마(?!나)|프로모션|특가|블랙프라이데이|\d{1,2}\s*월.{0,10}수강권/u;
const bareRates=/^(?:수강료|가격|이용료|그룹\s*수강료)\s*[.?!~]*$/u;
const otherMember=/(?:친구|가족|배우자|타인|다른\s*회원).{0,14}(?:수강권|잔여|출석|이력)/u;
const personal=/(?:내|제|저의)\s*(?:수강권|시간표|예약|출석)|잔여\s*횟수|몇\s*(?:회|번)\s*남|수강\s*이력|출석\s*기록|패스키|회원\s*인증|(?:기간권|횟수권).{0,16}(?:만료일|만료\s*날짜).{0,14}(?:확인|어디|조회)/u;
const booking=/예약|취소|고정|(?:자유\s*예약)|(?:해지|종료)/u;
const bookingIntent=/예약|취소|(?:고정|자유)\s*(?:수업|예약).{0,12}(?:변경|해지|종료|가능)/u;
const refund=/환불|돈.{0,8}돌려/u;
const expiredPass=/만료\s*(?:됐|됬|되었|된|됨)|(?:기간|기한)(?:이|은)?\s*(?:끝났|끝난|끝나서|지났|지난|지나서)|이미\s*끝(?:났|난)/u;
const unusedPass=/남(?:은|았|아)|잔여|미사용|연장|다시\s*(?:시작|등록)/u;
const passType=/^(?:(?:그럼|그러면)\s*)?(기간권|횟수권)\s*(?:은|는|도|요|이요|은요|는요|이에요)?[.?!~\s]*$/u;
const pairOfDays=/(?:^|\s)([월화수목금토일])(?:요일)?\s*(?:[,·/]|과|와|랑|하고)\s*([월화수목금토일])(?:요일)?(?=$|[\s.?!]|이요|요|에)/u;
const shortTime=/^(?:오전|아침|오후|저녁|퇴근\s*후)\s*(?:이요|요|이에요|에요|에|으로)?[.!?~\s]*$/u;
const prospectOpening=/(?:필라테스|수업).{0,22}(?:들어\s*보|시작해\s*보|배워\s*보|처음\s*(?:해|들어)\s*보)(?:려고(?:\s*(?:하는데(?:요)?|해요|합니다|요))?|고\s*싶(?:어요|습니다|은데(?:요)?))\s*[.?!~]*$/u;
const trialRequest=/체험.{0,12}(?:가능|되|돼|있|해\s*볼|할\s*수)|(?:체험\s*수업|체험\s*레슨).{0,8}(?:문의|신청|추천)/u;
const directionsRequest=/어디로\s*(?:가|오)면|오시는\s*길|(?:센터|명지점|매장).{0,12}(?:어디|위치)|주소.{0,8}(?:알려|어디|뭐)/u;
const twoWeeks=/^(?:(?:그럼|그러면)\s*)?(?:2|두)\s*주\s*(?:정도)?\s*(?:도)?\s*(?:되나요|돼요|될까요|가능해요|가능할까요)\s*[?.!]*$/u;
const greeting=/^(?:(?:안녕(?:하세요|하십니까|하세용)?|안뇽|반가워요|하이|hi|hello)[!\s]*){1,3}[!?~.\s\p{Extended_Pictographic}]*$/iu;
const dayBand=/^(?:그럼\s*)?(평일|주말)(?:[에는은만]|\s)*(?:(오전|아침|오후|저녁|퇴근\s*후)\s*)?(?:이요|요|이에요|에요)?[.!?~\s]*$/u;
const askCheap=/가장\s*(?:저렴|싼|낮)|제일\s*(?:저렴|싼|낮)|최저가|저렴한\s*(?:거|것|걸|수강권)/u;
const askValue=/합리적|가성비|어느\s*쪽.*낫|뭐가\s*(?:낫|좋)/u;
const asksUnit=/회\s*당|한\s*번\s*당|수업\s*당|단가/u;
const shortUnit=/^(?:(?:그럼|그러면)\s*)?(?:회\s*당|한\s*번\s*당|수업\s*당|단가)\s*(?:으로는|으로|은|는)?\s*(?:이요|요)?[\s.?!~]*$/u;
const referToQuote=/(?:그건|그거|그\s*(?:상품|수강권)|방금\s*(?:상품|수강권))|^(?:(?:그럼|그러면)\s*)?(?:회\s*당|한\s*번\s*당|단가)\s*(?:가격|금액|얼마)/u;
const shortPass=/^(?:(?:그럼|그러면)\s*)?(?:(?:정규|그룹|프로모션|횟수권|기간권)\s*)*(?:(?:처음\s*시작|겨울\s*루틴)\s*(?:그룹\s*레슨)?\s*)?(?:(?:주\s*)?\d{1,3}\s*회\s*(?:권|기간권)?)?\s*(?:은|는|이면)?\s*(?:이요|요)?[\s.?!~]*$/u;
const excludeNamedPass=/(?:\d{1,3}\s*회(?:\s*(?:기간권|권))?|처음\s*시작|겨울\s*루틴)(?:은|는|을|를)?\s*(?:빼고|말고|제외)/u;
const otherPricing=/개인|프라이빗|듀엣/u;
const weightGoal=/^(?:목표는\s*)?(?:다이어트|체중\s*관리|감량)(?:이요|요|예요|하려고요|가\s*목표예요)?[.!?~\s]*$/u;
const thanks=/^(?:고마워(?:요)?|감사(?:해요|합니다)|덕분이에요)[!?~.\s\p{Extended_Pictographic}]*$/u;
const parking=/주차(?:장)?|출차|차량\s*등록/u;
const bookingOpen=/(?:예약|일정).{0,16}(?:언제\s*(?:열|오픈|시작|부터)|열리|오픈|개시)/u;
const dailyRoutine=/매일|날마다|매\s*일|하루(?:에)?\s*(?:한|1)\s*(?:번|회)|하루도\s*안\s*쉬/u;
const shortDaily=/^(?:그럼\s*|그러면\s*)?(?:매일|날마다)\s*(?:은|는|도|요|이요)?[.!?~\s]*$/u;
const scheduleContinuation=/^(?:(?:그럼|그러면)\s*)?(?:(?:오전|오후|저녁|아침|퇴근\s*후)\s*(?:엔|에는|은|는|에|요|이요|에도)?(?:요)?|(?:몇\s*시|몇\s*시부터)(?:예요|인가요|요)?)[.!?~\s]*$/u;
const shortWeekday=/^(?:(?:그럼|그러면|혹시)\s*)?(?:[월화수목금토일]\s*(?:요일|욜)|주말)(?:\s*(?:오전|아침|오후|저녁|퇴근\s*후))?\s*(?:인가요|이요|요|엔|에는|은|는|도|에|에도|만)?(?:요)?[.!?~\s]*$/u;
const shortDate=/^(?:그럼\s*|그러면\s*)?(?:오늘|내일|모레|어제)\s*(?:은|는|도|요|이요)?(?:요)?[.!?~\s]*$/u;
const repairAsk=/^(?:지금\s*)?(?:계속\s*)?(?:이상해(?:요)?|그게\s*아니(?:에요|야)|그거\s*아닌데(?:요)?|다시\s*(?:설명해\s*줘|말해\s*줘))(?:[.!?~\s]*)$/u;
const routineChoice={
  home:/집(?:에선|에서|에서도|이요|요)|홈트|혼자\s*운동/u,
  studio:/센터(?:에서|에|요|이요)|센터\s*수업|수업만|수업을\s*매일/u
};
const amount=n=>n.toLocaleString('ko-KR')+'원';
const priceLine=r=>r.name+' · '+amount(r.price)+' · '+r.duration;
const teamProfiles={김기효:'kihyo',배민진:'minjin',정은영:'eunyoung',이초림:'chorim',정유리:'yuri'};

function rule(rules,id){return rules?.rules?.find(row=>row.id===id)?.text??'';}
function planText(p,question){
  const first=p.beginner?'처음이시면 기본 동작을 설명하는 입문 수업부터 알아보는 게 좋아요.':'꾸준히 다닐 수 있는 시간대를 먼저 기준으로 잡으면 좋아요.';
  const day=p.days?.length?p.days.map(d=>d+'요일').join('·'):p.day?p.day+'요일':p.band??'', time=p.time??'', freq=p.frequency;
  const where=[day,time].filter(Boolean).join(' ');
  if(p.onlyDay&&day&&freq)return {text:where+'만 가능하면 한 번씩 다니는 기준으로 주 1회, 4주에 4회예요. 실제 개설 시간과 남은 자리는 회원 앱에서 확인해 주세요.',appGuide};
  if(monthly.test(question)&&freq)return {text:'주 '+freq+'회라면 4주에 '+freq*4+'회예요. 달력상 한 달 횟수는 시작일과 요일에 따라 달라질 수 있어요.'};
  const questionText=!freq?'일주일에 몇 번 정도 오실 수 있으세요?':!day?'어느 요일이 가장 편하세요?':!time?'오전, 오후, 저녁 중 어느 시간대가 편하세요?':'실제 개설 시간과 남은 자리는 회원 앱에서 확인해 주세요.';
  const conditions=[where,freq?'주 '+freq+'회':''].filter(Boolean).join(' · ');
  return {text:[first,conditions?conditions+' 기준으로 비교해 볼 수 있어요.':'',questionText].filter(Boolean).join(' '),...(day&&freq&&time?{appGuide}:{}),...(!freq?{guidanceStep:'frequency',choices:['주 1회','주 2회','주 3회']}:day&&!time?{choices:['오전','오후','저녁']}:!day?{choices:['평일','주말']}:{})};
}
function nextPlan(previous,q,askedFrequency){
  const p={...previous};
  const match=planFrequency(q,askedFrequency);
  const day=q.match(/([월화수목금토일])요일/u)?.[1];
  const multiDay=q.match(pairOfDays);
  const band=q.match(dayBand)?.[1];
  if(match)p.frequency=match;
  if(multiDay&&multiDay[1]!==multiDay[2]){
    delete p.band;
    p.day=multiDay[1];p.days=multiDay.slice(1);p.onlyDay=false;
  }else if(day){
    delete p.band;
    delete p.days;
    p.day=day;p.onlyDay=/밖에|요일\s*만/u.test(q);
  }else if(band){
    delete p.day;delete p.days;
    p.band=band;p.onlyDay=false;
  }
  const time=q.match(/오전|아침|오후|저녁|퇴근/u)?.[0];
  if(time)p.time=timing[time];
  if(/처음|초보|입문|경험이\s*없/u.test(q))p.beginner=true;
  return p;
}

export function conversationTurn(question, previous={}, {rules=null,now=new Date()}={}){
  if(!reusableQuestion(question))return {...respond(question,{rules,now}),state:previous,hideInput:true};
  const q=chatQuestion(question);
  if(greeting.test(q))return {text:'안녕하세요! 시간표, 수강료, 예약 등 궁금한 내용을 편하게 물어보세요.',state:previous,direct:true};
  if(thanks.test(q))return {text:'천만에요! 또 궁금한 게 있으면 편하게 물어보세요.',state:previous,direct:true};
  if(otherMember.test(q))return {text:'다른 회원의 수강권이나 이용내역은 안내하지 않아요. 본인의 기록은 회원 앱에서 확인해 주세요.',state:previous,hideInput:true,appGuide};
  const suppliedFrequency=previous.guidedNext==='frequency'&&Boolean(planFrequency(q,true));
  const plan=nextPlan(previous.plan,q,suppliedFrequency);
  const state={plan,topic:'',context:''};
  const close=result=>({...result,state:{...state,topic:result.topic??'',context:result.context??'',...(result.guidanceStep?{guidedNext:result.guidanceStep}:{})}});
  const clarify=()=>({
    ...clarification,state:previous,clarify:true
  });
  const {month,valid,explicitCurrent}=pricingWindow(q,now);
  const rates=month?.source, rateLabel=month?month.label+' 수강료 원문':undefined;
  const rateRows=month?.regular??[];
  // A product name is not a request to switch the applicable price month.
  const previousPrice=previous.topic==='pricing'?previous:{};
  const priceUnavailable=!valid||!explicitCurrent&&(previousPrice.priceUnavailable||
    Boolean(previousPrice.pricingMonth&&previousPrice.pricingMonth!==month?.start));
  const asksRefund=refund.test(q)&&!/홀딩이나\s*환불/u.test(q);
  const shelf=hold.test(q)||previous.context==='hold'&&/^(?:기간권|횟수권|잘 모르겠어요)[이예요인데요.\s?]*$/u.test(q);
  const existing=options=>respond(q,{rules,now,mode:'member',...options});
  const rateResponse=result=>result.source===sourcePrice?{...result,source:rates,sourceLabel:rateLabel}:result;
  const starter=prospectOpening.test(q);
  const planAsk=/어떤\s*수업|수업.{0,8}추천|처음|초보|일정을\s*짜|(?:뭐|뭘|무엇)\s*(?:(?:부터|먼저)\s*)?(?:들어|들으면|시작)/u.test(q)||weekly.test(q)&&/운동|다니|가고|방문|가능|퇴근/u.test(q);

  if(asksRefund)return close({...respond('환불 상담',{rules,now,mode:'member'}),inquiry:'refund',topic:'refund'});
  const expiredType=expiredPass.test(q)?q.match(/기간권|횟수권/u)?.[0]:
    previous.context==='expired-pass'?q.match(passType)?.[1]:null;
  if(expiredType||expiredPass.test(q)&&unusedPass.test(q)){
    const result=respond('만료된 '+(expiredType??'수강권')+'에 남은 횟수 연장',{rules,now,mode:'member'});
    return close({...result,...(expiredType==='기간권'?{text:'만료된 기간권은 유료 기간 연장 대상이 아니에요. 다시 시작하시려면 재등록 가능 여부와 수강권을 직원에게 확인해 주세요.'}:{}),
      topic:'renewal',context:'expired-pass',localRenewal:true,
      ...(expiredType?{inquiry:'staff'}:{choices:['기간권','횟수권']})});
  }
  if((!rateAsk.test(q)&&personal.test(q))||previous.topic==='member'&&(shortDate.test(q)||/^(?:그럼|그러면).*(?:언제까지|예약|몇\s*(?:회|번))/u.test(q))){
    const reply=respond('내 수강권',{rules,now,mode:'member'});
    return close({...reply,appGuide,topic:'member'});
  }
  if(fixedPassRenewal(q,previous.context)){
    return close({...existing({context:previous.context}),topic:'booking',officialOnly:true,localPolicy:true});
  }
  const keepFixed=fixedBookingKeepIntent(q,previous.context);
  if(keepFixed){
    return close({...existing({context:previous.context}),topic:'booking',officialOnly:true,localPolicy:true,
      ...(keepFixed==='keep'?{appGuide}:{})});
  }
  if(fixedBookingDefinition(q,previous.context)){
    return close({...existing({context:previous.context}),topic:'booking',context:'fixed',officialOnly:true,localPolicy:true});
  }
  const fixedScope=fixedCancellationScope(q,previous.context);
  if(fixedScope){
    const result=existing({context:previous.context});
    return close({...result,topic:'booking',localPolicy:true,
      ...(result.choices?.length?{}:{inquiry:'staff'})});
  }
  if(repairAsk.test(q))return clarify();
  const product=publicPassExplanation(q,previous,plan);
  if(product){
    const reply=close(product);
    return {...reply,state:{...reply.state,passProducts:true,...(priceUnavailable?{priceUnavailable:true}:{})}};
  }
  const teamMember=Object.keys(teamProfiles).find(name=>q.includes(name));
  const teamQuestion=/팀\s*아카이브|강사(?:님)?\s*(?:소개|프로필|이력)|누가\s*가르치/u.test(q);
  const brandQuestion=/아카이브.{0,20}(?:이름|철학|가치|히스토리|연혁|기록|창립)|아카이브\s*메소드|ARCHIVE\s*METHOD|언제\s*(?:문을\s*열|시작했)/iu.test(q);
  if(teamMember||teamQuestion||brandQuestion){
    const history=/연혁|히스토리|창립|개원|문을\s*열|언제\s*시작했/u.test(q);
    const identity=teamMember?teamProfiles[teamMember]:teamQuestion?'team':history?'history':'story';
    const source=teamMember?'https://archivepilates.com/teams/'+identity:teamQuestion?'https://archivepilates.com/teams':'https://archivepilates.com/';
    const text=teamMember||teamQuestion?'각 구성원의 역할과 수업에서 중요하게 보는 점은 공식 프로필에서 확인할 수 있어요.'
      :history?'확인된 개원 연도나 상세 연혁은 안내에 포함되어 있지 않아요.'
      :'아카이브는 움직임을 먼저 관찰하고, 그날에 맞게 수업을 조정하고, 발견한 내용을 기록해 다음 수업에 반영해요.';
    return close({topic:'identity',identity,text,source,sourceLabel:teamMember||teamQuestion?'팀아카이브 공식 프로필':'ARCHIVE PILATES 공식 소개'});
  }
  const knownHoldingType=previous.context==='hold'?previous.holdingType:null;
  if(knownHoldingType&&twoWeeks.test(q)){
    const unit=knownHoldingType==='기간권'?'월요일부터 일요일까지의 주 단위':'시작 요일과 관계없이 7일 단위';
    const reply=close({text:'2주는 '+unit+'로 두 번에 해당해요. 실제로 신청할 수 있는지는 수강권의 남은 홀딩 한도와 유효기간을 직원에게 확인해 주세요.',
      inquiry:'staff',topic:'holding',context:'hold',officialOnly:true,localPolicy:true});
    return {...reply,state:{...reply.state,holdingType:knownHoldingType}};
  }
  if(shelf){
    const normalized=hold.test(q)&&!/^홀딩이나\s*환불/u.test(q)&&!/만료|이미\s*끝|기간.{0,4}지난/u.test(q)?q+' 홀딩':q;
    const result=respond(normalized,{rules,now,mode:'member',context:'hold'});
    const base=/여행|출장|휴가/u.test(q)?rule(rules,'holding-base'):'';
    const type=q.match(passType)?.[1]??(hold.test(q)?q.match(/기간권|횟수권/u)?.[0]:null);
    const reply=close({...result,text:[base,result.text].filter(Boolean).join(' '),inquiry:'staff',topic:'holding',context:result.context??'hold',
      ...(type?{officialOnly:true,localPolicy:true}:{})});
    return type?{...reply,state:{...reply.state,holdingType:type}}:reply;
  }
  const scheduleFollow=previous.topic==='schedule'&&!rateAsk.test(q)&&!booking.test(q)&&
    (shortWeekday.test(q)||shortDate.test(q)||scheduleContinuation.test(q)||
      hasScheduleAnchor(q)||hasScheduleDate(q)&&/수업|시간|언제|몇\s*시|있어요|있나요/u.test(q));
  if(scheduleAsk.test(q)||scheduleFollow||previous.topic==='plan'&&shortDate.test(q)||
    (hasScheduleAnchor(q)||/크리스마스|성탄절/u.test(q))&&/수업.{0,8}(?:있|하나요|해요|열)|영업|휴무|쉬나요|쉬어요|열어요|여나요/u.test(q)&&!rateAsk.test(q)&&!booking.test(q)){
    const scheduleQuestion=scheduleFollow&&!hasScheduleDate(q)?previous.scheduleQuestion||q:q;
    const keepUnverified=scheduleFollow&&previous.scheduleUnavailable&&!hasScheduleAnchor(q);
    const scheduleDay=scheduleQuestion===previous.scheduleQuestion?previous.scheduleDay:null;
    const timetable=keepUnverified?null:publishedTimetable(scheduleQuestion,now,{suggestedDay:scheduleDay});
    const reply=close({
      ...(timetable?.closure??(timetable?{text:'명지점 월간 예정표예요. 남은 자리와 당일 변경은 회원 앱에서 확인해 주세요.',
        timetable,source:timetable.source,sourceLabel:timetable.title+' 원문',appGuide}:unavailableTimetable)),
      localSchedule:!timetable||Boolean(timetable.closure)||scheduleFollow,topic:'schedule'});
    return {...reply,state:{...reply.state,scheduleQuestion,scheduleDay:timetable?.selectedDay??scheduleDay,scheduleUnavailable:!timetable}};
  }
  const commonRule=parking.test(q)?'other-facility':bookingOpen.test(q)&&!/취소|변경|해지/u.test(q)?'other-booking':'';
  if(commonRule){
    const text=rule(rules,commonRule);
    return {text:text||'정확한 안내는 카카오톡으로 직원에게 문의해 주세요.',state:previous,direct:true,
      ...(!text?{inquiry:'staff'}:{})};
  }
  if(trialRequest.test(q)){
    return close({text:'체험수업 개설 여부와 가능한 시간은 직원에게 확인해 주세요. 처음이시면 가능한 요일과 시간대를 같이 알려주시면 좋아요.',
      inquiry:'staff',topic:'trial',localPolicy:true});
  }
  if(directionsRequest.test(q)){
    return close({text:'아카이브필라테스 명지점 위치는 공식 홈페이지에서 확인해 주세요.',
      source:'https://archivepilates.com/',sourceLabel:'명지점 공식 홈페이지',topic:'directions',localPolicy:true});
  }
  const requestedScope=explicitPricingScope(q);
  const scope=requestedScope??previousPrice.pricingScope;
  const cheap=askCheap.test(q), value=askValue.test(q), unit=asksUnit.test(q);
  const explicitPrice=/수강료|수강권|회원권|가격|비용|결제\s*금액/u.test(q);
  const selector=passPriceSelector(q);
  const excludedPass=Boolean(selector&&excludeNamedPass.test(q));
  const namedComparison=Boolean(selector?.counts.length>1&&unit&&!excludedPass&&
    (cheap||value||/비교|차이|어느|어떤.{0,8}(?:낫|싸)/u.test(q)));
  const passShorthand=selector&&shortPass.test(q)&&(!suppliedFrequency&&
    (selector.first||selector.winter||/권/u.test(q)||Boolean(previousPrice.quotedMetric)));
  const namedTurn=Boolean(selector&&(unit||explicitPrice||/얼마|금액|총액/u.test(q)||passShorthand));
  const acrossOffers=/그\s*중|이\s*중|중에서|중\s*회당/u.test(q);
  const previousQuote=previousPrice.quotedPass;
  const quoteFollow=unit&&!namedTurn&&!acrossOffers&&!cheap&&!value&&
    (!requestedScope||requestedScope===previousQuote?.scope)&&
    (shortUnit.test(q)||referToQuote.test(q)||otherPricing.test(q))&&previousQuote;
  const comparison=(cheap||value||namedComparison||unit&&(acrossOffers||previousPrice.pricingComparison&&shortUnit.test(q)))&&
    (previous.topic==='pricing'||explicitPrice||requestedScope||selector);
  const quoteTurn=namedTurn&&!namedComparison&&!(excludedPass&&comparison)||Boolean(quoteFollow)||unit&&!comparison;
  const rateFollow=previous.topic==='pricing'&&(suppliedFrequency||/^(?:주\s*[1-7]\s*(?:회|번)|[1-7]\s*(?:회|번))[\s.요만]*$/u.test(q));
  const audience=scope==='promotion'?promotionAudience(q):'';
  const promoTurn=scope==='promotion'&&Boolean(requestedScope||rateAsk.test(q)||comparison||audience);
  const pass=promoTurn||quoteTurn?null:publicPassConsultation(q,previous,now);
  const priceReply=(result,pricingState={})=>{
    const reply=close(result);
    return {...reply,state:{...reply.state,pricingMonth:month?.start,...pricingState}};
  };
  if(priceUnavailable&&(pass||comparison||quoteTurn||excludedPass||rateAsk.test(q)||requestedScope||rateFollow||promoTurn||
    previous.topic==='pricing'&&passType.test(q))){
    const reply=close({text:comparison
      ?'현재 적용되는 수강료를 확인하지 못했어요. 확인되지 않은 달의 가격을 기준으로 추천하지는 않아요.'
      :'요청하신 달에 적용되는 수강료는 확인되지 않아요. 적용 월과 상품을 직원에게 확인해 주세요.',
      topic:'pricing',inquiry:'staff',direct:true,localProduct:true,officialOnly:true});
    return {...reply,state:{...reply.state,priceUnavailable:true,...(scope?{pricingScope:scope}:{})}};
  }
  const selectPass=(selection,reference=null)=>resolveQuotedPass(month,selection,{q,requestedScope,
    previousScope:previousPrice.pricingScope,reference});
  const askWhichPass=()=>priceReply({text:'어느 수강권을 말씀하시는지 알려주세요. 정확한 상품명이나 그룹·듀엣 같은 수업 종류를 알려주시면 확인해 드릴게요.',
    topic:'pricing',direct:true,localProduct:true,officialOnly:true},
  {pricingScope:scope,quotedMetric:unit?'unit':previousPrice.quotedMetric});
  if(namedComparison){
    const selected=selector.counts.map(count=>selectPass({...selector,counts:[count]}));
    if(selected.some(p=>!p||!(p.sessions>0))||selected.some(p=>p.kind!==selected[0].kind))return askWhichPass();
    const ranked=selected.sort((a,b)=>a.price/a.sessions-b.price/b.sessions);
    const lines=ranked.map(p=>p.name+' · '+(p.perPerson?'1인 ':'')+'회당 '+amount(p.price/p.sessions));
    return priceReply({text:['모든 횟수를 이용했을 때의 비교예요.',...lines,...ranked.map(p=>p.conditions).filter(Boolean),
      ...(ranked.some(p=>p.scope==='promotion')?[month.promotionNotice]:[])].join('\n'),
      source:rates,sourceLabel:rateLabel,topic:'pricing',direct:true,localProduct:true,officialOnly:true},
    {pricingScope:scope,quotedMetric:'unit'});
  }
  const excluded=excludedPass&&comparison?selectPass(selector):null;
  if(excludedPass&&!excluded)return askWhichPass();
  const retainedExclusion=comparison&&!namedTurn&&!requestedScope?previousPrice.pricingExclusion:null;
  const pricingExclusion=excluded?{scope:excluded.scope,name:excluded.name}:retainedExclusion;
  if(quoteTurn){
    const selected=selectPass(namedTurn?selector:null,quoteFollow||null);
    if(!selected)return askWhichPass();
    const quoteUnit=unit||passShorthand&&previousPrice.quotedMetric==='unit';
    const quoteAudience=selected.scope==='promotion'?promotionAudience(q)||previousPrice.promotionAudience||'':'';
    return priceReply(quotedPassReply(selected,month,{unit:quoteUnit,audience:quoteAudience}),
      {pricingScope:selected.scope,promotionAudience:quoteAudience,quotedPass:{scope:selected.scope,name:selected.name},
        quotedMetric:quoteUnit?'unit':'total'});
  }
  if(pricingExclusion?.scope==='promotion'||promoTurn&&pricingExclusion?.scope!=='regular'){
    const previousAudience=previousPrice.pricingScope==='promotion'?previousPrice.promotionAudience:'';
    const currentAudience=audience||previousAudience||'';
    const metric=unit?'unit':cheap?'total':audience?previousPrice.promotionMetric||'':'';
    return priceReply(publicPromotionReply(q,month,{metric,audience:currentAudience,
      excludeName:pricingExclusion?.scope==='promotion'?pricingExclusion.name:''}),
    {pricingScope:'promotion',promotionAudience:currentAudience,promotionMetric:metric,pricingComparison:Boolean(metric),pricingExclusion});
  }
  if(pass)return priceReply({...pass.result,...(month?.label==='12월'?{localProduct:true,officialOnly:true}:{})},
    {pricingScope:'regular',passConsultation:pass.context});
  const otherScope=otherPricing.test(q)||!/그룹/u.test(q)&&scope==='other';
  if(comparison){
    if(otherScope){
      return priceReply({text:'개인·듀엣 등 정규 그룹권과 다른 상품은 같은 기준으로 가격을 비교할 수 없어요. 요청하신 상품의 공개 조건은 원문에서, 실제 판매 여부는 직원에게 확인해 주세요.',
        source:rates,sourceLabel:rateLabel,topic:'pricing',inquiry:'staff',localProduct:true,officialOnly:true},{pricingScope:'other'});
    }
    const comparing=rateRows.filter(r=>r.name!==pricingExclusion?.name);
    const cheapest=comparing.reduce((a,b)=>a.price<=b.price?a:b);
    const rows=comparing.map(r=>({...r,unit:r.price/regularPassSessions(r)}));
    const cheapestUnit=rows.reduce((a,b)=>a.unit<=b.unit?a:b);
    const headline=unit?month.label+' 정규 그룹권을 안내 횟수만큼 모두 이용했을 때, 회당 금액이 가장 낮은 건 '+priceLine(cheapestUnit)+'으로 회당 '+amount(cheapestUnit.unit)+'이에요.':
      cheap?month.label+' 정규 그룹권 중 결제 총액이 가장 낮은 건 '+priceLine(cheapest)+'이에요.':
      '처음이라면 결제 총액이 낮은 8회권부터, 일정이 안정적이라면 실제로 소진할 횟수를 기준으로 비교해 보세요.';
    const notes=plan.frequency>=4
      ?'말씀하신 주 '+plan.frequency+'회라면 4주에 약 '+plan.frequency*4+'회예요. 8회권은 시작 비용은 낮지만 그 속도라면 약 '+(8/plan.frequency).toLocaleString('ko-KR',{maximumFractionDigits:1})+'주 분량이에요. '+month.label+' 공개표에는 주 4회 이상 기간권이 없어, 꾸준히 다닐 계획이라면 20회권도 함께 비교할 만해요.'
      :'총액이 가장 낮은 것과 한 번당 비용이 가장 낮은 건 달라요. 주 몇 회 정도 다니실지 알려주시면 실제로 쓸 횟수 기준으로 비교해드릴게요.';
    return priceReply({text:[headline,notes,...(!cheap&&!unit?[priceLine(cheapest),priceLine(rateRows.find(r=>r.name.includes('20회')))]:[])].join('\n\n'),
      source:rates,sourceLabel:rateLabel,topic:'pricing',localProduct:true,officialOnly:true},
    {pricingScope:'regular',pricingComparison:true,pricingExclusion});
  }
  if(rateAsk.test(q)||rateFollow||requestedScope==='regular'){
    if(otherScope){
      return priceReply({text:month.label+' 개인·듀엣 수강료와 프로모션 조건은 아래 원문에서 확인할 수 있어요. 실제 판매 여부나 선착순 혜택이 남았는지는 직원에게 확인해 주세요.',source:rates,sourceLabel:rateLabel,topic:'pricing'},{pricingScope:'other'});
    }
    if(weekly.test(q)||/^[1-7]\s*(?:회|번)/u.test(q)||suppliedFrequency){
      const compared=suppliedFrequency?respond('수강료 주 '+plan.frequency+'회',{rules,now,mode:'member'}):existing();
      return priceReply({...rateResponse(compared),topic:'pricing'},{pricingScope:'regular'});
    }
    return priceReply({text:[month.label+' 명지점 정규 그룹 수강료예요. 부가세가 포함되며 기간은 첫 수업일부터 계산해요.',
      ...rateRows.map(priceLine),plan.frequency?'말씀하신 주 '+plan.frequency+'회 기준으로 비교해드릴게요.':'주 몇 회 방문할 수 있는지 알려주시면 비교해 드릴게요.'].join('\n'),
      source:rates,sourceLabel:rateLabel,choices:plan.frequency?['가장 저렴한 거','뭐가 가장 합리적이야']:['주 1회','주 2회','주 3회'],topic:'pricing',
      ...(bareRates.test(q)||requestedScope==='regular'?{localProduct:true,officialOnly:true}:{}),...(plan.frequency?{}:{guidanceStep:'frequency'})},{pricingScope:'regular'});
  }
  if(weightGoal.test(q)){
    const p=planText(plan,q);
    return close({...p,text:'체중 관리가 목표군요. 필라테스만으로 감량을 보장할 수는 없어서, 우선 꾸준히 갈 수 있는 일정부터 잡아볼게요.\n\n'+p.text,
      topic:'plan',localPlan:true,localGoal:true});
  }
  const atHome=routineChoice.home.test(q), atStudio=routineChoice.studio.test(q);
  if(dailyRoutine.test(q)||previous.routine==='daily'&&(atHome||atStudio)){
    const repeat=previous.routine==='daily'&&shortDaily.test(q);
    const detail=atHome&&!atStudio?'daily_home':(atStudio&&!atHome)||repeat?'daily_studio':'daily';
    const combined=detail!=='daily';
    const result=close({text:detail==='daily_home'
      ?'센터에 오는 날과 집에서 가볍게 움직이는 날을 나눠서 계획할 수 있어요. 센터에 오기 편한 요일부터 정해 볼까요?'
      :detail==='daily_studio'
      ?'센터에 매일 오는 걸 말씀하신다면, 가능한지는 수강권 조건과 날짜별 개설·예약 상황에 따라 달라요. 먼저 예정표를 보고 실제 예약 가능 여부는 회원 앱에서 확인해 주세요.'
      :'매일 운동하는 것과 매일 센터 수업을 듣는 건 달라요. 센터 수업만 매일 듣고 싶으세요, 아니면 집에서 하는 운동도 포함할까요?',
    choices:combined?undefined:['센터 수업만','집에서도 운동'],...(detail==='daily_studio'?{appGuide}:{}),
    topic:'plan',planDetail:detail});
    return {...result,state:{...result.state,routine:'daily'}};
  }
  if(!bookingIntent.test(q)&&(starter||planAsk||previous.topic==='plan'&&(monthly.test(q)||/요일|아침|오전|오후|저녁|퇴근/u.test(q)||dayBand.test(q)||pairOfDays.test(q)||weekly.test(q)||suppliedFrequency))){
    if(starter)plan.beginner=true;
    const canOffer=(plan.day||plan.band)&&plan.time&&plan.frequency&&!plan.onlyDay&&!monthly.test(q);
    const guidedStart=starter||previous.guidedStarter===true&&previous.topic==='plan'&&
      Boolean(suppliedFrequency||pairOfDays.test(q)||shortWeekday.test(q)||dayBand.test(q)||shortTime.test(q));
    const local=planText(plan,q);
    const readyTime=Boolean(canOffer&&previous.topic==='plan'&&shortTime.test(q));
    const result=close({...local,...(canOffer?{text:local.text+' 기간권과 횟수권 중 어떤 방식이 더 편한지도 비교해 볼까요?',
      choices:['기간권과 횟수권 비교','기간권 설명','횟수권 설명']}:{}),topic:'plan',localPlan:true,localPlanReady:readyTime||guidedStart});
    return {...result,state:{...result.state,...(canOffer?{passProducts:true}:guidedStart?{guidedStarter:true}:{})}};
  }
  const continuation=previous.context==='booking'&&/고정|자유|모르겠어요/u.test(q)
    ||previous.context==='fixed'&&/한\s*번|이번\s*수업|취소|변경|해지|종료|그만|다음\s*달부터/u.test(q)
    ||previous.context==='flexible'&&/주말|토요일|일요일|공휴일/u.test(q);
  const result=rateResponse(existing({context:continuation?previous.context:''}));
  if(result.unknown)return clarify();
  return close({...result,...(result.memberApp?{appGuide}:{}),
    ...(result.context==='fixed'&&continuation&&previous.context==='fixed'
      ||bookingIntent.test(q)&&/(?:들어|시작해|배워)\s*보(?:려|고)/u.test(q)?{localPolicy:true}:{}),
    ...(booking.test(q)&&!(result.choices?.length)?{inquiry:'staff'}:{}),
    topic:result.memberLookup?'member':booking.test(q)||continuation?'booking':result.context==='pass'?'pricing':''});
}
