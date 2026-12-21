# Candidate and employer workflows

## Delivered web workflows

| Workflow | Candidate | Employer |
| --- | --- | --- |
| Role questions | Answer the questions on public applications, marketplace applications, dashboard quick apply and Application Studio. | View the saved question and answer snapshot on the selected application profile. |
| Application check-in | Respond to requested interest, notice period and compensation fields in My Applications. Review notes appear on the same application. | Open a candidate profile, select the job application, request a check-in and review the response. |
| Saved searches | Save, restore and remove the marketplace keyword, location, filters and sort order. | Job listings supply the results for the saved criteria. |
| External applications | Add, update and remove entries in Career Toolkit. Import older entries stored on the current device. | External entries remain in the candidate workspace. |
| Referrals | Record a referral for an open role, copy its application link and view the recorded outcome and bonus. | Manage the linked referral and bonus in Employee Referrals. Linked interview, hire and rejection stages update the referral. |
| Community | Post and reply in the candidate community in Career Toolkit. | Post and reply in Team Community within the organization. |
| Career planning | Save a target role, milestones and dates. Saved updates retain milestone and skill snapshots. | No employer view is provided for private career plans. |
| Hiring planning | No candidate view is needed for the employer's planning assumptions. | Open Placements & CTC Analytics and expand Hiring feasibility and cost planner. Save assumptions and recorded spend for each job. |
| Video practice | Record and replay locally in Career Toolkit. Optional feedback uses the written reflection and the configured AI service. | Recordings and reflections are not shared with employers. |

## Connection details

- `/api/candidate-workspace` persists candidate searches, external applications, referrals and career plans.
- `/api/application-check-ins` connects a request, candidate response and employer review to one application ID. The response is self-reported. Independent verification is still an open requirement.
- Both application submission routes validate role questions and store the question and answer together in `formAnswersJson.screeningAnswers`.
- `/api/hiring-plans` stores the job's target, weekly capacity, conversion assumption and spend. Required interviews are the target hires divided by the expected conversion rate, rounded up. Available interviews use the daily prorated weekly capacity through the target date. Cost per hire divides recorded spend by current hired or joined applications.
- `/api/community` supplies candidate discussions and organization team discussions. Posts and replies can be removed by their authors.
- Referral bonuses are recorded amounts. The platform does not transfer funds.

## Verification

From the project root, run `scripts\verify.cmd`, `npm run build` and `npm run test:server`.
The database workflow test is opt-in. From `server/` in PowerShell, run
`$env:RUN_WORKFLOW_DB_TESTS='1'; npx tsx --test src/__tests__/candidateWorkflowsDb.test.ts`.
It creates synthetic records in a transaction and rolls them back.

The development preview was checked for marketplace saved-search controls, candidate tracker,
video, referral and community screens, and the employer community and hiring planner.
The typechecks, production build, server unit tests and the opt-in database test passed.
Full browser mutation journeys across two test accounts remain outstanding.

## Database and deployment

The three additive migrations are under `server/prisma/migrations`. Apply them with
`npx prisma migrate deploy` from `server/` in the intended environment, then run
`npx prisma generate`. On Windows, stop the server process before generating if its
Prisma engine DLL is locked. The local development database already has these migrations.

## Remaining acceptance work

Use separate test candidate and employer accounts to submit a role-question application,
request and answer a check-in, review it, and reload both views. Save and restore searches
and external applications in a second browser. Test a referral from link to recorded outcome.
Save and reload a hiring plan and a career plan. Verify community replies with two test accounts.
Test video recording on supported devices and written feedback with the configured provider.

The priority workbook still contains open requirements for native apps, external providers,
complete localization, advanced automation and other workflows. The companion verification
workbook lists all 60 items per group and identifies the remaining checks.
