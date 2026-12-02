import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import {conversationTurn} from '../help/chatbot/conversation.js';
import {applyGuidedReply,prepareAiSignals,preparePublicReply,requestPublicReply} from '../help/chatbot/public-ai.js';

test('greeting, parking and booking opening do not fall through to an unrelated GPT topic',()=>{
  const rules=JSON.parse(fs.readFileSync(new URL('../help/assets/member-inquiry-guidance.json',import.meta.url)));
  const now=new Date('2026-11-24T20:00:00+09:00');
  const previous=preparePublicReply('목요일 시간표',{}, {rules,now}).result.state;
  for(const q of ['안녕','안녕하세요!','hello','고마워요']){
    const turn=preparePublicReply(q,previous,{rules,now});
    assert.equal(turn.signals,null);
    assert.equal(turn.result.state,previous);
    assert.match(turn.result.text,/편하게/);
  }
  for(const [q,expected] of [['주차는 몇 시간 무료예요?',/2시간 무료 주차/],['예약은 언제 열려요?',/월요일 13시/]]){
    const turn=preparePublicReply(q,{}, {rules,now});
    assert.equal(turn.signals,null);
    assert.match(turn.result.text,expected);
  }
  assert.equal(preparePublicReply('안녕하세요, 목요일 시간표 알려줘',{}, {rules,now}).signals.topic,'schedule');
});

test('public AI input consists only of bounded known tags and previous settings',()=>{
  const question='임의 고유 문자열 말하자면, 다음주 목요일에 수업은 몇 시에 열려요?';
  const tags=prepareAiSignals(question,{topic:'plan',plan:{frequency:2,time:'저녁',day:'목'}});
  assert.deepEqual(tags,{tags:['schedule','weekday'],context:'plan',day:4,time:3,frequency:2});
  assert.doesNotMatch(JSON.stringify(tags),/문자열|다음주|목요일/);
  for(const q of ['수업 추천 이름: 가상','예약 문의 01012341234','디스크 수업 추천','체중 때문에 어떤 수업이 맞아요?','다른 사람의 수강기록 시간표','홀딩하고 환불도 되나요?']){
    assert.equal(prepareAiSignals(q,{}),null,q);
  }
});

test('answers use a scoped public turn and keep the selected weekday on a follow-up',async()=>{
  const q='목요일에 수업은 몇 시에 열려요?';
  const opts={now:new Date('2026-11-24T10:00:00+09:00')},state={};
  assert.equal(conversationTurn(q,state,opts).timetable,undefined);
  const first=preparePublicReply(q,state,opts);
  assert.equal(first.result.timetable.selectedDay,'목');
  const follow=preparePublicReply('그럼 저녁엔요?',first.result.state,opts);
  assert.deepEqual(follow.signals,{version:2,topic:'schedule',detail:'timetable',previousTopic:'schedule',day:4,time:3,frequency:0,beginner:false});
  assert.equal(follow.result.timetable.selectedDay,'목');
  const expired=preparePublicReply(q,state,{now:new Date('2027-01-01T00:00:00+09:00')});
  assert.equal(expired.result.timetable,undefined);
  assert.equal(expired.signals.detail,'unverified');
  const missing=preparePublicReply('다음 달 시간표 보여줘',first.result.state,opts);
  assert.equal(preparePublicReply('그럼 목요일은?',missing.result.state,opts).signals.detail,'unverified');
  const result=await requestPublicReply(follow.signals,new AbortController(),async(url,options)=>{
    assert.equal(url,'/api/public-chat-intent');
    assert.equal(options.credentials,'omit');
    assert.deepEqual(JSON.parse(options.body),follow.signals);
    return Response.json({ok:true,answer:'목요일 저녁에 맞춰 확인했어요.'});
  });
  assert.deepEqual(result,{answer:'목요일 저녁에 맞춰 확인했어요.',next:''});
  assert.equal(await requestPublicReply(follow.signals,new AbortController(),async()=>new Response('<html>')),null);
  assert.equal(await requestPublicReply(follow.signals,new AbortController(),async()=>Response.json({ok:false},{status:503})),null);
  assert.equal(await requestPublicReply(follow.signals,new AbortController(),async()=>Response.json({ok:true,answer:'응답',next:'member_id'})),null);
});

