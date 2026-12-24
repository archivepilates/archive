# Ticket notice native issuance verification (proposed, not activated)

## Defect
A member with a merged Excel profile and native profile can generate multiple renewal cases for the same actual issued pass. A case ID and an Excel expiry are not evidence of a distinct pass. Both copies can carry a stale expiry, even after a profile mirror sync.

## Changes
- Read the official native StudioMate full-phone search, exact member and complete issued-pass list twice, via the existing read-only browser lock. Require an exact unique active/usable issuance with matching product/name, actual expiry, days and count (where count is present); refuse ambiguous, missing, changed, held, refunded or instructor passes. No raw rows, credentials or member names enter Git.
- Observe a 15-minute snapshot-bound native proof for approval; hold missing or mismatched rows without consuming them. Select by native member/issuance ID, independent of Excel aliases or case IDs. Transactionally reverify proof and existing snapshots before creating a new approval. Preserve approval threshold before screening.
- After approval, require two-minute proof before claim and immediately before the provider POST. The new issuance/day transactional transport claim is additional to existing expiry and receipt protection; no replay of uncertain provider outcomes. Other message types retain their existing rules.
- Reuse hourly successful StudioMate Excel runner and existing ten-minute queue tick. Late native-verified ticket cohorts require approval even below threshold; no new scheduler. Local queued worker uses existing dispatch function, time window, approval, ledgers and provider. Activation explicitly requires an owner-only local flag with a cutover timestamp. No prior candidates are selected by the new worker after activation; previous pending approvals require separate review.

## Verification and rollout
Read-only native inspection of four current candidates: two incorrect expiry proposals both mismatch; two valid count notices verify. No actual sends, approval records or production writes during development. Synthetic cases cover wrong expiry, missing IDs, aliases, distinct issuances, source change, concurrent transport, quiet hours, and legacy approval boundaries.

Deployment must be coordinated: reviewed PR, CI guards, native source reader shadow check, codebases only as affected, then install verified runtime fast-forward and activation file (ticket-notice-native.json, policy ticket_notice_native_v1, activatedAt ISO KST-equivalent UTC). Do not deploy the cloud hold gate without confirming runtime readiness. Validate first natural run, candidate hold reasons, new approval cohort, exact receipt, and regression of other notices. Do not replay older candidates or reset approval/sends. The hourly source reader may delay notices until the next successful source observation; evidence missing means hold, not silently send. If backlog, further schedule changes need review.
