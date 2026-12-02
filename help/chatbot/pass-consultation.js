import {pricingWindow} from './content.js';
import {publishedTimetable} from './timetable.js';

const appGuide='https://archivepilates.notion.site/studiomate';
const promo=/프로모션|블랙\s*프라이데이|특가|겨울\s*루틴|처음\s*시작.{0,12}10\s*회/u;
const regular=/정규|정가|일반\s*(?:권|수강권|가격|그룹)/u;
const excludePromo=/프로모션(?:은|는|을|를)?\s*(?:말고|빼고|제외)/u;
const excludeRegular=/(?:정규(?:\s*(?:그룹|가격|수강권|권))?|정가)(?:는|은|을|를)?\s*(?:말고|빼고|제외)/u;
const audienceExpression=/(?:신규|기존|복귀|재등록|첫\s*유료\s*등록|현재\s*다니)(?:\s*회원|\s*등록|\s*이면|\s*라면|\s*기준|\s*고)/u;
const recommend=/(?:추천|비교)\s*(?:상품|수강권|회원권)|(?:상품|수강권|회원권)\s*(?:을|를|이|은|는)?\s*(?:추천|비교)|어떤\s*(?:상품|수강권|회원권)|뭘\s*(?:끊|등록)/u;
const anyDay=/요일\s*(?:은|이|에는)?\s*(?:상관\s*없|무관|관계\s*없)|아무\s*요일|요일\s*무관/u;
const number='([1-7]|한|두|세|네|다섯|여섯|일곱)';
const counts={한:1,두:2,세:3,네:4,다섯:5,여섯:6,일곱:7};
const frequencyPattern=new RegExp('^(?:보통\\s*)?(?:(?:주(?:당|에)?|일주일(?:에)?)\\s*)?'+number+
  '(?:\\s*(?:에서|내지|[~～–—-])\\s*'+number+')?\\s*(?:회|번)(?:\\s*(?:정도|쯤))?(?:이요|요|이에요)?[.!?\\s]*$','u');
const amount=n=>n.toLocaleString('ko-KR')+'원';
const passLine=pass=>pass.name+' · '+(pass.perPerson?'1인 ':'')+amount(pass.price)+' · '+pass.duration;
const minuteValue=clock=>Number(clock.slice(0,2))*60+Number(clock.slice(3,5));

const products=/기간권|횟수권/u;
const contrast=/비교|차이|다르|달라|다른|둘.{0,4}중/u;
const explanation=/설명|알려|뭔지|뭐(?:야|예요|에요)|어떤\s*(?:상품|수강권|회원권)|어떻게\s*(?:쓰|이용)/u;
const operations=/홀딩|연장|정지|쉬고|멈추|환불|만료|유효기간\s*(?:끝|지나)|남은\s*횟수|예약|취소|결제/u;
const money=/가격|수강료|비용|얼마(?!나)|프로모션|특가/u;
const shortOption=/^(?:(?:그럼|그러면)\s*)?(기간권|횟수권)\s*(?:은|는|도|요|이요|은요|는요|이에요)?[.?!~\s]*$/u;
const irregular=/불규칙|들쑥날쑥|매주.{0,12}(?:달라|바뀌)|주마다.{0,12}(?:달라|바뀌)|교대\s*근무/u;
export function publicPassExplanation(q,previous,plan){
  const explicit=products.test(q), short=shortOption.exec(q), active=previous.passProducts===true;
  const variable=irregular.test(q);
  if(operations.test(q)||money.test(q))return null;
  // A ticket type in a holding flow answers the existing policy question; it
  // is not a request for a new subscription unless they ask for a comparison.
  if(previous.context==='hold'&&!contrast.test(q))return null;
  if(!(explicit&&(contrast.test(q)||explanation.test(q)||active&&short)
    ||variable&&recommend.test(q)
    ||active&&(contrast.test(q)||variable||readFrequency(q))))return null;
  const period=q.includes('기간권'), count=q.includes('횟수권');
  const comparison=period===count||contrast.test(q);
  const fixed='기간권은 정해진 주당 횟수에 맞춰 꾸준히 다니는 이용권이에요.';
  const flexible='횟수권은 정해진 유효기간 안에 구매한 횟수를 나눠 쓰는 이용권이에요.';
  const options=[...(comparison||period?[fixed]:[]),...(comparison||count?[flexible]:[])];
  if(comparison)options.push(variable
    ?'매주 가능한 날이 달라진다면 횟수권부터 보시는 게 좋아요. 실제로 갈 수 있는 수업과 남은 자리는 별도로 확인해 주세요.'
    :plan.frequency===2
    ?'주 2회를 매주 꾸준히 지킬 수 있으면 기간권, 야근 등으로 주마다 일정이 달라지면 횟수권부터 비교해 보세요.'
    :'매주 비슷한 횟수로 다니면 기간권, 주마다 일정이 달라지면 횟수권이 더 편할 수 있어요.');
  if(!comparison)options.push(period
    ?'예를 들어 주 2회 기간권은 매주 두 번 정도 꾸준히 다니려는 분이 볼 만해요.'
    :'예를 들어 이번 주 한 번, 다음 주 두 번처럼 방문 횟수를 다르게 잡고 싶을 때 볼 만해요.');
  return {text:options.join('\n\n'),topic:'pricing',officialOnly:true,localProduct:true};
}

