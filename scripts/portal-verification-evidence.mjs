// Review notes for the priority workbook. Each line is rank, evidence level,
// source key, observed implementation and the remaining acceptance check.
export const locations = {
  cv: "src/pages/CandidateCvBuilderPage.tsx",
  vault: "src/pages/CandidateResumeVaultPage.tsx",
  candidate: "src/pages/CandidatePages.tsx",
  toolkit: "src/pages/CandidateToolkitPage.tsx",
  assistant: "src/pages/CandidateAssistantPage.tsx",
  interview: "src/pages/CandidateInterviewCenterPage.tsx",
  settings: "src/pages/CandidateSettingsPage.tsx",
  assessment: "src/pages/AssessmentsPage.tsx",
  onboard: "src/pages/OnboardingPage.tsx",
  profile: "src/pages/PublicProfilePage.tsx",
  crms: "server/src/routes/crms.ts",
  alert: "server/src/services/jobAlerts.ts",
  employer: "src/pages/EmployerPages.tsx",
  career: "src/pages/PublicCareerPage.tsx",
  search: "src/pages/AdvancedSearchPage.tsx",
  whatsapp: "src/pages/WhatsAppCrmPage.tsx",
  automation: "src/pages/EmployerAutomationsPage.tsx",
  pools: "src/pages/TalentPoolsPage.tsx",
  offers: "src/pages/EmployerOffersPage.tsx",
  referrals: "src/pages/EmployerReferralsPage.tsx",
  placements: "src/pages/EmployerPlacementsPage.tsx",
  esettings: "src/pages/EmployerSettingsPage.tsx",
  ingestion: "src/pages/EmployerIngestionPage.tsx",
  enterprise: "src/pages/EnterprisePage.tsx",
  analytics: "src/pages/AdminManagementPages.tsx",
};

export const deliveryEvidence = {
  C26: ["src/components/CandidateSavedSearches.tsx", "Saved searches now store and restore the keyword, location, filters and sort through the candidate workspace API. Input validation and database persistence were tested.", "Save and restore a search from a second signed-in browser."],
  C27: ["src/components/CandidateReferrals.tsx", "Candidates can record referrals and view employer-recorded status and bonuses. Hiring stage changes update linked referrals. The database transition test passed.", "Verify a referral link through application, employer bonus update and recorded payment status. Payment processing remains external."],
  C34: ["src/pages/CandidateToolkitPage.tsx", "External applications now sync through the API and support importing previous local entries. The tracker screen and database stage persistence were checked.", "Verify add, update and reload in a second signed-in browser."],
  C41: ["src/components/VideoInterviewPractice.tsx", "Video practice provides local recording, playback and optional feedback on a written reflection. The practice controls rendered in preview.", "Test camera and microphone recording on supported devices and feedback with a configured AI provider."],
  C44: ["src/components/CareerPlanWorkspace.tsx", "A persistent career plan supports target roles, dates and editable milestones. Plan and progress snapshots passed the database test.", "Verify saving and revisiting a role-specific plan in the candidate interface."],
  C53: ["src/components/RecruitmentCommunity.tsx", "Candidates can open the community and the database test created a post and reply. The candidate community screen rendered.", "Verify posting and replying from two separate test candidate accounts."],
  C55: ["src/components/CareerPlanWorkspace.tsx", "Career plans persist milestones and progress snapshots. Autonomous career actions remain unverified.", "Verify reviewed assistant actions and follow-through across sessions."],
  C59: ["src/components/CareerPlanWorkspace.tsx", "Saved plan updates retain milestone counts and profile skill snapshots. The database test checked a snapshot.", "Verify longitudinal measures across multiple periods."],
  C60: ["src/components/CareerPlanWorkspace.tsx", "The candidate can maintain a persistent plan and view progress history. Continuous agent actions remain unverified.", "Verify an approved follow-through action across sessions."],
  E13: ["src/components/ApplicationCheckIn.tsx", "Employers can request role interest and candidates can respond on the linked application. The check-in data lifecycle passed a database test.", "Exercise the request, response and review in two test accounts."],
  E14: ["src/components/ApplicationCheckIn.tsx", "A check-in can request a candidate-reported notice period and display it to the employer. The database test checked the response.", "Verify the full two-account flow. Independent notice-period verification remains open."],
  E15: ["src/components/ApplicationCheckIn.tsx", "A check-in can request expected compensation with currency and display the response for review.", "Verify the two-account flow and any required independent salary verification."],
  E22: ["src/components/ScreeningQuestions.tsx", "Public and signed-in application forms now collect role questions. Server validation and question snapshots passed tests, and employers can view saved answers.", "Submit a test application with questions and verify its answers in the employer profile."],
  E33: ["src/components/CandidateReferrals.tsx", "Linked referral statuses now follow interview, hire and rejection stages. A database test verified the hired transition.", "Verify the complete referral journey and employer bonus update."],
  E39: ["src/components/EmployerHiringPlanner.tsx", "The planner records spend by job and calculates cost per current hire. Calculation tests and the employer planner preview passed.", "Save costs for a test job and compare the result with its recorded hires."],
  E40: ["src/components/EmployerHiringPlanner.tsx", "The planner estimates interview capacity against a target using editable assumptions. The formula and employer preview passed checks.", "Save and reload a test plan and verify the capacity result."],
  E53: ["src/pages/EmployerCommunityPage.tsx", "The employer team community screen rendered and the database test created a post with a reply.", "Verify posting and replying from two test team accounts."],
};

