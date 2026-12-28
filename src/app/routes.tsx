import { Suspense, lazy, type ReactNode } from "react"
import {
  Link,
  Navigate,
  Outlet,
  createBrowserRouter,
  isRouteErrorResponse,
  useRouteError,
} from "react-router"
import AppShell from "./shells"
import { PageSkeleton } from "../components/MotionPrimitives"
import { getDashboardPathForRole, useAuth } from "../context/AuthContext"
import { RegisterPage, SimpleAuthPage } from "../pages/AuthPages"
import { PublicHomePage } from "../pages/PublicHomePage"

const PublicJobPage = lazy(() => import("../pages/PublicJobPage").then((m) => ({ default: m.PublicJobPage })))
const PublicCareerPage = lazy(() => import("../pages/PublicCareerPage").then((m) => ({ default: m.PublicCareerPage })))
const PublicProfilePage = lazy(() => import("../pages/PublicProfilePage").then((m) => ({ default: m.PublicProfilePage })))
const PublicApplyPage = lazy(() => import("../pages/PublicApplyPage").then((m) => ({ default: m.PublicApplyPage })))
const PublicStatusPage = lazy(() => import("../pages/PublicStatusPage").then((m) => ({ default: m.PublicStatusPage })))
const PublicReferPage = lazy(() => import("../pages/EmployerReferralsPage").then((m) => ({ default: m.PublicReferPage })))
const BrandDemoPage = import.meta.env.DEV && lazy(() => import("../pages/BrandDemoPage").then((m) => ({ default: m.BrandDemoPage })))
const EditorialDemo = import.meta.env.DEV && lazy(() => import("../pages/demo/EditorialDemo"))
const DeskDemo = import.meta.env.DEV && lazy(() => import("../pages/demo/DeskDemo"))
const EmployerReferralsPage = lazy(() => import("../pages/EmployerReferralsPage").then((m) => ({ default: m.EmployerReferralsPage })))
const EmployerIngestionPage = lazy(() => import("../pages/EmployerIngestionPage").then((m) => ({ default: m.EmployerIngestionPage })))
const EmployerDashboard = lazy(() => import("../pages/EmployerPages").then((m) => ({ default: m.EmployerDashboard })))
const JobsPage = lazy(() => import("../pages/EmployerPages").then((m) => ({ default: m.JobsPage })))
const CreateJobPage = lazy(() => import("../pages/EmployerPages").then((m) => ({ default: m.CreateJobPage })))
const CandidatesPage = lazy(() => import("../pages/EmployerPages").then((m) => ({ default: m.CandidatesPage })))
const CandidateProfilePage = lazy(() => import("../pages/EmployerPages").then((m) => ({ default: m.CandidateProfilePage })))
const MatchingPage = lazy(() => import("../pages/EmployerPages").then((m) => ({ default: m.MatchingPage })))
const PipelinePage = lazy(() => import("../pages/EmployerPages").then((m) => ({ default: m.PipelinePage })))
const CommunicationPage = lazy(() => import("../pages/EmployerPages").then((m) => ({ default: m.CommunicationPage })))
const InterviewsPage = lazy(() => import("../pages/EmployerPages").then((m) => ({ default: m.InterviewsPage })))

const CandidateDashboard = lazy(() => import("../pages/CandidatePages").then((m) => ({ default: m.CandidateDashboard })))
const MarketplacePage = lazy(() => import("../pages/CandidatePages").then((m) => ({ default: m.MarketplacePage })))
const CandidateApplicationsPage = lazy(() => import("../pages/CandidatePages").then((m) => ({ default: m.CandidateApplicationsPage })))
const CandidateMessagesPage = lazy(() => import("../pages/CandidateMessagesPage").then((m) => ({ default: m.CandidateMessagesPage })))
const CandidateProfileSelfPage = lazy(() => import("../pages/CandidatePages").then((m) => ({ default: m.CandidateProfileSelfPage })))
const CandidateOffersPage = lazy(() => import("../pages/CandidatePages").then((m) => ({ default: m.CandidateOffersPage })))

