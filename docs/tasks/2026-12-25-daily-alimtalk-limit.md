# ARCHIVE PILATES daily Alimtalk admission

The 11:30 roster and late verified native observations share a KST studio/day.
Count distinct screened snapshots, not attempted sends, raw roster size or
provider deliveries. Admit a whole new cohort automatically only below ten.
At ten or above, request review for additions only. Never promote pending
targets or infer approval from yesterday. Reservation open has its own scope.

The gate transaction reads the immutable approval root/deltas and its private
`dailyAdmission/v1` subdocument. The latter stores up to nine candidate IDs,
snapshot digests and optional native issuance digests, not recipient details.
It is a concurrency guard, not a source of recipients. Claims re-read it for
the exact automatic target. A later unrelated approval must not invalidate an
admission. Never release capacity on an ambiguous result or replay a receipt.

Deploy from clean main with no unjournaled auto bindings for the cutover day.
Update all four shared queue callers and the internal native reader checkout;
do not restart workers or run a broad catch-up. Verify the first scheduled
decision against candidate and approval history separately from provider IDs.
For rollback, hold any affected queue for review, preserve snapshots and
claims, and restore the previous guarded revisions without resetting attempts.
