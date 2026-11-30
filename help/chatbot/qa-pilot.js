import {publicNaturalPacket} from './public-natural.js';

const endpoint='/api/help-qa-transcript', consent='help-quality-2026-11-v1';
const sensitive=/거북목|척추\s*측만|복직근|제왕\s*절개|산후|치료|수술|질병|혈압|당뇨|우울증|트라우마|병원|진료|약\s*(?:복용|처방)|인증|회원\s*조회|\d\s*자리|인스타|카톡\s*아이디|SNS|주소|도로명|부종|골절|골다공증|거북\s*목|측만증|(?:목|허리|등|어깨|무릎|골반|고관절|손목|발목|팔꿈치).{0,8}(?:불편|저리|아프|결려|저려|다쳤)|질환|진료\s*기록/u;
const topics=new Set(['general','schedule','pricing','holding','booking','plan','trial','refund','identity','renewal','facility','other']);
const unavailable='기록을 계속할 수 없어요. 상담은 그대로 이용할 수 있어요.';

const weekdays=new Set(['월','화','수','목','금','토','일']);
const publicStaff=new Map([['은영','E'],['민진','M'],['유리','Y']]);
const clockTime=/^(?:[01]\d|2[0-3]):[0-5]\d$/;
const dateRange=/^20\d{2}[.]\d{2}[.]\d{2}~(?:20\d{2}[.])?\d{2}[.]\d{2}$/;
function displayedSchedule(table){
  const day=table?.selectedDay;
  if(!weekdays.has(day)||!dateRange.test(table.period)||!Object.hasOwn(table.byDay??{},day)||
    !Array.isArray(table.byDay[day])||table.byDay[day].length>24)return null;
  const slots=table.byDay[day].map(([time,staff])=>[time,
    typeof staff==='string'?staff.split(' · ').map(label=>publicStaff.get(label)).filter(Boolean).sort().join(''):''])
    .filter(([time])=>clockTime.test(time)).map(([time,staff])=>({time,staff}));
  return {period:table.period,day,slots};
}

export function testTurn(question,result){
  if(result.hideInput||result.memberIntent||result.memberLookup||result.memberPrivate||sensitive.test(question)||
    typeof result.text!=='string'||!publicNaturalPacket(question,[]))return null;
  const answer=(result.aiUnavailable?'GPT 답변을 지금 받을 수 없어 기본 안내로 답해요.\n\n':'')+result.text;
  if(sensitive.test(answer))return null;
  const candidate=result.state?.topic??result.topic;
  return {question,answer,topic:topics.has(candidate)?candidate:'general',
    mode:result.aiAssisted?'ai':result.officialOnly?'official':result.aiUnavailable?'ai-fallback':'basic',
    clarify:result.clarify===true,...(result.timetable?{schedule:displayedSchedule(result.timetable)}:{})};
}

export function createQaPilot({panel,allowed=true,fetcher=fetch,clock=Date.now,makeId=()=>crypto.randomUUID()}){
  const toggle=panel.querySelector('input'), status=panel.querySelector('[role="status"]');
  const withdraw=panel.querySelector('button');
  let ends=0, expiryTimer=0, run=null, step=0, paused=false, member=false, generation=0, queue=Promise.resolve();
  const enabled=()=>ends>clock()&&!member;
  const sync=(message='')=>{
    panel.hidden=!enabled()&&!run;
    toggle.checked=Boolean(run&&!paused);
    toggle.disabled=!enabled()||Boolean(run);
    withdraw.hidden=!run;
    status.textContent=message;
  };
  const send=async payload=>{
    const response=await fetcher(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({consent,...payload}),credentials:'omit',cache:'no-store',keepalive:true,
      signal:AbortSignal.timeout(6000)});
    if(!response.ok)return response.status;
    return (await response.json()).ok===true?200:503;
  };
  if(allowed)void fetcher(endpoint,{credentials:'omit',cache:'no-store',signal:AbortSignal.timeout(2500)})
    .then(r=>r.ok?r.json():null).then(v=>{
      if(v?.enabled===true&&v.consent===consent&&Number.isSafeInteger(v.endsAt)){
        ends=v.endsAt;if(!run)sync();
        clearTimeout(expiryTimer);
        expiryTimer=setTimeout(()=>{paused=true;sync('개선 테스트 기간이 끝나 대화를 더 기록하지 않아요.');},
          Math.min(Math.max(0,ends-clock()),2147483647));
      }
    }).catch(()=>{});
  toggle.addEventListener('change',()=>{
    if(!toggle.checked||!enabled()||run)return;
    const proposed=makeId(), attempt=generation;toggle.disabled=true;
    status.textContent='기록 참여를 확인하고 있어요.';
    queue=queue.then(async()=>{
      try{
        const code=await send({action:'start',session:proposed});
        if(attempt!==generation)return;
        if(code===200&&enabled()&&!run){
          run=proposed;step=0;paused=false;
          sync('이제부터 공개 상담 대화를 기록해요.');
        }else sync(unavailable);
      }catch{if(attempt===generation)sync(unavailable);}
    });
  });
  withdraw.addEventListener('click',()=>{
    if(!run)return;
    const session=run;paused=true;withdraw.disabled=true;
    sync('이 대화의 기록을 지우고 있어요.');
    queue=queue.then(async()=>{
      try{
        if(await send({action:'withdraw',session})!==200)throw Error();
        if(run===session){run=null;sync('기록 참여를 취소했고, 이 대화의 운영 기록을 지웠어요.');}
      }catch{sync('지우지 못했어요. 다시 시도하거나 센터 데스크에 문의해 주세요.');}
      finally{withdraw.disabled=false;}
    });
  });
  return {
    get session(){return enabled()&&!paused?run:null;},
    record(question,result,expected=run){
      if(!run||expected!==run||paused||!enabled())return;
      const turn=testTurn(question,result);
      if(!turn)return;
      if(step>=40){paused=true;sync('이 대화의 기록 한도에 도달했어요. 상담은 계속 이용할 수 있어요.');return;}
      const n=++step, session=run;
      queue=queue.then(async()=>{
        if(!enabled()||run!==session||paused)return;
        try{
          const code=await send({action:'record',session,step:n,...turn});
          // 400 means this turn did not pass stricter server-side privacy screening.
          if(code!==200&&code!==400&&run===session){paused=true;sync(unavailable);}
        }catch{if(run===session){paused=true;sync(unavailable);}}
      });
    },
    member(){
      member=true;
      if(run){paused=true;sync('회원 인증과 개인 조회 내용은 기록하지 않아요.');}
      else sync();
    },
    reset(){
      generation++;run=null;step=0;paused=false;member=false;sync();
    }
  };
}