export function explicitPricingScope(q){
  if(excludePromo.test(q))return 'regular';
  if(excludeRegular.test(q))return 'promotion';
  if(regular.test(q))return 'regular';
  return promo.test(q)?'promotion':null;
}

export function promotionAudience(q){
  if(!audienceExpression.test(q)&&!/^(?:그럼\s*)?(?:신규|기존|복귀)\s*(?:는|은|요|면)?[.?!\s]*$/u.test(q))return '';
  if(/복귀/u.test(q))return 'returning';
  if(/기존|재등록|현재\s*다니/u.test(q))return 'existing';
  return 'new';
}

export function regularPassSessions(pass){
  return Number(pass.name.match(/횟수권\s+(\d+)회/u)?.[1])||
    pass.frequency*Number(pass.duration.match(/^(\d+)주$/u)?.[1]);
}

export function passPriceSelector(q){
  const period=/주\s*([1-7])\s*회/u.exec(q);
  const counts=[...new Set(Array.from(q.replace(/주\s*[1-7]\s*회/gu,'').matchAll(/(?<!\d)(\d{1,3})\s*회(?!\s*당)/gu),m=>Number(m[1])))];
  const first=/처음\s*시작(?!\s*(?:하|해|했|할|한|합|됩|됐|되|될))/u.test(q), winter=/겨울\s*루틴/u.test(q);
  const frequency=period&&/기간권|주\s*[1-7]\s*회\s*권/u.test(q)?Number(period[1]):0;
  if(!first&&!winter&&!frequency&&!counts.length)return null;
  return {first,winter,frequency,counts};
}

