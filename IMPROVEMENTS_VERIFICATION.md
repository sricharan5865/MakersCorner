# Implementation and verification of the 30 improvements

The local web build includes changes and existing functionality for the following items. The evidence column identifies what was actually exercised.

| Item | Implementation | Verification scope |
|---|---|---|
| 1. Shared matching | Public and candidate job views use the shared text matcher. Both job APIs use the same backend builder. Employer pipeline and result refinement also tokenize queries. | Four-interface browser suite plus server regression tests. |
| 2. Search request ordering | Employer search aborts superseded fetches and guards state updates by request ID. | Simulated overlapping queries in Chromium. |
| 3. Pagination | Result totals come from the server. Load more uses an offset and deduplicates by candidate ID. | Simulated 57 results. |
| 4. Selection | New searches clear selections. Invitation targets are derived from selected result records. | Source review. Live invitation delivery requires provider acceptance. |
| 5. Search limit | Candidate search scans eligible records in stable batches of 250. | Source review. Production-scale benchmark pending. |
| 6. Alerts | Alert and marketplace location fields use the same city aliases and metro groups. | Server matcher tests and browser candidate search. |
| 7. Multi-keyword matching | Search supports comma/space-separated keywords. Employer sourcing supports mandatory and optional terms. | Browser and server checks. |
| 8. Direct job navigation | Spotlight sends the selected job ID to the relevant portal. | Source review of destination routing. |
| 9. Persistent filters | Candidate query, location, sort and filters use URL parameters. Public search includes location and experience. | Candidate reload test. |
| 10. Boolean validation | Candidate query compiler returns feedback on invalid Boolean expressions. | Server regression tests. |
| 11. Status updates | Authenticated notification events trigger a portal data refresh. | Single-server two-account application test. |
| 12. Application history | Both roles can retrieve the immutable history of the same application. | Two-account withdrawal test. |
| 13. Calendars | Direct scheduling creates a candidate notification. The calendar refreshes on incoming changes. | Both roles read the same interview ID. |
| 14. Delivery tracking | Persisted in-app notifications feed live refreshes. Existing email and messaging providers have channel-specific statuses. | In-app notification verified. External delivery receipts pending. |
| 15. Withdrawal | Candidate withdrawal persists the stage transition and notifies the employer. | Both accounts see Withdrawn in history. |
| 16. Openings | Candidate listings display openings and disable applying at zero. Accepting an offer consumes the seat. | Database count checked after acceptance. |
| 17. Duplicate applications | Candidate-job uniqueness and conflict response protect repeated submission. | First submission returned 201, repeat returned 409. |
| 18. Offer acceptance | Acceptance updates hiring stage and enqueues onboarding work. | Candidate accepted a fixture offer. Onboarding tasks appeared. |
| 19. Profile updates | Recruiter search reads saved profile changes. | Candidate edited a headline and recruiter searched its new value. |
| 20. Privacy | The sourcing endpoint checks visibility and direct-view preferences. | Active/private/active profile tested before any employer relationship. Other discovery surfaces require individual acceptance. |
| 21. Autocomplete | Public and candidate search suggest real job titles and skills through native datalists. | Implemented in both pages. Browser suggestion popup depends on platform. |
| 22. Spelling | Empty results suggest a known title or skill within one insertion, deletion, replacement or transposition. | Mobile-size Chromium keyboard test corrected Figam to Figma. |
| 23. Locations | City aliases and Delhi NCR and Mumbai metro groups are recognized by search. | Bangalore matched a Bengaluru fixture. |
| 24. Match explanations | Recruiter results identify application match versus résumé ATS score. Missing scores have an explicit label. Candidate insight shows matched skill counts. | Source review. |
| 25. Mobile layout | Candidate search stacks fields, provides larger controls and releases sticky filters on small screens. | Public mobile viewport smoke check. Physical-device suite pending. |
| 26. Performance | Employer results display the latest request time, loaded count and total. Backend exposes route timing aggregates. | Employer browser test. Representative load testing pending. |
| 27. Keyboard | Search inputs, correction buttons and native suggestions support keyboard use. Candidate search has visible focus treatment. | Public correction activated with Enter. |
| 28. Loading and errors | Search distinguishes initial loading, pagination, errors and retry. | Simulated failed request and retry in Chromium. |
| 29. Cross-account tests | Disposable candidate and employer test accounts exercise connected workflows. Additional coverage checks all four portals. | See e2e/application-lifecycle.spec.ts and e2e/search-portals.spec.ts. |
| 30. Release checklist | RELEASE_CHECKLIST.md covers build, migrations, connected workflows, providers, accessibility, load and rollback. | Checklist delivered. Staging sign-off pending. |

The live update stream is process-local. Multiple API instances would require shared event distribution. External services, a production-size index, failover and a comprehensive device/accessibility audit require separate validation.
