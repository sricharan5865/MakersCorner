# Recruitment platform developer guide

## Purpose and scope

This guide translates the 200 suggestions into implementation tasks. Numbers match the earlier catalogue. Inspect the current implementation before starting each task. Several capabilities already exist in some form. Extend them where appropriate. Proposed endpoints and models below require implementation and tests before use.

## How to connect a feature

1. Find its route in `src/app/routes.tsx`, navigation in `src/components/layout/nav.tsx`, and page in `src/pages/`.
2. Locate the existing request and server handler in `server/src/routes/`. Mounts are in `server/src/index.ts`. Check `server/prisma/schema.prisma` for the persisted fields and relations.
3. Define the request, response, validation, error states and ownership of each field. Use Zod at the server boundary. Return the saved record after mutations. Keep display labels separate from stored values.
4. Connect the page through a typed request helper. Include credentials as the existing `apiRequest` does. Show loading, empty, error and success states. Refresh or reconcile from the returned record. Roll back optimistic changes on failure.
5. Add a test for success, failure, duplicate submission and any affected dependent records. Check the UI after a reload and in the other portal. Record verification in `PROJECT_MEMORY.md`.

## Existing connections

| Workflow | UI | Server and persistence |
|---|---|---|
| Jobs | `EmployerPages.tsx`, `PublicJobPage.tsx`, `CandidatePages.tsx` | `/api/jobs`, `/api/public/jobs`; `Job` |
| Applications | `CandidatePages.tsx`, `EmployerPages.tsx`, `AppStateContext.tsx` | `/api/applications`, `/:id/stage`, `/:id/history`; `Application`, `ApplicationStatusHistory` |
| Offers | `EmployerOffersPage.tsx`, `CandidatePages.tsx` | `/api/offers`, `/:id/status`; `Offer`, `OfferVersion` |
| Interviews | `CandidateInterviewCenterPage.tsx`, `EmployerPages.tsx` | `/api/interviews`, `/book-slot`, `/:id/status`, `/:id/ics`; interview and availability records |
| Onboarding | `OnboardingPage.tsx` | `/api/onboarding/me`, `/org`, `/:applicationId/tasks`, `/tasks/:taskId`; `OnboardingTask` |
| Assessments | `AssessmentsPage.tsx` | `/api/assessments`, `/me`, `/submissions/:id/submit`; assessment and submission records |
| Events | `AppShell.tsx`, portal pages | `server/src/lib/events.ts`, `notificationService.ts`; persisted notifications and history |

Paths beginning with `/api` are full prefixes. Other paths in the same table cell are relative to that prefix. Confirm the handler method and response shape before calling it.

## First release: workflow integrity

### Application and offer transitions

- Review `server/src/routes/applications.ts` and `offers.ts` together. Put stage rules and opening-count changes in a shared transaction-aware service. Use `server/src/lib/stages.ts` for allowed stage values. Define the transition matrix explicitly and agree on exceptional reversals with product owners.
- Lock affected application and job rows in a consistent order. Read the current stage inside the transaction. Calculate seat changes from the previous and next application stages. Update the application, opening count and history together. Define when a manually paused or closed job may reopen.
- Return an unchanged result for a repeated transition. Emit effects only for an actual change. A repeated acceptance must not create another version, notification or onboarding task.
- Test a last-opening race, acceptance after a manual stage change, repeated acceptance, a rejected transition and a failed transaction. Confirm opening counts and history after each case.

### Reliable events

- The current `events.ts` has in-process retries, deduplication and a bounded in-memory failure queue. These do not survive process restarts. Inspect existing callers before changing dispatch.
- For durable processing, propose an outbox table with event ID, type, payload, creation time, attempt count, next attempt time and processing state. Insert it in the same transaction as the business change. Run a worker that claims pending rows, retries with backoff and records terminal failures.
- Make each consumer idempotent using a durable unique event/consumer key. Use a unique task key per application and template item. Handle a crash after the effect but before acknowledgement. Keep external delivery outcomes separate from database commits.
- Test restart recovery, duplicate delivery, partial failure and replay. Expose failure counts and provide a documented replay procedure.

