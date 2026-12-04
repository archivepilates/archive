# CORE cleaning duty access boundary

- The cleaning duty roster is private studio configuration. Keep names, assignments, and roster payloads out of public source, fixtures, Hosting files, and operator logs.
- The existing same-studio cleaning callable sends only the current day's seven-entry roster to the same authenticated instructors and managers who can read today's checklist. Past-day reads, recording and area edits do not read or return the roster. A missing, invalid or unreadable configuration hides only the roster.
- Use the server-only `coreCleaningStudios/{studioId}/configuration/dutyRoster` document (format version 1). Clients do not read it directly. Changes require an operator-approved, source-verified update to that document; adding the roster grants no new browser or Firestore permissions.
- The UI determines today's weekday in `Asia/Seoul` and updates the visible marker independently of completion, history, and actor color. No recurring server job or operational data migration is needed.
- Deploy only `coreCleaningChecklist` in `functions-app` and the two checklist files on dedicated CORE Hosting. Validate anonymous denial, authorized display, timezone and role regressions, and preservation of other live file hashes before completion.
