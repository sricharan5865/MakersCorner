# Candidate and employer workflow delivery

## Scope and result

The priority workbook contains 60 candidate and 60 employer items. This session improved the connected web workflows listed below. A full acceptance test of all 120 items has not been completed, so neither group can be marked 100% complete. The source workbook was left unchanged.

## Changes made

| Area | Candidate experience | Employer experience |
| --- | --- | --- |
| Applications | Submission waits for the server and reports failures. Withdrawal remains visible in application history. Status history is shown in application details. | The response inbox and pipeline use application records and job IDs. Stage changes and notes target the selected application. |
| Interviews | Slot booking identifies the relevant application and waits for confirmation before displaying success. | Bookings identify the application and create an employer notification. |
| Job discovery | Search filters use work mode, employment type, freshness and salary. Selecting a job by ID avoids applying to another listing with the same title. Saved-job errors restore the prior state. | Job creation preserves location and employment type for discovery filters. |
| Profiles | The skills passport link opens a public profile using the current candidate ID. Restored sessions can load the profile. | The candidate profile shows an application selector so the recruiter can work with the intended job application. |
| Job alerts | Saved alerts connect to the alert API. Publishing a matching job attempts an in-app notification. | Publishing or activating a job triggers matching against active alerts. |
| Pipeline | Candidate status reflects the stored application stage. | The pipeline supports actual server stages, job filtering and time in stage. Hired applications can advance to Joined. |

## Connection details

1. `src/context/AppStateContext.tsx` loads jobs and applications across pages and maps server records into the UI. Preserve application IDs when changing stages or adding notes.
2. `src/pages/EmployerPages.tsx` displays application-specific pipeline and profile controls. The server handlers in `server/src/routes/applications.ts` and `server/src/routes/candidates.ts` persist changes and return errors when an operation fails.
3. `src/context/InterviewCalendarContext.tsx` and `src/components/interviews/AvailableSlotsPanel.tsx` pass the selected application ID to `server/src/routes/interviews.ts` through the booking endpoint.
4. `src/pages/CandidateToolkitPage.tsx`, `src/pages/PublicProfilePage.tsx` and `src/app/routes.tsx` connect the shareable profile route to the public profile endpoint in `server/src/routes/crms.ts`.
5. `server/src/services/jobAlerts.ts` matches active alerts when a job is published or activated by `server/src/routes/jobs.ts`. Delivery is best effort within the app. Production delivery requires a durable retry and monitoring process.

## Verification

Frontend and server typechecks passed with `scripts\verify.cmd`. `npm run build` passed and `npm run test:server` passed 15 tests. In the running preview, the candidate job filter, toolkit, shared profile, employer pipeline and application selector were checked. These checks did not exercise every mutation across two separate accounts.

For acceptance testing, use a test employer and candidate with at least two applications to different jobs. Submit and withdraw an application, change the other application's stage and add a note, book a slot, then reload both interfaces. Confirm IDs, status history, notes and booking details match. Repeat with a failed request and check that the UI reports the error and restores its previous state. Publish a matching job and confirm the alert appears once for the test candidate.

## Remaining work

- Recheck each workbook item against an explicit acceptance test and record evidence before updating completion percentages. The existing `CROSS_PORTAL_VERIFICATION_MATRIX.md` provides paired checks.
- Validate actual provider delivery and configuration for WhatsApp, email, calendar, identity, HRIS and e-signature integrations where those items are in scope.
- Native candidate and recruiter mobile apps require separate deliverables and device testing. The web changes here do not establish native app completion.
- Validate multilingual interfaces, advanced AI features, enterprise integrations and analytics against their individual requirements. Their completion was not established in this session.