### Lists and deadlines

- `AppStateContext.tsx` requests unpaged URLs while jobs and applications default to 50 and candidates also paginate. Read the response metadata. Prefer page-owned queries with page, limit, filters and stable ordering. Keep global counts separate from the visible page.
- Match public list, detail and application eligibility rules in `publicPortal.ts` and `jobs.ts`. Include deadlines and remaining openings. Render a closed state when a previously open job closes during application.
- Test more than one page, empty results, concurrent changes and deadline boundaries. Confirm search runs against the full dataset.

## Verification and delivery

- Existing server tests use Node's test runner via `npm run test:server`. `server/src/__tests__/workflow.test.ts` contains unit tests. Add database-backed integration tests using a disposable PostgreSQL database and a separate seed fixture.
- Run `npm run typecheck`, `npm run typecheck:server`, `npm run test:server` and `npm run build`. The build writes `dist/`. Add browser tests for the core journeys and run them against an isolated environment.
- Create and review Prisma migrations for schema changes. Test migration from the prior release and a fresh database. Document rollback or forward recovery and verify a backup restore in a disposable environment.
- Preserve the development Quick Login buttons and their seeded accounts. Use design tokens and existing UI primitives for visual changes.

## Worked example — application stage update

1. Start at the employer pipeline in `src/pages/EmployerPages.tsx`. Follow the action to its current state helper in `src/context/AppStateContext.tsx`. Check whether it operates on a candidate or an application. A candidate can have multiple applications, so the selected job and application ID must be explicit.
2. The existing endpoint is `PATCH /api/applications/:id/stage` with a JSON body such as `{"stage":"Shortlisted"}`. It returns `{ "application": ... }` on success. Use a value from `server/src/lib/stages.ts` and the actual application ID.
3. Submit once while the action is pending. On success, map the returned application to the view model and refresh affected counts. On failure, retain the previous stage and display the server error. If using optimistic updates, restore the previous value without overwriting a newer successful edit.
4. In `applications.ts`, read and validate the current stage inside the transaction. Update the stage and any job opening count together. Record the actual transition and enqueue any required downstream work. Reuse the same transition logic from offer handling.
5. The candidate's applications page should reload the saved stage. The history endpoint is `GET /api/applications/:id/history`. Check the new history entry and notification destination. Repeating the action should not duplicate the transition.

## Worked example — paginated lists

The current applications list accepts `page` and `limit` and returns `applications`, `page`, `limit` and `total`. For example, request `GET /api/applications?page=2&limit=50` and render only that page. Calculate the page count from `total` and `limit`. Keep the selected filters in the query state. The existing shared context expects a complete list in several places, so migrate consumers before changing that assumption. Dashboard totals should come from aggregate queries. Test with 101 applications, including a reload on page three and deletion of the last item on a page.

## Worked example — offer acceptance

The candidate offers page calls `PATCH /api/offers/:id/status` with `{"status":"Accepted"}` for a released offer. Trace `offers.ts` through the linked application update and job opening calculation. Treat the locked application stage as the source for whether a seat was already consumed. Commit the transition and history together. Enqueue onboarding and notification work only for a new transition. Test a repeated request and two concurrent requests for the final opening. Verify the offer, application, opening count, onboarding tasks and notification records after reload.

## Task catalogue

Each item gives a starting point and a completion check. New fields, routes and workers are proposals until implemented. Sequence dependent work through the release plan above.

### Core reliability