export function resolveQuotedPass(month,selector,{q='',requestedScope,previousScope,reference}={}){
  const offers=[...month.regular.map(pass=>({...pass,sessions:regularPassSessions(pass),kind:'group',scope:'regular'})),
    ...month.promotions.map(pass=>({...pass,scope:'promotion'}))];
  let matches=offers.filter(pass=>!requestedScope||requestedScope===pass.scope);
  if(/듀엣/u.test(q))matches=matches.filter(p=>p.kind==='duet');
  else if(/개인|프라이빗/u.test(q))return null;
  else if(/그룹/u.test(q))matches=matches.filter(p=>p.kind==='group');
  if(/부원장/u.test(q))matches=matches.filter(p=>p.name.includes('(부원장)'));
  else if(/강사\s*(?:기준|권|\))/u.test(q))matches=matches.filter(p=>p.name.includes('(강사)'));
  if(!selector)return matches.find(pass=>pass.scope===reference?.scope&&pass.name===reference?.name)??null;
  const {first,winter,frequency,counts}=selector;
  if(first&&winter||counts.length>1||frequency&&counts.length)return null;
  if(first||winter)matches=matches.filter(p=>p.scope==='promotion'&&(first?/처음\s*시작/u:/겨울\s*루틴/u).test(p.name));
  if(counts.length)matches=matches.filter(p=>!/기간권/u.test(p.name)&&p.sessions===counts[0]);
  if(frequency)matches=matches.filter(p=>p.scope==='regular'&&p.frequency===frequency&&/기간권/u.test(p.name));
  if(matches.length>1&&previousScope){
    const inScope=matches.filter(p=>p.scope===previousScope);
    if(inScope.length)matches=inScope;
  }
  return matches.length===1?matches[0]:null;
}

export function quotedPassReply(pass,month,{unit,audience}){
  const scope=pass.scope==='regular'?'정규 ':'프로모션 ';
  const summary=month.label+' '+scope+pass.name+' 기준이에요. '+(pass.perPerson?'1인 ':'')+'결제 금액 '+amount(pass.price)+' · 유효기간 '+pass.duration+'.';
  const perUse=Number.isSafeInteger(pass.sessions)&&pass.sessions>0
    ?pass.sessions+'회를 모두 이용하면 회당 '+amount(pass.price/pass.sessions)+'이에요.'
    :'공개자료에서 전체 이용 횟수를 확인할 수 없어 회당 금액은 안내하기 어려워요.';
  return {
    text:[summary,unit?perUse:'',pass.conditions,
      pass.newOrReturningOnly&&audience==='existing'?'이용 중인 기존 회원은 이 프로모션 대상이 아니에요.':'',
      pass.scope==='promotion'?month.promotionNotice:''].filter(Boolean).join('\n'),
    source:month.source,sourceLabel:month.label+' 수강료 원문',
    topic:'pricing',direct:true,localProduct:true,officialOnly:true,
    ...(pass.scope==='promotion'?{inquiry:'staff'}:{})
  };
}

