# Cross-portal verification matrix

Companion to CROSS_PORTAL_WORKFLOW_AUDIT.md. These are proposed checks, not confirmed bugs. Each pair covers the same workflow from both interfaces. Mark each result Pass, Fail, Blocked or Product gap and attach evidence.

## Profile and resumes

| Candidate check | Employer check |
|---|---|
| C001 Save a profile headline → reload shows the saved text. | E001 Open the applicant profile → headline matches the saved value. |
| C002 Edit skills → saved list survives reload. | E002 Refresh the applicant view → skills match the saved list. |
| C003 Remove a skill → it no longer appears after reload. | E003 Refresh matching → removed skill is no longer explicit evidence. |
| C004 Upload a supported PDF → show parsing completion. | E004 Open the application resume → selected PDF is available. |
| C005 Upload a supported DOCX → show extracted fields. | E005 View the selected DOCX metadata → filename matches. |
| C006 Correct a parsed field → correction persists. | E006 Refresh profile evidence → corrected value is reflected where applicable. |
| C007 Choose a default resume → only one default appears. | E007 Open a new application → selected default is identifiable. |
| C008 Upload a new resume version → old version remains listed. | E008 Open an older application → its original resume remains linked. |
| C009 Delete an unused resume → it disappears after reload. | E009 Verify another application's resume remains available. |
| C010 Simulate a failed profile save → show error and restore prior value. | E010 Refresh the employer view → failed edit has not changed the record. |

## Job discovery and publishing

| Candidate check | Employer check |
|---|---|
| C011 Open a published job → details match its listing. | E011 Publish a draft → public detail becomes available. |
| C012 Search by title → matching jobs appear. | E012 Edit title → refreshed candidate search uses the new title. |
| C013 Filter by location → results match the filter. | E013 Change job location → candidate filter reflects the new location. |
| C014 Filter by work mode → results match. | E014 Update work mode → public detail shows the new value. |
| C015 Open a draft job link → show unavailable. | E015 Keep a job in draft → it does not appear in public results. |
| C016 Open a paused job → applying is unavailable. | E016 Pause an active job → public discovery no longer offers it. |
| C017 Open a job after its deadline → show closed state. | E017 Set a deadline in the past through a permitted update → listing excludes it. |
| C018 Open a job with no openings → show unavailable for applications. | E018 Fill the final opening → job closes according to policy. |
| C019 Browse the second results page → no repeated entries. | E019 Publish multiple jobs with equal timestamps → pagination stays stable. |
| C020 Save a job → it appears in saved jobs. | E020 Change a saved job's status → saved view reflects availability. |

## Application submission

| Candidate check | Employer check |
|---|---|
| C021 Apply with a selected resume → confirmation identifies the job. | E021 Open the application → selected resume matches. |
| C022 Apply without an optional cover note → submission succeeds if allowed. | E022 Read the application → no invented cover note appears. |
| C023 Submit required answers → confirmation appears. | E023 View the application → answers match submitted values. |
| C024 Try submitting the same job twice → receive a clear duplicate result. | E024 Check the pipeline → one application exists. |
| C025 Submit after a job closes → receive an unavailable result. | E025 Close the job during submission → no new application is accepted. |
| C026 Submit with a failed network response → preserve the draft. | E026 Check the pipeline after recovery → reconcile whether a record was created. |
| C027 Apply through the public form → retain tracking ID. | E027 Open the pipeline → public application is present. |
| C028 Apply while signed in → see it in My Applications. | E028 Receive the configured new-application notification. |
| C029 Apply to two jobs at one company → see two distinct entries. | E029 Open both applications → each has the correct job ID. |
| C030 Apply to an auto-shortlisted job → see its actual initial stage. | E030 Inspect history → initial stage is explained as automated if applicable. |

## Pipeline and notes

