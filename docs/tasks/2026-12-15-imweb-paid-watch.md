# ARCHIVE PILATES: 판매 영상 구매자 페이지 등록

2026-12-15. 메뉴, 본문 제목, 재생기 설명과 내 강의실을 따로 복사할 때 생기는 오류를 방지한다.
AR5와 AB9에서는 서로 다른 수업의 전체 시청 블록이 한 위젯 안에 연이어 있었다.
예전 페이지의 생성 과정을 확정할 수 없으므로 복제와 덧붙이기는 모두 금지한다.

## 새 페이지 준비

1. 새 판매 상품은 구매 차단을 먼저 확인한다. 기존 구매·주문·사용기한·그룹은 보존한다.
2. 공식 상품, 업로드 원장, 실제 소유 채널의 본편과 대조하고
   `official-home/assets/imweb-my-classroom-20260723a.js`의 PAID_VIDEO_CATALOG에 코드·경로·제목만 등록한다.
   판매 코드별로 한 행, 경로는 `/archive-method-watch-<소문자 코드>`, 제목은 `기구 수업명 (코드)`다.
   유튜브 제목은 `ARCHIVE METHOD 기구 수업명 (코드)` 또는 `기구 수업명 풀영상 (코드)` 형식으로 맞춘다.
   코드 뒤의 강사·촬영 정보는 유지할 수 있다. 코드나 주제가 불명확하면 진행하지 않는다.
3. 아임웹에 빈 숨김 메뉴를 만들고 해당 구매자 40일 그룹 또는 ARCHIVE STAFF만 접근하도록 설정한다.
   빈 페이지를 먼저 게시하고 실제 접근 설정을 재조회한다. 다른 미게시 작업과 함께 게시하지 않는다.
4. 맥미니의 `~/archive-automation/operations/` 아래 전용 0700 폴더에 본편별 0600 JSON 한 건을 둔다.
   원장과 실제 YouTube 조회에서 가져올 키:
   `code, watchPath, productNo, groupCode, youtubeId, youtubeTitle, channelId, processing, privacyStatus, embeddable`.
   productNo는 정수, processing은 succeeded, privacyStatus는 unlisted, embeddable은 true다.
   입력 및 출력 전문, 본편 ID, 회원 정보는 Git·공통 스크립트·공개 보고서에 넣지 않는다.
5. `node scripts/build-imweb-paid-watch.mjs <비공개 JSON 절대경로>`.
   아임웹 프로필·사이트·상품·구독 기간·그룹·메뉴를 읽어 대조한 후 새 파일만 만든다.
   이 명령은 유튜브를 변경하거나 아임웹에 게시하지 않는다. 재생성 시 새 검증 폴더를 사용한다.
6. 출력 pageTitle을 메뉴 탭 제목으로 설정한다. 해당 구매자 전용 페이지의 빈 코드 위젯 하나에만
   HTML을 넣고 게시한다. 공통 푸터, 상품 상세, 공개 미리보기에는 절대 넣지 않는다.
   기존 페이지를 수정하는 경우 원본을 보존하고 해당 블록을 교체한다. 추가 삽입하지 않는다.

## 게시 후 완료 검사

2026-12-20부터 맥미니의 등록 완료 명령이 상품별로 자동 검사한다. 판매는 숨김(nosale)으로 유지한다.
맥미니의 기존 ImwebTestMember/login.mjs와 키체인에 등록된 일반회원 ‘Codex 테스트’만 사용한다.
이 계정의 비밀번호나 세션을 파일·환경변수에 저장하지 않는다. 오류 시 반복 로그인하지 않는다.

- 최상위: siteCode, unitCode, verifiedAt(15분 이내 ISO 시각), nativePagesPublished,
  catalogConnectionVerified, videos 배열. 새 판매 영상은 각 본편 필드와 playbackVerified=true,
  paidPage: {"hidden":true}만 넣는다. 메뉴 숨김은 게시 후 직접 확인한다. pageAccessVerified와
  구매자 화면 결과는 미리 선언하지 않는다. 과거 전체 증거를 넣어도 자동 검사는 생략되지 않는다.
- PC(1440)와 모바일 Chrome 에뮬레이션(390)에서 로그아웃 차단, 미구매 카드 미노출·직접 주소 차단을
  확인한다. 회원그룹 공용 잠금 안에서 본인과 기존 그룹을 대조하고 원복까지 한도를 확인한다.
  상품 한 개의 40일 그룹만 임시 추가한다. 구매·결제·메시지 발송이나 기존 이용기간 변경은 없다.
  두 화면에서 내 강의실 실제 카드로 이동해 제목·코드·재생기·본편과 재생 시간 증가를 대조한다.
- 실패해도 finally에서 추가한 그룹만 빼고 회원 조회로 원복을 확인한다. 성공 판정은 원복 뒤 두 화면에서
  카드와 직접 주소가 다시 차단되어야 한다. 다른 그룹이 바뀌면 덮어쓰지 말고 보류한다.
  종료·통신 장애로 ~/archive-automation/operations/paid-test-member/pending.json이 남으면
  새 등록을 중단하고 원장의 대상·그룹·단계와 실제 회원 상태부터 대조한다. 불명 쓰기 재전송 금지.
  공식 CLI 전송 전 로컬 한도 차단만 동일 범위의 별도 관리자 화면으로 이어가며 자동 통과시키지 않는다.
  완료 원장 staff-access-complete.json의 ordinaryMemberChecks에서 상품별 원복·재차단을 확인한다.
- `node scripts/complete-imweb-video-access.mjs --ready-file=<비공개 검증 JSON>`은 실제 스텝 동기화를
  수행하는 완료 명령이다. 단순 점검에서는 실행하지 않는다. 승인된 신규 등록 작업에서만 사용하며,
  출처·권한·실제 화면·동기화 검증 실패 시 판매를 열지 않는다. 이 명령은 판매 자체를 열지 않는다.

검증: `node --test scripts/tests/imweb-staff-paid-watch.test.mjs scripts/tests/imweb-video-access-completion.test.mjs`.
구매자 페이지와 별도인 수강생 공유 페이지에는 판매상품 형식을 적용하지 않는다.
