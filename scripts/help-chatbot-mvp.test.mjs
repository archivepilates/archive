import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import {respond,reusableQuestion} from '../help/chatbot/engine.js';
import {conversationTurn} from '../help/chatbot/conversation.js';
import {novemberTimetable,publishedTimetable} from '../help/chatbot/timetable.js';
const rules=JSON.parse(fs.readFileSync(new URL('../help/assets/member-inquiry-guidance.json',import.meta.url)));
const nov=new Date('2026-11-30T14:59:59Z');
const december=new Date('2026-11-30T15:00:00Z');
const ask=(q,opts={})=>respond(q,{mode:'member',rules,now:nov,...opts});
test('book and hold follow-up correctly distinguishes conditions',()=>{
 assert.equal(ask('토요일 예약 취소').context,'booking');
 const a=ask('자유 예약이에요',{context:'booking'});
 assert.equal(a.context,'flexible');assert.match(a.text,/6시간|21시/);
 assert.match(ask('그럼 주말은요?',{context:a.context}).text,/21시/);
 assert.match(ask('고정 예약으로 바꿨는데요',{context:a.context}).text,/불가/);
 assert.equal(ask('홀딩').context,'hold');
 assert.match(ask('기간권',{context:'hold'}).text,/월요일/);
 assert.match(ask('횟수권',{context:'hold'}).text,/7일/);
});
test('valid dated regular prices change label at December and expire in January',()=>{
 const a=ask('주 2회 다녀요',{mode:'prospect'});
 assert.match(a.text,/398,000/);assert.doesNotMatch(a.text,/870,000/);assert.equal(a.text.split('\n').length,4);
 const b=ask('주 2회 다녀요',{mode:'prospect',now:december});
 assert.match(b.text,/12월 정규 수강료.*[\s\S]*398,000/);
 const expired=ask('주 2회 다녀요',{mode:'prospect',now:new Date('2027-01-01T00:00:00+09:00')});
 assert.doesNotMatch(expired.text,/398,000/);assert.equal(expired.source,undefined);
});
test('personal queries point to the app, privacy markers and health go to guidance',()=>{
 for(const q of ['내 잔여 횟수','내 출석','제 수강권 확인','최근 수강 이력','패스키 로그인']){
  const a=ask(q);
  assert.equal(a.memberLookup,true);
  assert.match(a.text,/공개 채팅에서 조회하지 않아요/);
  assert.equal(a.source,undefined);
 }
 for(const q of ['제 생년월일은 1999-01-01','생년월일 19990101','０１０ １２３４ ５６７８']){
  assert.equal(reusableQuestion(q),false);
  assert.doesNotMatch(ask(q).text,/1999|1234/);
 }
 assert.notEqual(ask('홀딩').memberLookup,true);
 assert.doesNotMatch(ask('이름: 가상 회원, 010-1234-5678').text,/010|가상 회원/);
 assert.match(ask('수술 후 운동을 추천해주세요').text,/코치 상담/);
 assert.match(ask('환불 신청').text,/여기서 환불을 실행하지 않아요/);
});
test('class preferences lead to a class type, not live attendance or seats',()=>{
 const a=ask('수업 추천',{mode:'prospect'});
 assert.equal(a.context,'class');
 const b=ask('화요일 오전 리포머 초보',{context:a.context,mode:'prospect'});
 assert.match(b.text,/입문/);assert.match(b.text,/실제 개설 여부와 좌석은 확인하지 않았어요/);
});
test('Help keeps public GPT and Kakao links isolated without a legacy form',()=>{
 const html=fs.readFileSync(new URL('../help/chatbot/index.html',import.meta.url),'utf8');
 const base=fs.readFileSync(new URL('../help/index.html',import.meta.url),'utf8');
 const app=fs.readFileSync(new URL('../help/chatbot/app.js',import.meta.url),'utf8');
 const firebase=JSON.parse(fs.readFileSync(new URL('../firebase.json',import.meta.url)));
 assert.match(html,/id="staff-chat"[^>]+href="https:\/\/pf\.kakao\.com\/_KxdDWxj\/chat"/);
 assert.match(html,/<form id="question">/);
 assert.match(html,/id="prompts"[^>]+role="group"[^>]+aria-label="추천 질문"/);
 assert.match(html,/id="query"[^>]+enterkeyhint="send"/);
 assert.match(html,/id="query"[^>]+aria-describedby="chat-privacy-note"/);
 assert.match(html,/id="chat-gpt-notice"[^>]*>[^<]+OpenAI/);
 assert.match(html,/id="chat-basic-send"[^>]*>기본 안내/);
 assert.doesNotMatch(html,/public-ai-consent/);
 assert.doesNotMatch(html,/data-mode|테스트 본인확인|가상 가입 링크/);
 assert.equal(html,base);
 assert.doesNotMatch(base,/href="\/inquiry\/|id="intake"|intake-ui\.js/);
 assert.equal(fs.existsSync(new URL('../help/inquiry/index.html',import.meta.url)),false);
 assert.equal((app.match(/\bfetch\(/g)||[]).length,1);
 assert.match(app,/fetch\('\/assets\/member-inquiry-guidance\.json'/);
 assert.doesNotMatch(app,/localStorage|sessionStorage|cookie|\/api\//);
 assert.doesNotMatch(app,/prompts\.hidden/);
 const config=firebase.hosting.find(row=>row.site==='archive-pilates-help');
 assert.equal(config.public,'help');
 assert.deepEqual(config.rewrites.map(r=>r.source),['/api/public-chat-intent','/api/help-qa-transcript','/api/member-access/**','**']);
 assert.equal(config.rewrites[0].function.functionId,'helpPublicChatIntent');
 assert.deepEqual(config.redirects.map(r=>[r.source,r.destination,r.type]),[
  ['/inquiry','https://pf.kakao.com/_KxdDWxj/chat',302],['/inquiry/**','https://pf.kakao.com/_KxdDWxj/chat',302]]);
 for(const asset of ['assets/app.js','assets/inquiry-schema.json','chatbot/intake.js']) assert(config.ignore.includes(asset));
 assert(firebase.hosting.filter(row=>row.site!=='archive-pilates-help').every(row=>
  !row.rewrites?.some(r=>r.function?.functionId==='helpPublicChatIntent')));
});

test('public chat carries visiting preferences and adjusts a follow-up without inventing seats',()=>{
 const turn=(q,state)=>conversationTurn(q,state,{now:nov,rules});
 const first=turn('운동은 처음인데 퇴근하고 주 2회 가고 싶어요');
 assert.match(first.text,/입문.*저녁.*주 2회/);
 assert.match(turn('그럼 한 달이면 몇 번이야?',first.state).text,/4주에 8회/);
 const next=turn('목요일밖에 안 되면?',first.state);
 assert.match(next.text,/목요일 저녁만.*주 1회.*4주에 4회/);
 assert.match(next.text,/남은 자리는 회원 앱/);
});

test('public chat gives direct dated sources and respects the month rollover',()=>{
 const turn=(q,now=nov)=>conversationTurn(q,{}, {now,rules});
 const slots=turn('명지점 시간표 보여줘');
 assert.equal(slots.source,'https://archivepilates.notion.site/#409d49eae4bf800a9bdbdfcc29f1c3cc');
 assert.equal(slots.timetable.selectedDay,'월');
 assert.match(slots.text,/월간 예정표/);
 assert.equal(turn('12월 시간표 보여줘').source,undefined);
 assert.equal(turn('12월 시간표 보여줘').timetable,undefined);
 const rates=turn('11월 수강권 문의');
 assert.match(rates.text,/398,000원 · 10주/);
 assert.equal(rates.source,'https://archivepilates.notion.site/');
 assert.match(turn('수강료 알려줘',december).text,/12월 명지점 정규 그룹 수강료[\s\S]*398,000/);
});

test('inline schedule uses published month, exact weekday slots and no stale timetable',()=>{
 const date=new Date('2026-11-23T04:00:00Z');
 const first=conversationTurn('시간표',{}, {now:date,rules});
 const thu=conversationTurn('목요일은요?',first.state,{now:date,rules});
 assert.equal(thu.timetable.selectedDay,'목');
 assert.deepEqual(thu.timetable.byDay.목,[
  ['09:00','은영'],['10:00','은영'],['17:30','은영'],['18:30','유리'],['19:00','은영'],['19:30','유리'],['20:30','유리']
 ]);
 assert.deepEqual(novemberTimetable.byDay.일,[['09:00','민진'],['10:00','민진'],['11:00','민진']]);
 assert.equal(Object.values(novemberTimetable.byDay).flat().length,53);
 assert.equal(publishedTimetable('내일 시간표',date).selectedDay,'화');
 assert.equal(publishedTimetable('11월 28일 시간표',date).selectedDay,'토');
 assert.equal(publishedTimetable('11월 31일 시간표',date),null);
 assert.equal(publishedTimetable('10월 시간표',date),null);
 assert.equal(publishedTimetable('내일 시간표',nov),null);
 assert.equal(publishedTimetable('11월 시간표',december),null);
 const jpeg=fs.readFileSync(new URL('../help'+novemberTimetable.image.src,import.meta.url));
 assert.deepEqual([...jpeg.subarray(0,2)],[255,216]);
});

test('public chat keeps policy follow-ups, private routing and intake separate',()=>{
 const turn=(q,state)=>conversationTurn(q,state,{now:nov,rules});
 const hold=turn('다음 달 여행인데 수강권 멈출 수 있어요?');
 assert.deepEqual(hold.choices,['기간권','횟수권','잘 모르겠어요']);
 assert.match(turn('횟수권',hold.state).text,/7일/);
 const booking=turn('토요일 예약을 취소하고 싶어요');
 assert.match(turn('자유 예약',booking.state).text,/21시/);
 assert.equal(turn('환불 신청').inquiry,'refund');
 const lookup=turn('내 수강권 몇 회 남았어?');
 assert.equal(lookup.memberLookup,true);
 assert.equal(lookup.appGuide,'https://archivepilates.notion.site/studiomate');
 assert.equal(turn('그럼 언제까지예요?',lookup.state).memberLookup,true);
 const sensitive=turn('생년월일 1999-01-01');
 assert.equal(sensitive.hideInput,true);
 assert.doesNotMatch(JSON.stringify(sensitive),/1999-01-01/);
 assert.equal(turn('친구의 수강권을 확인할래요').hideInput,true);
});

test('class question with weekly frequency is not converted into a pass quote',()=>{
 const result=respond('처음이고 주 2회 저녁에 가능해요. 어떤 수업이 좋아요?',{mode:'prospect',now:new Date('2026-11-22T13:00:00Z')});
 assert.match(result.text,/입문 수준/);
 assert.match(result.text,/저녁.*주 2회/);
 assert.doesNotMatch(result.text,/\d원|50회/);
});

test('member renewal describes the consultation cutoff, not current eligibility',()=>{
 const result=respond('재등록이 궁금해요',{mode:'member'});
 assert.match(result.text,/실제 출석일로부터 3개월/);
 assert.match(result.text,/카카오톡으로 직원에게 문의/);
 assert.equal(result.memberApp,true);
});

test('expired unused sessions are period extension review, while period passes are excluded',()=>{
 const expiry=ask('제 횟수권 기간이 끝났는데 잔여가 있어요. 홀딩 가능한가요?');
 assert.match(expiry.text,/일반 홀딩이 아닌 유료 기간 연장 상담/);
 assert.match(expiry.text,/담당자가 수강권을 확인/);
 assert.equal(expiry.source,'https://app.notion.com/p/216d49eae4bf806983abfb9665af7992');
 assert.doesNotMatch(expiry.text,/\d+원|가능해요/);
 const period=ask('기간이 지난 기간권도 연장되나요?');
 assert.match(period.text,/기간권은 유료 기간 연장 대상이 아니에요/);
 const unknown=ask('만료됐는데 잔여가 남았어요');
 assert.match(unknown.text,/수강권 종류와 기간 연장 가능 여부/);
 assert.equal(ask('만료된 횟수권 환불').source,'https://app.notion.com/p/313d49eae4bf80179269f09d02597ede');
});

test('Dec 1 00:01 KST: prospect renewal then Help renewal has no November link on either asset path',async()=>{
 const vm=await import('node:vm');
 const {currentPolicyHref}=await import('../help/assets/renewal-policy-link.js');
 const htmlPath=new URL('../help/assets/app.js',import.meta.url);
 const ui=fs.readFileSync(htmlPath,'utf8').replace(/^import .*\n/,'');
 const schema=JSON.parse(fs.readFileSync(new URL('../help/assets/inquiry-schema.json',import.meta.url)));
 const old=schema.categories.renewal.link;
 const rollover=new Date('2026-11-30T15:01:00Z');
 assert.equal(respond('가격과 재등록이 궁금해요',{now:rollover}).source,undefined);
 assert.equal(respond('재등록이 궁금해요',{mode:'member',now:rollover}).source,undefined);
 function element(tag=''){
  return {tag,children:[],dataset:{},events:{},hidden:false,
   addEventListener(type,fn){this.events[type]=fn;},append(...ns){this.children.push(...ns);},
   prepend(...ns){this.children.unshift(...ns);},replaceChildren(...ns){this.children=ns;},
   querySelectorAll(){return [];},setAttribute(){},removeAttribute(key){delete this[key];},focus(){}};
 }
 async function openRenewal(instant,withGuidance){
  const elements=new Map(), button=element('button');button.dataset.category='renewal';
  const at=id=>{if(!elements.has(id))elements.set(id,element());return elements.get(id);};
  const replies={'/assets/inquiry-schema.json':schema,'/assets/member-inquiry-guidance.json':withGuidance?rules:null};
  const called=[];
  const context=vm.createContext({
   currentPolicyHref:href=>currentPolicyHref(href,instant),
   fetch:async path=>{called.push(path);assert.ok(Object.hasOwn(replies,path));return {ok:!!replies[path],json:async()=>replies[path]};},
   sessionStorage:{getItem:()=>''},
   document:{getElementById:at,createElement:element,createTextNode:text=>({textContent:text}),querySelectorAll:sel=>sel==='[data-category]'?[button]:[],querySelector(sel){
    const id=sel.match(/^\[data-question="([^"]+)"\]$/)?.[1];
    return at('choice-fields').children.find(x=>x.dataset.question===id)??button;
   }}
  });
  await vm.runInContext(ui,context);
  button.events.click();
  const guid=at('guidance-rules').children.flatMap(li=>li.children.filter(x=>x.tag==='a')).map(x=>x.href);
  return {guid,fallback:at('policy-link').href,hidden:at('policy-link').hidden,called};
 }
 for(const withGuidance of [false,true]){
  const state=await openRenewal(rollover,withGuidance);
  assert.deepEqual(state.guid,[]);assert.equal(state.fallback,undefined);assert.equal(state.hidden,true);
  assert.equal(state.called.length,2);
 }
 const last=await openRenewal(nov,true);
 assert.deepEqual(last.guid,[old]);assert.equal(last.hidden,true);
 const lastFallback=await openRenewal(nov,false);
 assert.equal(lastFallback.hidden,false);assert.equal(lastFallback.fallback,old);
});

test('monthly fixed booking termination is not a one-class cancellation',()=>{
 const schema=JSON.parse(fs.readFileSync(new URL('../help/assets/inquiry-schema.json',import.meta.url)));
 const fixed=schema.categories.fixed, request=fixed.questions.find(x=>x.id==='request').options;
 assert.equal(fixed.title,'고정예약 문의');assert.ok(request.includes('해지 방법 문의'));assert.ok(request.includes('취소·변경 예외 상담'));
 const ruleEnd=rules.rules.find(r=>r.id==='fixed-end');
 assert.equal(ruleEnd.category,'fixed');assert.equal(ruleEnd.when.request,'해지 방법 문의');
 const ending=ask('12월에는 고정반을 그만하고 싶어요');
 assert.ok(ending.text.startsWith(ruleEnd.text));
 assert.match(ending.text,/마지막 영업일까지 데스크/);
 assert.match(ending.text,/카카오톡 문의만으로 접수 기한을 충족했거나 해지가 완료됐다고 볼 수 없으니/);
 assert.doesNotMatch(ending.text,/12월\s*\d+일|취소·변경 예외 상담/);
 const one=ask('이번 토요일 고정반 한 번만 취소할 수 있나요?');
 assert.ok(one.text.startsWith(rules.rules.find(r=>r.id==='booking-fixed').text));
 assert.match(one.text,/한 회차의 예외 검토가 필요하면 직원에게 문의/);
 assert.doesNotMatch(one.text,/마지막 영업일|해지 방법 문의/);
 const followup=ask('그럼 다음 달부터 그만하려고요',{context:one.context});
 assert.match(followup.text,/마지막 영업일까지 데스크/);
});

test('fixed booking definition leads with monthly setup and continuation, not just restrictions',()=>{
 const base=rules.rules.find(r=>r.id==='fixed-base').text;
 for(const q of ['고정예약은 뭐에요','고정 예약이 무슨 뜻이에요?','고정예약 설명해 주세요']){
  const answer=conversationTurn(q,{}, {rules,now:nov});
  assert.equal(answer.text,base);
  assert.equal(answer.localPolicy,true);
  assert.equal(answer.state.context,'fixed');
  assert.match(conversationTurn('그럼 다음 달에도 계속 이어져요?',answer.state,{rules,now:nov}).text,/수강권의 이용 한도 안/);
  const cancel=conversationTurn('그럼 한 번 취소할 수 있어요?',answer.state,{rules,now:nov});
  assert.match(cancel.text,/한 회차의 예외 검토/);assert.equal(cancel.localPolicy,true);
  const end=conversationTurn('다음 달부터 그만하고 싶어요',answer.state,{rules,now:nov});
  assert.match(end.text,/마지막 영업일까지 데스크/);assert.equal(end.localPolicy,true);
  assert.equal(conversationTurn(q,{}, {now:nov}).text,base);
 }
 for(const q of ['고정예약 다음 달부터 안 갈 거예요','고정예약 다음 달부터 못 다닐 것 같아요']){
  const ending=conversationTurn(q,{}, {rules,now:nov});
  assert.match(ending.text,/마지막 영업일까지 데스크/u);
  assert.equal(ending.localPolicy,true);
  assert.doesNotMatch(ending.text,/한 달치 수업을 미리 예약/u);
 }
});


test('fixed booking cancellation separates a dated class from a future series or asks which',()=>{
 const opts={rules,now:nov};
 const state=conversationTurn('고정예약은 뭐에요?',{},opts).state;
 for(const q of ['다음 달부터 고정예약 취소하고 싶어요','다음 달 고정예약은 취소해주세요','12월 고정반 취소해 주세요','고정예약은 내달부터 취소할게요','고정예약 자체를 아예 취소해주세요']){
   for(const previous of [{},state]){
    const r=conversationTurn(q,previous,opts);
    assert.match(r.text,/마지막 영업일까지 데스크/u,q);
    assert.doesNotMatch(r.text,/한 회차의 예외 검토/u,q);
    assert.equal(r.localPolicy,true);
   }
 }
 for(const q of ['다음 달 5일 고정예약 취소해 주세요','다음 달 고정예약 한 회차만 취소할래요','다음 달 토요일 수업 한 번만 취소할래요','고정반 1회 취소 가능한가요?']){
   const r=conversationTurn(q,state,opts);
   assert.match(r.text,/한 회차의 예외 검토/u,q);
   assert.doesNotMatch(r.text,/마지막 영업일/u,q);
 }
 for(const q of ['다음 달부터 취소할 수 있어요?','다음 달에도 고정예약 취소할 수 있어요?','고정예약 취소하고 싶어요']){
   const r=conversationTurn(q,state,opts);
   assert.match(r.text,/한 회차.*고정예약 자체/u,q);
   assert.equal(r.localPolicy,true);
   assert.equal(r.inquiry,undefined);
   assert.equal(r.choices.length,2);
   assert.match(conversationTurn(r.choices[0],r.state,opts).text,/한 회차의 예외 검토/u);
   assert.match(conversationTurn(r.choices[1],r.state,opts).text,/마지막 영업일까지 데스크/u);
 }
 assert.doesNotMatch(conversationTurn('다음 달부터 자유예약 취소할 수 있어요?',state,opts).text,/고정예약 자체|마지막 영업일/u);
 assert.match(conversationTurn('다음 달 시간표',state,opts).text,/시간표|수업/u);
});

test('fixed booking understands short names, effective dates and pass renewal follow-ups',()=>{
 const opts={rules,now:nov};
 const fixed=conversationTurn('고정예약은 뭐예요?',{},opts).state;
 for(const q of ['고정 수업 해지하고 싶어요','고정 해지 방법 알려주세요','고정예약 오늘부터 그만하고 싶어요','고정예약 내일부터 취소할래요','고정예약 15일부터 그만하고 싶어요']){
  const r=conversationTurn(q,{},opts);
  assert.match(r.text,/마지막 영업일까지 데스크/u,q);assert.equal(r.localPolicy,true);
 }
 for(const q of ['고정예약 오늘 수업만 취소해 주세요','다음 달 15일 고정예약 취소하고 싶어요','고정 수업 토요일 저녁 한 번 취소할래요']){
  assert.match(conversationTurn(q,fixed,opts).text,/한 회차의 예외 검토/u,q);
 }
 assert.match(conversationTurn('다음 달도 계속 잡히나요?',fixed,opts).text,/다음 달 예약도 이어져요/u);
 for(const [q,previous] of [['수강권 끝나면 자동 갱신돼요?',fixed],['고정예약 수강권이 매달 갱신되나요?',{}],['그럼 회원권이 갱신돼요?',fixed],['그럼 수강권 다 쓰면?',fixed],['횟수권 다 써도 자동으로 이어져요?',fixed]]){
  const r=conversationTurn(q,previous,opts);
  assert.match(r.text,/자동으로 결제하거나 갱신하지는 않아요/u,q);assert.equal(r.localPolicy,true);
  assert.doesNotMatch(r.text,/한 회차의 예외 검토/u,q);
 }
 assert.doesNotMatch(conversationTurn('수강권 끝나면 자동 갱신돼요?',{},opts).text,/고정예약은 현재 수강권/u);
});

test('negated fixed-booking ending does not trigger the desk termination reply',()=>{
 const opts={rules,now:nov}, fixed=conversationTurn('고정예약은 뭐예요?',{},opts).state;
 for(const [q,previous] of [['고정예약 해지 안 하면 그대로 유지돼요?',{}],['고정예약 해지하지 않고 다음 달에도 다니고 싶어요',fixed],['안 해지하면 다음 달에도 그대로예요?',fixed],['고정예약 해지하고 싶지 않아요',{}],['고정예약 중단은 안 하면 계속되나요?',{}]]){
  const r=conversationTurn(q,previous,opts);
  assert.match(r.text,/이용 한도 안에서 다음 달 예약도 이어져요/u,q);
  assert.doesNotMatch(r.text,/마지막 영업일/u,q);assert.equal(r.localPolicy,true);
 }
 for(const q of ['고정예약 해지 말고 이번주만 쉬고 싶어요','고정예약 해지 안 하고 이번 수업만 취소하고 싶어요']){
  const r=conversationTurn(q,fixed,opts);
  assert.match(r.text,/일부 수업만 쉬려는|취소·변경이 불가/u,q);assert.doesNotMatch(r.text,/마지막 영업일/u,q);
 }
 for(const q of ['고정예약은 지금까지 해지 안 했는데 다음 달부터 해지할게요','다음 달부터 고정예약 취소하고 싶어요','고정 수업 해지하고 싶어요','고정예약 한동안 해지하고 싶어요','고정예약 그동안 취소한 적 없지만 이제 해지할게요']){
  assert.match(conversationTurn(q,fixed,opts).text,/마지막 영업일까지 데스크/u,q);
 }
 assert.match(conversationTurn('해지 말고 수강권 홀딩하고 싶어요',fixed,opts).text,/홀딩/u);
 assert.match(conversationTurn('고정예약 해지 안 하면 수강권도 갱신돼요?',fixed,opts).text,/자동으로 결제하거나 갱신하지는 않아요/u);
});

test('an unavailable quote month stays in scope until the member requests current prices',()=>{
 const opts={rules,now:nov}, start=conversationTurn('12월 수강료 알려주세요',{},opts);
 assert.equal(start.localProduct,true);
 for(const q of ['그럼 가장 저렴한 수강권은?','가장저렴한거','수강료 다시 보여줘','주 2회 수강권 추천해줘','블랙프라이데이 가격은요?','그럼 횟수권은?']){
  const r=conversationTurn(q,start.state,opts);
  assert.equal(r.localProduct,true,q);assert.equal(r.state.priceUnavailable,true,q);
  assert.doesNotMatch(r.text,/200,000|398,000|450,000|570,000|블랙프라이데이 공개/u,q);
  assert.equal(r.source,undefined,q);
 }
 const conceptual=conversationTurn('기간권과 횟수권 차이가 뭐예요?',start.state,opts);
 assert.match(conceptual.text,/기간권은/u);
 assert.equal(conceptual.state.priceUnavailable,true);
 assert.doesNotMatch(conversationTurn('그럼 가장 저렴한 수강권은?',conceptual.state,opts).text,/200,000/u);
 for(const q of ['지금 기준으로 가장 저렴한 수강권은?','11월 기준 가장 저렴한 수강권은?','이번 달 수강료 보여줘']){
  assert.match(conversationTurn(q,start.state,opts).text,/200,000/u,q);
  assert.doesNotMatch(conversationTurn(q,start.state,{rules,now:new Date('2027-01-01T00:00:00+09:00')}).text,/200,000|398,000/u,q);
 }
 assert.doesNotMatch(conversationTurn('12월 수강료 지금 기준으로 가장 저렴한 수강권은?',start.state,opts).text,/200,000/u);
});

test('static desk contact works independently of scripts on both paths',()=>{
 for(const file of ['../help/index.html','../help/chatbot/index.html']){
  const html=fs.readFileSync(new URL(file,import.meta.url),'utf8');
  assert.match(html,/href="tel:01029244425">명지점 데스크 010-2924-4425<\/a>/);
 }
});