const AdminDashboard = lazy(() => import("../pages/AdminPages").then((m) => ({ default: m.AdminDashboard })))
const OpportunityRadarPage = lazy(() => import("../pages/CandidateFeaturePages").then((m) => ({ default: m.OpportunityRadarPage })))
const CompanyIntelligencePage = lazy(() => import("../pages/CandidateFeaturePages").then((m) => ({ default: m.CompanyIntelligencePage })))
const ApplicationStudioPage = lazy(() => import("../pages/CandidateFeaturePages").then((m) => ({ default: m.ApplicationStudioPage })))
const UxAnalysisPage = lazy(() => import("../pages/UxAnalysisPage").then((m) => ({ default: m.UxAnalysisPage })))
const AgentControlCenterPage = lazy(() => import("../pages/AgentControlCenterPage").then((m) => ({ default: m.AgentControlCenterPage })))
const BillingPage = lazy(() => import("../pages/BillingPage").then((m) => ({ default: m.BillingPage })))
const EnterprisePage = lazy(() => import("../pages/EnterprisePage").then((m) => ({ default: m.EnterprisePage })))
const OutreachCampaignPage = lazy(() => import("../pages/OutreachCampaignPage").then((m) => ({ default: m.OutreachCampaignPage })))
const CandidateResumeVaultPage = lazy(() => import("../pages/CandidateResumeVaultPage").then((m) => ({ default: m.CandidateResumeVaultPage })))
const CandidateCvBuilderPage = lazy(() => import("../pages/CandidateCvBuilderPage").then((m) => ({ default: m.CandidateCvBuilderPage })))
const CandidateCareerHubPage = lazy(() => import("../pages/CandidateCareerHubPage").then((m) => ({ default: m.CandidateCareerHubPage })))
const CandidateAssistantPage = lazy(() => import("../pages/CandidateAssistantPage").then((m) => ({ default: m.CandidateAssistantPage })))
const CandidateInterviewCenterPage = lazy(() => import("../pages/CandidateInterviewCenterPage").then((m) => ({ default: m.CandidateInterviewCenterPage })))
const CandidateSettingsPage = lazy(() => import("../pages/CandidateSettingsPage").then((m) => ({ default: m.CandidateSettingsPage })))
const CandidateToolkitPage = lazy(() => import("../pages/CandidateToolkitPage").then((m) => ({ default: m.CandidateToolkitPage })))
const EmployerOffersPage = lazy(() => import("../pages/EmployerOffersPage").then((m) => ({ default: m.EmployerOffersPage })))
const EmployerPlacementsPage = lazy(() => import("../pages/EmployerPlacementsPage").then((m) => ({ default: m.EmployerPlacementsPage })))
const EmployerCommunityPage = lazy(() => import("../pages/EmployerCommunityPage").then((m) => ({ default: m.EmployerCommunityPage })))
const EmployerComparePage = lazy(() => import("../pages/EmployerComparePage").then((m) => ({ default: m.EmployerComparePage })))
const EmployerAutomationsPage = lazy(() => import("../pages/EmployerAutomationsPage").then((m) => ({ default: m.EmployerAutomationsPage })))
const EmployerSettingsPage = lazy(() => import("../pages/EmployerSettingsPage").then((m) => ({ default: m.EmployerSettingsPage })))
const WhatsAppCrmPage = lazy(() => import("../pages/WhatsAppCrmPage").then((m) => ({ default: m.WhatsAppCrmPage })))
const AssessmentsPage = lazy(() => import("../pages/AssessmentsPage").then((m) => ({ default: m.AssessmentsPage })))
const OnboardingPage = lazy(() => import("../pages/OnboardingPage").then((m) => ({ default: m.OnboardingPage })))
const TalentPoolsPage = lazy(() => import("../pages/TalentPoolsPage").then((m) => ({ default: m.TalentPoolsPage })))
const AdminAuditLogsPage = lazy(() => import("../pages/AdminManagementPages").then((m) => ({ default: m.AdminAuditLogsPage })))
const AdminIntegrationsPage = lazy(() => import("../pages/AdminManagementPages").then((m) => ({ default: m.AdminIntegrationsPage })))
const AdminSecurityPage = lazy(() => import("../pages/AdminManagementPages").then((m) => ({ default: m.AdminSecurityPage })))
const AdminUsersPage = lazy(() => import("../pages/AdminManagementPages").then((m) => ({ default: m.AdminUsersPage })))
const AnalyticsPage = lazy(() => import("../pages/AdminManagementPages").then((m) => ({ default: m.AnalyticsPage })))
const AdminGlobalSettingsPage = lazy(() => import("../pages/AdminPlatformConsoles").then((m) => ({ default: m.AdminGlobalSettingsPage })))
const AdminOrganizationsPage = lazy(() => import("../pages/AdminPlatformConsoles").then((m) => ({ default: m.AdminOrganizationsPage })))
const AdminSubscriptionsPage = lazy(() => import("../pages/AdminPlatformConsoles").then((m) => ({ default: m.AdminSubscriptionsPage })))
const AdminInterviewsPage = lazy(() => import("../pages/AdminInterviewsPage").then((m) => ({ default: m.AdminInterviewsPage })))

