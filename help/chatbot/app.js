import { reusableQuestion } from './engine.js';
import {conversationTurn} from './conversation.js';
import {applyNaturalReply,publicNaturalPacket,recoveryDialogue,rememberPublicExchange,requestNaturalReply,supportsNaturalChat} from './public-natural.js';
import {createMemberConnection} from './member-connection.js';
import {createQaPilot} from './qa-pilot.js';
import {chatQuestion,memberPlanIntent,memberPlanText,clarification} from './member-plan.js';

const staffChat='https://pf.kakao.com/_KxdDWxj/chat';
const memberPilot=new URLSearchParams(location.search).get('member-pilot')==='1';

const get=id=>document.getElementById(id);
const stream=get('conversation'), input=get('query'), prompts=get('prompts');
const qa=createQaPilot({panel:get('help-qa-pilot'),allowed:!memberPilot});
const sendButton=get('chat-send'), basicSend=get('chat-basic-send');
const shell=stream.closest('.help'), viewport=window.visualViewport;
const atLatest=()=>stream.scrollHeight-stream.clientHeight-stream.scrollTop<=32;
let viewportFrame=0, followOnFocus=false;
let state={},rules=null,lastChoices,pendingAi=null;
let naturalEnabled=null,naturalProbe=null,naturalHistory=[],naturalDialogue=null,memberPreferences=null;
function clearPublicContext(){naturalHistory=[];naturalDialogue=null;}
function updateAiControls(connected){
  const enabled=naturalEnabled!==0&&!connected;
  get('chat-gpt-notice').hidden=!enabled;
  get('chat-gpt-label').hidden=!enabled;
  basicSend.hidden=!enabled;
  sendButton.setAttribute('aria-label',enabled?'GPT로 보내기':'보내기');
  sendButton.title=enabled?'GPT로 보내기':'보내기';
}
function probeNatural(){
  if(naturalEnabled!==null)return Promise.resolve(naturalEnabled);
  if(!naturalProbe)naturalProbe=supportsNaturalChat().then(enabled=>{
    naturalEnabled=enabled;
    updateAiControls(member.isConnected());
    return enabled;
  }).finally(()=>{naturalProbe=null;});
  return naturalProbe;
}
void probeNatural();
fetch('/assets/member-inquiry-guidance.json',{cache:'no-store',referrerPolicy:'no-referrer'})
  .then(r=>r.ok?r.json():null).then(v=>{if(Array.isArray(v?.rules)&&v?.sources)rules=v;}).catch(()=>{});

function syncChatViewport(){
  if(viewportFrame)return;
  viewportFrame=requestAnimationFrame(()=>{
    viewportFrame=0;
    const follow=followOnFocus||atLatest(), zoomed=viewport?.scale>1.01;
    followOnFocus=false;
    // Mobile keyboards can move and shrink the visual viewport without resizing the page.
    const fitsKeyboard=viewport&&!zoomed&&document.activeElement===input&&innerHeight-viewport.height>80;
    if(fitsKeyboard){
      shell.style.setProperty('--chat-viewport-height',viewport.height+'px');
      shell.style.setProperty('--chat-viewport-top',viewport.offsetTop+'px');
    }else{
      shell.style.removeProperty('--chat-viewport-height');
      shell.style.removeProperty('--chat-viewport-top');
    }
    shell.classList.toggle('keyboard-open',Boolean(fitsKeyboard));
    if(follow&&!zoomed)stream.scrollTop=stream.scrollHeight;
  });
}
input.addEventListener('focus',()=>{followOnFocus=true;syncChatViewport();});
input.addEventListener('blur',syncChatViewport);
viewport?.addEventListener('resize',syncChatViewport);
viewport?.addEventListener('scroll',syncChatViewport);