1. Application tests — Add a database-backed `POST /api/applications` test. Verify the saved job, candidate, stage and duplicate response.
2. Hiring journeys — Use isolated browser fixtures for publish, apply, interview, offer and onboarding. Verify each portal after reload.
3. Duplicate offer notifications — Compare locked old and new status in `offers.ts`. Repeat acceptance and assert one notification set.
4. Opening counts — Share the stage transaction described above. Verify one seat is consumed per actual hire.
5. History — Write history with the stage change, including offer-driven transitions. Compare timeline and current stage.
6. Background retries — Extend the event mechanism with durable outbox processing. Restart the worker mid-task and verify recovery.
7. Delivery tracking — Record notification delivery attempts and outcomes. Show failures in the relevant operations view.
8. Interrupted forms — Save a draft locally or server-side with a clear expiry. Reload after interruption and verify recovery.
9. Onboarding deduplication — Add a unique application/template-item key. Replay acceptance concurrently and count tasks.
10. Regression suite — Turn each reproduced defect into a test before fixing it. Verify the test fails on the old behavior.

### Employer dashboard

11. Daily tasks — Aggregate open reviews, interviews and approvals for the current recruiter. Link each item to its detail page.
12. Widgets — Store widget order and visibility in user preferences. Restore the layout after reload.
13. Stalled applications — Derive age from the last stage transition. Link a configurable threshold to the filtered pipeline.
14. Upcoming interviews — Query scheduled interviews by time window. Verify ordering across time zones.
15. Overdue feedback — Join completed interviews with missing feedback. Show the interviewer and due date.
16. Workload — Aggregate assigned active applications by recruiter. Reconcile totals with filtered pipeline results.
17. Deadlines — Filter jobs by upcoming application deadline. Remove closed jobs from the widget.
18. Weekly summary — Aggregate recorded events over a defined week. Label the time zone and compare totals with source records.
19. Date filters — Share a date-range component across dashboard queries. Verify all widgets use the selected range.
20. Quick actions — Link dashboard actions to existing job, candidate and interview forms. Confirm successful return navigation.

### Jobs

21. Templates — Store reusable job fields in an organization template. Create a draft and verify editable copied fields.
22. Duplication — Copy job description and settings into a new draft. Exclude applications and identifiers.
23. Draft autosave — Debounce draft updates and display save status. Restore the last successful save after reload.
24. Preview — Render the public job component from draft values. Compare preview and published presentation.
25. Expiry — Apply one eligibility rule to public list, detail and apply handlers. Test before and after the deadline.
26. Milestones — Add ordered job milestones with names and due dates. Show them in the pipeline and validate ordering.
27. Revisions — Snapshot changed job fields with timestamps. Display a comparison between two saved revisions.
28. Completeness — Derive missing required fields from publication validation. Keep the publish action consistent with the checklist.
29. Bulk status — Add a batch operation with per-job results. Verify partial failures and refresh affected jobs.
30. Conversion — Divide applications by recorded job views where available. Display unavailable when view data is missing.

### Candidates

31. Lists — Connect `candidates.ts` pagination metadata to list controls. Verify the second page and stable sorting.
32. Saved searches — Persist filter definitions and names. Reopen a search and reproduce its query.
33. Talent lists — Reuse `talentPools.ts` and `TalentPoolsPage.tsx`. Verify adding and removing members after reload.
34. Timeline — Combine recorded application, interview and note events. Sort by timestamp and label event sources.
35. Completeness — Calculate missing profile sections from actual fields. Link each missing section to its editor.
36. Comparison — Extend `EmployerComparePage.tsx` with selected candidate IDs. Handle missing values consistently.
37. Duplicate profiles — Suggest possible matches from normalized contact fields. Require a human decision before merging records.
38. Bulk shortlist — Submit selected application IDs to the shared transition service. Return per-item outcomes.
39. Notes — Store author and creation time with each note. Render newest first and preserve duplicate text entries independently.
40. Availability — Show the last candidate-confirmed date. Mark stale availability and allow reconfirmation.

### Matching

