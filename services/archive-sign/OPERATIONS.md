# 강사레슨 예약확정 및 전자서명

## 전환 범위

센터 5330의 서버 정책 archiveSignPolicy/combined가 활성화되고 activatedAt 이후에 결제 및 생성된 신규 강사레슨 등록에 적용한다. 시각은 서버 커밋 타임스탬프다. enable 이전의 이폼싸인 발급과 진행 문서는 기존 경로로 마무리한다. 가입서가 필요한 신규 회원의 단일 결제·본인·좌석·수강권·최초 발송 증거가 일치할 때만 발송한다. 수동 및 다인 등 원본 대조가 필요한 신규 회원은 검토로 남긴다. 재수강은 기존 동의 문서와 원 등록의 회원·서명 증거가 맞으면 완료 메시지만 제공한다. 증거가 부족하면 예약 안내만 유지한다.

신규 서명 요청은 한국 시각 09시 이상 23시 미만에 기존 예약확정 큐를 이용한다. 승인된 통합본 1건만 사용한다. 대체문자·별도 가입 안내·OTP·자동 재발급은 사용하지 않는다. 가입서는 원본 3쪽 31-inline-1, 안내한 보유기간은 마지막 강사 회원 수업일 또는 이용권 종료일 중 늦은 날부터 3년이며 법정 예외가 있다. 보존 기산점·예외·파기 작업은 별도 관리한다. 이 릴리스는 과거 자료 삭제나 보존기한 일괄 변경을 수행하지 않는다. 개인 링크는 실명 인증이나 공인 시각 인증을 보장하지 않는다.

## 검증

- 전용 개발 워크트리에서 저장소의 Functions 패키지를 tsc로 컴파일하고 services/archive-sign에서 npm ci와 npm test를 실행한다.
- 원본은 git에 넣지 않는다. 승인된 비공개 artifacts/archive-sign/blank/8-{0,1,2}.png가 필요하다. 목록과 원본 해시를 검사한다. CHROME_BIN 설정 후 npm run browser -- --blanks로 실제 화면과 PDF를 검사한다.
- 격리된 demo-archive-sign Firestore 에뮬레이터를 127.0.0.1의 48080 포트에서 시작하고 주간에 npm run test:combined를 실행한다. 자동 예약 후보 선점과 발송 함수, 합성 일정·SOLAPI 응답, 서명·동의·PDF, 모의 메모 작업과 완료를 확인한다. 운영 주문이나 운영 수신자를 테스트에 사용하지 않는다.

## 활성화와 중지

1. 동일한 main에서 archive-sign의 package-production.sh 출력 디렉터리만 Cloud Run에 배포한다. 기존 비밀, 서비스 계정, 접근 정책을 유지한다. CORE는 scripts/release-archive-sign-completed.mjs로 기존 Hosting 버전을 대조한 뒤 sign.js만 교체한다.
2. functions-alimtalk의 예약 큐 소비자 4개만 갱신하고 Mac 실행본을 같은 main까지 fast-forward한다. 운영자 테스트나 대기열 강제 실행은 하지 않는다.
3. 실제 템플릿과 채널, 3버튼, 원본 묶음 SHA-256 대조 후 운영자 승인 범위에서만 정책을 create한다. mode는 instructor-v1, enabled는 true, activatedAt은 serverTimestamp, formHash는 instructorSignForm.json을 파싱한 뒤 JSON.stringify한 값의 SHA-256이다. channelId, templateId, 배포 commit과 revision을 함께 기록한다. 이전 문서를 수정하지 않는다.
4. 점검 순서는 등록 archiveSignFlow, archiveSignRoutes, instructorLessonConfirmationTransports, alimtalkSends, archiveSignDocs, archiveSignFinal, instructorMemberConsents, archiveSignFollowups, studiomateMemoWriteJobs, 등록 완료다. sent는 접수이며 서명 완료는 done으로 별도 기록한다. SOLAPI 접수 불명·실패·선점 잔존 시 재전송하지 말고 원장과 제공자 이력을 수동 대조한다. 링크는 24시간 유효하며 만료·철회·세션 유실 시 자동 재발급을 하지 않는다.
5. 긴급 중지는 정책 enabled만 false로 갱신한다. 이후 생성되는 신규 건부터 기존 경로를 사용한다. 이미 선점한 건은 별도 검토로 격리한다. 이미 발송된 전용 링크와 완료본 열람 및 후속 처리를 위해 신규 서명 서비스와 작업자를 유지한다. 미완료 건을 확인하기 전 과거 코드로 일괄 롤백하거나 이폼싸인 큐에 재등록하지 않는다.