function element(tag,text,className){
  const node=document.createElement(tag);
  if(text)node.textContent=text;
  if(className)node.className=className;
  return node;
}
function link(label,href){
  const a=element('a',label);
  a.href=href;
  if(href.startsWith('https:')){a.target='_blank';a.rel='noopener noreferrer';}
  return a;
}
function button(label,action){
  const btn=element('button',label);btn.type='button';btn.addEventListener('click',action);return btn;
}
function showTimetable(data){
  const panel=element('section',null,'timetable');
  panel.setAttribute('aria-label',data.title);
  const title=element('h2',data.title), period=element('p',data.period,'schedule-period');
  const days=element('div',null,'timetable-days');
  days.setAttribute('role','group');days.setAttribute('aria-label','요일별 수업');
  const list=element('ul',null,'schedule-slots');
  list.setAttribute('aria-live','polite');
  function select(day){
    for(const control of days.children)control.setAttribute('aria-pressed',String(control.dataset.day===day));
    list.setAttribute('aria-label',day+'요일 예정 수업');
    list.replaceChildren(...data.byDay[day].map(([start,staff])=>{
      const item=element('li'), time=element('time',start);
      time.dateTime=start;item.append(time,element('span',staff));return item;
    }));
  }
  for(const day of Object.keys(data.byDay)){
    const control=button(day,()=>select(day));
    control.dataset.day=day;control.setAttribute('aria-label',day+'요일');days.append(control);
  }
  const original=element('details',null,'timetable-original');
  original.append(element('summary','시간표 원본 이미지'),link('공식 게시물',data.source));
  original.addEventListener('toggle',()=>{
    if(!original.open||original.querySelector('img'))return;
    const img=element('img');
    img.alt=data.title+' 공식 이미지. 위의 요일별 목록에서 시간과 강사를 읽을 수 있어요.';
    img.width=data.image.width;img.height=data.image.height;img.src=data.image.src;
    original.querySelector('summary').after(img);
  });
  panel.append(title,period,days,list,original);select(data.selectedDay);return panel;
}
function append(role,result,follow=true){
  const row=element('article',null,'turn '+role);
  if(result.memberPrivate)row.dataset.memberPrivate='';
  const body=element('div',null,'turn-body');
  if(role==='assistant'){
    const logo=element('img',null,'avatar');logo.src='/favicon.png';logo.alt='';logo.width=24;logo.height=24;row.append(logo);
  }
  body.append(element('span',role==='user'?'나':result.aiAssisted?'명지점 상담 · AI 답변':result.officialOnly?'명지점 상담 · 공식 안내':result.aiUnavailable?'명지점 상담 · 기본 안내':'명지점 상담','speaker'));
  if(result.welcome){
    const greeting=element('div',null,'welcome-turn');
    const drawing=greetingArt();
    const text=element('div',null,'welcome-copy');
    text.append(element('h2','오늘은 무엇을 도와드릴까요?'),element('p',result.text));
    greeting.append(text,drawing);
    body.append(greeting);
  }else body.append(element('p',result.aiUnavailable?'GPT 답변을 지금 받을 수 없어 기본 안내로 답해요.\n\n'+result.text:result.text,'bubble'));
  if(result.timetable){row.classList.add('has-timetable');body.append(showTimetable(result.timetable));}
  const links=element('div',null,'chat-actions');
  if(result.source&&!result.timetable)links.append(link(result.sourceLabel??'안내 원문',result.source));
  if(result.appGuide)links.append(link(result.memberLookup?'회원 앱에서 확인하는 방법':'공식 앱 이용 안내',result.appGuide));
  if(result.inquiry)links.append(link(result.inquiry==='refund'?'카카오톡으로 환불 문의':'카카오톡으로 직원 문의',staffChat));
  if(links.children.length||result.memberIntent||result.memberLookup)body.append(links);
  if(result.choices?.length){
    clearChoices();
    lastChoices=element('div',null,'quick follow-up');
    lastChoices.setAttribute('role','group');
    lastChoices.setAttribute('aria-label','이어서 볼 질문');
    for(const choice of result.choices)lastChoices.append(button(choice,()=>ask(choice)));
    body.append(lastChoices);
  }
  row.append(body);stream.append(row);
  while(stream.children.length>40)stream.firstElementChild.remove();
  if(follow){
    if(result.timetable&&row.offsetHeight>stream.clientHeight)stream.scrollTop+=row.getBoundingClientRect().top-stream.getBoundingClientRect().top-10;
    else stream.scrollTop=stream.scrollHeight;
  }
  return links;
}
const count=value=>Number.isSafeInteger(value)&&value>=0?value+'회':'확인 필요';
const cardLabels={group:'그룹 수업',private:'프라이빗 수업',duet:'듀엣 수업',triple:'트리플 수업'};
const cardStates={held:' · 홀딩 중',future:' · 이용 예정'};
const snapshotClock=new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'});
function privateAnswer(rows,checkedAt){
  const checked=Number.isSafeInteger(checkedAt)?checkedAt:Date.parse(checkedAt??'');
  const heading=Number.isFinite(checked)?snapshotClock.format(checked)+' 확인 기준 · 실제 예약 가능 여부는 회원 앱에서 확인해 주세요.':'';
  const lines=rows.filter(row=>row&&Object.hasOwn(cardLabels,row.category)&&['period','count'].includes(row.type)).map(row=>{
    const category=cardLabels[row.category], status=Object.hasOwn(cardStates,row.status)?cardStates[row.status]:'';
    const expiry=row.expiresOn??row.endsOn;
    const date=typeof expiry==='string'&&/^20\d{2}-\d{2}-\d{2}$/.test(expiry)?expiry:'확인 필요';
    return row.type==='period'?category+status+' · 이용 종료일 '+date:
      category+status+' · 잔여 '+count(row.remaining)+' · 예약 가능 '+count(row.bookable)+' · 만료일 '+date;
  });
  const empty=rows.length?'수강권 정보를 표시할 수 없어요. 회원 앱에서 확인해 주세요.':'확인된 수강권이 없어요.';
  return [heading,...(lines.length?lines:[empty])].filter(Boolean).join('\n');
}
const member=createMemberConnection({
  allowPilot:memberPilot,
  onPrivate:(rows,checkedAt,attendance,intent)=>{
    const result=intent.kind==='cards'?{text:privateAnswer(rows,checkedAt),choices:['수강 이력','수업 추천']}:
      memberPlanText(rows,attendance,intent.kind,intent.time,new Date(),intent.frequency);
    memberPreferences=result.rememberPlan?{time:intent.time,frequency:intent.frequency}:null;
    append('assistant',{...result,memberPrivate:true});
  },
  onClear:()=>{
    memberPreferences=null;
    stream.querySelectorAll('[data-member-private]').forEach(row=>row.remove());
  },
  onAuthChange:connected=>{
    clearPublicContext();
    memberPreferences=null;
    updateAiControls(connected);
    if(connected){
      qa.member();
      prompts.prepend(endMember,ownPlan);
      prompts.scrollLeft=0;
    }else{endMember.remove();ownPlan.remove();}
  }
});
const ownPlan=button('내 수업 추천',()=>ask('내 수강권으로 수업 추천',{focusInput:false}));
const endMember=button('인증 종료',()=>{
  member.end();
  input.focus({preventScroll:true});
});
function greetingArt(){
  const ns='http://www.w3.org/2000/svg';
  const art=document.createElementNS(ns,'svg'), symbol=document.createElementNS(ns,'use');
  art.setAttribute('class','welcome-art');
  art.setAttribute('viewBox','0 0 24 24');
  art.setAttribute('width','24');
  art.setAttribute('height','24');
  art.setAttribute('aria-hidden','true');
  art.setAttribute('focusable','false');
  symbol.setAttribute('href','/assets/chat-icons.svg#message-circle');
  art.append(symbol);
  return art;
}
function clearChoices(){lastChoices?.remove();lastChoices=null;}
function finishTurn(q,result,focusInput,userShown=false,follow=true,qaSession=qa.session){
  let intent=result.memberIntent??null;
  if(result.memberLookup){
    const question=q.normalize('NFKC');
    const memberView=/출석|수강\s*이력|이용\s*내역/u.test(question)?'history':
      /(?:내|제|저의)\s*(?:시간표|예약)/u.test(question)?'booking':
      /수강권|잔여|남(?:았|은)|회원\s*인증|로그인/u.test(question)?'cards':state.memberView??'cards';
    const guidance={
      history:'출석과 수강 이력은 스튜디오메이트 회원 앱에 로그인한 뒤 이용내역에서 확인해 주세요.',
      booking:'개인 예약 일정은 스튜디오메이트 회원 앱에서 확인해 주세요.',
      cards:'개인 수강권은 회원 앱의 내 수강권에서도 확인할 수 있어요.'
    };
    if(memberView==='cards')intent={kind:'cards'};
    result={...result,text:guidance[memberView],state:{...result.state,memberView}};
  }
  state=result.state;
  clearChoices();
  if(!userShown&&reusableQuestion(q)&&!result.hideInput)append('user',{text:q});
  const actions=append('assistant',result,follow);
  if(intent||result.memberLookup||member.isConnected())qa.member();
  else if(qaSession)qa.record(q,result,qaSession);
  if(intent)void member.offer(actions,intent);
  if(focusInput)input.focus({preventScroll:true});
}
function basicReply(q){return conversationTurn(q,state,{rules});}
function finishPending(){
  if(!pendingAi)return;
  const previous=pendingAi;pendingAi=null;
  previous.controller.abort();
  previous.loading.remove();
  clearPublicContext();
  finishTurn(previous.q,basicReply(previous.q),false,true,true,previous.qaSession);
}
function ask(question,{focusInput=true,useAi=false}={}){
  const q=question.trim();
  if(!q)return;
  member.noteActivity();
  member.interrupt();
  finishPending();
  if(/^(?:[0-9][\s-]*){6}$|인증\s*(?:번호|코드)[^0-9]{0,12}(?:[0-9][\s-]*){5}[0-9]/u.test(q.normalize('NFKC'))){
    clearPublicContext();
    finishTurn(q,{text:'인증번호는 채팅이 아닌 회원 인증 창에 입력해 주세요.',state,hideInput:true},focusInput);
    return;
  }
  const connected=member.isConnected();
  const normalized=chatQuestion(q);
  const intent=memberPlanIntent(normalized,{connected,preferences:memberPreferences});
  const fallback=basicReply(q);
  if(intent&&reusableQuestion(q)&&(!fallback.hideInput||fallback.memberLookup)){
    clearPublicContext();
    if(connected&&intent.kind==='plan')memberPreferences={time:intent.time,frequency:intent.frequency};
    finishTurn(q,{text:connected?(intent.kind==='plan'?'수강권과 출석을 기준으로 다음 수업을 골라볼게요.':'본인의 최근 출석을 확인할게요.'):
      '등록된 휴대전화로 회원 인증을 하면 본인의 기록을 확인할 수 있어요.',
      state,memberIntent:intent},focusInput);
    return;
  }
  // Only visitor-selected GPT sending takes this route. Authenticated sessions,
  // direct shortcuts and the basic button never send their text or preferences.
  const safePacket=connected?null:publicNaturalPacket(q,naturalHistory,{version:naturalEnabled||4,dialogue:naturalDialogue});
  const allowed=!(fallback.hideInput||fallback.memberLookup||fallback.inquiry==='refund'||
    fallback.scheduleClosed||fallback.localProduct||fallback.localRenewal||fallback.localPolicy||fallback.localPlanReady);
  const natural=useAi&&naturalEnabled!==0&&allowed?safePacket:null;
  if(!natural){
    const reply=fallback;
    if(!reply.clarify)memberPreferences=null;
    clearPublicContext();
    if(useAi&&safePacket&&(reply.localProduct||reply.localPlanReady))naturalDialogue=recoveryDialogue(reply.state);
    finishTurn(q,!safePacket&&!connected?{...reply,hideInput:true}:reply,focusInput);return;
  }
  clearChoices();
  append('user',{text:q});
  const loading=element('p','답변을 작성하고 있어요.','chat-pending');
  loading.setAttribute('role','status');stream.append(loading);stream.scrollTop=stream.scrollHeight;
  const request={q,controller:new AbortController(),loading,qaSession:qa.session};
  pendingAi=request;
  if(focusInput)input.focus({preventScroll:true});
  void (async()=>{
    // A transient capability failure never disables AI for a whole visit.
    let version=await probeNatural();
    if(version===null&&pendingAi===request&&!request.controller.signal.aborted)version=await probeNatural();
    if(!version||pendingAi!==request||request.controller.signal.aborted||member.isConnected())return null;
    const packet=publicNaturalPacket(q,natural.history,{version,dialogue:natural.dialogue});
    if(!packet)return null;
    return {packet,answer:await requestNaturalReply(packet,request.controller)};
  })().then(response=>{
    if(pendingAi!==request)return;
    const follow=atLatest();
    pendingAi=null;loading.remove();
    const reply=basicReply(q);
    const answer=response?.answer;
    const unavailableSchedule=reply.localSchedule&&!reply.timetable;
    const knownNext=state.guidedNext==='frequency'&&reply.localPlan&&reply.state.plan?.frequency;
    const mismatchedPlan=knownNext&&answer?.dialogue&&(answer.dialogue.topic!=='plan'||answer.dialogue.frequency!==knownNext||answer.link==='pricing');
    const chosenBand=reply.localPlan&&reply.state.plan?.band&&!state.plan?.band;
    const repeatedGoalQuestion=reply.localGoal&&reply.state.plan?.frequency&&answer&&
      (answer.dialogue?.topic!=='plan'||answer.dialogue.next==='frequency'||/몇\s*(?:번|회)/u.test(answer.answer));
    const result=unavailableSchedule||mismatchedPlan||repeatedGoalQuestion||chosenBand&&answer&&answer.dialogue?.topic!=='plan'||answer?.link==='clarify'&&!reply.clarify?reply:
      answer?applyNaturalReply(reply.state,answer,new Date(),q):
      {...reply,...(reply.clarify?clarification:{}),aiUnavailable:true};
    if(answer&&(result.aiAssisted||result.officialOnly)){
      naturalHistory=rememberPublicExchange(response.packet,answer.answer);
      naturalDialogue=answer.dialogue??null;
    }else if(result.localSchedule)clearPublicContext();
    else if(!answer||repeatedGoalQuestion){
      // Only a failed, explicitly consented GPT turn seeds recovery. Never
      // recover raw basic-only or protected text into a later provider request.
      naturalHistory=[];
      naturalDialogue=recoveryDialogue(result.state);
    }
    finishTurn(q,result,false,true,follow,request.qaSession);
  });
}
function welcome(){
  pendingAi?.controller.abort();pendingAi=null;qa.reset();
  state={};clearPublicContext();memberPreferences=null;clearChoices();input.value='';prompts.scrollLeft=0;stream.replaceChildren();
  append('assistant',{welcome:true,text:'안녕하세요! ARCHIVE PILATES 명지점이에요.'});
}
for(const btn of prompts.querySelectorAll('[data-question]')){
  btn.addEventListener('click',()=>ask(btn.dataset.question,{focusInput:false}));
}
get('question').addEventListener('submit',e=>{
  e.preventDefault();const q=input.value;input.value='';
  ask(q,{useAi:e.submitter!==basicSend});
});
get('reset-chat').addEventListener('click',()=>{member.end();welcome();input.focus({preventScroll:true});});
welcome();