41. Benchmark — Create representative, permissioned job/resume pairs with reviewer labels. Keep a held-out evaluation set.
42. Evaluation — Run ranking metrics on the benchmark for each scoring change. Record results with the version.
43. Evidence — Return matched skill evidence from `intelligenceEngine.ts`. Show source snippets and distinguish inferred skills.
44. Missing skills — Compare normalized required skills with supported evidence. Display unknown evidence separately from a confirmed gap.
45. Skill importance — Store required and preferred skills on the job. Verify scoring and editing honor the distinction.
46. Feedback — Record recruiter feedback against a score version and application. Include a reason and allow correction.
47. Versions — Persist `ENGINE_VERSION` with each score. Show the version in the explanation view.
48. Comparisons — Run old and proposed scorers against the same benchmark. Review ranking changes before release.
49. Uncertainty — Define an evidence coverage measure. Show insufficient information when the source material is sparse.
50. Review — Route consequential recommendations to a reviewer. Record the human decision and its rationale.

### Resume processing

51. Progress — Track upload, extraction and completion states. Show the latest persisted state in `CandidateResumeVaultPage.tsx`.
52. Corrections — Provide an editable extracted-field preview. Save approved fields separately from the original document.
53. Formats — Align the file picker with supported parsers. Return a useful error for an unsupported file.
54. Preview — Display the original document when supported. Label text extraction as a separate view.
55. Versions — Compare selected resume versions using extracted text. Highlight additions and removals.
56. Skills — Let candidates confirm or edit extracted skills. Recompute dependent scores after saving.
57. Retry — Add a retry action for failed extraction. Reuse the stored upload and show the new attempt state.
58. Confidence — Surface parser confidence only where the parser supplies it. Use an unknown state otherwise.
59. Layouts — Add multi-column fixtures to `resumeParser.ts` tests. Compare extracted order with expected text.
60. Default — Update the selected resume and clear the previous default atomically. Verify application selection uses it.

### Candidate experience

61. Onboarding — Derive checklist completion from profile and resume records. Link unfinished items to existing editors.
62. Progress — Count completed profile fields with documented weights. Update after successful saves.
63. Suggestions — Generate profile tips from missing relevant fields. Allow dismissal and avoid fabricated achievements.
64. Saved collections — Persist candidate-owned job collections. Verify save, rename, move and remove after reload.
65. Deadlines — Render the stored deadline in the user's time zone. Disable applying after expiry.
66. Timelines — Fetch `GET /api/applications/:id/history`. Render recorded transitions chronologically with an empty state.
67. Draft recovery — Save application answers by job and candidate. Restore a draft and clear it after submission.
68. Reuse forms — Prefill confirmed profile fields into application forms. Let candidates edit answers before submitting.
69. Completion time — Estimate from observed form length or measured completion data. Label the estimate and omit it when unavailable.
70. Withdrawal — Confirm the action and explain its effect. Refresh the application list after the server responds.

### Discovery

71. Job search — Connect page and limit to `/api/public/jobs` or the relevant jobs endpoint. Test filtering across pages.
72. Saved filters — Store named search parameters. Restore the exact query when selected.
73. Locations — Add location preferences to candidate settings. Apply them as editable search filters.
74. Remote work — Normalize stored work modes and filter consistently. Test remote, hybrid and onsite results.
75. Salary — Define currency and pay period before adding range filters. Treat missing compensation as unknown.
76. Recommendations — Return matched reasons with job suggestions. Show evidence and allow the candidate to inspect the job.
77. Dismissals — Store candidate/job dismissal pairs. Exclude dismissed recommendations and provide an undo action.
78. Recent views — Record a bounded list of viewed jobs. Show current availability when reopening each job.
79. Alerts — Extend existing `JobAlert` behavior with schedule and filters. Test matching and delivery without duplicate messages.
80. Freshness — Display the job's recorded update time. Do not imply a revision occurred when no change was saved.

### Interviews

