# Instructor Lesson Historical Display Proof

## Production boundary

The manager dashboard keeps the four raw review statuses unchanged. Confirmed attendance, provider delivery and address review are separate checks. The existing Mac mini order checker uses the official Imweb order read and compares the provider fingerprint to the recorded hold. Its cloud health output is counts and messages, not a per-registration proof. The Imweb cloud OAuth lane has no verified site token for order reads. The CORE booking copy did not contain the four exact attendance/ticket links. Do not derive a completion badge from any of these partial cloud observations, the display text, or a one-time production read.

## Proposed connection

Reuse the existing Mac mini order reader without changing its schedule or the worker that processes registrations. Independently verify the exact dated attendance pair and final confirmation delivery before publishing an opaque display binding. Bind it to the existing studio, registration revision, blocked family and latest live-order fingerprint. Publish at most four families with source `imweb_order_native_attendance_solapi_delivery_v1` to the private, server-only `instructorLessonReviewDisplayProofs/{studioId}` document. Include only version, status, freshness timestamps and opaque bindings; never raw order payloads or names, addresses or contact details. Keep a single bounded latest generation. A failed/changed source marks the generation unavailable; stale or missing publication expires within 12 minutes. An order change between successful scheduled reads is visible when the next source read detects it.

The manager-only callable returns a display flag and a bounded aggregate only when the proof and current rows still agree. It does not expose order IDs, fingerprints, proof objects or additional member attributes. The UI expires the badge locally; address reviews, cancellation, reprocessing restrictions and all state/action fields remain unchanged.

## Release Gate

No proof producer is connected or activated in this draft. Do not merge/deploy this draft as a completed production fix before the separately approved read-only publication route can be verified end to end. Positive case: three verified completed historical holds and one legitimate address review. Negative cases: missing, failed, expired or foreign permission; changed order/payment; new review; no mutating calls. Recheck actual four raw registration states after release.
