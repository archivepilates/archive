# Instructor Lesson Historical Display Proof

## Production boundary

The manager dashboard keeps the four raw review statuses unchanged. Confirmed attendance, provider delivery and address review are separate checks. The existing Mac mini order checker uses the official Imweb order read and compares the provider fingerprint to the recorded hold. Its cloud health output is counts and messages, not a per-registration proof. The Imweb cloud OAuth lane has no verified site token for order reads. The CORE booking copy did not contain the four exact attendance/ticket links. Do not derive a completion badge from any of these partial cloud observations, the display text, or a one-time production read.

## Display Connection

Reuse the existing Mac mini order reader and its schedule. The initial enrollment independently verifies the exact dated StudioMate attendance pair and SOLAPI final delivery. Bind the completion verification to the existing studio, registration revision, blocked family and current Imweb order fingerprint. The runtime refreshes only the intersection of those enrolled bindings and the positively verified original orders from the existing, bounded scan. Publish at most four families to the private, server-only `instructorLessonReviewDisplayProofs/{studioId}` document. Include only version, status, freshness timestamps and opaque bindings; never raw order payloads or names, addresses or contact details. A failed/changed source cannot refresh a badge; malformed, stale or missing evidence fails closed. An order change between successful scheduled reads is visible when the next source read detects it. The regular scheduled check does not call StudioMate or SOLAPI for this display.

The manager-only callable returns a display flag and a bounded aggregate only when the proof and current rows still agree. It does not expose order IDs, fingerprints, proof objects or additional member attributes. The UI expires the badge locally; address reviews, cancellation, reprocessing restrictions and all state/action fields remain unchanged.

## Release Gate

Verify the enrollment in read-only mode first, then enroll the three exact completion digests from a clean main checkout. The existing worker can publish on its next natural unthrottled Imweb scan, with no restart, reprocessing or schedule change. Positive case: three verified completed historical holds and one legitimate address review. Negative cases: missing, failed, expired or foreign permission; changed order/payment; new review; no mutating calls. Recheck actual four raw registration states, fresh display proof timestamps, and the manager view after release.
