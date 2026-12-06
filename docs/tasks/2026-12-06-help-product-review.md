# Help member pass catalog: product review

This change is for the existing hourly Help **My Passes** refresh only. It does not
change public pricing, selling status, StudioMate records, OTP/Alimtalk, contracts,
read privileges, freshness limits, or the runner schedule. It is not deployed.

## Source and limits

The approved collector observes the StudioMate member list's issued
`userTickets` and stable store, member, issuance and nested product IDs. It
rechecks the entire member inventory and never requests a separate product API.
An exact native admin product detail can be reviewed manually. No verified
scheduled source covers a new product before the first visible issuance, or
certifies that a product should be shared in Help. Group/private and ticket-type
codes only select evidence for review; they never approve a product. Titles, even
an exact title reused from an approved product, also never approve a new ID.

## Behavior and follow-up

- The existing private `secrets/supabase/help-member-roster-catalog.json` remains
  the only approval/exclusion source. The collector does not change it. Exact
  approved groups and private categories continue unchanged. Trial, instructor,
  OT, free/staff/test or other products must not be inferred to be approved.
- On a complete, fresh inventory, a new potentially relevant ID, known SKU
  drift, conflicting observations of one ID, or an unsupported class/type goes
  to operator review. Every holder of that ID is withheld from this generation;
  they receive no partial card list or implied zero. Existing and new
  verification require current projection and remain filtered by member and
  contact. Unaffected approved members continue on the same generation.
- The scheduled runner records one private entry per flagged ID in
  `automation/state/help-roster-product-review/products.json` (directory 0700,
  file 0600). No product titles, prices, member IDs, names, phones, credentials
  or member linkage are stored there. Matching `lastSeenAt` and the registry
  `observedAt` identifies the IDs in the latest observation; entries absent from
  the latest observation remain historical evidence, not implicit approval or
  proof of resolution. The plan validates and reports evidence without writing.
- Staff starts from an exact ID in the private review list and checks the
  authenticated StudioMate product record, the actual category and issue type,
  sale/publication scope where relevant, and policy exceptions before expressly
  adding or revising the one exact ID/title/class/type as included or excluded
  in the approved catalog. If evidence is incomplete, leave it held. After an
  approved catalog change, verify the next scheduled publication by receipt and
  independent restricted readback. Never reset or resend member OTPs.
- Source gaps, stale input, a contact-coverage mismatch, zero safe projections,
  and unverifiable review storage prevent publication; a corrupt registry is
  not cleared automatically. The bounded registry holds at most 512 product IDs;
  if near the limit, archive only operator-reconciled history privately. Do not
  delete active evidence to restore publishing.
- Health treats a verified publication with isolated product holds separately
  from a failed refresh. It shows only aggregate counts. A later verified
  no-hold receipt clears the active alert; an old, failed or skipped run cannot.

Before approving operational deployment, compare a fresh read-only plan against
production aggregate counts and review unexpected types before publishing any
changed cohort. Then verify a natural scheduled refresh without any real member
message. Register the resulting operations note in CORE only when live.
