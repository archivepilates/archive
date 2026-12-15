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

내 강의실 카드와 실제 구매자 주소에서 각각 다시 확인한다. 운영자·스텝, 편집 화면, 생성 파일은
일반 구매자 검증을 대체하지 않는다. 승인된 테스트 계정만 사용하며 임시 권한은 원복한다.
기존 complete-imweb-video-access 증거에 위의 본편 필드와 실제 관찰값을 함께 기록한다.

- 최상위: siteCode, unitCode, verifiedAt(15분 이내 ISO 시각), nativePagesPublished,
  catalogConnectionVerified, videos 배열. 각 영상은 playbackVerified, pageAccessVerified 필요.
- 각 영상의 paidPage: hidden(메뉴 숨김), classroomTitle(카드의 수업명), classroomPath,
  desktop 및 mobile. 각각은 role(buyer), path, pageTitle, headings 배열, watchCodes 배열,
  players 배열, startSeconds, endSeconds, signedOut, nonBuyer를 포함한다.
- 각 화면의 전체 위젯을 확인한다. 수업 제목·코드·재생기 각각 하나만 허용한다. 재생기 항목은
  youtubeId, title(iframe 설명), videoTitle(실제 YouTube 제목)이다. 재생 시간이 증가해야 한다.
  signedOut과 nonBuyer는 각각 blocked=true, mediaCount=0, exposesVideoId=false를 독립 확인한다.
- `node scripts/complete-imweb-video-access.mjs --ready-file=<비공개 검증 JSON>`은 실제 스텝 동기화를
  수행하는 완료 명령이다. 단순 점검에서는 실행하지 않는다. 승인된 신규 등록 작업에서만 사용하며,
  출처·권한·실제 화면·동기화 검증 실패 시 판매를 열지 않는다. 이 명령은 판매 자체를 열지 않는다.

검증: `node --test scripts/tests/imweb-staff-paid-watch.test.mjs scripts/tests/imweb-video-access-completion.test.mjs`.
구매자 페이지와 별도인 수강생 공유 페이지에는 판매상품 형식을 적용하지 않는다.