export function publicPromotionReply(q,month,{metric='',audience='',excludeName=''}={}){
  const group=/그룹/u.test(q), duet=/듀엣|두\s*명|둘이/u.test(q), personalOnly=/개인|프라이빗/u.test(q)&&!group&&!duet;
  const selectsTen=/처음\s*시작|10\s*회/u.test(q), selectsThirty=/겨울\s*루틴|30\s*회/u.test(q);
  const rows=month.promotions.filter(pass=>pass.name!==excludeName&&!personalOnly&&(group===duet||pass.kind===(group?'group':'duet'))
    &&(excludeName||month.label!=='12월'||selectsTen===selectsThirty||pass.sessions===(selectsTen?10:30))
    &&(audience!=='existing'||!pass.newOrReturningOnly));
  const result={topic:'pricing',direct:true,localProduct:true,officialOnly:true,
    source:month.source,sourceLabel:month.label+' 수강료 원문',inquiry:'staff'};
  if(!rows.length){
    const text=month.label==='12월'
      ?audience==='existing'&&selectsTen&&!selectsThirty&&!personalOnly&&!duet
        ?'처음 시작 10회는 이용 중인 기존 회원이 아니라 첫 유료 등록 또는 안내된 복귀 조건을 충족하는 회원 대상이에요.'
        :'12월 공개 프로모션은 그룹레슨 두 종류예요. 개인·듀엣 정규 수강료는 아래 원문을 확인해 주세요.'
      :'11월 공개 프로모션 표에는 그룹과 듀엣만 있어요. 개인레슨은 정규 수강료 원문에서 확인해 주세요.';
    return {...result,text};
  }
  if(metric){
    if(rows.some(p=>p.perPerson)&&rows.some(p=>!p.perPerson)){
      return {...result,text:'그룹권 총액과 듀엣권 1인 금액은 기준이 달라요. 그룹과 듀엣 중 어느 쪽을 비교할까요?'};
    }
    const unit=metric==='unit';
    if(unit&&rows.some(p=>!Number.isSafeInteger(p.sessions)||p.sessions<=0)){
      return {...result,text:'공개자료에서 비교에 필요한 전체 횟수를 확인하지 못했어요. 회당 금액은 직원에게 확인해 주세요.'};
    }
    const score=p=>unit?p.price/p.sessions:p.price;
    const winner=rows.reduce((a,b)=>score(a)<=score(b)?a:b);
    const lead=month.label+' 프로모션'+(audience==='existing'?' 중 이용 중인 기존 회원 기준으로':' 중')+
      (unit?' 전 회차를 모두 이용하면 회당 금액이 가장 낮은 상품은 ':' 결제 총액이 가장 낮은 상품은 ')+
      winner.name+'이에요.';
    return {...result,text:[lead,
      (unit?'회당 '+amount(score(winner))+' · ':'')+(winner.perPerson?'1인 ':'')+'결제 '+amount(winner.price)+' · '+winner.duration,
      winner.conditions,month.promotionNotice].filter(Boolean).join('\n')};
  }
  const title=month.label==='12월'?'12월 겨울 루틴 그룹레슨 프로모션이에요.':'11월 블랙프라이데이 공개 수강료예요.';
  const notice=month.label==='12월'?month.promotionNotice:
    '부가세 포함, 첫 수업일부터 유효기간 적용이에요. 선착순 20명 조건이지만 잔여 혜택과 현재 판매 여부는 직원 확인이 필요해요.';
  return {...result,text:[title,...rows.map(pass=>[passLine(pass),pass.conditions].filter(Boolean).join('\n')),notice].join('\n')};
}

function readFrequency(q){
  if(/^(?:주\s*)?두세\s*(?:회|번)(?:이요|요|정도)?[.?!\s]*$/u.test(q))return [2,3];
  const match=q.match(frequencyPattern);
  if(!match)return null;
  const lower=counts[match[1]]??Number(match[1]), upper=match[2]?(counts[match[2]]??Number(match[2])):lower;
  return lower<=upper?[lower,upper]:null;
}

function readAfter(q){
  const m=q.match(/(?:^|[^\d])(?:(오전|오후|저녁|아침)\s*)?(\d{1,2})\s*시(?:\s*(?:(\d{1,2})\s*분|(반)))?\s*(?:이후|부터|넘어서)/u);
  if(!m)return null;
  const hour=Number(m[2]), minute=m[4]?30:Number(m[3]??0);
  if(minute>59||hour>23||m[1]&&(hour<1||hour>12)||!m[1]&&hour<13)return null;
  const hour24=m[1]?(hour%12+(/오후|저녁/u.test(m[1])?12:0)):hour;
  return hour24*60+minute;
}

function scheduleContext(context,now){
  if(context.after==null)return '';
  const clock=String(Math.floor(context.after/60)).padStart(2,'0')+':'+String(context.after%60).padStart(2,'0');
  const timetable=publishedTimetable('시간표',now);
  const days=Object.entries(timetable?.byDay??{}).filter(([day,slots])=>(!context.day||day===context.day)
    &&slots.some(([time])=>minuteValue(time)>=context.after)).map(([day])=>day);
  return [context.anyDay?'요일 무관 · '+clock+' 이후 기준이에요.':(context.day?context.day+'요일 ':'')+clock+' 이후 기준이에요.',
    days.length?'공개 예정표에 해당 시간대 수업이 있는 요일: '+days.join('·')+'. 실제 개설·잔여 자리는 회원 앱에서 확인해 주세요.'
      :'공개 예정표에서 해당 시간대 수업은 확인되지 않아요. 최신 일정은 회원 앱에서 확인해 주세요.'].join(' ');
}

