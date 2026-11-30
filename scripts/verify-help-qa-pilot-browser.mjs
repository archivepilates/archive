import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
const {chromium,webkit}=createRequire(process.env.ARCHIVE_PLAYWRIGHT_PACKAGE??import.meta.url)('playwright');
const root=new URL('../help/',import.meta.url);
const mime={html:'text/html',css:'text/css',js:'text/javascript',json:'application/json',svg:'image/svg+xml',png:'image/png'};
const server=createServer(async(req,res)=>{
  try {
    const pathname=new URL(req.url,'http://localhost').pathname;
    assert.equal(req.method,'GET');
    assert.match(pathname,/^\/[\w./-]+$/);assert(!pathname.includes('..'));
    const file=pathname.slice(1)+(pathname.endsWith('/')?'index.html':'');
    const body=await readFile(new URL(file,root));
    res.writeHead(200,{'content-type':mime[file.split('.').at(-1)]||'application/octet-stream'});res.end(body);
  }catch{res.writeHead(404);res.end();}
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const origin='http://127.0.0.1:'+server.address().port, consent='help-quality-2026-11-v1';
try{
  for(const [browserName,browserType] of [['chromium',chromium],['webkit',webkit]]){
    const browser=await browserType.launch();
    try {
      const page=await browser.newPage({viewport:{width:390,height:844},serviceWorkers:'block',hasTouch:true});
      const received=[],errors=[];let on=false;
      page.on('pageerror',e=>errors.push(e.message));
      await page.route('**/*',async route=>{
        const req=route.request(),url=new URL(req.url());
        if(url.origin!==origin)return route.abort();
        if(url.pathname==='/api/public-chat-intent')return route.fulfill({json:{natural:true,version:4}});
        if(url.pathname==='/api/help-qa-transcript'){
          if(req.method()==='GET')return route.fulfill({json:{enabled:on,consent,endsAt:Date.now()+86400000}});
          const body=req.postDataJSON();assert.equal(body.consent,consent);
          received.push(body);return route.fulfill({json:{ok:true}});
        }
        if(url.pathname.startsWith('/api/'))return route.fulfill({json:{enabled:false}});
        assert.equal(req.method(),'GET');return route.continue();
      });
      const ask=async q=>{
        const turns=page.locator('article.turn.assistant');const n=await turns.count();
        await page.getByRole('textbox',{name:'궁금한 내용'}).fill(q);
        await page.getByRole('button',{name:'기본 안내',exact:true}).click();
        await turns.nth(n).waitFor();
      };
      await page.goto(origin+'/chatbot/');
      const panel=page.locator('#help-qa-pilot');
      assert.equal(await panel.isVisible(),false);
      await ask('고정예약은 뭐예요');assert.equal(received.length,0);
      on=true;
      await page.reload();
      await panel.waitFor();
      await ask('고정예약은 뭐예요');assert.equal(received.length,0);
      await panel.locator('summary').click();
      await panel.getByRole('checkbox').check();
      await panel.getByText('이제부터 공개 상담 대화를 기록해요.').waitFor();
      assert.equal(received[0].action,'start');
      const response=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/api/help-qa-transcript'));
      await ask('그럼 수강권 다 쓰면?');
      await response;
      assert.equal(received[1].question,'그럼 수강권 다 쓰면?');
      assert.match(received[1].answer,/남은 횟수와 이용 기간/);
      assert.equal(received[1].session,received[0].session);
      await ask('거북목이 있어요');
      await ask('내 수강권 몇 회 남았어요?');
      await panel.getByText('회원 인증과 개인 조회 내용은 기록하지 않아요.').waitFor();
      assert.equal(received.length,2);
      const removed=page.waitForResponse(r=>r.request().method()==='POST'&&r.request().postDataJSON()?.action==='withdraw');
      await panel.getByRole('button',{name:'참여 취소 및 이 대화 기록 삭제'}).click();
      await removed;
      // Same-origin fixture responds immediately; never use a real member or visitor session.
      assert.equal(received.length,3);
      assert.equal(received[2].session,received[0].session);
      assert.deepEqual(errors,[]);
      console.log(browserName+': privacy, grouped transcript and withdrawal passed');
    }finally{await browser.close();}
  }
}finally{await new Promise(r=>server.close(r));}
