(function(){
  var VERSION="2026-09-23a";
  var MAX_PROBES=6;
  var path=String(location.pathname||"").replace(/\/$/,"");
  patch260919BarrelVideo(path);
  if(path!=="/48"&&path!=="/my-classroom")return;

  function patch260919BarrelVideo(currentPath){
    var PATCH_VERSION="2026-09-20c";
    var expectedByPath={
      "/private-lesson-external-feedback-a-260919":"Mxk1oeWZzXM",
      "/private-lesson-external-feedback-b-260919":"Vq9JxoeQpTY"
    };
    var barrelIds=["Vq9JxoeQpTY","Mxk1oeWZzXM"];
    var expectedId=expectedByPath[currentPath];
    if(!expectedId)return;

    function swap(){
      Array.prototype.slice.call(document.querySelectorAll('iframe[src*="youtube.com/embed"],iframe[src*="youtube-nocookie.com/embed"]')).forEach(function(frame){
        var src=String(frame.getAttribute("src")||"");
        var match=src.match(/\/embed\/([^?&/]+)/);
        var currentId=match&&match[1];
        if(barrelIds.indexOf(currentId)<0||currentId===expectedId)return;
        frame.setAttribute("src",src.replace("/embed/"+currentId,"/embed/"+expectedId));
        frame.setAttribute("data-archive-pilates-260919-barrel-video",expectedId);
      });
      document.documentElement.setAttribute("data-archive-pilates-260919-barrel-swap",PATCH_VERSION);
    }

    if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",swap,{once:true});else swap();
    [200,600,1200,2400].forEach(function(delay){window.setTimeout(swap,delay)});
    try{
      var pending=false;
      var observer=new MutationObserver(function(){
        if(pending)return;
        pending=true;
        window.setTimeout(function(){pending=false;swap()},80);
      });
      observer.observe(document.documentElement,{childList:true,subtree:true});
      window.setTimeout(function(){observer.disconnect()},8000);
    }catch(error){}
  }

  document.documentElement.setAttribute("data-ap-classroom",VERSION);
  document.documentElement.setAttribute("data-ap-classroom-v2",VERSION);
  document.documentElement.setAttribute("data-ap-classroom-ux","2026-09-27a");

  var K="ap_classroom_relogin";
  // <archive-paid-video-classroom-catalog:begin>
  var PAID_VIDEO_CATALOG=[
    {"code":"AR1","path":"/archive-method-watch-ar1","title":"리포머 척추 정렬 & 코어 컨트롤 (AR1)"},
    {"code":"ACH7","path":"/archive-method-watch-ach7","title":"체어 흉추가동성 (ACH7)"},
    {"code":"ACA4","path":"/archive-method-watch-aca4","title":"캐딜락 흉추 가동성 (ACA4)"},
    {"code":"AB7","path":"/archive-method-watch-ab7","title":"바렐 요추 안정화 (AB7)"},
    {"code":"AR3","path":"/archive-method-watch-ar3","title":"리포머 요추 안정화 (AR3)"},
    {"code":"AB6","path":"/archive-method-watch-ab6","title":"바렐 직장인 증후군 (AB6)"},
    {"code":"ACH6","path":"/archive-method-watch-ach6","title":"체어 직장인 증후군 (ACH6)"},
    {"code":"AR2-1","path":"/archive-method-watch-ar2-1","title":"리포머 노스프링 시퀀스 (AR2-1)"},
    {"code":"ACH5","path":"/archive-method-watch-ach5","title":"체어 고강도 필라테스 (ACH5)"},
    {"code":"ACA2","path":"/archive-method-watch-aca2","title":"캐딜락 경추 보호 코어 강화 (ACA2)"},
    {"code":"ACA3","path":"/archive-method-watch-aca3","title":"캐딜락 고강도 필라테스 (ACA3)"},
    {"code":"ACA1","path":"/archive-method-watch-aca1","title":"캐딜락 암스프링 단 하나로 보상패턴 바로잡기 (ACA1)"},
    {"code":"AB3","path":"/archive-method-watch-ab3","title":"바렐 척추 유연성 & 어깨 안정화 (AB3)"},
    {"code":"ACH2","path":"/archive-method-watch-ach2","title":"체어 림프 순환 & 척추 컨트롤 (ACH2)"},
    {"code":"AB2","path":"/archive-method-watch-ab2","title":"바렐 척추 신장 & 복부 컨트롤 (AB2)"},
    {"code":"ACH1","path":"/archive-method-watch-ach1","title":"체어 골반 & 체간 안정화 + 척추 유연성 (ACH1)"},
    {"code":"ACH4","path":"/archive-method-watch-ach4","title":"체어 골반 안정화 & 비대칭 교정 (ACH4)"},
    {"code":"ACH3","path":"/archive-method-watch-ach3","title":"체어 정렬 인지 & 체간 안정화 (ACH3)"},
    {"code":"AB5","path":"/archive-method-watch-ab5","title":"바렐 크로스패턴 (AB5)"},
    {"code":"AB1","path":"/archive-method-watch-ab1","title":"바렐 척추 신장 & 흉곽 안정화 (AB1)"},
    {"code":"AR4","path":"/archive-method-watch-ar4","title":"리포머 순환 (AR4)"},
    {"code":"AB4","path":"/archive-method-watch-ab4","title":"바렐 전신 근막 FLOW (AB4)"},
    {"code":"AB8","path":"/archive-method-watch-ab8","title":"바렐 순환 (AB8)"},
    {"code":"ACH8","path":"/archive-method-watch-ach8","title":"체어 호흡 (ACH8)"},
    {"code":"ACA5","path":"/archive-method-watch-aca5","title":"캐딜락 호흡 (ACA5)"},
    {"code":"AB9","path":"/archive-method-watch-ab9","title":"바렐 골반·고관절 (AB9)"},
    {"code":"AR5","path":"/archive-method-watch-ar5","title":"리포머 골반·고관절 (AR5)"},
    {"code":"ACA6","path":"/archive-method-watch-aca6","title":"캐딜락 지지와 움직임 (ACA6)"},
    {"code":"ACH9","path":"/archive-method-watch-ach9","title":"체어 지지와 움직임 (ACH9)"},
    {"code":"AR6","path":"/archive-method-watch-ar6","title":"리포머 외부 피드백 (AR6)"},
    {"code":"AB10","path":"/archive-method-watch-ab10","title":"바렐 외부 피드백 (AB10)"},
    {"code":"AB11","path":"/archive-method-watch-ab11","title":"바렐 외부 피드백2 (AB11)"},
    {"code":"AR7","path":"/archive-method-watch-ar7","title":"리포머 외부 피드백2 (AR7)"},
    {"code":"ACH10","path":"/archive-method-watch-ach10","title":"체어 전신 통합 움직임 (ACH10)"},
    {"code":"ACA7","path":"/archive-method-watch-aca7","title":"캐딜락 전신 통합 움직임 (ACA7)"}
  ];
  // <archive-paid-video-classroom-catalog:end>
  var L=PAID_VIDEO_CATALOG.concat([
    {"code":"B260725-BARREL","path":"/private-lesson-pelvis-hip-b-barrel-260725","title":"7/25 골반·고관절 B팀 · 바렐","group":"PRIVATE LESSON PELVIS HIP B 260725 40D","private":true},
    {"code":"B260725-REFORMER","path":"/private-lesson-pelvis-hip-b-reformer-260725","title":"7/25 골반·고관절 B팀 · 리포머","group":"PRIVATE LESSON PELVIS HIP B 260725 40D","private":true},
    {"code":"JEY260718","path":"/private-lesson-jey-260718","title":"정은영 프라이빗 강사레슨 260718","group":"PRIVATE LESSON JEY 260718 40D","private":true},
    {"code":"A260829","path":"/private-lesson-support-movement-a-260829","title":"8/29 지지와 움직임 A팀 · 수강생 공유","group":"PRIVATE LESSON SUPPORT MOVEMENT A 260829 40D","private":true},
    {"code":"B260829","path":"/private-lesson-support-movement-b-260829","title":"8/29 지지와 움직임 B팀 · 수강생 공유","group":"PRIVATE LESSON SUPPORT MOVEMENT B 260829 40D","private":true},
    {"code":"C260830","path":"/private-lesson-support-movement-c-260830","title":"8/30 지지와 움직임 C팀 · 수강생 공유","group":"PRIVATE LESSON SUPPORT MOVEMENT C 260830 40D","private":true},
    {"code":"D260830","path":"/private-lesson-support-movement-d-260830","title":"8/30 지지와 움직임 D팀 · 수강생 공유","group":"PRIVATE LESSON SUPPORT MOVEMENT D 260830 40D","private":true},
    {"code":"A260919","path":"/private-lesson-external-feedback-a-260919","title":"9/19 외부 피드백 A팀 · 수강생 공유","group":"PRIVATE LESSON EXTERNAL FEEDBACK A 260919 40D","private":true},
    {"code":"B260919","path":"/private-lesson-external-feedback-b-260919","title":"9/19 외부 피드백 B팀 · 수강생 공유","group":"PRIVATE LESSON EXTERNAL FEEDBACK B 260919 40D","private":true},
    {"code":"C260920","path":"/private-lesson-external-feedback-c-260920","title":"9/20 외부 피드백 C팀 · 수강생 공유","group":"PRIVATE LESSON EXTERNAL FEEDBACK C 260920 40D","private":true},
    {"code":"D260920","path":"/private-lesson-external-feedback-d-260920","title":"9/20 외부 피드백 D팀 · 수강생 공유","group":"PRIVATE LESSON EXTERNAL FEEDBACK D 260920 40D","private":true},
    {"code":"E261017","path":"/private-lesson-external-feedback-e-261017","title":"10/17 외부 피드백 E팀 · 수강생 공유","group":"PRIVATE LESSON EXTERNAL FEEDBACK E 261017 40D","private":true},
    {"code":"A261024","path":"/private-lesson-external-feedback2-a-261024","title":"10/24 외부 피드백2 A팀 · 수강생 공유","group":"PRIVATE LESSON EXTERNAL FEEDBACK2 A 261024 40D","private":true},
    {"code":"B261024","path":"/private-lesson-external-feedback2-b-261024","title":"10/24 외부 피드백2 B팀 · 수강생 공유","group":"PRIVATE LESSON EXTERNAL FEEDBACK2 B 261024 40D","private":true},
    {"code":"C261025","path":"/private-lesson-external-feedback2-c-261025","title":"10/25 외부 피드백2 C팀 · 수강생 공유","group":"PRIVATE LESSON EXTERNAL FEEDBACK2 C 261025 40D","private":true},
    {"code":"D261025","path":"/private-lesson-external-feedback2-d-261025","title":"10/25 외부 피드백2 D팀 · 수강생 공유","group":"PRIVATE LESSON EXTERNAL FEEDBACK2 D 261025 40D","private":true},
    {"code":"Team261120","path":"/private-lesson-team-261120","title":"11/20 Team 강사레슨 · 수강생 공유","group":"PRIVATE LESSON TEAM 261120 40D","private":true},
    {"code":"Team261121","path":"/private-lesson-team-261121","title":"11/21 Team 강사레슨 · 수강생 공유","group":"PRIVATE LESSON TEAM 261121 40D","private":true},
    {"code":"Method10A261128","path":"/private-lesson-method10-a-261128","title":"11/28 #10 전신 통합 움직임 A팀 · 수강생 공유","group":"PRIVATE LESSON METHOD10 A 261128 40D","private":true},
    {"code":"Method10B261128","path":"/private-lesson-method10-b-261128","title":"11/28 #10 전신 통합 움직임 B팀 · 수강생 공유","group":"PRIVATE LESSON METHOD10 B 261128 40D","private":true},
    {"code":"Method10C261129","path":"/private-lesson-method10-c-261129","title":"11/29 #10 전신 통합 움직임 C팀 · 수강생 공유","group":"PRIVATE LESSON METHOD10 C 261129 40D","private":true},
    {"code":"Method10D261129","path":"/private-lesson-method10-d-261129","title":"11/29 #10 전신 통합 움직임 D팀 · 수강생 공유","group":"PRIVATE LESSON METHOD10 D 261129 40D","private":true}
  ]);
  var M={
    "d43dd28704f02dbdf0ff891b31450e359240d62d":"all",
    "eaa69fb684aed5e2aa35ec5150c015917178fa2d":"all",
    "358e71672be8b93098ce3c29b181c4f8b11c09fb":"owner"
  };

  function addStyle(){
    if(document.getElementById("ap-classroom-v2-style"))return;
    var s=document.createElement("style");
    s.id="ap-classroom-v2-style";
    s.textContent=[
      "html[data-ap-classroom-v2] body{margin:0!important;background:#fffdfa!important;color:#181614!important}",
      "html[data-ap-classroom-v2] #doz_header_wrap,html[data-ap-classroom-v2] #doz_header,html[data-ap-classroom-v2] #doz_footer_wrap,html[data-ap-classroom-v2] #doz_footer{display:none!important;height:0!important;min-height:0!important;margin:0!important;padding:0!important;overflow:hidden!important}",
      "html[data-ap-classroom-v2] #doz_content{display:block!important;min-height:100svh!important;margin:0!important;padding:0!important;background:#fffdfa!important}",
      ".apc{box-sizing:border-box;min-height:100svh;padding:64px 16px 60px;font-family:inherit;background:#fffdfa}",
      ".apc *{box-sizing:border-box;letter-spacing:0}.apc [hidden]{display:none!important}.apc-in{position:relative;max-width:1080px;margin:0 auto;min-width:0}.apc-ey{margin:0 0 18px;font-size:12px;font-weight:800;color:#a52c32}",
      ".apc-top{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px 16px;margin-bottom:20px}.apc-top .apc-ey{margin:0}.apc-exit{position:static;display:inline-flex;align-items:center;min-height:44px;padding:10px 0;color:#605c59!important;font-size:14px;line-height:1.5;text-decoration:underline!important;text-underline-offset:4px}.apc-exit:focus-visible{outline:3px solid #a52c32;outline-offset:4px}",
      ".apc h1{margin:0 0 14px;font-size:30px;line-height:1.25;color:#181614}.apc-lead{margin:0 0 28px;max-width:65ch;color:#605c59;line-height:1.75}.apc p,.apc strong,.apc a,.apc button{overflow-wrap:anywhere;word-break:keep-all}",
      ".apc-toolbar{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;padding:18px 0;margin-bottom:20px;border-top:1px solid #dedbd7;border-bottom:1px solid #dedbd7}.apc-loading{flex:1 1 220px;min-width:0;margin:0;color:#605c59;line-height:1.6}.apc-grid{display:grid;grid-template-columns:minmax(0,1fr);gap:16px}.apc-count{margin:0 0 16px;font-size:16px;line-height:1.5;font-weight:800}",
      ".apc-card{display:flex;min-width:0;min-height:196px;flex-direction:column;gap:18px;padding:20px;border:1px solid #dedbd7;border-radius:6px;background:#fff;color:#181614!important;text-decoration:none!important;transition:border-color .2s ease}.apc-card:hover{border-color:#a52c32}.apc-card:focus-visible,.apc-btn:focus-visible{outline:3px solid #a52c32;outline-offset:4px}",
      ".apc-code{font-size:12px;font-weight:800;color:#a52c32}.apc-card strong{font-size:18px;line-height:1.5}.apc-watch{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-top:auto;padding-top:16px;border-top:1px solid #eeeae6;color:#181614;font-size:15px;font-weight:800}.apc-watch b{font-size:22px;line-height:1;font-weight:400}",
      ".apc-empty,.apc-error{max-width:720px;padding:8px 0 24px;line-height:1.75;color:#181614}.apc-empty strong,.apc-error strong{display:block;margin:0 0 8px;font-size:18px;line-height:1.5}.apc-empty-help,.apc-error p{margin:0 0 4px;color:#605c59}.apc-account{margin:10px 0 0;font-size:13px;color:#605c59;overflow-wrap:anywhere;word-break:break-word}",
      ".apc-actions{display:flex;gap:10px;flex-wrap:wrap;margin-top:18px}.apc-btn{display:inline-flex;align-items:center;justify-content:center;min-height:44px;max-width:100%;padding:10px 14px;border:1px solid #181614;border-radius:4px;background:#181614;color:#fff!important;text-decoration:none!important;font:inherit;font-size:14px;font-weight:800;line-height:1.5;cursor:pointer}.apc-btn.sub{border-color:#dedbd7;background:#fff;color:#181614!important}.apc-btn:disabled{color:#605c59!important;background:#f3f4f2;border-color:#dedbd7;cursor:wait}.apc-retry{min-width:104px}",
      "@media(min-width:640px){.apc{padding:80px 24px}.apc h1{font-size:36px}.apc-grid{grid-template-columns:repeat(2,minmax(0,1fr))}}@media(min-width:960px){.apc-grid{grid-template-columns:repeat(3,minmax(0,1fr))}}",
      "@media(prefers-reduced-motion:reduce){.apc-card{transition:none!important}}"
    ].join("");
    (document.head||document.documentElement).appendChild(s);
  }

  addStyle();

  function groupTitle(x){return x.group||("ARCHIVE METHOD "+x.code+" 40D")}
  function memberHash(){try{return String(window.MEMBER_HASH||"").trim()}catch(e){return""}}
  function profileText(){
    var out=[];
    ["#member_profile",".member_profile","#mobile_slide_menu_wrap .profile-area","#mobile_slide_menu_wrap .member-info",".profile-info",".dropdown-profile"].forEach(function(sel){
      Array.prototype.slice.call(document.querySelectorAll(sel)).forEach(function(el){out.push(el.textContent||"")});
    });
    return out.join(" ").replace(/\s+/g," ");
  }
  function okDocument(doc){
    if(!doc)return false;
    doc.querySelectorAll("script,style").forEach(function(node){node.remove()});
    return !!doc.querySelector('.ap-watch,.ap-private-watch,.ap-private-watch__video,[data-archive-pilates-watch-code],[data-widget-type="video"],iframe[src*="youtube.com/embed"],iframe[src*="youtube-nocookie.com/embed"]');
  }
  function normalizedPath(value){
    try{return new URL(value,location.href).pathname.replace(/\/$/,"")||"/"}catch(e){return""}
  }
  function responseMatches(response,x){
    return !!(response&&response.ok&&normalizedPath(response.url)===normalizedPath(x.path));
  }
  function probeOrder(){
    var privateItems=[];
    var standardItems=[];
    L.forEach(function(x,i){(x.private?privateItems:standardItems).push(i)});
    return privateItems.concat(standardItems);
  }
  function titleFor(x){
    if(x.private)return x.title;
    return "ARCHIVE METHOD "+x.title.replace(/\s*\([A-Z0-9-]+\)$/,"");
  }
  function makeCard(x){
    var a=document.createElement("a");
    a.className="apc-card";
    a.href=x.path;
    a.innerHTML='<span class="apc-code"></span><strong></strong><span class="apc-watch">수업 시청하기<b aria-hidden="true">\u2192</b></span>';
    a.querySelector(".apc-code").textContent=x.code;
    a.querySelector("strong").textContent=titleFor(x);
    // Watch-page og:image can be the shared site logo; await verified per-lesson assets.
    return a;
  }
  function accountLabel(){
    var uid="";
    try{uid=String(window.MEMBER_UID||"").trim()}catch(e){}
    return uid?"현재 로그인 계정: "+uid:"현재 로그인 계정을 확인하지 못했습니다.";
  }
  function startRelogin(){try{sessionStorage.setItem(K,"1")}catch(e){}}

  function run(){
    if(document.documentElement.getAttribute("data-ap-classroom-v2-ready"))return;
    var host=document.getElementById("doz_content")||document.querySelector("main")||document.body;
    if(!host){setTimeout(run,60);return}
    document.documentElement.setAttribute("data-ap-classroom-v2-ready",VERSION);
    var exit=document.querySelector('.apc-exit,.ap-classroom-exit,a[data-archive-pilates-classroom-exit],button[data-archive-pilates-classroom-exit]');
    host.innerHTML='<section class="apc" aria-labelledby="apc-title"><div class="apc-in"><div class="apc-top"><p class="apc-ey">ARCHIVE PILATES · MY CLASSROOM</p></div><h1 id="apc-title">내 강의실</h1><p class="apc-lead">오늘도 나의 수업을 이어가세요.</p><div class="apc-toolbar"><p class="apc-loading" role="status" aria-live="polite" aria-atomic="true">시청 가능한 수업을 확인하고 있습니다.</p><button type="button" class="apc-btn sub apc-retry" disabled>다시 확인</button></div><div class="apc-error" hidden><strong></strong><p></p></div><h2 class="apc-count" hidden></h2><div class="apc-grid" hidden></div></div></section>';

    var sec=host.querySelector(".apc");
    if(!exit){
      exit=document.createElement("a");
      exit.href="/17";
      exit.textContent="나가기";
    }
    exit.classList.add("apc-exit");
    exit.setAttribute("data-archive-pilates-classroom-exit","");
    exit.setAttribute("aria-label","내 강의실 나가기");
    sec.querySelector(".apc-top").appendChild(exit);
    var grid=sec.querySelector(".apc-grid");
    var loading=sec.querySelector(".apc-loading");
    var retry=sec.querySelector(".apc-retry");
    var error=sec.querySelector(".apc-error");
    var countLabel=sec.querySelector(".apc-count");
    var available=[];
    var cards=[];
    var failures=[];
    var finished=false;
    var busy=false;
    var empty=null;

    function add(x,i,source){
      if(available[i])return false;
      available[i]=x;
      document.documentElement.setAttribute("data-ap-classroom-last-source",source);
      return true;
    }
    function draw(){
      var count=0;
      L.forEach(function(x,i){
        if(!available[i])return;
        if(!cards[i]){
          cards[i]=makeCard(x);
          var next=cards.slice(i+1).filter(Boolean)[0]||null;
          grid.insertBefore(cards[i],next);
        }
        count++;
      });
      var failed=failures.filter(Boolean).length;
      grid.hidden=!count;
      countLabel.hidden=!count;
      countLabel.textContent="시청 가능한 수업 "+count+"개";
      retry.disabled=busy;
      retry.textContent=busy?"확인 중":"다시 확인";
      error.hidden=!finished||!failed;
      error.querySelector("strong").textContent=count?"일부 수업을 확인하지 못했습니다.":"수업 목록을 불러오지 못했습니다.";
      error.querySelector("p").textContent=count?"확인된 수업은 바로 시청할 수 있습니다. 다시 확인하면 나머지 수업을 조회합니다.":"연결이 불안정하거나 일시적인 오류가 발생했습니다. 로그아웃하지 않고 다시 확인해 주세요.";
      loading.textContent=!finished?(count?"추가 시청 권한을 확인하고 있습니다.":"시청 가능한 수업을 확인하고 있습니다."):(failed?"수업 "+failed+"개의 조회에 실패했습니다.":(count?"시청 가능한 수업을 모두 확인했습니다.":"수업 목록 확인을 마쳤습니다."));
      document.documentElement.setAttribute("data-ap-classroom-card-count",String(count));
      document.documentElement.setAttribute("data-ap-classroom-fetch-failures",String(failed));
      document.documentElement.setAttribute("data-ap-classroom-state",!finished?"loading":failed?(count?"partial":"error"):(count?"ready":"empty"));
    }
    function markManual(){
      var mode=M[memberHash()];
      if(!mode)return;
      L.forEach(function(x,i){
        if(mode==="owner"||(mode==="all"&&!x.private)||(Array.isArray(mode)&&mode.indexOf(x.code)>-1))add(x,i,"manual");
      });
    }
    function markProfile(){
      var text=profileText();
      if(!text)return;
      L.forEach(function(x,i){if(text.indexOf(groupTitle(x))>-1)add(x,i,"profile")});
    }
    function showEmpty(){
      if(empty){empty.hidden=false;return}
      var e=document.createElement("div");
      e.className="apc-empty";
      e.innerHTML='<strong>현재 이 계정으로 볼 수 있는 온라인 클래스가 없습니다.</strong><p class="apc-empty-help">최근 구매했거나 권한을 받은 수업이 있다면 먼저 다시 확인해 주세요. 아래 계정이 권한을 받은 계정과 다를 때만 다시 로그인해 주세요.</p><p class="apc-account"></p><div class="apc-actions"><a class="apc-btn" href="/17">온라인 클래스 보기</a><a class="apc-btn sub" href="/logout.cm">다시 로그인</a><a class="apc-btn sub" href="http://pf.kakao.com/_AHdvn/chat">권한 문의</a></div>';
      e.querySelector(".apc-account").textContent=accountLabel();
      e.querySelector('.apc-btn[href="/logout.cm"]').addEventListener("click",startRelogin);
      sec.querySelector(".apc-in").appendChild(e);
      empty=e;
    }
    async function probe(x,i){
      if(available[i])return;
      var controller=new AbortController();
      var timer=setTimeout(function(){controller.abort()},7000);
      try{
        var response=await fetch(x.path+(x.path.indexOf("?")>-1?"&":"?")+"ap_classroom_fetch_probe=1",{
          credentials:"same-origin",
          redirect:"follow",
          cache:"no-store",
          signal:controller.signal
        });
        // Permission denials are not transport failures; keep the existing access checks below.
        if(!response.ok&&response.status!==401&&response.status!==403)failures[i]=true;
        var html=await response.text();
        var doc=new DOMParser().parseFromString(html,"text/html");
        if(responseMatches(response,x)&&okDocument(doc)&&add(x,i,"fetch")){
          draw();
        }
      }catch(e){failures[i]=true}finally{clearTimeout(timer)}
    }

    function runProbes(){
      var order=probeOrder();
      var cursor=0;
      var workers=[];
      function worker(){
        if(cursor>=order.length)return Promise.resolve();
        var i=order[cursor++];
        return probe(L[i],i).then(worker);
      }
      for(var i=0;i<Math.min(MAX_PROBES,order.length);i++)workers.push(worker());
      return Promise.all(workers);
    }

    function refresh(){
      if(busy)return;
      busy=true;
      finished=false;
      failures=[];
      if(empty)empty.hidden=true;
      markManual();
      markProfile();
      draw();
      return runProbes().then(function(){
        busy=false;
        finished=true;
        markManual();
        markProfile();
        draw();
        if(!available.some(Boolean)&&!failures.some(Boolean))showEmpty();
        document.documentElement.setAttribute("data-ap-classroom-v2-complete",VERSION);
      });
    }
    retry.addEventListener("click",refresh);
    refresh();
  }

  if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",run,{once:true});else run();
})();