const NetworkPage = lazy(() => import("../pages/NetworkPage"))
const AgencyPortalPage = lazy(() => import("../pages/AgencyPortalPage").then((m) => ({ default: m.AgencyPortalPage })))
const CollegePortalPage = lazy(() => import("../pages/CollegePortalPage").then((m) => ({ default: m.CollegePortalPage })))
const PartnerPortalPage = lazy(() => import("../pages/PartnerPortalPage").then((m) => ({ default: m.PartnerPortalPage })))
const PlatformOpsConsolePage = lazy(() => import("../pages/PlatformOpsConsolePage").then((m) => ({ default: m.PlatformOpsConsolePage })))

function LazyRoute({ children }: { children: ReactNode }) {
  return <Suspense fallback={<PageSkeleton />}>{children}</Suspense>
}

function NotFoundPage() {
  return (
    <div className="min-h-screen flex flex-col items-center justify-center bg-slate-50 px-4 text-center">
      <h1 className="text-3xl font-extrabold text-slate-900">404 · Page Not Found</h1>
      <p className="text-sm text-slate-600 mt-2">
        The page you requested does not exist or has been moved.
      </p>
      <Link to="/" className="btn btn-primary mt-5">
        Return to Home
      </Link>
    </div>
  )
}

const EMPLOYER_ROLES = [
  "RECRUITER",
  "HIRING_MANAGER",
  "INTERVIEWER",
  "COMPANY_ADMIN",
  "SUPER_ADMIN",
]

const EMPLOYER_OPS_ROLES = [
  "RECRUITER",
  "HIRING_MANAGER",
  "COMPANY_ADMIN",
  "SUPER_ADMIN",
]

const EMPLOYER_ADMIN_ROLES = ["COMPANY_ADMIN", "SUPER_ADMIN"]

const CANDIDATE_ROLES = ["CANDIDATE", "SUPER_ADMIN"]

const ADMIN_ROLES = ["SUPER_ADMIN"]

const ECOSYSTEM_ROLES = [
  "CANDIDATE",
  "RECRUITER",
  "HIRING_MANAGER",
  "INTERVIEWER",
  "COMPANY_ADMIN",
  "SUPER_ADMIN",
]

function ProtectedRoute({
  allowedRoles,
  redirectTo,
  children,
}: {
  allowedRoles: string[]
  redirectTo: string
  children: ReactNode
}) {
  const { isLoading, isAuthenticated, user } = useAuth()

  if (isLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 text-slate-600 text-sm font-medium">
        Verifying session...
      </div>
    )
  }

  if (!isAuthenticated || !user) {
    return <Navigate to={redirectTo} replace />
  }

  if (!allowedRoles.includes(user.role)) {
    return <Navigate to={getDashboardPathForRole(user.role)} replace />
  }

  return <>{children}</>
}

/**
 * Route-level error boundary. Without one, any render error dropped the user
 * on React Router's default developer screen.
 */
function RouteErrorPage() {
  const error = useRouteError()
  const message = isRouteErrorResponse(error)
    ? `${error.status} ${error.statusText}`
    : error instanceof Error
      ? error.message
      : "Something went wrong"

  return (
    <div className="min-h-screen flex items-center justify-center bg-[#F8F9FA] px-6">
      <div className="max-w-md w-full bg-white border border-slate-200 rounded-2xl p-8 text-center">
        <h1 className="text-lg font-bold text-slate-900 mb-2">
          This page could not be displayed
        </h1>
        <p className="text-sm text-slate-600 mb-6 break-words">{message}</p>
        <div className="flex items-center justify-center gap-3">
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="px-4 py-2 rounded-lg bg-blue-600 text-white text-sm font-semibold"
          >
            Reload
          </button>
          <Link
            to="/"
            className="px-4 py-2 rounded-lg border border-slate-200 text-sm font-semibold text-slate-700 no-underline"
          >
            Go home
          </Link>
        </div>
      </div>
    </div>
  )
}