81. Time zones — Store instants in UTC and render with an explicit IANA zone. Test daylight-saving transitions.
82. Conflicts — Check overlapping intervals during booking in a transaction. Test concurrent bookings for one interviewer.
83. Availability — Show available slots from `interviews.ts`. Refresh after booking and handle a slot becoming unavailable.
84. Rescheduling — Connect the request and response to interview status handlers. Preserve the old time until a new slot is confirmed.
85. Reminders — Schedule jobs from confirmed interview times. Cancel or replace reminders when the time changes.
86. Feedback — Reuse the existing feedback handler and rating fields. Validate required fields and show submission status.
87. Outstanding feedback — Query completed interviews without feedback. Link to the relevant scorecard.
88. Panels — Model multiple interviewer assignments per interview where needed. Check every participant's availability.
89. Calendar updates — Reuse `/:id/ics` with stable event identity and revision data. Verify an updated invite replaces the previous one.
90. Attendance — Add explicit attendance outcomes. Record who confirmed the outcome and reflect it in reporting.

### Offers and onboarding

91. Transition tests — Exercise the allowed offer status matrix. Verify rejected transitions leave records unchanged.
92. Idempotency — Return the existing result when status already matches. Test repeated requests and downstream effects.
93. Approvals — Define approver, status and timestamps for each approval step. Display progress from persisted approvals.
94. Revisions — Compare `OfferVersion` snapshots by version number. Show compensation and joining-date differences.
95. Expiry — Use the stored expiry date where available. Test reminders, expired display and acceptance rules.
96. Ownership — Render `OnboardingTask.ownerRole` and assignee information. Update ownership through a validated mutation.
97. Progress — Count completed tasks for each application. Refresh counts after task updates.
98. Joining date — Add an explicit confirmation state to onboarding. Record the confirmed date and notify the relevant participants.
99. Templates — Store ordered onboarding template items. Instantiate tasks once when an offer is accepted.
100. Documents — Show outstanding requests from the documents API. Verify upload, review and status changes across portals.

### Communication

101. Delivery — Track queued, sent and failed outcomes for supported channels. Show the actual recorded status.
102. Drafts — Save drafts per conversation and user. Restore on return and clear after successful send.
103. Templates — Store reusable message text with supported placeholders. Preview resolved values before sending.
104. Unread counts — Reuse message read state and notification read endpoints. Update badges after marking items read.
105. Search — Add paginated conversation search. Verify matching messages across multiple threads.
106. Application grouping — Use `MessageThread.applicationId` where present. Show an unlinked group for older threads.
107. Preferences — Connect notification settings to `NotificationPreference`. Verify changes affect subsequent eligible notifications.
108. Digests — Aggregate opted-in notifications on a schedule. Test time zones and prevent duplicate daily delivery.
109. Failures — Persist channel failure categories and attempt times. Offer a retry for recoverable failures.
110. Deduplication — Use a unique delivery key per event, recipient and channel. Replay an event and verify one delivery.

### Analytics

111. First response — Use the first recorded review transition after submission. Mark records without a response as pending.
112. Time to hire — Define the start and hire timestamps explicitly. Exclude incomplete records and report sample size.
113. Conversion — Count unique applications reaching each stage within a defined cohort. Test repeated stage visits.
114. Withdrawals — Count recorded withdrawals by cohort and stage. Preserve withdrawal history when updating the workflow.
115. Offer acceptance — Divide accepted offers by offers with a defined final outcome. Label the denominator.
116. Departments — Group measures by the job's department. Use the same date range and definitions across groups.
117. Funnel trends — Aggregate stage events by reporting period. Show gaps when history is unavailable.
118. Interview conversion — Count interviewed applications that later receive offers. Deduplicate multiple rounds.
119. Comparisons — Query two selected periods using identical metrics. Label partial periods clearly.
120. Exports — Generate a CSV from the active filters. Verify totals and column definitions match the screen.

### Public careers

