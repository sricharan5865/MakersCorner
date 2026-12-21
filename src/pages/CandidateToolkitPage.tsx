import { useEffect, useMemo, useState } from "react"
import {
  Bell,
  Briefcase,
  Calculator,
  Copy,
  Download,
  Globe,
  Mic,
  Plus,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Trash2,
} from "lucide-react"
import { Badge, Button, Card, EmptyState, Input } from "../components/ui"
import {
  CountUp,
  FormTick,
  SendToSentButton,
  SkeletonCard,
  SlidingTabs,
} from "../components/MotionPrimitives"
import { useAuth } from "../context/AuthContext"
import { useAppState } from "../context/AppStateContext"
import { candidateWorkspaceRequest, type ExternalApplication } from "../lib/candidateWorkspace"
import { VideoInterviewPractice } from "../components/VideoInterviewPractice"
import { CandidateReferrals } from "../components/CandidateReferrals"
import { RecruitmentCommunity } from "../components/RecruitmentCommunity"
import { CareerPlanWorkspace } from "../components/CareerPlanWorkspace"

type ExternalApp = ExternalApplication

type JobAlert = {
  id: string
  keywords: string
  location: string
  workMode: string | null
  isActive: boolean
}

type DigestJob = {
  id: string
  title: string
  location: string
  workMode: string
  salaryDisplay: string
  matchCount: number
  organization: { name: string }
}

const TOOLKIT_TABS = [
  { id: "ai-coach", label: "AI Coach & Voice" },
  { id: "video", label: "Video Practice" },
  { id: "salary", label: "CTC & Salary" },
  { id: "tracker", label: "External Tracker" },
  { id: "referrals", label: "Referrals" },
  { id: "community", label: "Community" },
  { id: "plan", label: "Career Plan" },
  { id: "alerts", label: "Alerts & Digest" },
  { id: "passport", label: "Skills Passport" },
] as const

type ToolkitTab = (typeof TOOLKIT_TABS)[number]["id"]

const LANGUAGES = [
  { code: "English", label: "English" },
  { code: "Telugu (తెలుగు)", label: "తెలుగు" },
  { code: "Hindi (हिन्दी)", label: "हिन्दी" },
  { code: "Tamil (தமிழ்)", label: "தமிழ்" },
  { code: "Kannada (ಕನ್ನಡ)", label: "ಕನ್ನಡ" },
]

/** Indian FY 2025-26 New Tax Regime slab calculation (indicative) */
function computeIndianTax(taxableIncome: number): number {
  const slabs: Array<[number, number]> = [
    [400000, 0],
    [800000, 0.05],
    [1200000, 0.1],
    [1600000, 0.15],
    [2000000, 0.2],
    [2400000, 0.25],
    [Infinity, 0.3],
  ]
  if (taxableIncome <= 1200000) return 0 // Section 87A rebate up to ₹12L
  let tax = 0
  let prev = 0
  for (const [limit, rate] of slabs) {
    if (taxableIncome <= prev) break
    const portion = Math.min(taxableIncome, limit) - prev
    tax += portion * rate
    prev = limit
  }
  return Math.round(tax * 1.04) // +4% cess
}