| Candidate check | Employer check |
|---|---|
| C031 After shortlisting, reload → see the selected job's stage. | E031 Shortlist a specific application → only that application changes. |
| C032 With two applications at one company → each stage remains independent. | E032 Move the older application → the newer one is unchanged. |
| C033 After a stage change → timeline shows the transition. | E033 Check history → actor and previous stage match the change. |
| C034 Receive a stage notification → its link opens the correct application area. | E034 Change a stage once → only one notification is generated. |
| C035 Refresh after a failed change → original stage remains. | E035 Simulate a rejected transition → card returns to its prior stage. |
| C036 Withdraw an eligible application → it leaves active views. | E036 Refresh the pipeline → withdrawal is represented according to policy. |
| C037 Open a terminal application → show its terminal state. | E037 Attempt a disallowed move → display the rejection and retain state. |
| C038 View two applications with different notes → notes stay separate. | E038 Add a note to the older application → it appears only there. |
| C039 View a multi-round interview stage → display its exact label. | E039 Move between rounds → preserve the canonical stage value. |
| C040 Reload after rapid stage changes → show the final committed state. | E040 Check concurrent edits → history reflects committed order. |

## Matching and search

| Candidate check | Employer check |
|---|---|
| C041 Save a skill synonym → profile retains the entered label. | E041 Compare normalized matching → equivalent skills match consistently. |
| C042 Remove a required skill → no longer show it as explicit evidence. | E042 Refresh score → missing evidence is explained. |
| C043 Add a preferred skill → profile saves it. | E043 Review scoring → preferred and required evidence are distinguishable if configured. |
| C044 View a recommendation → show its source job. | E044 Open the same job → details match the recommendation. |
| C045 Change location preference → refreshed recommendations use it. | E045 Edit job location → matching uses the current saved location. |
| C046 Upload a revised resume → show the new version. | E046 Rescore the selected application → use the intended resume policy. |
| C047 View a low-evidence profile → show uncertainty if supported. | E047 Inspect the score explanation → do not invent missing evidence. |
| C048 Request correction of a profile field → save the correction. | E048 Refresh search → show corrected fields. |
| C049 Compare scores for two jobs → each belongs to the right job. | E049 Open score details → job-specific inputs are identifiable. |
| C050 View a newly updated score → show the latest result. | E050 Run rescore twice on unchanged inputs → deterministic output where promised. |

## Interviews

| Candidate check | Employer check |
|---|---|
| C051 View available slots for the selected job → list only eligible times. | E051 Publish availability → candidate sees the matching slot. |
| C052 Book a slot for one of two jobs → correct application is linked. | E052 Open the booked interview → correct job appears. |
| C053 Book a slot → it is no longer available to another candidate. | E053 Refresh availability → booked slot cannot be selected. |
| C054 Attempt overlapping bookings → only valid bookings persist. | E054 Check the calendar → no overlapping candidate bookings remain. |
| C055 Book from an early stage → timeline reflects the interview transition. | E055 Open pipeline → stage and history agree. |
| C056 Request a reschedule → display pending status. | E056 Respond to the request → candidate sees the confirmed outcome. |
| C057 Open an invite after rescheduling → time is current. | E057 Download the calendar invite → event time matches the saved interview. |
| C058 Cancel an interview → remove it from upcoming appointments. | E058 Refresh calendar → slot follows the cancellation policy. |
| C059 View times across time zones → same instant is displayed locally. | E059 Compare calendar times → both views refer to the same instant. |
| C060 Complete an interview → show the resulting status. | E060 Submit feedback → scorecard persists for the intended interview. |

## Assessments

| Candidate check | Employer check |
|---|---|
| C061 Open an assigned quiz → see its questions. | E061 Create a quiz → saved questions appear in its preview. |
| C062 Answer each question → selected answers remain visible. | E062 Review a submitted quiz → answers match the submission. |
| C063 Submit a completed quiz → receive the expected score visibility. | E063 Review automatic grading → score matches the answer key. |
| C064 Open a take-home assignment → see instructions. | E064 Assign a take-home test to the selected application. |
| C065 Submit a valid work link → status becomes submitted. | E065 Open the submission → link is available for review. |
| C066 Attempt an empty quiz submission → receive a clear validation result. | E066 Check the submission → incomplete work is not graded as complete. |
| C067 View a due date → display the saved deadline. | E067 Edit an assignment deadline → candidate sees the new date. |
| C068 Submit after the deadline → follow the agreed late policy. | E068 Review a late submission → its status is identifiable. |
| C069 View a shared result → display the published score and feedback. | E069 Publish a reviewed result → candidate receives the shared values. |
| C070 Refresh after assignment → see one assignment per intended application. | E070 Repeat assignment → avoid duplicate notices or unintended deadline changes. |

