# Recruitment platform release checklist

Record the commit, deployed migration version, environment, date and tester with each release.

- [ ] Run scripts/verify.cmd --build on Windows or npm run verify:build on Unix. Review build warnings.
- [ ] Run npm run test:server, including the opt-in database workflow test against a disposable database.
- [ ] Run the Playwright suite against the release candidate. Verify public, candidate, employer and admin sessions.
- [ ] Publish a disposable job, discover it via keywords and alert criteria, submit once and confirm a duplicate creates no second application.
- [ ] Compare candidate and employer views after a stage change, withdrawal, interview booking, rescheduling and cancellation. Check history after reload.
- [ ] Accept a disposable offer. Check remaining openings and onboarding tasks after a retry and process restart.
- [ ] Check delivery receipts with configured test providers. Record delivery failures, retries and the user-visible result.
- [ ] Change profile visibility and verify all authorized search, suggestion, count and profile views reflect the saved setting.
- [ ] Benchmark common and rare terms, Boolean filters, pagination and concurrent application writes on a representative dataset. Record browser and API p95 latency plus database query plans.
- [ ] Complete mobile and keyboard checks for search, applications, invitations and onboarding.
- [ ] Verify database restore, migration compatibility and application rollback in staging. Record the release owner and rollback procedure.