121. Mobile layout — Test job cards and application forms at narrow widths. Verify controls remain readable and usable.
122. Titles — Set page titles from the loaded job and organization. Update titles when navigating between jobs.
123. Closed jobs — Show a clear unavailable state on expired or closed detail pages. Provide a link back to search.
124. Consistency — Share job eligibility logic between public listing, detail and apply handlers. Test the same job across all three.
125. Tracking — Explain the tracking ID and how to return to status. Verify the confirmation link opens the matching status page.
126. Company pages — Extend `/c/:slug` with paginated job filters. Verify results remain scoped to the selected company.
127. Instructions — Associate field labels, help and errors with inputs. Complete the form using a keyboard.
128. Sharing — Add job-specific page metadata and preview images where hosting supports them. Check a shared link preview.
129. Loading — Measure public page load and bundle size. Defer nonessential sections and compare the results.
130. Empty search — Show active filters and a reset action. Verify reset restores the default result set.

### Navigation and usability

131. Groups — Organize `nav.tsx` around primary workflows. Verify every existing destination remains reachable.
132. Navigation search — Search available menu labels and paths. Verify selection opens the correct route.
133. Steps — Derive the current step from the application state. Confirm completed and pending steps match history.
134. Breadcrumbs — Build breadcrumbs from route metadata and loaded record names. Handle missing records gracefully.
135. Dialogs — Reuse the shared modal primitive for confirmations. Test cancel, confirm and focus return.
136. Loading — Standardize skeleton, empty and error components. Verify all states on slow or failed requests.
137. Keyboard — Test tab order and keyboard operation in forms and menus. Fix inaccessible controls.
138. Focus — Add visible token-based focus styles. Verify them in light and dark themes.
139. Motion — Respect reduced-motion preferences in `MotionPrimitives.tsx` and CSS. Test both settings.
140. Sidebar — Test mobile opening, dismissal and route selection. Restore focus when the drawer closes.

### Frontend performance

141. On-demand data — Move page-specific requests out of `AppStateContext.tsx`. Verify direct navigation loads the required data.
142. Startup — Measure initial request count per portal. Defer unrelated collections until a user opens them.
143. Pagination — Add page-aware list state and totals. Verify switching pages preserves filters and selection rules.
144. Cancellation — Use `AbortController` for obsolete searches. Test rapid queries returning out of order.
145. Debounce — Debounce text searches while keeping explicit submit immediate. Verify only the latest query is displayed.
146. Cache — Cache recent records by user and query. Invalidate affected entries after mutations.
147. Rendering — Measure expensive screens with the React profiler. Record before and after timings for changes.
148. Virtualization — Add windowing to genuinely large lists. Verify keyboard navigation and selected rows remain usable.
149. Rerenders — Profile shared context consumers. Split frequently changing state and measure affected renders.
150. Bundles — Record production chunk sizes in CI. Investigate increases against a documented baseline.

### Backend performance

151. Latency — Extend request timing in `server/src/index.ts` with route-level aggregates. Track median and tail latency.
152. List bounds — Add pagination to unbounded lists such as candidate resumes where appropriate. Return total and page metadata.
153. Queries — Inspect query counts for major list handlers. Replace repeated lookups with suitable Prisma selections or batches.
154. Aggregates — Cache expensive dashboard summaries with explicit expiry. Invalidate after relevant changes.
155. Search benchmarks — Seed realistic synthetic datasets. Record latency at several dataset sizes and filter combinations.
156. Sorting — Add a unique tie-breaker to paginated ordering. Test records sharing the same timestamp.
157. Batching — Group independent background writes where semantics permit. Verify per-item failures remain visible.
158. Slow operations — Record duration and operation name for long tasks. Use the measurements to select optimization targets.
159. Response size — Select only fields required by list views. Compare payload size and detail-page behavior.
160. Database benchmarks — Measure representative Prisma queries against a disposable database. Retain baselines for regressions.

### Maintainability