export function publicPassConsultation(q,previous,now){
  const active=previous.passConsultation;
  const after=readAfter(q), range=readFrequency(q), flexibleDays=anyDay.test(q);
  const day=q.match(/([월화수목금토일])\s*요일/u)?.[1];
  const wantsPass=recommend.test(q)||Boolean(active&&(after!==null||range||flexibleDays||day||/^[?？\s]+$/u.test(q)));
  if(!wantsPass)return null;
  const context={...active,...(after!==null?{after}:{}),...(range?{range}:{}),
    ...(flexibleDays?{anyDay:true,day:null}:day?{day,anyDay:false}:{})};
  const result={topic:'pricing',direct:true};
  const {month,valid}=pricingWindow(q,now);
  if(!valid){
    return {context:null,result:{...result,text:'요청하신 달에 적용되는 수강료는 확인되지 않아요. 현재 상품과 가격은 직원에게 확인해 주세요.',inquiry:'staff'}};
  }
  const sourceLink={source:month.source,sourceLabel:month.label+' 수강료 원문'};
  if(/개인|프라이빗|듀엣/u.test(q)&&!/그룹/u.test(q)){
    return {context:null,result:{...result,...sourceLink,inquiry:'staff',
      text:'이용하실 개인·듀엣 수업은 담당 강사와 가능한 시간이 중요해요. 최신 수강료 원문에서 가격을 확인하고, 원하시는 시간의 담당 강사와 가능 여부는 직원에게 문의해 주세요.'}};
  }
  if(!context.range){
    const schedule=scheduleContext(context,now);
    return {context,result:{...result,text:[schedule,'그룹 기준으로 비교해 볼게요. 일주일에 몇 번 정도 오실 수 있으세요?'].filter(Boolean).join('\n'),
      ...(schedule?{appGuide}:{}),choices:['주 1회','주 2회','주 2~3회','주 3회']}};
  }
  const [lower,upper]=context.range;
  const fixed=month.regular.filter(pass=>pass.name.startsWith('그룹 기간권')&&pass.frequency>=lower&&pass.frequency<=upper);
  const flexible=month.regular.find(pass=>pass.name===(upper===1?'그룹 횟수권 8회':'그룹 횟수권 20회'));
  const schedule=scheduleContext(context,now);
  const visit=lower===upper?'주 '+lower+'회':'주 '+lower+'~'+upper+'회';
  if(!range&&active?.range&&(recommend.test(q)||/^[?？\s]+$/u.test(q))){
    const lines=fixed.length?[
      '먼저 '+passLine(fixed[0])+'부터 보세요. 주 '+fixed[0].frequency+'회가 꾸준히 가능할 때 맞는 선택이에요.',
      ...(flexible?['방문 횟수가 주마다 바뀐다면 '+passLine(flexible)+'도 비교해 보세요.']:[])
    ]:flexible?['우선 '+passLine(flexible)+'부터 비교해 보세요. 매주 정해진 횟수로 다니기 어려울 때 볼 수 있는 선택지예요.']:[];
    if(lines.length)return {context,result:{...result,...sourceLink,...(schedule?{appGuide}:{}),text:lines.join('\n')}};
  }
  const fixedLines=fixed.map(pass=>passLine(pass)+(pass.frequency===2?' · 주 2회가 꾸준할 때':' · 실제로 주 3회가 꾸준할 때'));
  const text=[schedule,visit+' 방문을 생각하시면 이렇게 비교할 수 있어요.',
    ...fixedLines,...(!fixed.length?['공개표에는 이 빈도의 그룹 기간권이 없어요.']:[]),
    ...(flexible?[passLine(flexible)+' · 주마다 방문 횟수가 달라질 때 비교할 선택지예요.']:[]),
    '금액은 부가세 포함이고 유효기간은 첫 수업일부터예요.'].filter(Boolean).join('\n');
  return {context,result:{...result,...sourceLink,...(schedule?{appGuide}:{}),text}};
}
