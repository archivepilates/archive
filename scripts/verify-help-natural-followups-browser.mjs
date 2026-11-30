import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';

const {chromium,webkit}=createRequire(process.env.ARCHIVE_PLAYWRIGHT_PACKAGE??import.meta.url)('playwright');
const root=new URL('../help/',import.meta.url);
const mime={html:'text/html',css:'text/css',js:'text/javascript',json:'application/json',svg:'image/svg+xml',png:'image/png'};
const server=createServer(async(req,res)=>{
  try{
    const pathname=new URL(req.url,'http://localhost').pathname;
    assert.equal(req.method,'GET');
    assert.match(pathname,/^\/[\w./-]+$/);
    assert(!pathname.includes('..'));
    const file=pathname.slice(1)+(pathname.endsWith('/')?'index.html':'');
    const body=await readFile(new URL(file,root));
    res.writeHead(200,{'content-type':mime[file.split('.').at(-1)]||'application/octet-stream'});
    res.end(body);
  }catch{if(!res.headersSent)res.writeHead(404);res.end();}
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const origin='http://127.0.0.1:'+server.address().port;
const results=[];
try{
  for(const [name,type] of [['chromium',chromium],['webkit',webkit]]){
    const browser=await type.launch();
    try{
      const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block'});
      const packets=[], writes=[], errors=[];
      page.on('pageerror',e=>errors.push(e.message));
      await page.route('**/*',route=>{
        const req=route.request(), url=new URL(req.url());
        if(url.origin!==origin)return route.abort();
        if(url.pathname==='/api/public-chat-intent'){
          if(req.method()==='GET')return route.fulfill({json:{natural:true,version:4}});
          const packet=req.postDataJSON();packets.push(packet);
          assert.equal(packet.version,4);
          const base={topic:'general',frequency:null,day:null,time:null,next:'none'};
          let message={answer:'수강권 종류에 따라 달라요.',link:'none',details:[],scheduleDay:null,
            dialogue:{...base,topic:'holding',next:'passType'}};
          switch(packet.question){
            case '저녁밥 먹기 전쯤 들를 만한 게 있을까요?':
              message={...message,answer:'공개된 시간표예요.',link:'schedule',scheduleDay:'월',dialogue:{...base,topic:'schedule',day:'월'}};
              break;
            case '그러면 수요일은요?':
              message={...message,answer:'공개된 시간표예요.',link:'schedule',scheduleDay:'수',dialogue:{...base,topic:'schedule',day:'수'}};
              break;
            case '그건 좀 애매한 것 같은데요':
              message={answer:'다시 알려주시겠어요?',link:'clarify',details:[],scheduleDay:null};
              break;
            case '수업 추천해줘':
              message={...message,answer:'일주일에 몇 번 정도 오실 수 있으세요?',dialogue:{...base,topic:'plan',next:'frequency'}};
              break;
            case '2':
              assert.equal(packet.dialogue?.next,'frequency');
              message={...message,answer:'주 2회면 어느 요일이 가장 편하세요?',dialogue:{...base,topic:'plan',frequency:2,next:'day'}};
              break;
            case '화요일이요':
              assert.equal(packet.dialogue?.frequency,2);
              message={...message,answer:'화요일에 어느 시간대가 편하세요?',dialogue:{...base,topic:'plan',frequency:2,day:'화',next:'time'}};
              break;
          }
          return route.fulfill({json:{ok:true,...message}});
        }
        if(req.method()!=='GET'){writes.push(url.pathname);return route.abort();}
        if(url.pathname.startsWith('/api/'))return route.fulfill({json:{enabled:false}});
        return route.continue();
      });
      await page.clock.setFixedTime(new Date('2026-11-30T06:00:00Z'));
      await page.goto(origin+'/chatbot/');
      const chat=page.getByRole('textbox',{name:'궁금한 내용'});
      const send=page.getByRole('button',{name:'GPT로 보내기'});
      await send.waitFor();
      const reset=()=>page.getByRole('button',{name:'새 대화'}).click();
      async function ask(q,expected,keyboard=false){
        const turns=page.locator('article.turn.assistant');
        const n=await turns.count();
        await chat.fill(q);
        if(keyboard)await chat.press('Enter');else await send.click();
        const turn=turns.nth(n);
        await turn.getByText(expected).waitFor({timeout:8000});
        return turn;
      }
      const first=await ask('저녁밥 먹기 전쯤 들를 만한 게 있을까요?',/공개된 시간표예요/);
      assert.equal(await first.locator('.timetable').count(),1);
      const second=await ask('그러면 수요일은요?',/확인된 월간 예정표가 없어요/,true);
      assert.equal(await second.locator('.timetable').count(),0);
      assert.equal(await second.getByRole('link',{name:'공식 앱 이용 안내'}).count(),1);
      assert.equal(packets.length,2);
      await reset();
      await ask('12/2 시간표',/확인된 월간 예정표가 없어요/);
      await ask('그럼 금요일은요?',/확인된 월간 예정표가 없어요/);
      assert.equal(packets.length,4);
      await reset();
      await ask('수업 추천해줘',/일주일에 몇 번/);
      await ask('2',/주 2회.*어느 요일/,true);
      const preference=await ask('화요일이요',/어느 시간대가 편하세요/);
      await preference.getByRole('button',{name:'저녁',exact:true}).click();
      await page.locator('article.turn.assistant').last().getByText(/화요일 저녁.*주 2회/).waitFor();
      assert.equal(packets.length,7);
      await reset();
      await ask('출장 때문에 못 가는데 잠깐 멈춰둘 수 있나요?',/수강권 종류에 따라 달라요/);
      await ask('그럼 2주도 될까요?',/수강권 종류에 따라 달라요/);
      assert.equal(packets.at(-1).history.length,2);
      const clarification=await ask('그건 좀 애매한 것 같은데요',/제가 질문을 정확히 이해하지 못했어요/);
      assert.equal(await clarification.getByRole('button').count(),3);
      const n=packets.length;
      await ask('저는 김가람입니다',/정확히 이해하지 못했어요|개인정보/);
      assert.equal(await page.getByText('저는 김가람입니다',{exact:true}).count(),0);
      assert.equal(packets.length,n);
      const basic=page.getByRole('button',{name:'기본 안내'});
      await chat.fill('주차는 몇 시간 무료예요?');
      await basic.click();
      await page.locator('article.turn.assistant').last().getByText(/2시간 무료 주차/).waitFor();
      assert.equal(packets.length,n);
      await ask('출장 때문에 못 가는데 잠깐 멈춰둘 수 있나요?',/수강권 종류에 따라 달라요/);
      assert.deepEqual(packets.at(-1).history,[]);
      assert.equal(packets.at(-1).dialogue,null);
      assert.deepEqual(writes,[]);
      assert.deepEqual(errors,[]);
      results.push(name);
    }finally{await browser.close();}
  }
}finally{await new Promise(resolve=>server.close(resolve));}
console.log(JSON.stringify({browsers:results,openAi:'mocked',productionWrites:0}));
