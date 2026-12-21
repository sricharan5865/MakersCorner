# Candidate and Employer workflow audit

## Scope and evidence

“Employee” is interpreted as the Employer portal. This is a functional review of the current working tree. Findings below are supported by source inspection and include conditions for reproducing them. They have not been reproduced in a live browser or database during this review. The 200 checks in the second part are proposed verification cases, **not 200 confirmed defects**. There are 100 candidate checks and 100 employer checks, paired by workflow.

Earlier reports may describe behavior that has since changed. In particular, offer status changes now have a no-op path, public listings filter deadlines, and the shared stage service handles opening counts. Do not reopen those issues without a fresh reproduction.

## Code-supported findings

Severity describes the impact under the stated conditions. Confirm product-dependent behavior with the workflow owner.

| ID | Severity | Evidence and reproduction condition | Recommended correction |
|---|---|---|---|
| F01 | High | `src/context/AppStateContext.tsx:876` sends a candidate ID and stage without an application ID. `server/src/routes/candidates.ts:1056` selects the latest application. With two applications at one employer, moving one displayed card can change the other. | Pass the selected application ID through the card and request. Show the job on the card. |
| F02 | High | The same candidate-only selection is used for notes at `AppStateContext.tsx:904` and `candidates.ts:1229`. A note intended for one job can be stored on another application. | Require the intended application ID for application notes. Keep candidate-wide notes separate. |
| F03 | High | `candidates.ts:1117` updates the stage directly. This path does not create application status history or the candidate stage notifications used by `applications.ts:359`. Move a card through the employer pipeline and compare the candidate timeline. | Route CRM updates through the shared stage transition service and common notification handling. |
| F04 | High | `interviews.ts:581` books against the most recently updated application at the organization. Availability is selected by organization, so a candidate with multiple applications can be linked to the wrong job. | Carry and validate the selected application ID through slot selection and booking. |
| F05 | High | `interviews.ts:684` changes the application stage directly after self-booking. The shared history-writing service is bypassed. | Use the shared transition within the booking transaction. |
| F06 | High | `interviews.ts:581–686` finds an application without filtering its stage. A candidate with only a terminal application at that organization can reach the booking path. | Define eligible stages and check the selected application before claiming a slot. |
| F07 | High | `interviews.ts:613–638` checks existing bookings before claiming a slot. Concurrent bookings of different overlapping slots can both pass the check. | Serialize booking per candidate and recheck overlap inside the transaction. |
| F08 | High | `lib/outboxWorker.ts:77–85` changes a row to PROCESSING before dispatch. The worker only fetches PENDING rows. A crash after claim can leave work stranded. | Add expiring leases and reclaim abandoned claims. Test a worker crash after claim. |
| F09 | High | `src/pages/AssessmentsPage.tsx:90` always submits an empty answers array. With a configured MCQ, the server grades the empty answers at `assessments.ts:215–233`. | Render questions, collect answers in order and validate completion before submission. |
| F10 | High | `AssessmentsPage.tsx:65` creates assessments without questions. The server defaults questions to an empty array at `assessments.ts:29`. An MCQ created from this UI has no quiz questions. | Add a question editor and validate MCQ content before publishing. |
| F11 | High | The employer branch of `AssessmentsPage.tsx:190–end` displays assessment cards without assignment or review controls. Server handlers exist at `assessments.ts:88` and `:254`. The advertised workflow cannot be completed from this page. | Add application selection, assignment and submission review controls. |
| F12 | Medium | `assessments.ts:118–128` upserts an existing assignment, clears its due date when omitted, and emits an assignment event again. Reassigning can alter the deadline and repeat the notification. | Preserve an omitted deadline, distinguish create from update, and notify only for relevant changes. |
| F13 | Medium | `assessments.ts:195–245` does not check dueAt on submit. An assigned assessment can be submitted after its recorded deadline. | Define a late-submission policy and enforce it consistently in the UI and handler. |
| F14 | Medium | `assessments.ts:274–285` can mark a submission GRADED without checking that it was submitted. A premature review can prevent the candidate from submitting. | Require a submitted state, or explicitly support a documented exception. |
| F15 | Medium | `src/pages/OnboardingPage.tsx:95–105` sends only status when rejecting a document. The server defaults reviewNote to empty at `documents.ts:132`. The candidate receives no explanation from this action. | Collect a rejection reason and display it on the candidate document card. |
| F16 | Medium | The document cards in `OnboardingPage.tsx:167–205` offer Verify/Reject but no file viewing action. A reviewer cannot inspect the uploaded document from that screen. | Add a download/view action using the existing document download endpoint. |
| F17 | Medium | `src/pages/candidate/CandidateOffersPage.tsx:30` loads the default offer page and ignores total. The API defaults to 50. Older offers disappear when there are more than 50. | Add pagination and retain total metadata. |
| F18 | Medium | `src/pages/EmployerOffersPage.tsx:246` loads only the default offer page; `:283` loads the first 100 applications before filtering eligible ones. Older eligible applications can be absent from offer creation. | Query eligible applications with server-side filters and pagination. Paginate offer lists. |
| F19 | Medium | `AppStateContext.tsx:671` loads the default candidates page. `candidates.ts:814–854` defaults to 50. Shared candidate views may omit later records. | Move list views to paginated queries and show the server total. |
| F20 | Medium | `AppStateContext.tsx:587` and `:641` stop after five 100-record pages. Shared job and application views can silently omit records beyond 500. | Use page-owned queries and explicit totals rather than a silent cap. |
| F21 | Medium | `AppStateContext.tsx:594–608` can replace the jobs list with a partial collection if a later page returns a non-OK response. | Keep the previous complete result on failure or visibly mark partial results. |
| F22 | Medium | `CandidateOffersPage.tsx:53–60` restores the entire previous offer list on a failed response. If another offer was successfully changed while the request was pending, that success can be overwritten locally. | Roll back only the affected item and reconcile with the server. |
| F23 | Medium | `server/src/lib/stageTransitions.ts:111–114` reopens any zero-opening job when a hire is reversed. A job manually closed while at zero can become active again. | Track why the job closed and reopen only automatically filled jobs. |
| F24 | Medium | `server/src/routes/messages.ts:504–510` returns the latest 100 messages with hasMore false when a candidate requests the latest thread without an organization parameter. Older messages are not signaled. | Return accurate pagination metadata and a cursor for older messages. |
| F25 | Medium | `messages.ts:629–659` saves the in-app message before awaiting external delivery. If delivery throws, the request can fail after the message was saved; retrying may duplicate it. | Return the persisted message with a separate delivery state and use a request idempotency key. |
| F26 | Medium | `messages.ts:554` uses only a timestamp for the before cursor. Messages sharing the boundary timestamp can be skipped. | Use a stable timestamp-and-ID cursor and matching ordering. |
| F27 | Medium | `src/lib/apiClient.ts:75–80` registers an abort listener without checking whether the caller signal is already aborted. A previously cancelled request can still start. | Check the signal before fetching and test pre-cancelled requests. |
| F28 | Medium | `server/src/lib/events.ts:107–110` keys document uploads by document ID. Re-uploading a rejected document within the dedupe window can suppress the later event. | Use a distinct event ID or upload revision for each actual upload. |
| F29 | Medium | `server/src/routes/applications.ts:241` and `publicPortal.ts:490` create applications with an initial stage without a matching initial history entry. A newly auto-shortlisted application has no initial transition in history. | Record submission and initial stage together, and define whether automated shortlisting counts as a response. |
| F30 | Medium | `applications.ts:241–282` creates a signed-in application without the employer notification sent by the public application path at `publicPortal.ts:539`. The two entry points can produce different inbox outcomes. | Share application-created effects across both submission paths. |
| F31 | Low | `EmployerOffersPage.tsx:270–275` displays “Included” for variable pay and ESOPs and derives checklist progress from offer status. These values can differ from the actual offer and task records. | Display persisted compensation components and actual task completion, or mark unavailable. |
| F32 | Low | `OnboardingPage.tsx:149–162` shows all tasks with a Complete action, including HR/IT-owned tasks. If ownership is intended to govern completion, the UI does not reflect it. | Agree ownership rules and show actions appropriate to the task owner. |