test('GPT can lead with one approved question and short replies resume the same topic',()=>{
  const opts={now:new Date('2026-11-24T10:00:00+09:00')};
  function guided(question,next,previous){
    const turn=preparePublicReply(question,previous,opts);
    return applyGuidedReply(turn.result,{answer:'조건을 확인했어요.',next});
  }
  const schedule=guided('목요일 시간표','time');
  assert.match(schedule.text,/어느 시간대가 편하세요\?/);
  assert.deepEqual(schedule.choices,['오전','오후','저녁']);
  const evening=preparePublicReply('저녁이요',schedule.state,opts);
  assert.deepEqual([evening.signals.topic,evening.signals.day,evening.signals.time],['schedule',4,3]);
  const pricing=guided('수강료','frequency');
  const two=preparePublicReply('두 번이요',pricing.state,opts);
  assert.deepEqual([two.signals.topic,two.signals.detail,two.signals.frequency],['pricing','comparison',2]);
  const plan=guided('필라테스는 처음이에요','frequency');
  const planned=preparePublicReply('두 번 정도요',plan.state,opts);
  assert.deepEqual([planned.signals.topic,planned.signals.beginner,planned.signals.frequency],['plan',true,2]);
  assert.equal(preparePublicReply('내 수강권 몇 번 남았어요?',plan.state,opts).signals,null);
});

test('public planning carries only bounded preferences; private turns never request GPT',()=>{
  const opts={now:new Date('2026-11-24T10:00:00+09:00')};
  const a=preparePublicReply('운동은 처음인데 퇴근하고 주 2회 가고 싶어요',{},opts);
  const b=preparePublicReply('그럼 한 달이면 몇 번이야?',a.result.state,opts);
  const c=preparePublicReply('목요일밖에 안 되면?',b.result.state,opts);
  assert.deepEqual([a.signals.detail,b.signals.detail,c.signals.detail],['general','four_weeks','single_day']);
  assert.deepEqual([c.signals.frequency,c.signals.time,c.signals.day,c.signals.beginner],[2,3,4,true]);
  for(const q of ['내 수강권 몇 회 남았어?','내가 01012341234인데 홀딩 돼?','다른 회원 수강 이력','통증 있는데 추천','환불 신청','제 홀딩 언제 끝나요?','이미 만료된 횟수권 연장']){
    assert.equal(preparePublicReply(q,c.result.state,opts).signals,null,q);
  }
  const rates=preparePublicReply('수강료 알려줘',{},opts);
  assert.equal(preparePublicReply('2회만',rates.result.state,opts).signals.detail,'comparison');
});

test('daily plans and short date questions preserve public conversation without asserting bookings',()=>{
  const opts={now:new Date('2026-11-24T21:26:00+09:00')};
  const plan=preparePublicReply('주 3회 운동하고 싶어요',{},opts);
  const daily=preparePublicReply('매일운동하려면?',plan.result.state,opts);
  const restated=preparePublicReply('매일은?',daily.result.state,opts);
  assert.equal(daily.signals.detail,'daily');
  assert.equal(daily.signals.frequency,3);
  assert.match(daily.result.text,/매일 운동하는 것과 매일 센터 수업을 듣는 건 달라요/);
  assert.equal(restated.signals.detail,'daily_studio');
  assert.match(restated.result.text,/수강권 조건과 날짜별 개설·예약 상황/);
  const home=preparePublicReply('집에서도 운동',restated.result.state,opts);
  assert.equal(home.signals.detail,'daily_home');
  const today=preparePublicReply('오늘은?',restated.result.state,opts);
  assert.deepEqual([today.signals.topic,today.signals.day,today.result.timetable.selectedDay],['schedule',2,'화']);
  const thu=preparePublicReply('목요일 시간표',{},opts);
  assert.equal(preparePublicReply('오늘은?',thu.result.state,opts).signals.day,2);
  const nextMonth=preparePublicReply('오늘은?',thu.result.state,{now:new Date('2026-12-01T00:01:00+09:00')});
  assert.equal(nextMonth.result.timetable.title,'12월 명지점 시간표');
  assert.equal(nextMonth.signals.detail,'timetable');
});

