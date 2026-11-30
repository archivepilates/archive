import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
const {chromium,webkit}=createRequire(process.env.ARCHIVE_PLAYWRIGHT_PACKAGE??import.meta.url)('playwright');
const mime={html:'text/html',css:'text/css',js:'text/javascript',json:'application/json',svg:'image/svg+xml',png:'image/png'};
const server=createServer(async(req,res)=>{
  try{
    const p=new URL(req.url,'http://localhost').pathname;
    assert.equal(req.method,'GET');assert.match(p,/^\/[\w./-]+$/);assert(!p.includes('..'));
    const f=p.slice(1)+(p.endsWith('/')?'index.html':'');
    const bytes=await readFile(new URL('../help/'+f,import.meta.url));
    res.writeHead(200,{'content-type':mime[f.split('.').at(-1)]||'application/octet-stream'});res.end(bytes);
  }catch{if(!res.headersSent)res.writeHead(404);res.end();}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
try{
 const origin='http://127.0.0.1:'+server.address().port;
 for(const [name,type] of [['chromium',chromium],['webkit',webkit]]){
  const browser=await type.launch();
  try{
   const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
   let checks=0;const posts=[],otherWrites=[];
   await page.route('**/*',route=>{
     const req=route.request(), url=new URL(req.url());
     if(url.origin!==origin)return route.abort();
     if(url.pathname==='/api/public-chat-intent'&&req.method()==='GET'){
       checks++;
       return checks===1?route.abort('timedout'):route.fulfill({json:{natural:true,version:4}});
     }
     if(url.pathname==='/api/public-chat-intent'&&req.method()==='POST'){
       const packet=req.postDataJSON();posts.push(packet);
       if(['운동계획','현재 수강료가 얼마예요?'].includes(packet.question))return route.fulfill({status:503,json:{ok:false}});
       if(packet.question==='4')return route.fulfill({json:{ok:true,answer:'주 4회로 잡고 어떤 요일이 편한지 볼까요?',link:'none',details:[],scheduleDay:null,
         dialogue:{topic:'plan',frequency:4,day:null,time:null,next:'day'}}});
       return route.fulfill({json:{ok:true,answer:'안녕하세요! 편하게 이야기해 주세요.',link:'none',details:[],scheduleDay:null,
         dialogue:{topic:'general',frequency:null,day:null,time:null,next:'none'}}});
     }
     if(req.method()!=='GET'){otherWrites.push(url.pathname);return route.abort();}
     return route.continue();
   });
   await page.clock.setFixedTime(new Date('2026-11-30T10:00:00Z'));
   await page.goto(origin+'/chatbot/');
   const ask=async(q,button,expected)=>{
     const turns=page.locator('article.turn.assistant');const n=await turns.count();
     await page.getByRole('textbox',{name:'궁금한 내용'}).fill(q);
     await page.getByRole('button',{name:button,exact:true}).click();
     await turns.nth(n).getByText(expected).first().waitFor({timeout:9000});
   };
   await page.getByText(/OpenAI에 전달돼요/).waitFor();
   await ask('하이하이','GPT로 보내기',/편하게 이야기/);
   assert.equal(checks,2);assert.equal(posts.length,1);assert.equal(posts[0].version,4);
   assert.equal(posts[0].consent,true);
   await page.getByRole('button',{name:'새 대화'}).click();
   await ask('운동계획','GPT로 보내기',/기본 안내로 답해요/);
   await ask('4','GPT로 보내기',/주 4회/);
   assert.deepEqual(posts.at(-1).dialogue,{topic:'plan',frequency:null,day:null,time:null,next:'frequency'});
   assert.deepEqual(posts.at(-1).history,[]);
   await ask('현재 수강료가 얼마예요?','GPT로 보내기',/기본 안내로 답해요/);
   await ask('그럼 어떤 게 괜찮을까요?','GPT로 보내기',/편하게 이야기/);
   assert.deepEqual(posts.at(-1).dialogue,{topic:'pricing',frequency:4,day:null,time:null,next:'none'});
   assert.deepEqual(posts.at(-1).history,[]);
   await page.getByRole('button',{name:'새 대화'}).click();
   for(const [q,re] of [
     ['하이하이',/안녕하세요/],['수강료',/11월 명지점 정규 그룹 수강료/],['운동계획',/몇 번/],['4',/주 4회/],
     ['평일',/평일.*주 4회.*어느 시간대/su],['수강료',/11월 명지점 정규 그룹 수강료/],
     ['가장저렴한거',/결제 총액.*200,000원/su],['뭐가 가장 합리적이야',/주 4회.*20회권/su],['다이어트',/체중 관리.*평일/su]
   ])await ask(q,'기본 안내',re);
   assert.equal(posts.length,5);assert.deepEqual(otherWrites,[]);
   console.log(name+': transient reconnect, consent and basic roleplay passed');
  }finally{await browser.close();}
 }
}finally{await new Promise(r=>server.close(r));}
