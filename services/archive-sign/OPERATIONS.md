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
