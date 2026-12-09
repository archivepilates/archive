# Long Absence Native Holding Guard

## Scope and evidence

- Only the long-absence Alimtalk type. Existing attendance, recipient exclusions, approved template, claim, deduplication and KST dispatch window remain in force. No already sent, skipped, failed or uncertain candidate is replayed by the new runner. No production settings, schedule, candidate, pass or send is changed in this task.
- CORE membership summaries are discovery hints only. An absent holding summary, a false Excel alias and a recorded holding notice are not definitive proof of the current period. The authorized Mac mini session is the source reader; match the exact native member, full phone and exact issued passes, and confirm complete saved dates. Include both endpoints in Asia/Seoul. An unverified lookup is not a clean result, and a future start is not a current hold.
- If the native member and full phone match but the CORE display name differs, an exact positive holding read can withhold dispatch, but the mismatch never yields permission to send.
- The Cloud queue and direct dispatcher fail closed for this type without the native reader. The Mac mini reuses the canonical candidate and shared guarded SOLAPI pipeline; no browser credential bridge, new public route, data collection, transport, scheduling interval or membership policy is added.

## Activation, Impact and Evidence

- Candidate source is `alimtalkCandidates`; transport evidence remains in `alimtalkSends`. The only new durable transport fields on the candidate are the verified observation timestamp and the pretransport intent marker. No complete provider or StudioMate response, pass list or contact data is added to storage. A marked or previously attempted candidate is never reclaimed by the new runner.
- Existing hourly StudioMate Excel sync: optional fail-closed sidecar after a complete scheduled source import, for canonical, already queued same-day candidates only. The private local `automation/state/long-absence-native-holding.json` controls the cutover after verified Functions deployment, without a LaunchAgent reload. Candidates created before the cutover are excluded without updates. The same existing StudioMate lock serializes the browser session. Maximum four candidates per run, four-minute read budget and 65 seconds per candidate, and the final dispatch proof expires after 30 seconds. Another candidate may wait for the next successful hourly run; the old 11:30 immediate dispatch timing no longer applies to this type.
- An active hold is skipped. An unavailable or ambiguous source is recorded as review, with no provider attempt; the sidecar itself does not requeue it. A fresh normal approval and native recheck are required before sending a candidate returned to the queue. Expired candidate dates and inconclusive transport never start a new send.
- Rollout order if separately approved: validate affected Functions and exact channel, establish the Cloud guard before enabling the Mac route, verify no writer overlap, then enable the existing task's sidecar. Verify next natural run via candidate status and provider receipt separately. If the Mac side is unavailable, leave long-absence transport held; do not fall back to the old Excel-only send.

## Read-only Reconciliation

- Dec 7-9 KST: 19 CORE candidates, 13 excluded, six matched SOLAPI ATA COMPLETE/4000. Two exact StudioMate holding histories put the delivery inside its registered period; the other four delivery-time statuses were not established. Provider sends without a CORE candidate were outside this comparison.
- Dec 4 reference: verified delivery preceded the matched hold registration/start. Dec 5 reference: delivery verified, exact issued-pass holding at delivery unverified. A present-day hold is not proof that a past delivery occurred during a hold.
- In the new Mac inspect-only mode both confirmed incident candidates returned `holding` just after 19:16 KST on Dec 9, with zero transport calls. The branch has not been deployed or enabled.
- TypeScript and catalog validation passed. Of 498 regression cases, 496 passed; the unchanged template-policy snapshot and legacy holding-sidecar list assertions fail identically on origin/main. Those unrelated expectations were not changed.

## CORE Operating Rule Draft

장기 미출석 알림톡은 기존 출석·예약·수신자·승인 검증 후, 발송 직전에 맥미니에서 StudioMate 원본 회원·발급권과 실제 정지기간을 확인합니다. 시작일과 종료일을 포함하며, 원본을 확인할 수 없으면 발송하지 않습니다. 기존 정기 수집기에 한 번에 최대 네 건을 연결하며 별도 실행 주기나 재발송은 만들지 않습니다. 운영 반영은 별도 승인 대기입니다.