161. Candidate pages — Extract screens from `CandidatePages.tsx` into named modules. Preserve route exports and verify each route.
162. Employer pages — Separate job, pipeline and interview screens in `EmployerPages.tsx`. Keep behavior covered during extraction.
163. Search — Separate filters, results and request logic in `AdvancedSearchPage.tsx`. Test query serialization independently.
164. Forms — Extract repeated fields into `src/components/` using `ui.tsx` primitives. Verify validation and labels remain unchanged.
165. Presentation — Move data loading into focused hooks. Test loading and error behavior independently of layout.
166. State domains — Separate jobs, applications and profiles from `AppStateContext.tsx` incrementally. Preserve rollback and cache behavior.
167. Types — Define shared API contracts or generated schemas. Test response parsing at the client boundary.
168. Errors — Standardize error display and request results around the existing helper. Verify network and validation failures.
169. Transitions — Extract transaction-aware stage logic shared by application and offer handlers. Test both callers.
170. Ownership — Document each module's inputs, outputs and owning workflow. Link the notes from the project guide.

### Database and delivery

171. Migrations — Compare schema changes with checked-in migrations. Create a reviewed migration for each outstanding change.
172. Migration tests — Apply migrations to fresh and previous-version disposable databases. Verify expected records survive.
173. Backups — Restore a backup into an isolated database. Check representative record counts and application startup.
174. Setup — Document database startup, Prisma generation, migration and seeding commands. Verify on a clean environment.
175. Seeds — Make development seeds repeatable. Preserve the documented Quick Login accounts and verify a second run.
176. Installation — Run a clean dependency installation in CI. Verify frontend and server typechecks afterward.
177. Build — Run `npm run build` in CI. Verify `dist/index.html` and `dist/404.html` are present.
178. Health — Check the existing health endpoint and database readiness after deployment. Record failures in release reporting.
179. Recovery — Document application rollback and database recovery steps. Rehearse using a disposable environment.
180. Schema versions — Record applied migration versions per environment. Compare them before releasing application changes.

### Testing

181. Matching — Add deterministic fixtures for normalization and scoring. Assert scores and evidence for known inputs.
182. Applications — Test allowed, terminal and repeated stage transitions. Verify history and opening counts in the database.
183. Offers — Run concurrent acceptance against one remaining opening. Assert one successful hire and correct remaining capacity.
184. Pagination — Test first, last, empty and out-of-range pages. Verify stable ordering for tied timestamps.
185. Deadlines — Test just before and after expiry. Compare public listing, detail and apply outcomes.
186. Rollback — Simulate failed mutations in component tests. Verify previous values and a visible error are restored.
187. Browser journeys — Add Playwright tests for employer, candidate and admin core flows. Use isolated fixtures and reset between runs.
188. Accessibility — Run automated checks plus keyboard tests on major routes. Review findings in both themes.
189. Visual tests — Capture stable screenshots for key pages and breakpoints. Review changes before updating baselines.
190. CI — Run typechecks, server tests and build on pull requests. Fail the check when any required step fails.

### Product maturity

191. Tutorials — Add optional employer walkthroughs linked to real workflow actions. Save completion and allow skipping.
192. Help — Add contextual help beside complex controls. Link to a maintained explanation of the current screen.
193. Help center — Index approved help articles by title and topic. Test search and link navigation.
194. Feedback — Collect optional feedback with page context. Provide confirmation and a review queue.
195. Adoption — Aggregate feature usage events with documented definitions. Show trends without individual activity details.
196. Layouts — Persist dashboard widget preferences. Restore defaults and verify behavior across devices.
197. Release notes — Publish dated changes in an in-app view. Track the last viewed release per user.
198. Summaries — Export a hiring summary using the same filters and metric definitions as analytics. Verify totals against the screen.
199. Workflows — Store reusable stage and task templates. Validate a template before applying it to a new job.
200. Roadmap — Review aggregated feedback and outcome metrics regularly. Record the evidence, owner and decision for each planned item.

## Release acceptance

For each task, record the affected UI route, API handler, database changes, test cases, migration needs and actual verification results. Check both the initiating portal and the receiving portal after reload. Mark unfinished or unverified behavior explicitly. Ship workflow integrity first, then list performance and matching evaluation, followed by usability and additional product features.