export const router = createBrowserRouter([
  { path: "/", element: <PublicHomePage />, errorElement: <RouteErrorPage /> },
  ...(BrandDemoPage && EditorialDemo && DeskDemo
    ? [
        { path: "/demo", errorElement: <RouteErrorPage />, element: <LazyRoute><BrandDemoPage /></LazyRoute> },
        { path: "/demo2", errorElement: <RouteErrorPage />, element: <LazyRoute><EditorialDemo /></LazyRoute> },
        { path: "/demo3", errorElement: <RouteErrorPage />, element: <LazyRoute><DeskDemo /></LazyRoute> },
      ]
    : []),
  { path: "/jobs/:id", errorElement: <RouteErrorPage />, element: <LazyRoute><PublicJobPage /></LazyRoute> },
  { path: "/c/:slug", errorElement: <RouteErrorPage />, element: <LazyRoute><PublicCareerPage /></LazyRoute> },
  { path: "/c/profile/:candidateId", errorElement: <RouteErrorPage />, element: <LazyRoute><PublicProfilePage /></LazyRoute> },
  { path: "/apply/:jobId", errorElement: <RouteErrorPage />, element: <LazyRoute><PublicApplyPage /></LazyRoute> },
  { path: "/status", errorElement: <RouteErrorPage />, element: <LazyRoute><PublicStatusPage /></LazyRoute> },
  { path: "/status/:trackingId", errorElement: <RouteErrorPage />, element: <LazyRoute><PublicStatusPage /></LazyRoute> },
  { path: "/refer", errorElement: <RouteErrorPage />, element: <LazyRoute><PublicReferPage /></LazyRoute> },
  { path: "/login", element: <Navigate to="/?login=1" replace /> },
  { path: "/employer/login", element: <Navigate to="/?login=1" replace /> },
  { path: "/candidate/login", element: <Navigate to="/?login=1" replace /> },
  {
    path: "/employer/register",
    errorElement: <RouteErrorPage />,
    element: <RegisterPage defaultPortal="employer" />,
  },
  {
    path: "/candidate/register",
    errorElement: <RouteErrorPage />,
    element: <RegisterPage defaultPortal="candidate" />,
  },
  {
    path: "/employer/forgot",
    errorElement: <RouteErrorPage />,
    element: <SimpleAuthPage kind="forgot" portal="employer" />,
  },
  {
    path: "/candidate/forgot",
    errorElement: <RouteErrorPage />,
    element: <SimpleAuthPage kind="forgot" portal="candidate" />,
  },
  {
    path: "/agency",
    errorElement: <RouteErrorPage />,
    element: (
      <ProtectedRoute allowedRoles={ECOSYSTEM_ROLES} redirectTo="/?login=1">
        <AppShell portal="employer">
          <LazyRoute><AgencyPortalPage /></LazyRoute>
        </AppShell>
      </ProtectedRoute>
    ),
  },
  {
    path: "/college",
    errorElement: <RouteErrorPage />,
    element: (
      <ProtectedRoute allowedRoles={ECOSYSTEM_ROLES} redirectTo="/?login=1">
        <AppShell portal="employer">
          <LazyRoute><CollegePortalPage /></LazyRoute>
        </AppShell>
      </ProtectedRoute>
    ),
  },
  {
    path: "/partner",
    errorElement: <RouteErrorPage />,
    element: (
      <ProtectedRoute allowedRoles={ECOSYSTEM_ROLES} redirectTo="/?login=1">
        <AppShell portal="employer">
          <LazyRoute><PartnerPortalPage /></LazyRoute>
        </AppShell>
      </ProtectedRoute>
    ),
  },
  {
    path: "/enterprise",
    errorElement: <RouteErrorPage />,
    element: (
      <ProtectedRoute allowedRoles={EMPLOYER_ROLES} redirectTo="/?login=1">
        <AppShell portal="employer">
          <LazyRoute><EnterprisePage /></LazyRoute>
        </AppShell>
      </ProtectedRoute>
    ),
  },
  {
    path: "/employer",
    hydrateFallbackElement: <p role="status" className="p-4">Loading workspace...</p>,
    errorElement: <RouteErrorPage />,
    element: (
      <ProtectedRoute allowedRoles={EMPLOYER_ROLES} redirectTo="/?login=1">
        <AppShell portal="employer">
          <Outlet />
        </AppShell>
      </ProtectedRoute>
    ),
    children: [
      { index: true, element: <LazyRoute><EmployerDashboard /></LazyRoute> },
      { path: "network", element: <LazyRoute><NetworkPage /></LazyRoute> },
      { path: "jobs", element: <LazyRoute><JobsPage /></LazyRoute> },
      { path: "jobs/new", element: <LazyRoute><CreateJobPage /></LazyRoute> },
      { path: "candidates", element: <LazyRoute><CandidatesPage /></LazyRoute> },
      { path: "candidates/:id", element: <LazyRoute><CandidateProfilePage /></LazyRoute> },
      {
        path: "search",
        // Resolve the search screen while the parent verifies the session.
        lazy: async () => ({ Component: (await import("../pages/AdvancedSearchPage")).AdvancedSearchPage }),
      },
      { path: "matching", element: <LazyRoute><MatchingPage /></LazyRoute> },
      { path: "pipeline", element: <LazyRoute><PipelinePage /></LazyRoute> },
      { path: "outreach", element: <LazyRoute><OutreachCampaignPage /></LazyRoute> },
      { path: "whatsapp", element: <LazyRoute><WhatsAppCrmPage /></LazyRoute> },
      { path: "communication", element: <LazyRoute><CommunicationPage /></LazyRoute> },
      { path: "interviews", element: <LazyRoute><InterviewsPage /></LazyRoute> },
      { path: "calendar", element: <LazyRoute><InterviewsPage /></LazyRoute> },
      {
        path: "agents",
        element: (
          <ProtectedRoute allowedRoles={EMPLOYER_OPS_ROLES} redirectTo="/employer">
            <LazyRoute><AgentControlCenterPage /></LazyRoute>
          </ProtectedRoute>
        ),
      },
      {
        path: "billing",
        element: (
          <ProtectedRoute allowedRoles={EMPLOYER_ADMIN_ROLES} redirectTo="/employer">
            <LazyRoute><BillingPage /></LazyRoute>
          </ProtectedRoute>
        ),
      },
      { path: "offers", element: <LazyRoute><EmployerOffersPage /></LazyRoute> },
      { path: "placements", element: <LazyRoute><EmployerPlacementsPage /></LazyRoute> },
      { path: "community", element: <LazyRoute><EmployerCommunityPage /></LazyRoute> },
      { path: "compare", element: <LazyRoute><EmployerComparePage /></LazyRoute> },
      { path: "analytics", element: <LazyRoute><AnalyticsPage portal="employer" /></LazyRoute> },
      {
        path: "automations",
        element: (
          <ProtectedRoute allowedRoles={EMPLOYER_OPS_ROLES} redirectTo="/employer">
            <LazyRoute><EmployerAutomationsPage /></LazyRoute>
          </ProtectedRoute>
        ),
      },
      ...(import.meta.env.DEV ? [{ path: "ux-analysis", element: <LazyRoute><UxAnalysisPage /></LazyRoute> }] : []),
      { path: "referrals", element: <LazyRoute><EmployerReferralsPage /></LazyRoute> },
      { path: "ingestion", element: <LazyRoute><EmployerIngestionPage /></LazyRoute> },
      { path: "assessments", element: <LazyRoute><AssessmentsPage portal="employer" /></LazyRoute> },
      { path: "onboarding", element: <LazyRoute><OnboardingPage portal="employer" /></LazyRoute> },
      { path: "talent-pools", element: <LazyRoute><TalentPoolsPage /></LazyRoute> },
      {
        path: "settings",
        element: (
          <ProtectedRoute allowedRoles={EMPLOYER_ADMIN_ROLES} redirectTo="/employer">
            <LazyRoute><EmployerSettingsPage /></LazyRoute>
          </ProtectedRoute>
        ),
      },
    ],
  },
  {
    path: "/candidate",
    errorElement: <RouteErrorPage />,
    element: (
      <ProtectedRoute allowedRoles={CANDIDATE_ROLES} redirectTo="/?login=1">
        <AppShell portal="candidate">
          <Outlet />
        </AppShell>
      </ProtectedRoute>
    ),
    children: [
      { index: true, element: <LazyRoute><CandidateDashboard /></LazyRoute> },
      { path: "network", element: <LazyRoute><NetworkPage /></LazyRoute> },
      { path: "jobs", element: <LazyRoute><MarketplacePage /></LazyRoute> },
      { path: "radar", element: <LazyRoute><OpportunityRadarPage /></LazyRoute> },
      { path: "companies", element: <LazyRoute><CompanyIntelligencePage /></LazyRoute> },
      { path: "application-studio", element: <LazyRoute><ApplicationStudioPage /></LazyRoute> },
      { path: "applications", element: <LazyRoute><CandidateApplicationsPage /></LazyRoute> },
      { path: "messages", element: <LazyRoute><CandidateMessagesPage /></LazyRoute> },
      { path: "offers", element: <LazyRoute><CandidateOffersPage /></LazyRoute> },
      { path: "profile", element: <LazyRoute><CandidateProfileSelfPage /></LazyRoute> },
      { path: "resume", element: <LazyRoute><CandidateResumeVaultPage /></LazyRoute> },
      { path: "cv-builder", element: <LazyRoute><CandidateCvBuilderPage /></LazyRoute> },
      { path: "career-hub", element: <LazyRoute><CandidateCareerHubPage /></LazyRoute> },
      { path: "assistant", element: <LazyRoute><CandidateAssistantPage /></LazyRoute> },
      { path: "interviews", element: <LazyRoute><CandidateInterviewCenterPage /></LazyRoute> },
      { path: "calendar", element: <LazyRoute><CandidateInterviewCenterPage initialTab="calendar" /></LazyRoute> },
      { path: "assessments", element: <LazyRoute><AssessmentsPage portal="candidate" /></LazyRoute> },
      { path: "onboarding", element: <LazyRoute><OnboardingPage portal="candidate" /></LazyRoute> },
      { path: "toolkit", element: <LazyRoute><CandidateToolkitPage /></LazyRoute> },
      ...(import.meta.env.DEV ? [{ path: "ux-analysis", element: <LazyRoute><UxAnalysisPage /></LazyRoute> }] : []),
      { path: "settings", element: <LazyRoute><CandidateSettingsPage /></LazyRoute> },
    ],
  },
  {
    path: "/admin",
    errorElement: <RouteErrorPage />,
    element: (
      <ProtectedRoute allowedRoles={ADMIN_ROLES} redirectTo="/?login=1">
        <AppShell portal="admin">
          <Outlet />
        </AppShell>
      </ProtectedRoute>
    ),
    children: [
      { index: true, element: <LazyRoute><AdminDashboard /></LazyRoute> },
      { path: "network", element: <LazyRoute><NetworkPage /></LazyRoute> },
      { path: "agents", element: <LazyRoute><AgentControlCenterPage /></LazyRoute> },
      { path: "organizations", element: <LazyRoute><AdminOrganizationsPage /></LazyRoute> },
      { path: "users", element: <LazyRoute><AdminUsersPage /></LazyRoute> },
      { path: "subscriptions", element: <LazyRoute><AdminSubscriptionsPage /></LazyRoute> },
      { path: "interviews", element: <LazyRoute><AdminInterviewsPage /></LazyRoute> },
      { path: "calendar", element: <LazyRoute><AdminInterviewsPage /></LazyRoute> },
      { path: "automations", element: <LazyRoute><EmployerAutomationsPage /></LazyRoute> },
      { path: "integrations", element: <LazyRoute><AdminIntegrationsPage /></LazyRoute> },
      { path: "analytics", element: <LazyRoute><AnalyticsPage portal="admin" /></LazyRoute> },
      { path: "security", element: <LazyRoute><AdminSecurityPage /></LazyRoute> },
      { path: "audit", element: <LazyRoute><AdminAuditLogsPage /></LazyRoute> },
      { path: "ux-analysis", element: <LazyRoute><UxAnalysisPage /></LazyRoute> },
      { path: "platform-ops", element: <LazyRoute><PlatformOpsConsolePage /></LazyRoute> },
      { path: "settings", element: <LazyRoute><AdminGlobalSettingsPage /></LazyRoute> },
    ],
  },
  { path: "*", element: <NotFoundPage /> },
], {
  basename: import.meta.env.BASE_URL,
})