export const candidate = `1|P|cv|Template editor, ATS checks and DOCX download are wired.|Verify a generated document with representative resume content.
2|P|vault|Upload calls the resume upload endpoint and displays parsed fields.|Upload PDF and DOCX and compare extracted fields with each source.
3|N|-|Google and email registration were not independently verified.|Confirm both registration methods against the intended setup.
4|P|vault|The tailoring modal requests AI suggestions for a target role.|Confirm usable edits are returned and can be saved.
5|P|candidate|Marketplace has keyword, location, work mode, salary and other filters.|Check matching and empty results with representative listings.
6|P|candidate|Easy apply selects a job and resume before submitting.|Submit once in a test environment and confirm both portals show the application.
7|P|candidate|The profile page edits candidate details and preferences.|Save a test profile and reload it in both portals.
8|N|-|A complete candidate opt-in flow for the Live Talent Network was not established.|Verify explicit opt-in and resulting employer discovery.
9|P|candidate|Profile preference controls include availability and salary fields.|Save preferences and confirm they persist and inform matching.
10|P|candidate|The profile displays and edits notice period and availability.|Save and reload availability with a test profile.
11|P|toolkit|The digest tab requests personalized jobs from the digest endpoint.|Compare returned jobs with a test profile and live listings.
12|P|toolkit|The alerts tab exposes a WhatsApp preference.|Confirm a matching job reaches a configured test WhatsApp account.
13|P|candidate|Job cards open a match view and calculate explicit skill overlap.|Compare the result with known profile and job skills.
14|P|candidate|Application details request and display status history.|Confirm a stage change appears in both portals after reload.
15|N|-|A candidate WhatsApp pre-screening conversation was not established.|Verify a complete test conversation and recorded result.
16|P|interview|Interview center connects to the slot selection workflow.|Book a slot for a test application and confirm both calendars.
17|P|interview|The interview center exposes calendar downloads.|Verify reminder delivery at the intended time.
18|N|-|Visibility and privacy controls were outside functional verification scope.|Obtain a separate review before marking complete.
19|N|-|Account and data deletion were outside functional verification scope.|Obtain a separate review before marking complete.
20|P|cv|The CV builder calculates an ATS checklist and score.|Check score changes and document output with known inputs.
21|P|toolkit|AI Coach includes a mock interview prompt.|Verify a complete interview preparation session with the configured provider.
22|P|toolkit|The mock interview prompt requests realistic questions.|Verify generated questions for a specified role.
23|P|vault|The resume vault offers job-targeted AI tailoring.|Confirm generated changes can be reviewed and saved as a version.
24|P|toolkit|The coach sends a cover-letter prompt to the AI endpoint.|Check the generated letter against a test job and profile.
25|P|toolkit|The calculator responds to CTC and bonus inputs.|Validate calculation results against the applicable tax rules.
26|P|candidate|Marketplace stores saved jobs and offers job alerts.|Verify saved searches can be restored with all requested filters.
27|N|-|A candidate reward earning and payout flow was not established.|Define and verify referral eligibility, tracking and rewards.
28|P|toolkit|The coach offers a language selector for AI prompts.|Verify the entire candidate interface in each required language.
29|P|toolkit|The coach includes a skills-gap prompt.|Check the analysis against known profile and job skills.
30|P|toolkit|The coach provides a text mock-interview prompt.|Verify question, answer and feedback across a full session.
31|P|assistant|The career assistant calls the career-assistant endpoint.|Verify a complete response with the configured AI provider.
32|P|toolkit|The passport copies a public profile URL.|Check that the copied URL opens the intended profile.
33|P|vault|The resume vault lists versions and offers default selection.|Create two test versions and verify selection after reload.
34|P|toolkit|External applications are stored in browser storage with stage controls.|Verify add, stage change and reload in a fresh browser session.
35|P|toolkit|Job alerts are connected to in-app notifications.|Verify both email and web delivery with test messages.
36|P|toolkit|Refresh Availability calls the availability endpoint.|Confirm the updated activity appears to a test employer.
37|P|toolkit|The alerts tab loads the personalized job digest.|Verify relevance and refresh after a matching job is published.
38|P|interview|The interview center offers a pending-reschedule action.|Confirm the employer receives the request and resolves a new time.
39|P|toolkit|Salary insights request platform salary ranges.|Verify results against a known sample of job salaries.
40|P|toolkit|Voice input uses browser speech recognition for coach prompts.|Verify a full voice mock interview on a supported device.
41|N|-|A video mock-interview deliverable was not established.|Provide and verify video capture, feedback and playback.
42|P|assessment|Candidates can open and submit assigned assessments.|Verify scoring and the meaning of verified results with a test assignment.
43|P|toolkit|Passport can export JSON and copy its public profile URL.|Compare exported fields and the public page with the saved profile.
44|P|toolkit|The coach requests a 90-day career roadmap.|Verify the roadmap uses the candidate's actual goals and skills.
45|P|settings|Settings expose candidate visibility modes.|Confirm the intended passive-seeking experience with the product owner.
46|N|-|Confidential search was outside functional verification scope.|Obtain a separate review before marking complete.
47|P|toolkit|The coach includes salary negotiation prompts.|Verify a useful coaching response using a test offer.
48|P|toolkit|The coach offers several regional language prompts.|Verify generated answers in each required regional language.
49|P|toolkit|The skills-gap prompt requests learning resources.|Check the relevance and availability of recommended resources.
50|P|candidate|Profile editing includes certification and credential fields.|Save, edit and reload a test credential.
51|P|candidate|Candidate offers have a dedicated route and view.|Accept a test offer and confirm its recorded state.
52|P|onboard|Candidate onboarding shows tasks and document upload controls.|Upload a test document and confirm employer review.
53|N|-|A multi-user candidate career community was not established.|Define and verify membership, posts and replies.
54|N|-|Native candidate app binaries were not established.|Provide Android and iOS builds and run device acceptance tests.
55|P|assistant|The assistant responds to direct career prompts.|Verify sustained agent actions and user review across sessions.
56|N|-|A cross-border opportunity workflow was not established.|Define supported countries and verify eligibility and job discovery.
57|P|toolkit|Salary insights use platform job data and indicative currency equivalents.|Verify country coverage and currency data with agreed sources.
58|P|toolkit|The passport exports a portable JSON file.|Verify a documented external profile API and consumer.
59|N|-|Long-term career intelligence was not established.|Define longitudinal measures and verify them over multiple periods.
60|P|assistant|The assistant supports individual career conversations.|Verify continuous career plans, updates and follow-through.`;