test('conversation repair keeps context, sends no free-text, and cannot request private data',()=>{
  const opts={now:new Date('2026-11-24T21:26:00+09:00')};
  const plan=preparePublicReply('퇴근하고 주 3회 운동하고 싶어요',{},opts);
  const repair=preparePublicReply('지금 계속 이상해',plan.result.state,opts);
  assert.equal(repair.result.state,plan.result.state);
  assert.deepEqual(repair.signals,{version:2,topic:'clarify',detail:'context',previousTopic:'plan',day:0,time:0,frequency:0,beginner:false});
  assert.equal(preparePublicReply('익명 테스트 표현입니다',{},opts).signals.detail,'open');
  const detail=preparePublicReply('목요일에요',repair.result.state,opts);
  assert.deepEqual([detail.signals.topic,detail.signals.day,detail.signals.frequency],['plan',4,3]);
  assert.equal(preparePublicReply('내 수강권 몇 회 남았어요?',plan.result.state,opts).signals,null);
  assert.equal(preparePublicReply('전화번호 01012345678, 매일은?',plan.result.state,opts).signals,null);
});
test('brand and public staff questions send allowlisted selectors, not the wording',()=>{
  const {result,signals}=preparePublicReply('이초림 수석강사는 어떤 수업을 해요?');
  assert.equal(result.source,'https://archivepilates.com/teams/chorim');
  assert.equal(signals.topic,'identity');
  assert.equal(signals.detail,'chorim');
  assert.doesNotMatch(JSON.stringify(signals),/이초림|수석강사|어떤 수업/);
});
test('verified November promotion prices and the complete after-work product conversation',()=>{
  const opts={now:new Date('2026-11-24T21:26:00+09:00')};
  let state={};
  const next=q=>{
    const turn=preparePublicReply(q,state,opts);
    assert.equal(turn.signals,null);
    state=turn.result.state;
    return turn.result;
  };
  const promo=next('11월 프로모션 가격 있나요');
  assert.match(promo.text,/그룹레슨 50회 · 870,000원 · 6개월/);
  assert.match(promo.text,/강사\) · 1인 600,000원 · 100일/);
  assert.match(promo.text,/부원장\) · 1인 660,000원 · 100일/);
  assert.match(promo.text,/잔여 혜택과 현재 판매 여부는 직원 확인/);
  assert.equal(promo.source,'https://archivepilates.notion.site/');
  assert.match(next('직장인인데 추천 상품은').text,/일주일에 몇 번/);
  assert.match(next('요일은 상관없고 오후7시 이후').text,/요일 무관 · 19:00 이후/);
  const result=next('2-3번');
  assert.match(result.text,/19:00 이후.*월·화·수·목·금\. 실제 개설·잔여 자리는 회원 앱/);
  assert.match(result.text,/주 2~3회/);
  assert.match(result.text,/그룹 기간권 주 2회 · 398,000원 · 10주/);
  assert.match(result.text,/그룹 기간권 주 3회 · 570,000원 · 10주/);
  assert.match(result.text,/그룹 횟수권 20회 · 450,000원 · 5개월/);
  assert.doesNotMatch(result.text,/어느 요일|몇 번 정도 오실/);
  for(const question of ['추천 상품없어','?']){
    const recap=next(question);
    assert.match(recap.text,/먼저 그룹 기간권 주 2회 · 398,000원 · 10주/);
    assert.match(recap.text,/방문 횟수가 주마다 바뀐다면/);
    assert.doesNotMatch(recap.text,/어느 요일|몇 번 정도 오실/);
  }
});
test('product replies expire in KST, accept Korean ranges and do not treat a private pass as a recommendation',()=>{
  const nov={now:new Date('2026-11-30T23:59:59+09:00')}, dec={now:new Date('2026-12-01T00:00:00+09:00')};
  const initial=preparePublicReply('수강권 추천',{},nov).result.state;
  const context=preparePublicReply('토요일 오후 7시 30분 이후',initial,nov).result.state;
  const offer=preparePublicReply('두세 번',context,nov).result;
  assert.match(offer.text,/토요일 19:30 이후/);
  assert.match(offer.text,/해당 시간대 수업은 확인되지/);
  assert.match(offer.text,/주 2~3회/);
  for(const [q,opts] of [['11월 프로모션',dec],['추천 상품없어',{now:new Date('2027-01-01T00:00:00+09:00')}],['다음 달 프로모션',nov],['10월 프로모션',nov]]){
    const result=preparePublicReply(q,offer.state,opts).result;
    assert.doesNotMatch(result.text,/870,000|398,000/);
    assert.equal(result.source,undefined);
  }
  assert(preparePublicReply('내 수강권은 몇 번 남았어요?',offer.state,nov).result.memberLookup);
});