## Offers

| Candidate check | Employer check |
|---|---|
| C071 Open a released offer → show its role and compensation. | E071 Release an approved offer → it appears for the intended candidate. |
| C072 Review joining date → match the saved date. | E072 Enter a joining date → candidate sees the same calendar date. |
| C073 Accept a released offer → status becomes Accepted. | E073 Refresh offers → show the acceptance once. |
| C074 Decline a released offer → status becomes Declined. | E074 Refresh the pipeline → apply the agreed decline stage. |
| C075 Repeat acceptance after a timeout → reconcile the existing result. | E075 Check openings → one accepted hire consumes one opening. |
| C076 Accept when the last opening is taken → receive a clear outcome. | E076 Verify concurrent acceptances cannot overfill the job. |
| C077 View a revoked offer → show its revoked status. | E077 Revoke a released offer → candidate sees the change. |
| C078 Open an older offer → it remains discoverable. | E078 Browse more than 50 offers → older records remain reachable. |
| C079 Review compensation details → see only recorded components. | E079 Compare offer details → displayed amounts match persisted values. |
| C080 After a failed response → keep other offer changes intact. | E080 Check offer history → show the actual committed decision. |

## Onboarding and documents

| Candidate check | Employer check |
|---|---|
| C081 After acceptance → see the intended onboarding tasks. | E081 Open the hired application → tasks belong to that application. |
| C082 Complete a candidate-owned task → progress updates. | E082 Refresh the checklist → the same task is complete. |
| C083 View HR-owned tasks → show the responsible role. | E083 Complete an HR task → candidate sees the updated status. |
| C084 Upload a requested document → status becomes Uploaded. | E084 Open the request → uploaded file is available to review. |
| C085 Receive a rejection → see the review reason. | E085 Reject with a reason → the reason persists. |
| C086 Upload a corrected document → status returns to Uploaded. | E086 Review the replacement → use the latest file. |
| C087 View two hires → keep their task lists separate. | E087 Open each hire → no tasks are mixed between applications. |
| C088 Refresh after upload → preserve the file and status. | E088 Verify a document → candidate sees Verified. |
| C089 Complete the last required task → progress reflects actual tasks. | E089 Compare progress → count completed tasks rather than offer status. |
| C090 Retry an interrupted upload → see a clear outcome. | E090 Check requests → do not create duplicate tasks or documents. |

## Messages and notifications

| Candidate check | Employer check |
|---|---|
| C091 Receive an employer message → it appears in the intended thread. | E091 Send an in-app message → candidate sees the saved text. |
| C092 Reply to a recruiter → employer sees the reply. | E092 Open the thread → the reply has the candidate sender label. |
| C093 Switch organizations → show the selected conversation. | E093 Send to one candidate → other conversations remain unchanged. |
| C094 Read a notification → unread count updates. | E094 Mark a notification read → badge reflects the saved state. |
| C095 Open a message link → navigate to the correct portal area. | E095 Send an invite → candidate can open the matching invite. |
| C096 Accept an invite → show the recorded response. | E096 Refresh the invite → show the candidate's decision. |
| C097 Decline an invite → show the recorded response. | E097 Refresh outreach → show the decline once. |
| C098 Load older messages → keep chronological order. | E098 Review a long thread → older pages remain accessible. |
| C099 Retry after a delivery error → reconcile the saved message. | E099 Check external delivery status → do not duplicate the in-app message. |
| C100 Open a notification after reload → destination still works. | E100 Replay a background event → deliver at most one notice per intended event. |