## Repair order

1. Resolve F01–F07 with application-specific IDs and shared transactional transitions.
2. Recover abandoned outbox work and make delivery repeatable (F08, F25, F28).
3. Complete the assessment and document review flows (F09–F16).
4. Fix pagination, partial loads and rollback (F17–F22, F24, F26–F27).
5. Reconcile lifecycle rules and displayed values (F23, F29–F32).

For every fix, reproduce with two portal sessions, verify the persisted record, reload both screens and add a regression test. Use an isolated database with synthetic candidates and jobs. Existing unit tests do not prove the entire cross-portal flow.

## Paired verification matrix

Each row contains one candidate-side check and one employer-side check. IDs C001–C100 and E001–E100 give equal coverage. These are test scenarios, including expected behavior for existing and proposed capabilities. Mark unsupported behavior as a product gap, and mark a bug only after observing a deviation from an agreed requirement.

See [CROSS_PORTAL_VERIFICATION_MATRIX.md](CROSS_PORTAL_VERIFICATION_MATRIX.md) for the 200 checks.

## Verification results

- Frontend and server TypeScript checks passed.
- Server unit tests passed 13/13.
- Browser tests were not run. The project-local Playwright package was absent.
- The 32 findings are static observations, including conditional risks and incomplete product flows. Live reproduction remains outstanding.