test('December promotion follow-ups keep scope and distinguish total from price per use',()=>{
  const opts={now:new Date('2026-12-02T10:00:00+09:00')};
  const turn=(q,state={})=>{
    const {result,signals}=preparePublicReply(q,state,opts);
    assert.equal(signals,null,q);
    assert.equal(result.localProduct,true,q);
    return result;
  };
  const first=turn('12월 프로모션 있나요?');
  assert.equal(first.state.pricingScope,'promotion');
  for(const total of [
    turn('그럼 가장 저렴한 건?',first.state),
    turn('프로모션 중 결제 금액이 가장 저렴한 건?'),
    turn('12월 특가 중 결제 총액이 가장 낮은 건?')
  ]){
    assert.match(total.text,/결제 총액이 가장 낮은 상품은 처음 시작 그룹레슨 10회/);
    assert.match(total.text,/198,000원[\s\S]*첫 유료 등록[\s\S]*복귀 회원[\s\S]*1인 1회, 선착순 10명/);
    assert.match(total.text,/실제 판매 여부와 남은 혜택은 직원에게 확인/);
    assert.doesNotMatch(total.text,/200,000|그룹 횟수권 8회|570,000/u);
  }
  const total=turn('그럼 가장 저렴한 건?',first.state);
  for(const q of ['그중 회당 가격이 가장 저렴한 건?','그럼 회당은?']){
    const r=turn(q,total.state);
    assert.match(r.text,/전 회차를 모두 이용하면[\s\S]*겨울 루틴 그룹레슨 30회[\s\S]*회당 19,000원/);
    assert.doesNotMatch(r.text,/그룹 기간권/u);
  }
});

test('December membership conditions and explicit changes of the comparison scope',()=>{
  const opts={now:new Date('2026-12-02T10:00:00+09:00')};
  const q=(text,state={})=>preparePublicReply(text,state,opts).result;
  const p=q('12월 프로모션 중 가장 저렴한 건?');
  const member=q('기존 회원이면?',p.state);
  assert.match(member.text,/이용 중인 기존 회원 기준[\s\S]*겨울 루틴[\s\S]*570,000원[\s\S]*2027년 1월 31일/);
  assert.doesNotMatch(member.text,/198,000/u);
  assert.match(q('그중 회당은?',member.state).text,/회당 19,000원/);
  const newcomer=q('신규 회원이면?',p.state);
  assert.match(newcomer.text,/처음 시작[\s\S]*198,000원/);
  const returning=q('복귀 회원이면?',p.state);
  assert.match(returning.text,/90일 이상이고 유효한 수강권이 없는 복귀 회원/);
  const regular=q('프로모션 말고 정규 그룹 수강권으로요',p.state);
  assert.equal(regular.state.pricingScope,'regular');
  const regularTotal=q('그럼 가장 저렴한 건?',regular.state);
  assert.match(regularTotal.text,/그룹 횟수권 8회 · 200,000원/);
  assert.doesNotMatch(regularTotal.text,/198,000|겨울 루틴/u);
  assert.match(q('그중 회당으로는?',regularTotal.state).text,/그룹 기간권 주 3회[\s\S]*회당 19,000원/);
  assert.match(q('정규 말고 프로모션 중 가장 저렴한 건?',regularTotal.state).text,/처음 시작[\s\S]*198,000원/);
});

