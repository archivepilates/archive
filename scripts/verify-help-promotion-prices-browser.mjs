import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';

const {chromium,webkit}=createRequire(process.env.ARCHIVE_PLAYWRIGHT_PACKAGE??import.meta.url)('playwright');
const live=process.argv[2]==='--live';
assert(process.argv.length===(live?3:2),'Expected only optional --live');
const root=new URL('../help/',import.meta.url);
const origin='https://help.archivepilates.com';
const mime={html:'text/html',css:'text/css',js:'text/javascript',json:'application/json',svg:'image/svg+xml',png:'image/png'};
const initialTime=new Date('2026-12-02T10:00:00+09:00');
const cases=[
  {name:'desktop',type:chromium,viewport:{width:1440,height:900}},
  {name:'mobile',type:webkit,viewport:{width:390,height:844},isMobile:true,hasTouch:true},
];

for(const {name,type,...options} of cases){
  const browser=await type.launch();
  try {
    const page=await browser.newPage({...options,serviceWorkers:'block'});
    const writes=[],errors=[];
    page.on('pageerror',error=>errors.push(error.message));
    await page.route('**/*',async route=>{
      const request=route.request();
      const url=new URL(request.url());
      if(request.method()!=='GET'){
        writes.push(url.pathname);
        return route.abort();
      }
      if(url.origin!==origin)return route.abort();
      // Exercise the default send button with GPT available, without letting
      // a regression transmit any chat or transcript to production.
      if(url.pathname==='/api/public-chat-intent')return route.fulfill({json:{natural:true,version:4}});
      if(url.pathname.startsWith('/api/'))return route.fulfill({json:{enabled:false}});
      if(live)return route.continue();
      if(!/^\/[\w./-]*$/.test(url.pathname)||url.pathname.includes('..'))return route.abort();
      const file=url.pathname.slice(1)+(url.pathname.endsWith('/')?'index.html':'');
      let body;
      try{body=await readFile(new URL(file,root));}catch{return route.fulfill({status:404,body:''});}
      return route.fulfill({body,contentType:mime[file.split('.').at(-1)]??'application/octet-stream'});
    });
    await page.clock.setFixedTime(initialTime);
    await page.goto(origin+(name==='mobile'?'/chatbot/':'/'));
    const chat=page.getByRole('textbox',{name:'궁금한 내용'});
    const gpt=page.getByRole('button',{name:'GPT로 보내기'});
    const basic=page.getByRole('button',{name:'기본 안내',exact:true});
    const turns=page.locator('article.turn.assistant');
    await gpt.waitFor();
    const ask=async (q,expected,button=gpt)=>{
      const reply=turns.last();
      const prior=await reply.elementHandle();
      try{
        await chat.fill(q);await button.click();
        // The chat caps history, so the count may not grow on a new turn.
        await page.waitForFunction(old=>[...document.querySelectorAll('article.turn.assistant')].at(-1)!==old,
          prior,{timeout:8000});
        await reply.getByText(expected).waitFor({timeout:8000});
        return await reply.innerText();
      }finally{await prior.dispose();}
    };
    await ask('12월 프로모션 있나요?',/12월 겨울 루틴 그룹레슨 프로모션/);
    assert.doesNotMatch(await ask('그럼 가장 저렴한 건?',/결제 총액이 가장 낮은 상품은 처음 시작[\s\S]*198,000원/),/그룹 횟수권 8회/u);
    assert.doesNotMatch(await ask('그중 회당 가격이 가장 저렴한 건?',/전 회차를 모두 이용하면[\s\S]*겨울 루틴[\s\S]*회당 19,000원/),/그룹 기간권/u);
    await ask('프로모션 말고 정규 그룹 수강권으로요',/12월 명지점 정규 그룹 수강료/,basic);
    await ask('그럼 가장 저렴한 건?',/그룹 횟수권 8회 · 200,000원/,basic);
    assert.doesNotMatch(await ask('8회권 회당 가격이 얼마예요?',/회당 25,000원/),/회당 19,000원/u);
    await ask('정규 8회권 회당 가격이 얼마예요?',/회당 25,000원/,basic);
    await ask('20회권은?',/회당 22,500원/);
    await ask('정규 8회권과 20회권 회당 가격 비교해 주세요',/회당 22,500원[\s\S]*회당 25,000원/);
    await ask('처음 시작 10회권 가격은?',/처음 시작[\s\S]*198,000원/);
    await ask('그건 회당 얼마예요?',/회당 19,800원/);
    await ask('겨울 루틴은?',/겨울 루틴[\s\S]*회당 19,000원/);
    await ask('정규 회당 얼마예요?',/어느 수강권/);
    await ask('프로모션 중 결제 금액이 가장 저렴한 건?',/결제 총액이 가장 낮은 상품은 처음 시작[\s\S]*198,000원/);
    await ask('그럼 회당은요?',/겨울 루틴[\s\S]*회당 19,000원/);
    await ask('프로모션 중 결제 금액이 가장 저렴한 건?',/결제 총액이 가장 낮은 상품은 처음 시작[\s\S]*198,000원/);
    await ask('기존 회원이면?',/기존 회원 기준[\s\S]*겨울 루틴[\s\S]*570,000원/);
    await page.clock.setFixedTime(new Date('2026-12-31T23:59:59+09:00'));
    await ask('8회권 빼고',/어느 수강권/);
    assert.doesNotMatch(await ask('정규 8회권 빼고 가장 저렴한 건?',/그룹 기간권 주 2회 · 398,000원/),/200,000원/u);
    await page.clock.setFixedTime(new Date('2027-01-01T00:00:00+09:00'));
    assert.doesNotMatch(await ask('그럼 회당은?',/현재 적용되는 수강료를 확인하지 못했어요/),/19,000|198,000|570,000/u);
    assert.doesNotMatch(await ask('8회권 빼고',/수강료는 확인되지 않아요/),/\d[\d,]+원/u);
    assert.doesNotMatch(await ask('8회권은 회당 얼마예요?',/수강료는 확인되지 않아요/),/\d[\d,]+원/u);
    assert.equal(await page.locator('#help-qa-consent').isChecked(),false);
    assert.deepEqual(writes,[]);
    assert.deepEqual(errors,[]);
    console.log(JSON.stringify({surface:live?'live':'local',name,turns:22,postRequests:writes.length,errors:errors.length}));
  }finally{await browser.close();}
}