export function CandidateToolkitPage() {
  const { user, token } = useAuth()
  const { candidateProfile, resumeVersions } = useAppState()
  const [tab, setTab] = useState<ToolkitTab>(() => {
    const selected = new URLSearchParams(window.location.search).get("tab")
    return TOOLKIT_TABS.find((item) => item.id === selected)?.id || "ai-coach"
  })
  const [toast, setToast] = useState("")
  const [language, setLanguage] = useState("English")

  // AI Coach / Cover Letter / Roadmap / Negotiation / Voice Mock Interview
  const [coachMode, setCoachMode] = useState<
    "cover_letter" | "skills_gap" | "roadmap" | "negotiation" | "mock_interview"
  >("cover_letter")
  const [targetRole, setTargetRole] = useState("")
  const [jdText, setJdText] = useState("")
  const [aiResult, setAiResult] = useState("")
  const [sendState, setSendState] = useState<"idle" | "sending" | "sent">("idle")
  const [listening, setListening] = useState(false)

  // CTC-to-Take-Home Calculator + Live Salary Insights
  const [ctcLakhs, setCtcLakhs] = useState(12)
  const [variablePct, setVariablePct] = useState(10)
  const [salaryInsights, setSalaryInsights] = useState<{
    sampleSize: number
    min: number | null
    median: number | null
    max: number | null
  } | null>(null)

  // External applications are synced to the candidate workspace.
  const storageKey = `tn-ext-apps-v1-${user?.id || "anon"}`
  const [extApps, setExtApps] = useState<ExternalApp[]>([])
  const [legacyApps, setLegacyApps] = useState<ExternalApp[]>([])
  const [trackerBusy, setTrackerBusy] = useState(false)
  const [trackerLoaded, setTrackerLoaded] = useState(false)
  const [extCompany, setExtCompany] = useState("")
  const [extRole, setExtRole] = useState("")
  const [extUrl, setExtUrl] = useState("")

  // Job Alerts, WhatsApp Alerts & Personalized Digest
  const [alerts, setAlerts] = useState<JobAlert[]>([])
  const [digest, setDigest] = useState<DigestJob[]>([])
  const [whatsappEnabled, setWhatsappEnabled] = useState(false)
  const [alertKeywords, setAlertKeywords] = useState("")
  const [alertLocation, setAlertLocation] = useState("")
  const [alertsLoading, setAlertsLoading] = useState(false)
  const [refreshingAvail, setRefreshingAvail] = useState(false)
  const [publicProfileId, setPublicProfileId] = useState("")
  const [profileLinkError, setProfileLinkError] = useState("")

  const authHeaders: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {}

  useEffect(() => {
    let active = true
    setPublicProfileId("")
    setProfileLinkError("")
    if (tab === "passport" && user) {
      void fetch("/api/candidates/me", {
        credentials: "include",
        headers: authHeaders,
      })
        .then((res) => { if (!res.ok) throw new Error("Unable to load profile link."); return res.json() })
        .then((data: { profile?: { id?: string } } | null) => {
          if (active) {
            setPublicProfileId(data?.profile?.id || "")
            if (!data?.profile?.id) setProfileLinkError("Save your candidate profile to create a shareable link.")
          }
        })
        .catch(() => { if (active) setProfileLinkError("Unable to load your profile link. Please try again.") })
    }
    return () => { active = false }
  }, [tab, token, user?.id])

  useEffect(() => {
    if (tab !== "tracker" || !user?.id) return
    let active = true
    setTrackerLoaded(false)
    try {
      const raw = localStorage.getItem(storageKey)
      const parsed: unknown = raw ? JSON.parse(raw) : []
      setLegacyApps(Array.isArray(parsed) ? parsed as ExternalApp[] : [])
    } catch { setLegacyApps([]) }
    void candidateWorkspaceRequest<{ applications: ExternalApp[] }>("external-applications")
      .then((data) => { if (active) { setExtApps(data.applications); setTrackerLoaded(true) } })
      .catch((err: unknown) => {
        if (active) setToast(err instanceof Error ? err.message : "Unable to load external applications.")
      })
    return () => { active = false }
  }, [tab, user?.id, storageKey])

  useEffect(() => {
    if (tab === "salary") {
      void fetch(`/api/crms/salary-insights?q=${encodeURIComponent(targetRole || "")}`, {
        credentials: "include",
        headers: authHeaders,
      })
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => d && setSalaryInsights(d))
        .catch(() => undefined)
    }
    if (tab === "alerts") {
      setAlertsLoading(true)
      void Promise.all([
        fetch("/api/crms/job-alerts", { credentials: "include", headers: authHeaders }).then((r) =>
          r.ok ? r.json() : { alerts: [] },
        ),
        fetch("/api/crms/job-digest", { credentials: "include", headers: authHeaders }).then((r) =>
          r.ok ? r.json() : { jobs: [] },
        ),
        fetch("/api/crms/notification-preferences", {
          credentials: "include",
          headers: authHeaders,
        }).then((r) => (r.ok ? r.json() : null)),
      ])
        .then(([aData, dData, pData]) => {
          setAlerts(Array.isArray(aData.alerts) ? aData.alerts : [])
          setDigest(Array.isArray(dData.jobs) ? dData.jobs : [])
          if (pData?.preferences) setWhatsappEnabled(Boolean(pData.preferences.whatsappEnabled))
        })
        .finally(() => setAlertsLoading(false))
    }
  }, [tab, token])

  const breakdown = useMemo(() => {
    const annualCtc = Math.max(0, ctcLakhs) * 100_000
    const variable = annualCtc * (Math.min(50, Math.max(0, variablePct)) / 100)
    const fixed = annualCtc - variable
    const basic = fixed * 0.45
    const pfAnnual = Math.min(basic * 0.12, 21_600)
    const gratuity = basic * 0.0481
    const taxable = Math.max(0, fixed - 75_000)
    const taxAnnual = computeIndianTax(taxable)
    const profTax = 2_400
    const netAnnual = Math.max(0, fixed - pfAnnual - gratuity - taxAnnual - profTax)
    const monthlyInHand = Math.round(netAnnual / 12)
    return { annualCtc, fixed, variable, pfAnnual, taxAnnual, gratuity, monthlyInHand }
  }, [ctcLakhs, variablePct])

  const runAiCoach = async () => {
    setSendState("sending")
    setAiResult("")
    const roleLabel = targetRole.trim() || candidateProfile.headline || "Software Engineer"
    const promptMap: Record<typeof coachMode, string> = {
      cover_letter: `Write a crisp, tailored cover letter in ${language} for "${roleLabel}" using skills: ${candidateProfile.skills.join(", ")}. JD context: ${jdText.slice(0, 1200)}`,
      skills_gap: `Analyze my skills gap in ${language} for "${roleLabel}". My skills: ${candidateProfile.skills.join(", ")}. Recommend top 5 skills & learning resources. JD: ${jdText.slice(0, 1200)}`,
      roadmap: `Create a 90-day career roadmap in ${language} to land "${roleLabel}" starting from skills: ${candidateProfile.skills.join(", ")}.`,
      negotiation: `Give me salary negotiation coaching & exact scripts in ${language} for "${roleLabel}" targeting ${candidateProfile.expectedCtc || `${ctcLakhs} LPA`}.`,
      mock_interview: `Ask me 5 realistic technical + behavioral mock interview questions in ${language} for "${roleLabel}" with brief evaluation tips.`,
    }
    try {
      const res = await fetch("/api/ai/career-assistant", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json", ...authHeaders },
        body: JSON.stringify({ prompt: promptMap[coachMode], role: roleLabel }),
      })
      const body = (await res.json().catch(() => ({}))) as { text?: string; error?: string }
      if (res.ok && body.text) {
        setAiResult(body.text)
        setSendState("sent")
      } else {
        setAiResult(
          body.error ||
            "AI provider is not configured yet. Ask your platform admin to enable an AI key in Global Settings.",
        )
        setSendState("idle")
      }
    } catch {
      setAiResult("Network error contacting AI assistant.")
      setSendState("idle")
    } finally {
      setTimeout(() => setSendState("idle"), 1800)
    }
  }

  const startVoicePrompt = () => {
    const SpeechRec =
      (window as unknown as { SpeechRecognition?: new () => unknown; webkitSpeechRecognition?: new () => unknown })
        .SpeechRecognition ||
      (window as unknown as { webkitSpeechRecognition?: new () => unknown }).webkitSpeechRecognition
    if (!SpeechRec) {
      setToast("Voice input requires Chrome or Edge browser support.")
      return
    }
    const rec = new SpeechRec() as {
      lang: string
      onresult: (e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void
      onerror: () => void
      onend: () => void
      start: () => void
    }
    rec.lang = "en-IN"
    setListening(true)
    rec.onresult = (e) => {
      const transcript = e.results[0]?.[0]?.transcript || ""
      setJdText((prev) => (prev ? `${prev}\n${transcript}` : transcript))
    }
    rec.onerror = () => setListening(false)
    rec.onend = () => setListening(false)
    rec.start()
  }

  const addExternalApp = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!extCompany.trim() || !extRole.trim()) return
    setTrackerBusy(true)
    try {
      const { application } = await candidateWorkspaceRequest<{ application: ExternalApp }>("external-applications", "POST", {
        company: extCompany.trim(), role: extRole.trim(), url: extUrl.trim(),
        stage: "Applied", appliedAt: new Date().toISOString().slice(0, 10),
      })
      setExtApps((prev) => [application, ...prev])
      setExtCompany(""); setExtRole(""); setExtUrl("")
      setToast("External application added.")
    } catch (err) {
      setToast(err instanceof Error ? err.message : "Unable to add external application.")
    } finally { setTrackerBusy(false) }
  }

  const changeExternalStage = async (id: string, stage: string) => {
    setTrackerBusy(true)
    try {
      await candidateWorkspaceRequest(`external-applications/${encodeURIComponent(id)}`, "PATCH", { stage })
      setExtApps((prev) => prev.map((item) => item.id === id ? { ...item, stage } : item))
      setToast("Application stage updated.")
    } catch (err) { setToast(err instanceof Error ? err.message : "Unable to update application.") }
    finally { setTrackerBusy(false) }
  }

  const removeExternalApp = async (id: string) => {
    setTrackerBusy(true)
    try {
      await candidateWorkspaceRequest(`external-applications/${encodeURIComponent(id)}`, "DELETE")
      setExtApps((prev) => prev.filter((item) => item.id !== id))
      setToast("External application removed.")
    } catch (err) { setToast(err instanceof Error ? err.message : "Unable to remove application.") }
    finally { setTrackerBusy(false) }
  }

  const importExternalApp = async (item: ExternalApp) => {
    setTrackerBusy(true)
    try {
      const { application } = await candidateWorkspaceRequest<{ application: ExternalApp }>("external-applications", "POST", {
        company: item.company, role: item.role, url: item.url, stage: item.stage, appliedAt: item.appliedAt,
      })
      setExtApps((prev) => [application, ...prev])
      const remaining = legacyApps.filter((entry) => entry.id !== item.id)
      setLegacyApps(remaining)
      try { localStorage.setItem(storageKey, JSON.stringify(remaining)) } catch { /* Existing local copy remains. */ }
      setToast("Local application imported.")
    } catch (err) {
      setToast(err instanceof Error ? err.message : "Unable to import local application.")
    } finally { setTrackerBusy(false) }
  }

  const createAlert = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!alertKeywords.trim()) return
    try {
      const res = await fetch("/api/crms/job-alerts", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json", ...authHeaders },
        body: JSON.stringify({ keywords: alertKeywords.trim(), location: alertLocation.trim() }),
      })
      const body = await res.json().catch(() => ({}))
      if (res.ok && body.alert) {
        setAlerts((prev) => [body.alert, ...prev])
        setAlertKeywords("")
        setAlertLocation("")
        setToast("Job alert created.")
      } else {
        setToast(body.error || "Could not create alert.")
      }
    } catch {
      setToast("Network error while creating alert.")
    }
  }

  const deleteAlert = async (id: string) => {
    try {
      const res = await fetch(`/api/crms/job-alerts/${encodeURIComponent(id)}`, {
        method: "DELETE",
        credentials: "include",
        headers: authHeaders,
      })
      if (res.ok) setAlerts((prev) => prev.filter((a) => a.id !== id))
      else setToast("Could not delete alert.")
    } catch {
      setToast("Network error while deleting alert.")
    }
  }

  const toggleWhatsappAlerts = async (next: boolean) => {
    setWhatsappEnabled(next)
    try {
      const res = await fetch("/api/crms/notification-preferences", {
        method: "PUT",
        credentials: "include",
        headers: { "Content-Type": "application/json", ...authHeaders },
        body: JSON.stringify({ whatsappEnabled: next }),
      })
      if (!res.ok) {
        setWhatsappEnabled(!next)
        setToast("Could not update WhatsApp preference.")
      } else {
        setToast(next ? "WhatsApp job alerts enabled." : "WhatsApp job alerts paused.")
      }
    } catch {
      setWhatsappEnabled(!next)
      setToast("Network error while updating WhatsApp preference.")
    }
  }

  const refreshAvailability = async () => {
    setRefreshingAvail(true)
    try {
      const res = await fetch("/api/crms/refresh-availability", {
        method: "POST",
        credentials: "include",
        headers: authHeaders,
      })
      setToast(
        res.ok
          ? "Availability refreshed — recruiters now see your profile as Active Today."
          : "Could not refresh availability.",
      )
    } finally {
      setRefreshingAvail(false)
    }
  }

  const exportPortablePassport = () => {
    const payload = {
      exportedAt: new Date().toISOString(),
      platform: "MakersCorner",
      fullName: candidateProfile.fullName || user?.fullName,
      headline: candidateProfile.headline,
      city: candidateProfile.city,
      noticePeriod: candidateProfile.noticePeriod,
      skills: candidateProfile.skills,
      certifications: candidateProfile.certifications,
      experience: candidateProfile.experience,
      resumes: resumeVersions.map((r) => ({ title: r.title, atsScore: r.atsScore, isDefault: r.isDefault })),
    }
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" })
    const url = URL.createObjectURL(blob)
    const a = document.createElement("a")
    a.href = url
    a.download = "makerscorner_skills_passport.json"
    a.click()
    URL.revokeObjectURL(url)
    setToast("Portable Skills Passport exported as JSON.")
  }

  const profileShareUrl = publicProfileId
    ? `${window.location.origin}/c/profile/${encodeURIComponent(publicProfileId)}`
    : ""

  return (
    <div className="space-y-6 max-w-6xl mx-auto px-4 py-2">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-gray-200/80 pb-4">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight text-gray-900">Career Toolkit</h1>
          <p className="text-xs text-gray-500 mt-1">
            AI cover letters, voice mock interviews, CTC-to-take-home calculator, external tracker, alerts &amp; portable skills passport.
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <select
            aria-label="Assistant language"
            value={language}
            onChange={(e) => setLanguage(e.target.value)}
            className="input text-xs py-1.5"
          >
            {LANGUAGES.map((l) => (
              <option key={l.code} value={l.code}>{l.label}</option>
            ))}
          </select>
          <Button variant="secondary" disabled={refreshingAvail} onClick={() => void refreshAvailability()}>
            <RefreshCw size={13} className={refreshingAvail ? "animate-spin" : ""} /> Refresh Availability
          </Button>
        </div>
      </div>

      {toast && (
        <div className="rounded-xl bg-sky-50 border border-sky-200 px-4 py-2.5 text-xs font-medium text-sky-900 flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-2"><FormTick visible /> {toast}</span>
          <button type="button" onClick={() => setToast("")} className="font-bold cursor-pointer">×</button>
        </div>
      )}

      <SlidingTabs tabs={TOOLKIT_TABS} active={tab} onChange={setTab} className="w-full md:w-auto overflow-x-auto" />

      {tab === "video" && <VideoInterviewPractice />}
      {tab === "referrals" && <CandidateReferrals />}
      {tab === "community" && <RecruitmentCommunity audience="candidate" />}
      {tab === "plan" && <CareerPlanWorkspace />}

      {tab === "ai-coach" && (
        <Card className="p-6 space-y-4">
          <div className="flex flex-wrap gap-2">
            {(
              [
                ["cover_letter", "Cover Letter"],
                ["skills_gap", "Skills Gap & Learning"],
                ["roadmap", "Career Roadmap"],
                ["negotiation", "Salary Negotiation"],
                ["mock_interview", "Mock Interview (Text/Voice)"],
              ] as const
            ).map(([id, label]) => (
              <Button
                key={id}
                variant={coachMode === id ? "primary" : "secondary"}
                onClick={() => setCoachMode(id)}
              >
                <Sparkles size={13} /> {label}
              </Button>
            ))}
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <Input
              placeholder="Target role (e.g. Senior React Developer)"
              value={targetRole}
              onChange={(e) => setTargetRole(e.target.value)}
            />
            <div className="flex gap-2">
              <Button variant="secondary" onClick={startVoicePrompt}>
                <Mic size={13} className={listening ? "text-rose-600 animate-pulse" : ""} />{" "}
                {listening ? "Listening..." : "Voice Input"}
              </Button>
              <SendToSentButton
                state={sendState}
                idleLabel="Generate"
                sentLabel="Ready"
                onClick={() => void runAiCoach()}
              />
            </div>
          </div>
          <textarea
            rows={4}
            className="input w-full text-xs"
            placeholder="Paste job description, your answer, or extra context here..."
            value={jdText}
            onChange={(e) => setJdText(e.target.value)}
          />
          {sendState === "sending" ? (
            <SkeletonCard rows={4} />
          ) : aiResult ? (
            <div className="rounded-xl bg-slate-50 border border-slate-200 p-4 text-xs whitespace-pre-wrap leading-relaxed text-slate-800">
              {aiResult}
            </div>
          ) : null}
        </Card>
      )}

      {tab === "salary" && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <Card className="p-6 space-y-4">
            <h2 className="text-sm font-bold text-gray-900 flex items-center gap-2">
              <Calculator size={16} /> CTC-to-Take-Home Calculator (India FY25–26 New Regime)
            </h2>
            <div className="grid grid-cols-2 gap-3">
              <label className="text-xs font-bold text-gray-700">
                Annual CTC (₹ Lakhs)
                <Input
                  type="number"
                  min={1}
                  max={500}
                  step={0.5}
                  value={ctcLakhs}
                  onChange={(e) => setCtcLakhs(Number(e.target.value) || 0)}
                />
              </label>
              <label className="text-xs font-bold text-gray-700">
                Variable Bonus (%)
                <Input
                  type="number"
                  min={0}
                  max={50}
                  value={variablePct}
                  onChange={(e) => setVariablePct(Number(e.target.value) || 0)}
                />
              </label>
            </div>
            <div className="rounded-xl bg-sky-50 border border-sky-200 p-4">
              <span className="text-xs font-semibold text-sky-800">Estimated Monthly In-Hand</span>
              <div className="text-3xl font-extrabold text-[#0369A1] mt-1">
                <CountUp value={breakdown.monthlyInHand} prefix="₹" />
              </div>
              <p className="text-[11px] text-sky-900/80 mt-1">
                Global equivalents: ~${Math.round(breakdown.annualCtc / 84).toLocaleString()} USD · ~€{Math.round(breakdown.annualCtc / 91).toLocaleString()} EUR / yr (indicative)
              </p>
            </div>
            <div className="grid grid-cols-2 gap-2 text-xs text-gray-600">
              <div>Fixed Component: <strong>₹{Math.round(breakdown.fixed).toLocaleString("en-IN")}</strong></div>
              <div>Variable: <strong>₹{Math.round(breakdown.variable).toLocaleString("en-IN")}</strong></div>
              <div>Income Tax + Cess: <strong>₹{Math.round(breakdown.taxAnnual).toLocaleString("en-IN")}</strong></div>
              <div>Employee PF + Gratuity: <strong>₹{Math.round(breakdown.pfAnnual + breakdown.gratuity).toLocaleString("en-IN")}</strong></div>
            </div>
          </Card>

          <Card className="p-6 space-y-4">
            <h2 className="text-sm font-bold text-gray-900 flex items-center gap-2">
              <Globe size={16} /> Live Platform Salary Insights
            </h2>
            {!salaryInsights || salaryInsights.sampleSize === 0 ? (
              <p className="text-xs text-gray-500">
                Not enough active job salary ranges in the database yet to display market benchmarks.
              </p>
            ) : (
              <div className="grid grid-cols-3 gap-3 text-center">
                <div className="rounded-xl bg-slate-50 border border-slate-200 p-3">
                  <span className="text-[11px] text-gray-500 block">Min</span>
                  <strong className="text-sm text-gray-900">₹{salaryInsights.min?.toLocaleString("en-IN")}</strong>
                </div>
                <div className="rounded-xl bg-sky-50 border border-sky-200 p-3">
                  <span className="text-[11px] text-sky-800 block">Median</span>
                  <strong className="text-sm text-[#0369A1]">₹{salaryInsights.median?.toLocaleString("en-IN")}</strong>
                </div>
                <div className="rounded-xl bg-slate-50 border border-slate-200 p-3">
                  <span className="text-[11px] text-gray-500 block">Max</span>
                  <strong className="text-sm text-gray-900">₹{salaryInsights.max?.toLocaleString("en-IN")}</strong>
                </div>
              </div>
            )}
          </Card>
        </div>
      )}

      {tab === "tracker" && (
        <div className="space-y-4">
          <Card className="p-5">
            <form onSubmit={addExternalApp} className="grid grid-cols-1 md:grid-cols-4 gap-3 items-end">
              <Input placeholder="Company" value={extCompany} onChange={(e) => setExtCompany(e.target.value)} required />
              <Input placeholder="Role title" value={extRole} onChange={(e) => setExtRole(e.target.value)} required />
              <Input placeholder="Job URL (optional)" value={extUrl} onChange={(e) => setExtUrl(e.target.value)} />
              <Button type="submit" disabled={trackerBusy || !trackerLoaded}><Plus size={14} /> Track External Job</Button>
            </form>
          </Card>
          {legacyApps.length > 0 && <Card className="p-4 space-y-2">
            <h2 className="font-semibold">Applications on this device</h2>
            <p className="text-sm text-[var(--muted)]">Import each previous entry to sync it across devices.</p>
            {legacyApps.map((item) => <div key={item.id} className="flex items-center gap-2">
              <span>{item.role} · {item.company}</span>
              <Button variant="secondary" disabled={trackerBusy || !trackerLoaded} onClick={() => void importExternalApp(item)}>Import</Button>
            </div>)}
          </Card>}
          {extApps.length === 0 ? (
            <EmptyState
              icon={<Briefcase size={28} />}
              title="No external applications tracked yet"
              description="Keep LinkedIn, company-site, and referral applications organized in one place."
            />
          ) : (
            <div className="grid gap-3">
              {extApps.map((item) => (
                <Card key={item.id} className="p-4 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <strong className="text-sm text-gray-900">{item.role}</strong>
                    <p className="text-xs text-gray-500">{item.company} · Applied {item.appliedAt}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <select
                      aria-label="Application stage"
                      className="input text-xs py-1"
                      value={item.stage}
                      disabled={trackerBusy}
                      onChange={(e) => void changeExternalStage(item.id, e.target.value)}
                    >
                      {["Applied", "Screening", "Interview", "Offer", "Rejected"].map((s) => (
                        <option key={s} value={s}>{s}</option>
                      ))}
                    </select>
                    <button
                      type="button"
                      aria-label="Remove application"
                      disabled={trackerBusy}
                      onClick={() => void removeExternalApp(item.id)}
                      className="p-1.5 text-gray-400 hover:text-rose-600 cursor-pointer"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </Card>
              ))}
            </div>
          )}
        </div>
      )}

      {tab === "alerts" && (
        <div className="space-y-5">
          <Card className="p-5 space-y-4">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <h2 className="text-sm font-bold text-gray-900 flex items-center gap-2">
                <Bell size={15} /> Job Alerts &amp; WhatsApp Alerts
              </h2>
              <label className="inline-flex items-center gap-2 text-xs font-semibold text-gray-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={whatsappEnabled}
                  onChange={(e) => void toggleWhatsappAlerts(e.target.checked)}
                />
                WhatsApp Job Alerts
              </label>
            </div>
            <form onSubmit={createAlert} className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <Input placeholder="Keywords (e.g. React, Node.js)" value={alertKeywords} onChange={(e) => setAlertKeywords(e.target.value)} required />
              <Input placeholder="Location (optional)" value={alertLocation} onChange={(e) => setAlertLocation(e.target.value)} />
              <Button type="submit"><Plus size={14} /> Create Alert</Button>
            </form>
            {alertsLoading ? (
              <SkeletonCard rows={2} />
            ) : (
              <div className="flex flex-wrap gap-2">
                {alerts.map((a) => (
                  <span key={a.id} className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-sky-50 border border-sky-200 text-xs font-semibold text-sky-900">
                    {a.keywords}{a.location ? ` · ${a.location}` : ""}
                    <button type="button" onClick={() => void deleteAlert(a.id)} className="text-sky-700 hover:text-rose-600 cursor-pointer">×</button>
                  </span>
                ))}
              </div>
            )}
          </Card>

          <Card className="p-5 space-y-3">
            <h2 className="text-sm font-bold text-gray-900">Personalized Job Digest</h2>
            {digest.length === 0 ? (
              <p className="text-xs text-gray-500">Add skills or a job alert to see tailored job matches.</p>
            ) : (
              <div className="divide-y divide-gray-100">
                {digest.map((j) => (
                  <div key={j.id} className="py-3 flex items-center justify-between gap-2">
                    <div>
                      <strong className="text-sm text-gray-900">{j.title}</strong>
                      <p className="text-xs text-gray-500">{j.organization.name} · {j.location} · {j.salaryDisplay || "Not disclosed"}</p>
                    </div>
                    <Badge tone={j.matchCount > 0 ? "green" : "neutral"}>
                      {j.matchCount > 0 ? `${j.matchCount} skill match` : "New"}
                    </Badge>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      )}

      {tab === "passport" && (
        <Card className="p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-extrabold text-gray-900 inline-flex items-center gap-2">
                <ShieldCheck size={18} className="text-emerald-600" /> Digital Skills Passport
              </h2>
              <p className="text-xs text-gray-500 mt-0.5">
                Share your saved profile and shared assessment results.
              </p>
            </div>
            <div className="flex gap-2">
              <Button
                variant="secondary"
                disabled={!profileShareUrl}
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(profileShareUrl)
                    setToast("Profile URL copied. It is available when your profile is public.")
                  } catch {
                    setToast("Could not copy the URL. Please try again in a browser that supports clipboard access.")
                  }
                }}
              >
                <Copy size={13} /> Copy Profile URL
              </Button>
              <Button onClick={exportPortablePassport}>
                <Download size={13} /> Export Passport JSON
              </Button>
            </div>
          </div>

          {profileLinkError && <p role="status" className="text-xs text-[var(--muted)]">{profileLinkError}</p>}

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-2">
            <div className="rounded-xl bg-slate-50 border border-slate-200 p-4">
              <span className="text-[11px] font-bold text-gray-500 uppercase">Profile Skills</span>
              <div className="text-2xl font-extrabold text-gray-900 mt-1">
                <CountUp value={candidateProfile.skills.length} />
              </div>
            </div>
            <div className="rounded-xl bg-slate-50 border border-slate-200 p-4">
              <span className="text-[11px] font-bold text-gray-500 uppercase">Resume Versions</span>
              <div className="text-2xl font-extrabold text-gray-900 mt-1">
                <CountUp value={resumeVersions.length} />
              </div>
            </div>
            <div className="rounded-xl bg-slate-50 border border-slate-200 p-4">
              <span className="text-[11px] font-bold text-gray-500 uppercase">Certifications</span>
              <div className="text-2xl font-extrabold text-gray-900 mt-1">
                <CountUp value={candidateProfile.certifications.length} />
              </div>
            </div>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {candidateProfile.skills.length === 0 ? (
              <p className="text-xs text-gray-500">Add skills to your profile to populate your Skills Passport.</p>
            ) : (
              candidateProfile.skills.map((s) => (
                <Badge key={s} tone="blue">{s}</Badge>
              ))
            )}
          </div>
        </Card>
      )}
    </div>
  )
}