test('a prior promotion quote cannot roll into another month without a new dated request',()=>{
  const at=time=>({now:new Date(time)});
  const nov=at('2026-11-30T23:59:59+09:00');
  const dec=at('2026-12-01T00:00:00+09:00');
  const jan=at('2027-01-01T00:00:00+09:00');
  const previous=preparePublicReply('11월 그룹 프로모션 있나요?',{},nov).result.state;
  for(const [q,state,options] of [
    ['그럼 가장 저렴한 건?',previous,dec],
    ['11월 프로모션 중 최저가는?',{},dec],
    ['12월 프로모션 중 최저가는?',{},nov],
    ['그럼 회당은?',preparePublicReply('12월 프로모션',{},dec).result.state,jan]
  ]){
    const {result,signals}=preparePublicReply(q,state,options);
    assert.equal(signals,null,q);
    assert.equal(result.source,undefined,q);
    assert.equal(result.state.priceUnavailable,true,q);
    assert.doesNotMatch(result.text,/870,000|198,000|19,000|570,000|200,000/u,q);
  }
  assert.match(preparePublicReply('12월 프로모션에서 가장 저렴한 건?',previous,dec).result.text,/처음 시작[\s\S]*198,000원/);
});

test('an exact regular pass gets its own public unit price, not the overall cheapest offer',()=>{
  const opts={now:new Date('2026-12-02T20:00:00+09:00')};
  for(const [question,rate] of [
    ['8회권 회당 가격이 얼마예요?',/회당 25,000원/],
    ['정규 8회권 회당 가격이 얼마예요?',/회당 25,000원/],
    ['20회권 회당 얼마예요?',/회당 22,500원/],
    ['그룹 횟수권 8회는 한 번당 얼마인가요?',/회당 25,000원/],
    ['정규 주 2회 기간권 회당 가격?',/회당 19,900원/],
  ]){
    const {result,signals}=preparePublicReply(question,{},opts);
    assert.equal(signals,null,question);
    assert.equal(result.localProduct,true,question);
    assert.match(result.text,rate,question);
    assert.doesNotMatch(result.text,/가장 낮은|회당 19,000원/u,question);
  }
});

test('a promotion product keeps the quoted product and its eligibility across short turns',()=>{
  const opts={now:new Date('2026-12-02T20:00:00+09:00')};
  const q=(text,state={})=>{
    const r=preparePublicReply(text,state,opts);
    assert.equal(r.signals,null,text);
    return r.result;
  };
  const offer=q('처음 시작 10회권 가격은?');
  assert.match(offer.text,/198,000원[\s\S]*첫 유료 등록[\s\S]*복귀 회원/);
  assert.doesNotMatch(offer.text,/겨울 루틴|회당/u);
  assert.match(preparePublicReply('처음 시작할 건데 정규 수강료가 얼마예요?',{},opts).result.text,/12월 명지점 정규 그룹 수강료/);
  const unit=q('그건 회당 얼마예요?',offer.state);
  assert.match(unit.text,/처음 시작[\s\S]*10회를 모두 이용하면 회당 19,800원/);
  assert.match(q('겨울 루틴은?',unit.state).text,/겨울 루틴[\s\S]*30회를 모두 이용하면 회당 19,000원/);
  assert.match(q('기존 회원인데 처음 시작 10회 회당 얼마?',offer.state).text,/이용 중인 기존 회원은 이 프로모션 대상이 아니에요/);
  assert.match(q('정규 20회권 회당은?',unit.state).text,/회당 22,500원/);
});

