# UI notes on contracts/api-v1.ts (frozen — not changed)

Gaps / ambiguities found while implementing the UI. The UI's assumption is given for each.

1. **SSE payload types are only in a comment.** `meta`/`status`/`token`/`done` have no exported
   interfaces. The UI defines `MetaEvent`, `StatusEvent`, `TokenEvent`, `DoneEvent` in
   `src/api/client.ts` exactly as the comment describes. `error` = `ApiError["error"]`.
2. **`GET /api/reviews/upcoming` item type is unnamed.** The UI uses
   `UpcomingReview {id, skill_id, skill_name, due_at, interval_days}`.
3. **`GET /api/data/backups` item type is unnamed.** The UI uses `BackupInfo {name, bytes, created_at}`.
4. **`DELETE /api/memory/{id}` response is not specified.** The UI ignores the body and accepts 200 or 204.
5. **`DELETE /api/data` has a JSON body.** That is unusual but the UI sends it as specified
   (`{confirm: "DELETE"}`, Content-Type application/json).
6. **Document quiz answers go through `POST /api/learning/attempts`**, which returns `AttemptResult`, and that
   requires a `skill: SkillSummary`. It is unclear which skill a document quiz belongs to. The UI only reads
   `correct` and `diagnosis.detail` for quiz answers.
7. **Cancel before `meta`:** `POST /api/chat/cancel/{request_id}` needs the request_id from `meta`. If the user
   cancels earlier, the UI only aborts the fetch. The backend should treat a client disconnect as a cancel.
8. **`ChatRequest.exercise_id` (marks an exercise as aided)** is not sent from the chat screen. The chat screen
   only offers skill context, so a chat never silently marks an exercise as aided.
9. **Hint text is not returned for hints used earlier.** `ExercisePublic.hints_used` is a count. After a reload,
   earlier hint texts cannot be shown again without asking for (and spending) another hint.
10. **`GET /api/data/export` content type/filename** is not specified. The UI downloads the body as
    `mentoros-export-YYYY-MM-DD.json`.
11. **No session title/role on create.** Sessions are created implicitly when `session_id` is omitted. The UI
    picks the new id up from `meta.session_id`.
12. **Import errors:** error codes for an unsupported type or a file that is too large are not listed. The UI
    checks the extension and the 5 GB limit on the client side and shows any server ApiError as is.

Offline check note: `npm run check:offline` allows only XML namespace identifiers
(`http://www.w3.org/2000/svg`, `/1999/xhtml`, `/1999/xlink`, `/1998/Math/MathML`, `/XML/1998/namespace`).
React DOM needs these for `createElementNS`, and they are never fetched. Every other http(s) string fails the
check. React's error-decoder URL is rewritten at build time (`vite.config.ts`, `stripReactErrorUrl`).