export const employer = `1|P|employer|Job creation has a requisition form and publish controls.|Publish a test job and confirm the candidate listing.
2|P|career|A public career page loads organization information and jobs.|Verify branding and publication for a test organization.
3|N|-|Employer registration and verification were not independently verified.|Confirm the complete onboarding and verification process.
4|P|employer|Job creation calls job generation and description suggestion endpoints.|Verify a generated description can be edited and saved.
5|P|career|Public career pages link to public job application routes.|Open a shared link and complete a test application.
6|P|employer|Dashboard and pipeline display recruitment records and stages.|Check dashboard counts against a test dataset.
7|P|employer|Application cards support selected-application stages and notes.|Change a test application and confirm the candidate timeline.
8|P|ingestion|The ingestion page describes CV ingestion and re-evaluation.|Parse a representative CV and compare extracted fields.
9|P|employer|Matching and application profiles show candidate match information.|Check ranking with known job and candidate data.
10|P|search|Search sends keyword and filter criteria to the candidate search API.|Run matching and nonmatching searches with known candidates.
11|P|search|Candidate search displays discoverable candidate profiles.|Verify the opted-in network workflow with a test candidate.
12|P|whatsapp|WhatsApp CRM includes contacts, messages and AI drafts.|Complete qualification with a configured test conversation.
13|P|employer|The communication center supports candidate messages.|Verify an interest request and the recorded candidate response.
14|P|employer|Candidate application profiles display notice period.|Define and verify confirmation of the candidate's notice period.
15|P|search|Search supports salary criteria in the request.|Verify an explicit salary confirmation workflow.
16|P|employer|Interview controls support scheduling and published slots.|Book and reschedule a test interview across both portals.
17|P|employer|The Kanban board renders applications and opens their detail drawer.|Move a test application and verify the persisted stage in both portals.
18|P|employer|Pipeline controls allow a recruiter to review and change a stage.|Verify the human review step for an AI shortlist.
19|P|employer|Job management exposes status controls for requisitions.|Verify deadline expiry and manual closure with test jobs.
20|P|assessment|The employer assessment page supports creating and reviewing tests.|Verify the advanced AI screening criteria and review flow.
21|P|assessment|The assessment page lists assignments and reviews submissions.|Verify a readiness dashboard across a candidate's requirements.
22|P|employer|Job creation includes screening question fields.|Verify custom questions are saved and answered during application.
23|P|employer|Candidate QA calls question-generation endpoints.|Verify generated questions against a representative job.
24|P|employer|The interview page includes structured scorecard controls.|Submit and reload a test scorecard.
25|P|employer|Interview feedback can be submitted from the scorecard view.|Verify automated collection and reminders.
26|P|employer|The jobs response inbox offers bulk stage actions.|Run a bulk action on test applications and compare results.
27|P|esettings|Email template and delivery-log controls are available.|Verify automated messages reach a configured test recipient.
28|P|automation|Workflow rules can be entered and saved.|Verify a saved rule executes on a test event.
29|P|pools|Talent pool creation calls the talent-pools API.|Create a test pool and verify its membership.
30|P|search|Search can find profiles and retain searches.|Verify rediscovery of a previously considered test candidate.
31|P|analytics|The employer analytics page displays hiring funnel measures.|Compare funnel totals with a known application dataset.
32|N|-|Team collaboration and permissions were outside functional verification scope.|Obtain a separate review before marking complete.
33|P|referrals|Referral management lists records and supports referral links.|Track a test referral through to its outcome.
34|P|employer|Interview events provide calendar download links.|Verify direct Google and Outlook synchronization.
35|P|whatsapp|WhatsApp CRM provides messaging controls; email settings expose templates.|Verify delivery through both configured providers.
36|P|offers|Offer creation and document download controls are present.|Generate and inspect a test offer letter.
37|P|offers|Offer status updates are connected to the offer API.|Accept a test offer as candidate and confirm employer status.
38|P|onboard|Onboarding tasks are displayed and can be updated.|Verify scheduled joining reminders reach a test candidate.
39|P|placements|Placement analytics is available for closed roles.|Verify recruitment cost inputs and cost-per-hire calculations.
40|N|-|A dedicated hiring feasibility analysis was not established.|Define inputs and verify feasibility results for a test requisition.
41|P|assessment|Employers can create assessments and assign them to applicants.|Verify role-specific assessment selection and scoring.
42|P|assessment|Assessment assignment and candidate submission are connected.|Complete a test assignment and verify review results.
43|P|assessment|Employers can review and grade submissions.|Verify the skill evidence and verification criteria for a test candidate.
44|P|career|An organization career page is served by a public slug.|Verify custom-domain publishing with a configured domain.
45|P|pools|The talent-pool page creates and lists pools.|Verify ongoing membership and rediscovery for an evergreen pool.
46|N|-|Confidential recruitment was outside functional verification scope.|Obtain a separate review before marking complete.
47|P|placements|Placement views include CTC benchmarking labels.|Verify benchmark calculations against an agreed dataset.
48|N|-|A complete multilingual recruiter interface was not established.|Verify all required workflows in each supported language.
49|N|-|A working HRMS or HRIS provider connection was not established.|Verify a configured provider and record synchronization.
50|N|-|A working background-verification provider was not established.|Verify a configured test provider and status updates.
51|N|-|A working e-signature provider was not established.|Verify a signed test document through the chosen provider.
52|P|onboard|Employer onboarding shows tasks and document review controls.|Complete a test onboarding journey across both portals.
53|N|-|A multi-user employer talent community was not established.|Define and verify membership and community interactions.
54|N|-|Native recruiter app binaries were not established.|Provide Android and iOS builds and run device acceptance tests.
55|P|employer|Matching and question-generation tools support recruiter work.|Define and verify the advanced copilot's complete workflow.
56|N|-|A complete international recruitment workflow was not established.|Define supported regions and verify cross-border hiring steps.
57|N|-|Predictive hiring analytics was not established.|Define a prediction target and validate results on historical data.
58|N|-|Enterprise API and webhook product acceptance was not established.|Verify documented API operations and event delivery to a test consumer.
59|N|-|Enterprise SSO and SCIM were outside functional verification scope.|Obtain a separate review before marking complete.
60|P|automation|Workflow rules can be stored from the automation studio.|Verify a complete agent-driven workflow with review and recorded outcomes.`;