test('missing or ambiguous product is clarified without quoting a different pass',()=>{
  const dec={now:new Date('2026-12-02T20:00:00+09:00')};
  const nov={now:new Date('2026-11-30T23:59:59+09:00')};
  const menu=preparePublicReply('정규 그룹 수강료',{},dec).result;
  for(const [q,state,opts] of [
    ['회당 얼마예요?',{},dec],['회당 얼마예요?',menu.state,dec],
    ['정규 19회권 회당은?',{},dec],['20회권 회당은?',{},nov],
    ['개인 8회권 회당 얼마예요?',{},dec],['8회권과 20회권 회당은?',{},dec]
  ]){
    const {result,signals}=preparePublicReply(q,state,opts);
    assert.match(result.text,/어느 수강권/u,q);
    assert.doesNotMatch(result.text,/\d+,\d+원/u,q);
    assert.equal(signals,null,q);
  }
  const clarified=preparePublicReply('회당 얼마예요?',menu.state,dec).result;
  const chosen=preparePublicReply('8회권이요',clarified.state,dec).result;
  assert.match(chosen.text,/회당 25,000원/);
  assert.match(preparePublicReply('20회권은?',chosen.state,dec).result.text,/회당 22,500원/);
  const expired=preparePublicReply('그건 회당?',chosen.state,{now:new Date('2027-01-01T00:00:00+09:00')}).result;
  assert.doesNotMatch(expired.text,/25,000원|200,000원/);
  assert.equal(expired.source,undefined);
});

test('named comparison, exclusion and changes to the class type do not reuse the wrong quote',()=>{
  const opts={now:new Date('2026-12-02T20:00:00+09:00')};
  const q=(text,state={})=>preparePublicReply(text,state,opts).result;
  const named=q('정규 8회권과 20회권 회당 가격 비교해 주세요');
  assert.match(named.text,/그룹 횟수권 20회 · 회당 22,500원[\s\S]*그룹 횟수권 8회 · 회당 25,000원/);
  assert.doesNotMatch(named.text,/19,000원/);
  const remaining=q('정규 8회권 빼고 결제 금액이 가장 저렴한 건?');
  assert.match(remaining.text,/그룹 기간권 주 2회 · 398,000원/);
  assert.doesNotMatch(remaining.text,/200,000원/);
  const qUnit=q('그럼 회당은요?',remaining.state);
  assert.match(qUnit.text,/회당 19,000원/);
  const promo=q('프로모션에서 처음 시작 10회권 빼고 가장 저렴한 건?');
  assert.match(promo.text,/겨울 루틴[\s\S]*570,000원/);
  assert.doesNotMatch(promo.text,/198,000원/);
  assert.match(q('그럼 회당은요?',promo.state).text,/겨울 루틴[\s\S]*회당 19,000원/);
  const total=q('8회권은요?');
  assert.match(total.text,/그룹 횟수권 8회[\s\S]*200,000원/);
  const duet=q('듀엣은 회당?',total.state);
  assert.match(duet.text,/어느 수강권/);
  assert.doesNotMatch(duet.text,/200,000원|25,000원/);
});

test('short pass exclusions respect the KST price window even without a comparison',()=>{
  const dec={now:new Date('2026-12-31T23:59:59+09:00')};
  const jan={now:new Date('2027-01-01T00:00:00+09:00')};
  const current=preparePublicReply('8회권 빼고',{},dec).result;
  assert.match(current.text,/어느 수강권/);
  assert.equal(current.state.pricingMonth,'2026-12-01');
  for(const [question,state,opts] of [
    ['8회권 빼고',{},jan],
    ['8회권 빼고',current.state,{now:new Date('2027-01-02T12:00:00+09:00')}],
    ['8회권 빼고 가장 저렴한 건?',current.state,jan],
    ['정규 20회권 회당 가격은?',current.state,jan],
    ['지난달 8회권 빼고',{},dec]
  ]){
    const {result,signals}=preparePublicReply(question,state,opts);
    assert.match(result.text,/수강료.{0,5}확인.{0,3}(?:못했어요|않아요)/u,question);
    assert.doesNotMatch(result.text,/\d[\d,]+원/u,question);
    assert.equal(result.state.priceUnavailable,true,question);
    assert.equal(result.source,undefined,question);
    assert.equal(signals,null,question);
  }
  const excluded=preparePublicReply('정규 8회권 빼고 결제 금액이 가장 저렴한 건?',current.state,dec).result;
  assert.match(excluded.text,/그룹 기간권 주 2회 · 398,000원/);
  assert.doesNotMatch(excluded.text,/200,000원/);
  const quote=preparePublicReply('정규 8회권 회당 가격은?',excluded.state,dec).result;
  assert.match(quote.text,/회당 25,000원/);
});