## ARCHIVE METHOD 변경·취소 조항 개정 (2026-12-30)

- 아임웹 상품 1의 저장 시작은 11:53:55.307 KST, 서버 editTime은 11:53:56 KST다. 이 두 초에 걸친 신청 또는 결제는 구버전 유지 또는 수동 검토한다. 신청(wtime)과 단일 정상 결제(paymentCompleteTime)가 모두 11:53:57 이후(해당 초 포함)인 신규 가입서만 31-inline-2를 사용한다. 다른 주문, 결제 근거 불일치, 시각 누락 등은 신규 양식 발급 근거가 될 수 없다. 환불 판단과 금액 처리에는 관여하지 않는다.
- 비공개 빈 원본을 유지한다. build-instructor-terms.mjs로 2쪽의 변경·취소 구역만 교체한 8-1-31-inline-2.png를 검증한다. 1·3쪽, 기존 2쪽 및 서명별 source와 완료 PDF는 수정하지 않는다. 검증된 파일을 포함한 package-production.sh 결과만 배포한다.
- Cloud Run 양 버전 지원, Mac 주문 검증 작업자, 4개 발송 함수 배포를 확인한 다음 archiveSignPolicy/combined의 기존 formHash와 activatedAt을 보존하고 termsRevision만 조건부 추가한다. previousFormHash는 기존 해시, formHash는 승인된 새 해시, version은 31-inline-2이다. holdFrom은 2026-12-30T02:53:55Z, publishedAt은 2026-12-30T02:53:56Z인 Firestore Timestamp다. state는 staged에서 approved로만 전환하고 승인한 배포를 기록한다. 설정 전후 원본 주문 및 전환 공백 등록을 재대조한다. 기존 발급 건을 다시 처리하지 않는다.
- 문제 발생 시 해당 termsRevision.state만 staged로 되돌려 신규 발급을 보류한다. 게시 이후 설정을 삭제하거나 원본 formHash를 바꾸지 않는다. 기존 링크와 PDF 조회를 위해 양 버전 지원을 유지한다. 고객에게 이미 발급된 가입서는 일괄 취소, 재발급 또는 소급 적용하지 않는다.
- 운영자 체험은 OWNER- 접두사로 분리한다. 무작위 160비트 키의 해시와 24시간 이내 만료 시각만 서버에 지정한다. practice 호출은 빈 양식과 합성 표시 정보만 반환하고 입력과 연습 서명은 브라우저 밖으로 전송하지 않는다. 키가 만료되면 열리지 않는다. 테스트 발송은 운영자 전용 사전 검증 후 별도 선점 1회로 제한한다. 과거 성공한 12/27 테스트 한 건만 이력에서 구분한다. 접수 불명 시에도 재발송하지 않는다.
- SOLAPI 버튼 URL은 변수 치환 후 100자까지다. 예약·방문·가입서 버튼을 모두 검사한다. 신규 통합 가입서 URL은 고정 52자와 등록 경로 24자, 구분점, 128비트 난수의 base64url 표현 22자로 총 99자다. 서버는 등록 경로로 문서 ID를 찾은 뒤 문서·원본·링크에 묶인 해시와 기존 단일 사용, 수신 기록, 만료, 주문 검증을 동일하게 수행한다. 기존 긴 링크도 계속 지원한다. 운영자 연습 URL은 98자다. 12월 30일 12:07의 기존 테스트는 SOLAPI 접수 실패(1048)로 종결했으며 재시도하지 않는다.
