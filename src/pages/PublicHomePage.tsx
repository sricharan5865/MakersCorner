import { useCallback, useEffect, useMemo, useState } from "react"
import { Link, useNavigate, useSearchParams } from "react-router"
import { applicantLabel, matchesExperience, experienceLevels } from "../lib/publicJobLabels"
import { getDashboardPathForRole, useAuth } from "../context/AuthContext"
import { fetchWithTimeout } from "../lib/apiClient"
import { getGoogleClientId, requestGoogleIdToken } from "../lib/googleAuth"
import { useAppState, type ManagedJob } from "../context/AppStateContext"
import { matchesSearchQuery, suggestSearchSpelling, matchesSearchLocation } from "../lib/searchTerms"
import {
  ArrowRight,
  Award,
  BarChart3,
  Briefcase,
  Building2,
  Check,
  CheckCircle2,
  ChevronDown,
  Clock,
  ExternalLink,
  FileText,
  MapPin,
  MessageSquare,
  Search,
  ShieldCheck,
  Sparkles,
  User,
  UserCheck,
  Users,
  X,
  Zap,
} from "lucide-react"

function GoogleIcon() {
  return (
    <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24">
      <path
        fill="#4285F4"
        d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
      />
      <path
        fill="#34A853"
        d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
      />
      <path
        fill="#FBBC05"
        d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z"
      />
      <path
        fill="#EA4335"
        d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z"
      />
    </svg>
  )
}
import {
  Button,
} from "../components/ui"

export interface PublicJobItem {
  id: string
  title: string
  company: string
  initials: string
  companyBg: string
  location: string
  workMode: string
  salary: string
  exp: string
  postedDays: string
  applicantsCount: number
  department: string
  skills: string[]
}

export interface HiringCompany {
  id: string
  name: string
  slug?: string
  initials: string
  badgeBg: string
  openRoles: number
  locations: string
}

const companyPalette = [
  "bg-blue-600 text-white",
  "bg-indigo-700 text-white",
  "bg-violet-600 text-white",
  "bg-emerald-600 text-white",
  "bg-amber-600 text-white",
  "bg-rose-600 text-white",
]

function initialsOf(name: string): string {
  return (
    name
      .split(/\s+/)
      .filter(Boolean)
      .map((word) => word[0])
      .slice(0, 2)
      .join("")
      .toUpperCase() || "—"
  )
}

function paletteFor(name: string): string {
  let hash = 0
  for (let i = 0; i < name.length; i += 1) {
    hash = (hash * 31 + name.charCodeAt(i)) >>> 0
  }
  return companyPalette[hash % companyPalette.length]
}

function toPublicJob(job: ManagedJob): PublicJobItem {
  return {
    id: job.id,
    title: job.title,
    company: job.company,
    initials: initialsOf(job.company),
    companyBg: paletteFor(job.company),
    location: job.location,
    workMode: job.workMode || "",
    salary: job.salary,
    exp: job.experience?.trim() || "Not specified",
    postedDays: job.age,
    applicantsCount: job.applicants,
    department: job.department,
    skills: job.skills || [],
  }
}

function toHiringCompanies(jobs: ManagedJob[]): HiringCompany[] {
  const byCompany = new Map<string, HiringCompany>()
  for (const job of jobs) {
    const existing = byCompany.get(job.company)
    if (existing) {
      existing.openRoles += 1
      if (!existing.slug && job.organizationSlug) {
        existing.slug = job.organizationSlug
      }
      if (job.location && !existing.locations.includes(job.location)) {
        existing.locations = `${existing.locations} · ${job.location}`
      }
      continue
    }
    byCompany.set(job.company, {
      id: job.company.toLowerCase().replace(/\s+/g, "-"),
      name: job.company,
      slug: job.organizationSlug || undefined,
      initials: initialsOf(job.company),
      badgeBg: paletteFor(job.company),
      openRoles: 1,
      locations: job.location,
    })
  }
  return Array.from(byCompany.values())
    .sort((a, b) => b.openRoles - a.openRoles)
    .slice(0, 6)
}

const jobsMegaMenu = {
  tooltip: "Search Jobs",
  col1: {
    title: "Popular categories",
    items: [
      "IT jobs",
      "Sales jobs",
      "Marketing jobs",
      "Data Science jobs",
      "HR jobs",
      "Engineering jobs",
    ],
  },
  col2: {
    title: "Jobs in demand",
    items: [
      "Fresher jobs",
      "MNC jobs",
      "Remote jobs",
      "Work from home jobs",
      "Walk-in jobs",
      "Part-time jobs",
    ],
  },
  col3: {
    title: "Jobs by location",
    items: [
      "Jobs in Delhi",
      "Jobs in Mumbai",
      "Jobs in Bangalore",
      "Jobs in Hyderabad",
      "Jobs in Chennai",
      "Jobs in Pune",
    ],
  },
}

const companiesMegaMenu = {
  tooltip: "Explore top companies hiring on MakersCorner",
  col1: {
    title: "Explore categories",
    items: ["Unicorn", "MNC", "Startup", "Product based", "Internet"],
  },
  col2: {
    title: "Explore collections",
    items: [
      "Top companies",
      "IT companies",
      "Fintech companies",
      "Sponsored companies",
      "Featured companies",
    ],
  },
  col3: {
    title: "Research companies",
    brandTag: "by Talent Intelligence",
    items: [
      { label: "Interview questions", to: "/candidate/interviews" },
      { label: "Company salaries", to: "/candidate/radar" },
      { label: "Company reviews", to: "/candidate/companies" },
      { label: "Salary Calculator", to: "/candidate/toolkit?tab=salary" },
    ],
  },
}

const servicesMegaMenu = {
  tooltip: "Talent 360 - Career Services",
  col1: {
    title: "AI career tools",
    items: [
      { label: "Neo AI job agent", to: "/candidate" },
      { label: "Resume score checker", to: "/candidate/application-studio" },
      { label: "Interview Q&A", to: "/candidate/interviews" },
      { label: "AI mock interview", to: "/candidate/interviews" },
      { label: "Live AI interview", to: "/candidate/interviews" },
    ],
  },
  col2: {
    title: "Premium services",
    items: [
      { label: "Talent Pro", badge: "Most popular", isPopular: true, to: "/candidate" },
      { label: "AI Bootcamps", badge: "New", isPopular: false, to: "/candidate" },
    ],
  },
  col3: {
    title: "Free resources",
    items: [
      { label: "Resume samples", to: "/candidate/application-studio" },
      { label: "Job letter samples", to: "/candidate/application-studio" },
    ],
    promo: {
      tag: "Promotional Offer",
      text: "PROSALE Flat 25% off on Talent 360 Pro. Limited Period Offer.",
    },
  },
}

export function PublicHomePage() {
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const { user, isAuthenticated, login, requestLoginOtp, loginWithOtp, loginWithGoogle, logout, authError, clearAuthError } = useAuth()
  const { jobsList, syncError, clearSyncError } = useAppState("jobs")
  const publicJobsList = useMemo(() => jobsList.map(toPublicJob), [jobsList])
  const hiringCompanies = useMemo(() => toHiringCompanies(jobsList), [jobsList])
  const totalApplicants = useMemo(
    () => jobsList.reduce((sum, job) => sum + job.applicants, 0),
    [jobsList],
  )
  const latestPosting = jobsList[0]?.age ?? "—"
  const [searchQuery, setSearchQuery] = useState(() => searchParams.get("q") ?? "")
  const selectedExp = searchParams.get("experience") || "All Experience Levels"
  const rawLocationParam = searchParams.get("location") || "All Locations"
  const selectedLocation = (() => {
    const lower = rawLocationParam.trim().toLowerCase()
    if (!lower || lower === "all locations") return "All Locations"
    if (lower === "bangalore" || lower === "bengaluru") return "Bengaluru"
    if (lower === "bombay" || lower === "mumbai" || lower === "pune" || lower === "mumbai & pune") {
      return "Mumbai & Pune"
    }
    if (lower === "gurgaon" || lower === "gurugram" || lower === "delhi ncr") return "Delhi NCR"
    return rawLocationParam
  })()
  const updateFilter = (key: string, value: string, defaultValue: string) => {
    const next = new URLSearchParams(searchParams)
    if (value === defaultValue) next.delete(key)
    else next.set(key, value)
    setSearchParams(next, { replace: true, preventScrollReset: true })
  }
  const setSelectedExp = (value: string) => updateFilter("experience", value, "All Experience Levels")
  const setSelectedLocation = (value: string) => updateFilter("location", value, "All Locations")
  const [hoveredNav, setHoveredNav] = useState<"jobs" | "companies" | "services" | "employers" | null>(null)

  // Auth Drawer State
  const initialRegisterParam = searchParams.get("register")
  const [authDrawerOpen, setAuthDrawerOpen] = useState(
    () => searchParams.get("login") === "1" || initialRegisterParam === "candidate" || initialRegisterParam === "employer",
  )
  const [loginMode, setLoginMode] = useState<"otp" | "password" | "reset">("password")
  const [otpCode, setOtpCode] = useState("")
  const [otpSentMsg, setOtpSentMsg] = useState("")
  const [otpSending, setOtpSending] = useState(false)
  const [resetCode, setResetCode] = useState("")
  const [resetNewPassword, setResetNewPassword] = useState("")
  const [resetSentMsg, setResetSentMsg] = useState("")
  const [showPassword, setShowPassword] = useState(false)
  const [loginEmail, setLoginEmail] = useState("")
  const [loginPassword, setLoginPassword] = useState("")
  const [loginError, setLoginError] = useState("")
  const [mfaStepRequired, setMfaStepRequired] = useState(false)
  const [mfaUseRecovery, setMfaUseRecovery] = useState(false)
  const [mfaCode, setMfaCode] = useState("")
  const [mfaRecoveryCode, setMfaRecoveryCode] = useState("")
  const [pendingEmployerEmail, setPendingEmployerEmail] = useState<string | null>(() => {
    try {
      localStorage.removeItem("tn-pending-employer-email")
      return sessionStorage.getItem("tn-pending-employer-email")
    } catch {
      return null
    }
  })
  const [loggingIn, setLoggingIn] = useState(false)
  const [selectedJobForApply, setSelectedJobForApply] = useState<PublicJobItem | null>(null)
  const [toast, setToast] = useState("")

  const closeAuthDrawer = useCallback(() => {
    setAuthDrawerOpen(false)
    setLoginPassword("")
    setLoginError("")
    setMfaStepRequired(false)
    setMfaUseRecovery(false)
    setMfaCode("")
    setMfaRecoveryCode("")
    setResetCode("")
    setResetNewPassword("")
    setResetSentMsg("")
    setShowPassword(false)
    clearAuthError()
    if (searchParams.get("login") || searchParams.get("register")) {
      const next = new URLSearchParams(searchParams)
      next.delete("login")
      next.delete("register")
      setSearchParams(next, { replace: true })
    }
  }, [clearAuthError, searchParams, setSearchParams])

  const openLoginDrawer = useCallback((job: PublicJobItem | null = null) => {
    setSelectedJobForApply(job)
    setLoginError("")
    setAuthDrawerOpen(true)
  }, [])

  useEffect(() => {
    const regParam = searchParams.get("register")
    if (searchParams.get("login") === "1") {
      setAuthDrawerOpen(true)
    } else if (regParam === "candidate" || regParam === "employer") {
      navigate(`/${regParam}/register`, { replace: true })
    }
  }, [searchParams, navigate])

  useEffect(() => {
    if (!hoveredNav) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setHoveredNav(null)
      }
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [hoveredNav])

  useEffect(() => {
    if (!authDrawerOpen) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        closeAuthDrawer()
      }
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [authDrawerOpen, closeAuthDrawer])

  const urlQ = searchParams.get("q") ?? ""
  useEffect(() => {
    setSearchQuery(urlQ)
  }, [urlQ])

  const updateSearchQueryAndUrl = (nextQuery: string) => {
    setSearchQuery(nextQuery)
    const next = new URLSearchParams(searchParams)
    if (nextQuery.trim()) {
      next.set("q", nextQuery.trim())
    } else {
      next.delete("q")
    }
    setSearchParams(next, { replace: true })
  }

  const filteredJobs = publicJobsList.filter((job) => {
    const matchesQuery = matchesSearchQuery(searchQuery, [
      job.title,
      job.company,
      ...job.skills,
      job.location,
      job.workMode,
      job.department,
      job.salary,
      job.exp,
    ])

    const locTokens = selectedLocation
      .toLowerCase()
      .split(/[&/,]+/)
      .map((s) => s.trim())
      .filter(Boolean)
    const matchesLocation =
      selectedLocation === "All Locations" ||
      locTokens.some(
        (tok) =>
          matchesSearchLocation(tok, job.location, job.workMode),
      )

    const matchesExp = matchesExperience(job.exp, selectedExp)

    return matchesQuery && matchesLocation && matchesExp
  })

  const suggestions = Array.from(new Set(publicJobsList.flatMap(job => [job.title, job.company, ...job.skills]))).sort()
  const correction = filteredJobs.length ? null : suggestSearchSpelling(searchQuery, suggestions)
  const handleFeelingLucky = () => {
    if (publicJobsList.length === 0) {
      setToast("No live job postings yet. Check back once employers publish roles.")
      return
    }
    const pool = filteredJobs.length > 0 ? filteredJobs : publicJobsList
    if (filteredJobs.length === 0) {
      setSelectedLocation("All Locations")
      setSelectedExp("All Experience Levels")
    }
    const luckyJob = pool[Math.floor(Math.random() * pool.length)]
    setSearchQuery(luckyJob.title)
    setToast(`I'm Feeling Lucky! Matched with ${luckyJob.title} at ${luckyJob.company}`)
    const el = document.getElementById("jobs-section")
    el?.scrollIntoView({ behavior: "smooth" })
  }

  const handleApplyClick = (job: PublicJobItem) => {
    if (isAuthenticated && user && user.role !== "CANDIDATE") {
      navigate(getDashboardPathForRole(user.role))
      return
    }
    navigate(`/apply/${job.id}`)
  }

  const performLogin = async (
    email: string,
    password: string,
    options?: { mfaCode?: string; recoveryCode?: string },
  ) => {
    setLoginError("")
    clearAuthError()
    const cleanEmail = email.trim()
    if (!cleanEmail.includes("@")) {
      setLoginError("Enter a valid email address.")
      return
    }
    setLoggingIn(true)
    try {
      const result = await login(cleanEmail, password, options)
      if (!result.ok) {
        if (result.mfaRequired) {
          setMfaStepRequired(true)
          setLoginError(
            options?.mfaCode || options?.recoveryCode
              ? "Invalid authenticator or recovery code. Please try again."
              : "",
          )
          return
        }
        const msg = result.error || "Invalid email or password"
        setLoginError(msg)
        if (msg.toLowerCase().includes("pending admin approval")) {
          setPendingEmployerEmail(cleanEmail)
          try {
            sessionStorage.setItem("tn-pending-employer-email", cleanEmail)
            localStorage.removeItem("tn-pending-employer-email")
          } catch {
            // ignore
          }
        }
        return
      }
      const loggedIn = result.user!
      try {
        sessionStorage.removeItem("tn-pending-employer-email")
        localStorage.removeItem("tn-pending-employer-email")
      } catch {
        // ignore
      }
      setPendingEmployerEmail(null)
      setMfaStepRequired(false)
      setMfaUseRecovery(false)
      setMfaCode("")
      setMfaRecoveryCode("")
      closeAuthDrawer()
      if (result.mfaSetupRequired) {
        setToast(`Welcome back, ${loggedIn.fullName}! Your organization requires 2FA setup.`)
      } else {
        setToast(`Welcome back, ${loggedIn.fullName}!`)
      }
      navigate(getDashboardPathForRole(loggedIn.role))
    } finally {
      setLoggingIn(false)
    }
  }

  const handleManualLogin = async (e: React.FormEvent) => {
    e.preventDefault()
    if (loginMode === "reset") {
      setLoginError("")
      clearAuthError()
      const cleanEmail = loginEmail.trim()
      if (!cleanEmail.includes("@")) {
        setLoginError("Enter a valid email address.")
        return
      }
      if (!resetSentMsg) {
        setOtpSending(true)
        try {
          const res = await fetchWithTimeout("/api/auth/forgot-password", {
            method: "POST",
            credentials: "include",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ email: cleanEmail }),
          })
          const data = (await res.json().catch(() => ({}))) as { message?: string; error?: string }
          if (!res.ok) {
            throw new Error(data.error || "Unable to send reset code")
          }
          setResetSentMsg(data.message || "If an active account exists for this email, a 6-digit reset code has been sent.")
        } catch (err) {
          setLoginError(err instanceof Error ? err.message : "Unable to send reset code")
        } finally {
          setOtpSending(false)
        }
        return
      }
      setLoggingIn(true)
      try {
        const res = await fetchWithTimeout("/api/auth/reset-password", {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            email: cleanEmail,
            code: resetCode.trim(),
            newPassword: resetNewPassword,
          }),
        })
        const data = (await res.json().catch(() => ({}))) as { message?: string; error?: string }
        if (!res.ok) {
          throw new Error(data.error || "Invalid or expired reset code")
        }
        setResetCode("")
        setResetNewPassword("")
        setResetSentMsg("")
        setLoginPassword("")
        setLoginMode("password")
        setToast(data.message || "Password reset successfully. You can now sign in.")
      } catch (err) {
        setLoginError(err instanceof Error ? err.message : "Invalid or expired reset code")
      } finally {
        setLoggingIn(false)
      }
      return
    }
    if (loginMode === "otp") {
      setLoginError("")
      clearAuthError()
      const cleanEmail = loginEmail.trim()
      if (!cleanEmail.includes("@")) {
        setLoginError("Enter a valid email address.")
        return
      }
      if (!otpSentMsg) {
        setOtpSending(true)
        try {
          const msg = await requestLoginOtp(cleanEmail)
          setOtpSentMsg(msg)
        } catch (err) {
          setLoginError(err instanceof Error ? err.message : "Unable to send login code")
        } finally {
          setOtpSending(false)
        }
        return
      }
      setLoggingIn(true)
      try {
        const loggedIn = await loginWithOtp(cleanEmail, otpCode)
        closeAuthDrawer()
        setToast(`Welcome back, ${loggedIn.fullName}!`)
        navigate(getDashboardPathForRole(loggedIn.role))
      } catch (err) {
        setLoginError(err instanceof Error ? err.message : "Invalid or expired login code")
      } finally {
        setLoggingIn(false)
      }
      return
    }
    if (mfaStepRequired) {
      await performLogin(loginEmail, loginPassword, {
        ...(mfaUseRecovery
          ? { recoveryCode: mfaRecoveryCode.trim() }
          : { mfaCode: mfaCode.trim() }),
      })
      return
    }
    await performLogin(loginEmail, loginPassword)
  }

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-slate-900 font-sans selection:bg-blue-600 selection:text-white relative overflow-x-hidden">
      {/* Ambient gradient mesh background for vibrant atmosphere */}
      <div className="absolute top-0 inset-x-0 h-[680px] pointer-events-none overflow-hidden -z-10 select-none">
        <div className="absolute -top-[160px] left-1/2 -translate-x-1/2 w-[1000px] h-[520px] bg-gradient-to-tr from-blue-400/25 via-indigo-400/20 to-violet-400/25 blur-[120px] rounded-full" />
        <div className="absolute top-[60px] left-[8%] w-[420px] h-[280px] bg-sky-400/15 blur-[95px] rounded-full" />
        <div className="absolute top-[100px] right-[8%] w-[420px] h-[280px] bg-purple-400/15 blur-[95px] rounded-full" />
      </div>
      {/* 1. STICKY TOPBAR */}
      <header className="sticky top-0 z-40 bg-white/95 backdrop-blur-md border-b border-slate-200">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between">
          <div className="flex items-center gap-8">
            {/* Logo */}
            <div
              role="button"
              tabIndex={0}
              aria-label="MakersCorner Home"
              className="flex items-center gap-2.5 cursor-pointer"
              onClick={() => navigate("/")}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault()
                  navigate("/")
                }
              }}
              title="MakersCorner Home"
            >
              <img
                src={`${import.meta.env.BASE_URL}makerscorner-logo.png`}
                alt="MakersCorner"
                width={32}
                height={32}
                loading="lazy"
                decoding="async"
                className="w-8 h-8 rounded-lg bg-white border border-slate-200/80 p-0.5 object-contain shadow-xs"
              />
              <span className="font-extrabold text-lg tracking-tight text-slate-900">
                Makers<span className="text-blue-600">Corner</span>
              </span>
            </div>

            {/* Navigation links with Mega-Dropdowns */}
            <nav className="hidden md:flex items-center gap-1 text-sm font-medium text-slate-600 h-16">
              {/* 1. JOBS LINK & MEGA-DROPDOWN */}
              <div
                className="relative h-full flex items-center px-3"
                onMouseEnter={() => setHoveredNav("jobs")}
                onMouseLeave={() => setHoveredNav(null)}
              >
                <button
                  type="button"
                  aria-expanded={hoveredNav === "jobs"}
                  onClick={() => {
                    setHoveredNav((prev) => (prev === "jobs" ? null : "jobs"))
                    document.getElementById("jobs-section")?.scrollIntoView({ behavior: "smooth" })
                  }}
                  className={`flex items-center h-full transition cursor-pointer font-medium ${
                    hoveredNav === "jobs" ? "text-slate-900 font-bold" : "hover:text-slate-900"
                  }`}
                >
                  Jobs
                </button>

                {/* Active blue underline */}
                {hoveredNav === "jobs" && (
                  <span className="absolute bottom-0 left-2 right-2 h-[3px] bg-gradient-to-r from-blue-600 to-indigo-600 rounded-full" />
                )}

                {/* Mega Menu Dropdown */}
                {hoveredNav === "jobs" && (
                  <div className="absolute top-16 left-0 w-[580px] max-w-[calc(100vw-2rem)] bg-white rounded-2xl border border-slate-200/90 shadow-2xl p-6 z-50 text-left">
                    <div className="grid grid-cols-3 divide-x divide-slate-100">
                      {/* Col 1 */}
                      <div className="pr-4 space-y-3">
                        <span className="text-xs font-bold text-slate-900 block">
                          {jobsMegaMenu.col1.title}
                        </span>
                        <ul className="space-y-2 text-xs text-slate-600 font-normal">
                          {jobsMegaMenu.col1.items.map((item) => (
                            <li key={item}>
                              <button
                                type="button"
                                onClick={() => {
                                  if (item === "Remote jobs" || item === "Work from home jobs") {
                                    setSearchQuery("")
                                    setSelectedLocation("Remote")
                                  } else {
                                    setSearchQuery(item.replace(" jobs", ""))
                                  }
                                  setHoveredNav(null)
                                  document.getElementById("jobs-section")?.scrollIntoView({ behavior: "smooth" })
                                  setToast(`Searching for: ${item}`)
                                }}
                                className="hover:text-blue-600 transition text-left cursor-pointer"
                              >
                                {item}
                              </button>
                            </li>
                          ))}
                        </ul>
                      </div>

                      {/* Col 2 */}
                      <div className="px-4 space-y-3">
                        <span className="text-xs font-bold text-slate-900 block">
                          {jobsMegaMenu.col2.title}
                        </span>
                        <ul className="space-y-2 text-xs text-slate-600 font-normal">
                          {jobsMegaMenu.col2.items.map((item) => (
                            <li key={item}>
                              <button
                                type="button"
                                onClick={() => {
                                  if (item === "Remote jobs" || item === "Work from home jobs") {
                                    setSearchQuery("")
                                    setSelectedLocation("Remote")
                                  } else {
                                    setSearchQuery(item.replace(" jobs", ""))
                                  }
                                  setHoveredNav(null)
                                  document.getElementById("jobs-section")?.scrollIntoView({ behavior: "smooth" })
                                  setToast(`Searching for: ${item}`)
                                }}
                                className="hover:text-blue-600 transition text-left cursor-pointer"
                              >
                                {item}
                              </button>
                            </li>
                          ))}
                        </ul>
                      </div>

                      {/* Col 3 */}
                      <div className="pl-4 space-y-3">
                        <span className="text-xs font-bold text-slate-900 block">
                          {jobsMegaMenu.col3.title}
                        </span>
                        <ul className="space-y-2 text-xs text-slate-600 font-normal">
                          {jobsMegaMenu.col3.items.map((item) => (
                            <li key={item}>
                              <button
                                type="button"
                                onClick={() => {
                                  const city = item.replace("Jobs in ", "")
                                  const cityMap: Record<string, string> = {
                                    Bangalore: "Bengaluru",
                                    Delhi: "Delhi NCR",
                                    Mumbai: "Mumbai & Pune",
                                    Pune: "Mumbai & Pune",
                                  }
                                  setSelectedLocation(cityMap[city] ?? city)
                                  setHoveredNav(null)
                                  document.getElementById("jobs-section")?.scrollIntoView({ behavior: "smooth" })
                                  setToast(`Location filtered to ${city}`)
                                }}
                                className="hover:text-blue-600 transition text-left cursor-pointer"
                              >
                                {item}
                              </button>
                            </li>
                          ))}
                        </ul>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* 2. COMPANIES LINK & MEGA-DROPDOWN */}
              <div
                className="relative h-full flex items-center px-3"
                onMouseEnter={() => setHoveredNav("companies")}
                onMouseLeave={() => setHoveredNav(null)}
              >
                <button
                  type="button"
                  aria-expanded={hoveredNav === "companies"}
                  onClick={() => {
                    setHoveredNav((prev) => (prev === "companies" ? null : "companies"))
                    document.getElementById("companies-section")?.scrollIntoView({ behavior: "smooth" })
                  }}
                  className={`flex items-center h-full transition cursor-pointer font-medium ${
                    hoveredNav === "companies" ? "text-slate-900 font-bold" : "hover:text-slate-900"
                  }`}
                >
                  Companies
                </button>

                {hoveredNav === "companies" && (
                  <span className="absolute bottom-0 left-2 right-2 h-[3px] bg-gradient-to-r from-blue-600 to-indigo-600 rounded-full" />
                )}

                {hoveredNav === "companies" && (
                  <div className="absolute top-16 left-0 w-[580px] max-w-[calc(100vw-2rem)] bg-white rounded-2xl border border-slate-200/90 shadow-2xl p-6 z-50 text-left">
                    <div className="grid grid-cols-3 divide-x divide-slate-100">
                      {/* Col 1 */}
                      <div className="pr-4 space-y-3">
                        <span className="text-xs font-bold text-slate-900 block">
                          {companiesMegaMenu.col1.title}
                        </span>
                        <ul className="space-y-2 text-xs text-slate-600 font-normal">
                          {companiesMegaMenu.col1.items.map((item) => (
                            <li key={item}>
                              <button
                                type="button"
                                onClick={() => {
                                  setSearchQuery(item)
                                  setHoveredNav(null)
                                  document.getElementById("jobs-section")?.scrollIntoView({ behavior: "smooth" })
                                  setToast(`Browsing ${item} companies`)
                                }}
                                className="hover:text-blue-600 transition text-left cursor-pointer"
                              >
                                {item}
                              </button>
                            </li>
                          ))}
                        </ul>
                      </div>

                      {/* Col 2 */}
                      <div className="px-4 space-y-3">
                        <span className="text-xs font-bold text-slate-900 block">
                          {companiesMegaMenu.col2.title}
                        </span>
                        <ul className="space-y-2 text-xs text-slate-600 font-normal">
                          {companiesMegaMenu.col2.items.map((item) => (
                            <li key={item}>
                              <button
                                type="button"
                                onClick={() => {
                                  setSearchQuery(item)
                                  setHoveredNav(null)
                                  document.getElementById("companies-section")?.scrollIntoView({ behavior: "smooth" })
                                  setToast(`Browsing ${item}`)
                                }}
                                className="hover:text-blue-600 transition text-left cursor-pointer"
                              >
                                {item}
                              </button>
                            </li>
                          ))}
                        </ul>
                      </div>

                      {/* Col 3 */}
                      <div className="pl-4 space-y-3">
                        <div className="flex items-center gap-1.5">
                          <span className="text-xs font-bold text-slate-900 block">
                            {companiesMegaMenu.col3.title}
                          </span>
                          <span className="text-[10px] text-blue-600 font-semibold">
                            {companiesMegaMenu.col3.brandTag}
                          </span>
                        </div>
                        <ul className="space-y-2 text-xs text-slate-600 font-normal">
                          {companiesMegaMenu.col3.items.map((item) => (
                            <li key={item.label}>
                              <button
                                type="button"
                                onClick={() => {
                                  setHoveredNav(null)
                                  navigate(item.to)
                                }}
                                className="hover:text-blue-600 transition text-left cursor-pointer"
                              >
                                {item.label}
                              </button>
                            </li>
                          ))}
                        </ul>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* 3. SERVICES LINK & MEGA-DROPDOWN */}
              <div
                className="relative h-full flex items-center px-3"
                onMouseEnter={() => setHoveredNav("services")}
                onMouseLeave={() => setHoveredNav(null)}
              >
                <button
                  type="button"
                  aria-expanded={hoveredNav === "services"}
                  onClick={() => setHoveredNav((prev) => (prev === "services" ? null : "services"))}
                  aria-label="Services (1 new update)"
                  className={`flex items-center gap-1.5 h-full transition cursor-pointer font-medium ${
                    hoveredNav === "services" ? "text-slate-900 font-bold" : "hover:text-slate-900"
                  }`}
                >
                  <span>Services</span>
                  <span
                    aria-hidden="true"
                    className="w-4 h-4 rounded-full bg-indigo-600 text-white text-[10px] font-bold flex items-center justify-center shadow-2xs"
                  >
                    1
                  </span>
                </button>

                {hoveredNav === "services" && (
                  <span className="absolute bottom-0 left-2 right-2 h-[3px] bg-gradient-to-r from-blue-600 to-indigo-600 rounded-full" />
                )}

                {hoveredNav === "services" && (
                  <div className="absolute top-16 left-0 w-[640px] max-w-[calc(100vw-2rem)] bg-white rounded-2xl border border-slate-200/90 shadow-2xl p-6 z-50 text-left">
                    <div className="grid grid-cols-3 divide-x divide-slate-100">
                      {/* Col 1 */}
                      <div className="pr-4 space-y-3">
                        <span className="text-xs font-bold text-slate-900 block">
                          {servicesMegaMenu.col1.title}
                        </span>
                        <ul className="space-y-2 text-xs text-slate-600 font-normal">
                          {servicesMegaMenu.col1.items.map((item) => (
                            <li key={item.label}>
                              <button
                                type="button"
                                onClick={() => {
                                  setHoveredNav(null)
                                  navigate(item.to)
                                }}
                                className="hover:text-blue-600 transition text-left cursor-pointer"
                              >
                                {item.label}
                              </button>
                            </li>
                          ))}
                        </ul>
                      </div>

                      {/* Col 2 */}
                      <div className="px-4 space-y-3">
                        <span className="text-xs font-bold text-slate-900 block">
                          {servicesMegaMenu.col2.title}
                        </span>
                        <ul className="space-y-2.5 text-xs text-slate-600 font-normal">
                          {servicesMegaMenu.col2.items.map((item) => (
                            <li key={item.label}>
                              <button
                                type="button"
                                onClick={() => {
                                  setHoveredNav(null)
                                  navigate(item.to)
                                }}
                                className="flex items-center gap-1.5 hover:text-blue-600 transition text-left cursor-pointer"
                              >
                                <span>{item.label}</span>
                                <span
                                  className={`text-[9px] font-bold px-1.5 py-0.5 rounded-full border ${
                                    item.isPopular
                                      ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                                      : "bg-blue-50 text-blue-700 border-blue-200"
                                  }`}
                                >
                                  {item.badge}
                                </span>
                              </button>
                            </li>
                          ))}
                        </ul>
                      </div>

                      {/* Col 3 */}
                      <div className="pl-4 space-y-4">
                        <div className="space-y-2">
                          <span className="text-xs font-bold text-slate-900 block">
                            {servicesMegaMenu.col3.title}
                          </span>
                          <ul className="space-y-2 text-xs text-slate-600 font-normal">
                            {servicesMegaMenu.col3.items.map((item) => (
                              <li key={item.label}>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setHoveredNav(null)
                                    navigate(item.to)
                                  }}
                                  className="hover:text-blue-600 transition text-left cursor-pointer"
                                >
                                  {item.label}
                                </button>
                              </li>
                            ))}
                          </ul>
                        </div>

                        {/* Promotional Offer */}
                        <div className="p-2.5 rounded-xl bg-indigo-50/70 border border-indigo-100 text-[11px] space-y-1">
                          <div className="flex items-center gap-1 text-indigo-700 font-bold">
                            <span className="w-1.5 h-1.5 rounded-full bg-indigo-600" />
                            <span>{servicesMegaMenu.col3.promo.tag}</span>
                          </div>
                          <p className="text-slate-600 leading-snug">
                            {servicesMegaMenu.col3.promo.text}
                          </p>
                        </div>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </nav>
          </div>

          {/* Right Header Actions */}
          <div className="flex items-center gap-3">
            <button
              type="button"
              className="text-xs sm:text-sm font-semibold text-slate-700 hover:text-blue-600 border border-slate-200 hover:border-blue-400 hover:bg-blue-50/50 px-5 py-1.5 rounded-full transition cursor-pointer"
              onClick={() => openLoginDrawer(null)}
            >
              {isAuthenticated ? "Workspace" : "Login"}
            </button>
            <button
              type="button"
              className="text-xs sm:text-sm font-semibold text-white bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 px-5 py-1.5 rounded-full transition shadow-xs shadow-blue-500/20 cursor-pointer"
              onClick={() => navigate("/candidate/register")}
            >
              Register
            </button>

            {/* For Employers Dropdown */}
            <div
              className="relative hidden sm:block"
              onMouseEnter={() => setHoveredNav("employers")}
              onMouseLeave={() => setHoveredNav(null)}
            >
              <button
                type="button"
                aria-expanded={hoveredNav === "employers"}
                onClick={() => setHoveredNav((prev) => (prev === "employers" ? null : "employers"))}
                className="text-xs sm:text-sm font-semibold text-slate-700 hover:text-blue-600 flex items-center gap-1 transition px-2 py-1.5 cursor-pointer"
              >
                <span>For employers</span>
                <ChevronDown size={14} className="text-slate-400" />
              </button>

              {hoveredNav === "employers" && (
                <div className="absolute right-0 top-full mt-1 w-56 bg-white rounded-xl border border-slate-200 shadow-xl p-2 z-50 space-y-1 text-left">
                  <button
                    type="button"
                    onClick={() => {
                      setHoveredNav(null)
                      navigate("/employer/jobs/new")
                    }}
                    className="w-full text-left px-3 py-2 rounded-lg text-xs font-semibold text-slate-800 hover:bg-slate-50 hover:text-blue-600 transition cursor-pointer"
                  >
                    Post a Hot Vacancy
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setHoveredNav(null)
                      navigate("/employer/search")
                    }}
                    className="w-full text-left px-3 py-2 rounded-lg text-xs font-semibold text-slate-800 hover:bg-slate-50 hover:text-blue-600 transition cursor-pointer"
                  >
                    Search Resumes (Resdex)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setHoveredNav(null)
                      navigate("/employer")
                    }}
                    className="w-full text-left px-3 py-2 rounded-lg text-xs font-semibold text-slate-800 hover:bg-slate-50 hover:text-blue-600 transition cursor-pointer"
                  >
                    Employer Dashboard
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setHoveredNav(null)
                      navigate("/enterprise")
                    }}
                    className="w-full text-left px-3 py-2 rounded-lg text-xs font-semibold text-slate-800 hover:bg-slate-50 hover:text-blue-600 transition cursor-pointer"
                  >
                    Enterprise Multi-Org
                  </button>
                </div>
              )}
            </div>

            <button
              type="button"
              className="w-9 h-9 rounded-full border border-slate-200 text-slate-600 hover:bg-slate-100 flex items-center justify-center transition"
              onClick={() => navigate("/candidate")}
              title="Candidate Workspace"
            >
              <User size={16} />
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-8 sm:pt-12 pb-20 space-y-12">
        {/* 2. HERO SECTION - VIBRANT & REFINED WITH EMPLOYEE DASHBOARD PALETTE */}
        <section className="text-center max-w-4xl mx-auto pt-2 space-y-5">
          {/* Eyebrow Pill */}
          <div className="inline-flex items-center gap-2.5 px-4 py-1.5 rounded-full bg-gradient-to-r from-blue-500/10 via-indigo-500/10 to-violet-500/10 border border-blue-200/90 text-blue-700 text-xs font-semibold tracking-wide shadow-xs shadow-blue-500/10 backdrop-blur-md">
            <span className="flex h-2 w-2 relative">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-blue-400 opacity-75" />
              <span className="relative inline-flex rounded-full h-2 w-2 bg-blue-600" />
            </span>
            <Sparkles size={13} className="text-blue-600" />
            <span>FRONTIER TECH & LEADERSHIP ROLES · DIRECT TO HIRING MANAGERS</span>
          </div>

          {/* Main Title with Radiant Gradient Focus */}
          <h1 className="text-4xl sm:text-5xl md:text-6xl font-extrabold text-slate-900 tracking-tight leading-[1.12]">
            Find your dream{" "}
            <span className="bg-gradient-to-r from-blue-600 via-indigo-600 to-violet-600 bg-clip-text text-transparent">
              tech & leadership
            </span>{" "}
            job
            <br className="hidden sm:inline" /> now
          </h1>

          {/* Subtitle */}
          <p className="text-base sm:text-lg text-slate-600 max-w-2xl mx-auto font-normal leading-relaxed">
            Curated roles for India's tech, AI & product talent. Zero spam, transparent compensation ranges.
          </p>

          {/* Unified Floating Search Card with Luminous Elevation */}
          <div className="pt-3">
            <form
              onSubmit={(e) => {
                e.preventDefault()
                updateSearchQueryAndUrl(searchQuery)
                const el = document.getElementById("jobs-section")
                el?.scrollIntoView({ behavior: "smooth" })
                setToast(`Showing matching opportunities (${filteredJobs.length} available)`)
              }}
              className="bg-white/95 backdrop-blur-md rounded-2xl shadow-[0_14px_44px_-8px_rgba(37,99,235,0.12),0_2px_8px_rgba(15,23,42,0.04)] border border-blue-100/90 hover:border-blue-300 transition-all p-2 sm:p-2.5 flex flex-col md:flex-row items-stretch md:items-center gap-2 md:gap-0 divide-y md:divide-y-0 md:divide-x divide-slate-100 text-left"
            >
              {/* Field 1: Role or Keyword */}
              <div className="flex-1 px-4 py-2 sm:py-1">
                <label htmlFor="search-role-input" className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                  Role, Company or Skills
                </label>
                <div className="flex items-center gap-2 mt-0.5">
                  <Search size={16} className="text-blue-600 shrink-0" />
                  <input
                    list="public-job-suggestions" id="search-role-input"
                    name="searchQuery"
                    type="text"
                    maxLength={200}
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="e.g. React, Gen AI, Figma"
                    className="w-full text-sm font-semibold text-slate-800 placeholder:text-slate-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 bg-transparent"
                  />
                  <datalist id="public-job-suggestions">{suggestions.map(value => <option key={value} value={value} />)}</datalist>
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => updateSearchQueryAndUrl("")}
                      className="text-slate-400 hover:text-slate-600 p-1 cursor-pointer transition shrink-0"
                      title="Clear search"
                    >
                      <X size={15} />
                    </button>
                  )}
                </div>
              </div>

              {/* Field 2: Experience */}
              <div className="md:w-56 px-4 py-2 sm:py-1">
                <label htmlFor="search-exp-select" className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                  Experience Level
                </label>
                <div className="flex items-center justify-between mt-0.5 cursor-pointer">
                  <div className="flex items-center gap-2">
                    <Briefcase size={16} className="text-indigo-600 shrink-0" />
                    <select
                      id="search-exp-select"
                      name="experience"
                      aria-label="Experience Level"
                      value={selectedExp}
                      onChange={(e) => {
                        setSelectedExp(e.target.value)
                        setToast(`Filter updated: ${e.target.value}`)
                      }}
                      className="text-xs sm:text-sm font-semibold text-slate-800 bg-transparent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 cursor-pointer"
                    >
                      <option>All Experience Levels</option>
                      {experienceLevels.map(level => <option key={level}>{level}</option>)}
                    </select>
                  </div>
                </div>
              </div>

              {/* Field 3: Location */}
              <div className="md:w-60 px-4 py-2 sm:py-1">
                <label htmlFor="search-location-select" className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                  Location
                </label>
                <div className="flex items-center justify-between mt-0.5 cursor-pointer">
                  <div className="flex items-center gap-2">
                    <MapPin size={16} className="text-violet-600 shrink-0" />
                    <select
                      id="search-location-select"
                      name="location"
                      aria-label="Location"
                      value={selectedLocation}
                      onChange={(e) => {
                        setSelectedLocation(e.target.value)
                        setToast(`Location updated: ${e.target.value}`)
                      }}
                      className="text-xs sm:text-sm font-semibold text-slate-800 bg-transparent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 cursor-pointer"
                    >
                      <option value="All Locations">All Locations</option>
                      <option value="Bengaluru">Bengaluru</option>
                      <option value="Mumbai & Pune">Mumbai & Pune</option>
                      <option value="Delhi NCR">Delhi NCR</option>
                      <option value="Hyderabad">Hyderabad</option>
                      <option value="Chennai">Chennai</option>
                      <option value="Remote">Remote</option>
                    </select>
                  </div>
                </div>
              </div>

              {/* Search Button */}
              <div className="p-1">
                <button
                  type="submit"
                  className="w-full md:w-auto px-7 py-3.5 bg-gradient-to-r from-blue-600 via-indigo-600 to-violet-600 hover:from-blue-700 hover:via-indigo-700 hover:to-violet-700 text-white font-semibold text-sm rounded-xl flex items-center justify-center gap-2 transition-all shadow-md shadow-indigo-500/25 hover:shadow-indigo-500/40 transform hover:-translate-y-0.5 cursor-pointer"
                >
                  <span>Search</span>
                  <ArrowRight size={16} />
                </button>
              </div>
            </form>

          </div>
        </section>

        {/* 3. PLATFORM METRICS DASHBOARD - VIBRANT ACCENTS */}
        <section className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
          <div className="bg-gradient-to-b from-emerald-50/40 via-white to-white rounded-2xl border border-slate-200/80 border-t-2 border-t-emerald-500 p-4 sm:p-5 shadow-2xs hover:shadow-sm hover:-translate-y-0.5 transition-all">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-600 uppercase tracking-wider">Open roles</span>
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 text-xs font-semibold border border-emerald-200/80 shadow-2xs">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                Live
              </span>
            </div>
            <div className="mt-3">
              <div className="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight">{publicJobsList.length}</div>
              <p className="text-xs text-slate-500 mt-1 font-normal">Live job postings from employers</p>
            </div>
          </div>

          <div className="bg-gradient-to-b from-blue-50/40 via-white to-white rounded-2xl border border-slate-200/80 border-t-2 border-t-blue-500 p-4 sm:p-5 shadow-2xs hover:shadow-sm hover:-translate-y-0.5 transition-all">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-600 uppercase tracking-wider">Companies hiring</span>
              <span className="text-xs font-semibold text-blue-700 bg-blue-50 border border-blue-200/80 px-2.5 py-0.5 rounded-full shadow-2xs">Live</span>
            </div>
            <div className="mt-3">
              <div className="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight">{hiringCompanies.length}</div>
              <p className="text-xs text-slate-500 mt-1 font-normal">Organizations with active mandates</p>
            </div>
          </div>

          <div className="bg-gradient-to-b from-amber-50/40 via-white to-white rounded-2xl border border-slate-200/80 border-t-2 border-t-amber-500 p-4 sm:p-5 shadow-2xs hover:shadow-sm hover:-translate-y-0.5 transition-all">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-600 uppercase tracking-wider">{totalApplicants === 1 ? "Application received" : "Applications received"}</span>
              <span className="text-xs font-semibold text-amber-800 bg-amber-50 border border-amber-200/80 px-2.5 py-0.5 rounded-full shadow-2xs">Live</span>
            </div>
            <div className="mt-3">
              <div className="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight">{totalApplicants}</div>
              <p className="text-xs text-slate-500 mt-1 font-normal">Across all live roles</p>
            </div>
          </div>

          <div className="bg-gradient-to-b from-purple-50/40 via-white to-white rounded-2xl border border-slate-200/80 border-t-2 border-t-purple-500 p-4 sm:p-5 shadow-2xs hover:shadow-sm hover:-translate-y-0.5 transition-all">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-600 uppercase tracking-wider">Newest posting</span>
              <span className="text-xs font-semibold text-purple-700 bg-purple-50 border border-purple-200/80 px-2.5 py-0.5 rounded-full shadow-2xs">Live</span>
            </div>
            <div className="mt-3">
              <div className="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight">{latestPosting}</div>
              <p className="text-xs text-slate-500 mt-1 font-normal">Most recent role published</p>
            </div>
          </div>
        </section>

        {/* 4. TOP COMPANIES HIRING - CLEAN REFINED GRID */}
        <section id="companies-section" className="space-y-4 pt-2">
          <div className="flex items-end justify-between">
            <div>
              <span className="text-xs font-medium text-slate-500 uppercase tracking-wider block">
                Organizations hiring
              </span>
              <h2 className="text-xl sm:text-2xl font-semibold text-slate-900 tracking-tight">
                Top companies hiring on MakersCorner
              </h2>
            </div>
            <button
              type="button"
              onClick={() => navigate("/candidate/jobs")}
              className="text-xs font-medium text-blue-600 hover:text-blue-700 flex items-center gap-1 hover:underline cursor-pointer"
            >
              View all jobs →
            </button>
          </div>

          {/* Company Cards Grid */}
          {hiringCompanies.length === 0 ? (
            <div className="text-center py-10 bg-white rounded-2xl border border-slate-200 p-6 space-y-2">
              <Building2 size={28} className="mx-auto text-slate-300" />
              <h3 className="text-base font-semibold text-slate-800">No companies are hiring yet</h3>
              <p className="text-xs text-slate-500 max-w-sm mx-auto font-normal">
                Employer organizations appear here as soon as they publish a job posting.
              </p>
            </div>
          ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 sm:gap-4">
            {hiringCompanies.map((c) => (
              <div
                key={c.id}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault()
                    navigate(
                      `/c/${encodeURIComponent(
                        c.slug ||
                          c.name
                            .toLowerCase()
                            .replace(/[^a-z0-9]+/g, "-")
                            .replace(/^-+|-+$/g, ""),
                      )}`,
                    )
                  }
                }}
                onClick={() =>
                  navigate(
                    `/c/${encodeURIComponent(
                      c.slug ||
                        c.name
                          .toLowerCase()
                          .replace(/[^a-z0-9]+/g, "-")
                          .replace(/^-+|-+$/g, ""),
                    )}`,
                  )
                }
                className="bg-white rounded-2xl p-4 border border-slate-200/80 hover:border-blue-400 hover:shadow-xs transition-all cursor-pointer flex flex-col justify-between space-y-3 group"
              >
                <div className="flex items-center justify-between">
                  <div className={`w-9 h-9 rounded-xl ${c.badgeBg} flex items-center justify-center font-medium text-xs shadow-xs`}>
                    {c.initials}
                  </div>
                  <div className="flex items-center gap-1 text-xs font-medium text-slate-700 bg-slate-50 border border-slate-200/60 px-2 py-0.5 rounded-md">
                    {c.openRoles} {c.openRoles === 1 ? "role" : "roles"}
                  </div>
                </div>
                <div>
                  <h4 className="font-medium text-sm text-slate-900 leading-snug group-hover:text-blue-600 transition">{c.name}</h4>
                  <p className="text-xs text-slate-500 truncate mt-0.5 font-normal">{c.locations}</p>
                </div>
                <div className="pt-2 border-t border-slate-100 text-xs font-normal text-slate-600 truncate">
                  {c.openRoles} active {c.openRoles === 1 ? "opening" : "openings"}
                </div>
              </div>
            ))}
          </div>
          )}
        </section>

        {/* 5. FEATURED VERIFIED OPPORTUNITIES */}
        <section id="jobs-section" className="space-y-4 pt-6">
          <div className="flex items-end justify-between">
            <div className="flex items-start gap-3">
              <div className="w-1 h-6 rounded-full bg-blue-600 mt-1 shrink-0" />
              <div>
                <h2 className="text-xl sm:text-2xl font-semibold text-slate-900 tracking-tight">
                  Open Opportunities
                </h2>
                <p className="text-xs sm:text-sm text-slate-500 font-normal">
                  Live roles published by employers, with compensation visible up front.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => navigate("/candidate/jobs")}
              className="text-xs font-medium text-blue-600 hover:text-blue-700 flex items-center gap-1 hover:underline cursor-pointer"
            >
              View all jobs →
            </button>
          </div>

          {searchQuery && (
            <div className="flex items-center justify-between px-1 py-1.5 text-xs text-slate-500 font-normal">
              <span>
                About {filteredJobs.length} matching {filteredJobs.length === 1 ? "opportunity" : "opportunities"}
              </span>
              <button
                type="button"
                onClick={() => updateSearchQueryAndUrl("")}
                className="text-blue-600 hover:underline font-medium cursor-pointer"
              >
                Clear filter
              </button>
            </div>
          )}

          {/* Wide Job Cards List */}
          <div className="space-y-3">
            {filteredJobs.length === 0 ? (
              <div className="text-center py-12 bg-white rounded-2xl border border-slate-200 p-6 space-y-3">
                <Search size={32} className="mx-auto text-slate-300" />
                {publicJobsList.length === 0 ? (
                  <>
                    <h3 className="text-base font-semibold text-slate-800">No job postings yet</h3>
                    <p className="text-xs text-slate-500 max-w-sm mx-auto font-normal">
                      No employer has published a role yet. Sign in to your employer workspace to post
                      the first opening — it will appear here immediately.
                    </p>
                  </>
                ) : (
                  <>
                    <h3 className="text-base font-semibold text-slate-800">No jobs matched "{searchQuery}"</h3>
                    {correction && <button type="button" onClick={() => updateSearchQueryAndUrl(correction)}>Search for {correction}</button>}
                    <p className="text-xs text-slate-500 max-w-sm mx-auto font-normal">
                      Try a different role title, skill, department or location.
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        const next = new URLSearchParams(searchParams)
                        for (const key of ["q", "experience", "location"]) next.delete(key)
                        setSearchQuery("")
                        setSearchParams(next, { replace: true })
                      }}
                      className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-medium rounded-lg cursor-pointer"
                    >
                      Reset search filter
                    </button>
                  </>
                )}
              </div>
            ) : (
              filteredJobs.map((job) => (
              <div
                key={job.id}
                className="bg-white rounded-2xl border border-slate-200/90 hover:border-blue-400 hover:shadow-sm transition p-5 space-y-4"
              >
                {/* Top Row: Title, Company, CTC, Actions */}
                <div className="flex flex-col md:flex-row md:items-start justify-between gap-3">
                  <div className="flex items-start gap-3.5">
                    <div className={`w-10 h-10 rounded-xl ${job.companyBg} flex items-center justify-center font-medium text-xs shrink-0 shadow-xs`}>
                      {job.initials}
                    </div>
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <h3 className="text-base font-semibold text-slate-900">
                          <Link to={`/jobs/${job.id}`} className="hover:text-blue-600 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-blue-600">
                            {job.title}
                          </Link>
                        </h3>
                        <span className="text-xs font-medium px-2.5 py-0.5 rounded-full bg-blue-50 text-blue-600 border border-blue-200/60">
                          {job.department}
                        </span>
                      </div>
                      <div className="flex items-center gap-2 text-xs text-slate-500 mt-1 flex-wrap font-normal">
                        <span className="font-medium text-slate-700">{job.company}</span>
                        <span>·</span>
                        <span className="flex items-center gap-1 text-slate-500">
                          <MapPin size={12} className="text-slate-400" />
                          {job.location}
                          {job.workMode ? ` · ${job.workMode}` : ""}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* CTC & Apply button */}
                  <div className="flex items-center md:flex-col md:items-end justify-between gap-3 shrink-0 pt-2 md:pt-0 border-t md:border-t-0 border-slate-100">
                    <div className="text-right">
                      <span className="text-base font-semibold text-slate-900 block">
                        {job.salary}
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => handleApplyClick(job)}
                        className="px-4 py-2 bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white text-xs font-semibold rounded-xl flex items-center gap-1.5 transition-all shadow-xs shadow-blue-500/20 cursor-pointer"
                      >
                        <span>Quick Apply</span>
                        <ExternalLink size={13} />
                      </button>
                    </div>
                  </div>
                </div>

                {/* Meta details row: Exp, Equity, Posted, Applicants */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 py-2.5 px-3 bg-gradient-to-r from-slate-50/90 via-blue-50/30 to-indigo-50/20 border border-slate-100 rounded-xl text-xs text-slate-600 font-normal">
                  <div className="flex items-center gap-1.5 truncate">
                    <Briefcase size={13} className="text-blue-500 shrink-0" />
                    <span>Exp: <span className="text-slate-800 font-medium">{job.exp}</span></span>
                  </div>
                  <div className="flex items-center gap-1.5 truncate">
                    <Building2 size={13} className="text-emerald-500 shrink-0" />
                    <span>Mode: <span className="text-slate-800 font-medium">{job.workMode || job.location}</span></span>
                  </div>
                  <div className="flex items-center gap-1.5 truncate">
                    <Clock size={13} className="text-amber-500 shrink-0" />
                    <span>Posted: <span className="text-slate-800 font-medium">{job.postedDays}</span></span>
                  </div>
                  <div className="flex items-center gap-1.5 truncate">
                    <Users size={13} className="text-indigo-500 shrink-0" />
                    <span className="text-slate-800 font-medium">{applicantLabel(job.applicantsCount)}</span>
                  </div>
                </div>

                {/* Skills tags and Interview route */}
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs pt-1">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {job.skills.map((s) => (
                      <span
                        key={s}
                        className="px-2.5 py-1 rounded-md bg-slate-100/70 hover:bg-blue-50/60 border border-slate-200/60 hover:border-blue-200 text-slate-700 font-medium text-xs transition"
                      >
                        {s}
                      </span>
                    ))}
                  </div>
                </div>
              </div>
            )))}
          </div>
        </section>

        {/* 6. DUAL PERSONA VALUE CARDS - VIBRANT & SIMPLE */}
        <section className="grid grid-cols-1 md:grid-cols-2 gap-5 pt-2">
          {/* Card 1: For Job Seekers */}
          <div className="bg-gradient-to-br from-blue-50/70 via-white to-indigo-50/40 rounded-2xl border border-blue-100/90 p-6 sm:p-7 flex flex-col justify-between space-y-5 shadow-2xs hover:shadow-xs hover:border-blue-200 transition-all">
            <div className="space-y-2.5">
              <span className="inline-block px-3 py-1 rounded-full text-xs font-semibold bg-blue-100/70 text-blue-700 border border-blue-200/60 shadow-2xs">
                For Job Seekers
              </span>
              <h3 className="text-xl font-bold text-slate-900 tracking-tight">
                Accelerate your career with curated roles
              </h3>
              <p className="text-xs sm:text-sm text-slate-600 leading-relaxed font-normal">
                Direct route to founders and engineering heads. Transparent CTCs, pre-vetted opportunities, and zero spam.
              </p>
            </div>
            <div>
              <button
                type="button"
                onClick={() => navigate("/candidate")}
                className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white font-semibold text-xs sm:text-sm shadow-xs shadow-blue-500/20 transition cursor-pointer"
              >
                Explore Candidate Workspace →
              </button>
            </div>
          </div>

          {/* Card 2: For Employers */}
          <div className="bg-gradient-to-br from-indigo-50/50 via-white to-purple-50/30 rounded-2xl border border-indigo-100/90 p-6 sm:p-7 flex flex-col justify-between space-y-5 shadow-2xs hover:shadow-xs hover:border-indigo-200 transition-all">
            <div className="space-y-2.5">
              <span className="inline-block px-3 py-1 rounded-full text-xs font-semibold bg-indigo-100/70 text-indigo-700 border border-indigo-200/60 shadow-2xs">
                For Employers
              </span>
              <h3 className="text-xl font-bold text-slate-900 tracking-tight">
                Hire India's top 1% tech & product talent
              </h3>
              <p className="text-xs sm:text-sm text-slate-600 leading-relaxed font-normal">
                Pre-vetted engineering leads, AI architects, and executive leaders. Close offers in days, not months.
              </p>
            </div>
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => navigate("/employer")}
                className="px-5 py-2.5 rounded-xl bg-slate-900 hover:bg-black text-white font-semibold text-xs sm:text-sm shadow-xs transition cursor-pointer"
              >
                Post a Job Mandate
              </button>
              <button
                type="button"
                onClick={() => navigate("/enterprise")}
                className="text-xs font-semibold text-indigo-600 hover:text-indigo-800 transition cursor-pointer"
              >
                Enterprise Solutions →
              </button>
            </div>
          </div>
        </section>
      </main>

      {/* 7. MINIMAL & CLEAN FOOTER */}
      <footer className="bg-white border-t border-slate-200/80 py-8 text-xs text-slate-500">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 flex flex-col sm:flex-row items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <img
              src={`${import.meta.env.BASE_URL}makerscorner-logo.png`}
              alt="MakersCorner"
              width={20}
              height={20}
              loading="lazy"
              decoding="async"
              className="w-5 h-5 rounded-md bg-white border border-slate-200/80 p-0.5 object-contain"
            />
            <span className="font-semibold text-slate-800">MakersCorner</span>
            <span className="text-slate-400">© 2026 All rights reserved.</span>
          </div>
          <div className="flex items-center gap-6 text-slate-500 text-xs">
            <button
              type="button"
              onClick={() =>
                isAuthenticated && user?.role === "CANDIDATE"
                  ? navigate("/candidate/jobs")
                  : document.getElementById("jobs-section")?.scrollIntoView({ behavior: "smooth" })
              }
              className="hover:text-blue-600 transition cursor-pointer"
            >
              Find Jobs
            </button>
            <button type="button" onClick={() => navigate("/employer")} className="hover:text-blue-600 transition cursor-pointer">For Employers</button>
            {user?.role === "SUPER_ADMIN" && (
              <button type="button" onClick={() => navigate("/admin/security")} className="hover:text-blue-600 transition cursor-pointer">Privacy & Security</button>
            )}
          </div>
        </div>
      </footer>

      {/* 10. RIGHT-SIDE SLIDE-OVER LOGIN DRAWER */}
      {authDrawerOpen && (
        <div
          className="fixed inset-0 z-50 overflow-hidden"
          role="dialog"
          aria-modal="true"
          aria-labelledby="auth-drawer-title"
        >
          {/* Dark Backdrop */}
          <div
            role="button"
            tabIndex={0}
            aria-label="Close sign in drawer"
            className="fixed inset-0 bg-slate-900/40 backdrop-blur-xs transition-opacity"
            onClick={closeAuthDrawer}
            onKeyDown={(e) => {
              if (e.key === "Escape" || e.key === "Enter" || e.key === " ") {
                e.preventDefault()
                closeAuthDrawer()
              }
            }}
          />

          {/* Slide-over panel */}
          <div className="fixed inset-y-0 right-0 max-w-full flex pl-10">
            <div className="w-screen max-w-md bg-white shadow-2xl flex flex-col p-6 sm:p-8 relative overflow-y-auto z-10">
              {/* Close Button on top right */}
              <button
                type="button"
                onClick={closeAuthDrawer}
                className="absolute top-5 right-5 text-slate-400 hover:text-slate-700 p-1.5 rounded-full hover:bg-slate-100 transition cursor-pointer"
                aria-label="Close panel"
              >
                <X size={20} />
              </button>

              {/* Header */}
              <div className="flex items-baseline justify-between mt-2 mb-5">
                <h2 id="auth-drawer-title" className="text-xl sm:text-2xl font-bold text-slate-900">
                  {isAuthenticated && user ? "Your Session" : "Login"}
                </h2>
                {!isAuthenticated && (
                  <button
                    type="button"
                    onClick={() => {
                      closeAuthDrawer()
                      navigate("/candidate/register")
                    }}
                    className="text-xs font-semibold text-blue-600 hover:underline cursor-pointer"
                  >
                    Register for free
                  </button>
                )}
              </div>

              {(authError || syncError) && (
                <div className="mb-4 p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-start justify-between gap-2">
                  <span>{authError || syncError}</span>
                  <button
                    type="button"
                    onClick={() => {
                      clearAuthError()
                      clearSyncError()
                    }}
                    className="text-rose-500 hover:text-rose-800 font-bold shrink-0 cursor-pointer"
                    aria-label="Dismiss error"
                  >
                    ×
                  </button>
                </div>
              )}

              {isAuthenticated && user ? (
                <div className="space-y-4 py-2">
                  <div className="p-4 rounded-2xl bg-blue-50/70 border border-blue-200 space-y-1">
                    <div className="text-xs font-bold uppercase tracking-wider text-blue-700">
                      Signed In
                    </div>
                    <div className="text-base font-bold text-slate-900">{user.fullName}</div>
                    <div className="text-xs text-slate-600">{user.email}</div>
                    <div className="text-[11px] font-semibold text-blue-700 pt-1">
                      Role: {user.role.replace(/_/g, " ")}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      closeAuthDrawer()
                      navigate(getDashboardPathForRole(user.role))
                    }}
                    className="w-full py-3 rounded-full bg-blue-600 hover:bg-blue-700 text-white font-bold text-sm shadow-sm transition cursor-pointer"
                  >
                    Continue to Workspace
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      logout()
                      setToast("Signed out securely.")
                    }}
                    className="w-full py-2.5 rounded-full border border-slate-200 hover:bg-slate-50 text-slate-700 font-semibold text-xs transition cursor-pointer"
                  >
                    Sign out and switch account
                  </button>
                </div>
              ) : (
                <>
                  {selectedJobForApply && (
                    <div className="mb-4 p-3 bg-blue-50 border border-blue-200 rounded-xl space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <strong className="text-blue-900">{selectedJobForApply.company}</strong>
                        <span className="font-bold text-blue-700">{selectedJobForApply.salary}</span>
                      </div>
                      <div className="text-[11px] text-blue-700 truncate">
                        Applying for: {selectedJobForApply.title}
                      </div>
                    </div>
                  )}

                  {pendingEmployerEmail &&
                    loginMode === "password" &&
                    (!loginEmail.trim() ||
                      loginEmail.trim().toLowerCase() ===
                        pendingEmployerEmail.trim().toLowerCase()) && (
                    <div className="mb-4 p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs space-y-1">
                      <strong className="block font-bold">
                        Employer Approval Pending ({pendingEmployerEmail})
                      </strong>
                      <p className="leading-relaxed">
                        Our team is reviewing your organization request. Once an administrator approves it, sign in below to access your Employer workspace.
                      </p>
                    </div>
                  )}

                  {/* Login Mode Toggle: Password vs Candidate Email OTP */}
                  {!mfaStepRequired && (
                  <div className="grid grid-cols-2 gap-1.5 p-1 rounded-lg bg-slate-100 mb-3 text-xs font-semibold">
                    <button
                      type="button"
                      onClick={() => {
                        setLoginMode("otp")
                        setLoginError("")
                      }}
                      className={`py-1.5 rounded-md transition cursor-pointer ${
                        loginMode === "otp"
                          ? "bg-white text-slate-900 shadow-xs"
                          : "text-slate-600 hover:text-slate-900"
                      }`}
                    >
                      Candidate Email OTP
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setLoginMode("password")
                        setLoginError("")
                      }}
                      className={`py-1.5 rounded-md transition cursor-pointer ${
                        loginMode === "password"
                          ? "bg-white text-slate-900 shadow-xs"
                          : "text-slate-600 hover:text-slate-900"
                      }`}
                    >
                      Password
                    </button>
                  </div>
                  )}

                  {/* Login Form */}
                  <form onSubmit={handleManualLogin} className="space-y-3.5">
                    {mfaStepRequired ? (
                      <div className="space-y-3">
                        <div className="p-3 rounded-xl bg-blue-50 border border-blue-200 text-blue-900 text-xs space-y-1">
                          <div className="flex items-center gap-1.5 font-bold">
                            <ShieldCheck size={14} /> Two-Factor Authentication Required
                          </div>
                          <p className="text-blue-800/90 leading-relaxed">
                            {mfaUseRecovery
                              ? "Enter one of your one-time recovery codes to finish signing in."
                              : "Enter the 6-digit code from your authenticator app to finish signing in."}
                          </p>
                        </div>

                        {mfaUseRecovery ? (
                          <div>
                            <label htmlFor="login-mfa-recovery" className="block text-xs font-bold text-slate-800 mb-1.5">
                              Recovery Code
                            </label>
                            <input
                              id="login-mfa-recovery"
                              name="recoveryCode"
                              type="text"
                              autoFocus
                              required
                              maxLength={64}
                              value={mfaRecoveryCode}
                              onChange={(e) => setMfaRecoveryCode(e.target.value)}
                              placeholder="Enter recovery code"
                              className="w-full px-3.5 py-2.5 rounded-lg border border-slate-200 text-xs sm:text-sm font-mono text-slate-900 placeholder:text-slate-400 focus:outline-hidden focus:border-blue-500 focus:ring-1 focus:ring-blue-500 transition"
                            />
                          </div>
                        ) : (
                          <div>
                            <label htmlFor="login-mfa-code" className="block text-xs font-bold text-slate-800 mb-1.5">
                              6-Digit Authenticator Code
                            </label>
                            <input
                              id="login-mfa-code"
                              name="mfaCode"
                              type="text"
                              inputMode="numeric"
                              autoComplete="one-time-code"
                              autoFocus
                              required
                              maxLength={6}
                              value={mfaCode}
                              onChange={(e) => setMfaCode(e.target.value.replace(/\D/g, ""))}
                              placeholder="000000"
                              className="w-full px-3.5 py-2.5 rounded-lg border border-slate-200 text-xs sm:text-sm tracking-widest font-mono text-slate-900 placeholder:text-slate-400 focus:outline-hidden focus:border-blue-500 focus:ring-1 focus:ring-blue-500 transition"
                            />
                          </div>
                        )}

                        <div className="flex items-center justify-between text-xs">
                          <button
                            type="button"
                            onClick={() => {
                              setMfaUseRecovery((prev) => !prev)
                              setLoginError("")
                            }}
                            className="font-semibold text-blue-600 hover:underline cursor-pointer"
                          >
                            {mfaUseRecovery ? "Use 6-digit authenticator code" : "Use a recovery code instead"}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setMfaStepRequired(false)
                              setMfaUseRecovery(false)
                              setMfaCode("")
                              setMfaRecoveryCode("")
                              setLoginError("")
                            }}
                            className="font-semibold text-slate-600 hover:text-slate-900 hover:underline cursor-pointer"
                          >
                            Back / Cancel
                          </button>
                        </div>
                      </div>
                    ) : (
                    <>
                    <div>
                      <label htmlFor="login-email" className="block text-xs font-bold text-slate-800 mb-1.5">
                        Email Address
                      </label>
                      <input
                        id="login-email"
                        name="email"
                        type="email"
                        autoComplete="email"
                        autoFocus
                        required
                        maxLength={200}
                        value={loginEmail}
                        onChange={(e) => {
                          setLoginEmail(e.target.value)
                          setOtpSentMsg("")
                          setResetSentMsg("")
                        }}
                        placeholder="Enter your registered email"
                        className="w-full px-3.5 py-2.5 rounded-lg border border-slate-200 text-xs sm:text-sm text-slate-900 placeholder:text-slate-400 focus:outline-hidden focus:border-blue-500 focus:ring-1 focus:ring-blue-500 transition"
                      />
                    </div>

                    {loginMode === "reset" ? (
                      <>
                        {resetSentMsg && (
                          <div className="p-2.5 rounded-lg bg-sky-50 border border-sky-200 text-sky-900 text-xs">
                            {resetSentMsg}
                          </div>
                        )}
                        {resetSentMsg && (
                          <div className="space-y-3">
                            <div>
                              <label htmlFor="reset-code" className="block text-xs font-bold text-slate-800 mb-1.5">
                                6-Digit Reset Code
                              </label>
                              <input
                                id="reset-code"
                                name="resetCode"
                                type="text"
                                inputMode="numeric"
                                maxLength={6}
                                required
                                value={resetCode}
                                onChange={(e) => setResetCode(e.target.value.replace(/\D/g, ""))}
                                placeholder="Enter 6-digit code"
                                className="w-full px-3.5 py-2.5 rounded-lg border border-slate-200 text-xs sm:text-sm tracking-widest font-mono text-slate-900 placeholder:text-slate-400 focus:outline-hidden focus:border-blue-500 focus:ring-1 focus:ring-blue-500 transition"
                              />
                            </div>
                            <div>
                              <label htmlFor="reset-new-password" className="block text-xs font-bold text-slate-800 mb-1.5">
                                New Password
                              </label>
                              <input
                                id="reset-new-password"
                                name="newPassword"
                                type="password"
                                autoComplete="new-password"
                                minLength={8}
                                maxLength={200}
                                required
                                value={resetNewPassword}
                                onChange={(e) => setResetNewPassword(e.target.value)}
                                placeholder="At least 8 characters"
                                className="w-full px-3.5 py-2.5 rounded-lg border border-slate-200 text-xs sm:text-sm text-slate-900 placeholder:text-slate-400 focus:outline-hidden focus:border-blue-500 focus:ring-1 focus:ring-blue-500 transition"
                              />
                            </div>
                          </div>
                        )}
                        <div className="text-right">
                          <button
                            type="button"
                            onClick={() => {
                              setLoginMode("password")
                              setLoginError("")
                              setResetSentMsg("")
                              setResetCode("")
                              setResetNewPassword("")
                            }}
                            className="text-xs font-semibold text-blue-600 hover:underline cursor-pointer"
                          >
                            Back to Password Login
                          </button>
                        </div>
                      </>
                    ) : loginMode === "otp" ? (
                      <>
                        {otpSentMsg && (
                          <div className="p-2.5 rounded-lg bg-sky-50 border border-sky-200 text-sky-900 text-xs">
                            {otpSentMsg}
                          </div>
                        )}
                        {otpSentMsg && (
                          <div>
                            <label htmlFor="login-otp" className="block text-xs font-bold text-slate-800 mb-1.5">
                              6-Digit Email OTP
                            </label>
                            <div className="flex gap-2">
                              <input
                                id="login-otp"
                                name="otp"
                                type="text"
                                inputMode="numeric"
                                maxLength={6}
                                required
                                value={otpCode}
                                onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, ""))}
                                placeholder="Enter 6-digit code"
                                className="w-full px-3.5 py-2.5 rounded-lg border border-slate-200 text-xs sm:text-sm tracking-widest font-mono text-slate-900 placeholder:text-slate-400 focus:outline-hidden focus:border-blue-500 focus:ring-1 focus:ring-blue-500 transition"
                              />
                              <button
                                type="button"
                                disabled={otpSending}
                                onClick={async () => {
                                  setOtpSending(true)
                                  setLoginError("")
                                  try {
                                    const msg = await requestLoginOtp(loginEmail.trim())
                                    setOtpSentMsg(msg)
                                  } catch (err) {
                                    setLoginError(err instanceof Error ? err.message : "Unable to resend code")
                                  } finally {
                                    setOtpSending(false)
                                  }
                                }}
                                className="px-3 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 shrink-0 cursor-pointer"
                              >
                                {otpSending ? "Sending…" : "Resend"}
                              </button>
                            </div>
                          </div>
                        )}
                      </>
                    ) : (
                      <div>
                        <label htmlFor="login-password" className="block text-xs font-bold text-slate-800 mb-1.5">
                          Password
                        </label>
                        <div className="relative">
                          <input
                            id="login-password"
                            name="password"
                            type={showPassword ? "text" : "password"}
                            autoComplete="current-password"
                            required
                            maxLength={200}
                            value={loginPassword}
                            onChange={(e) => setLoginPassword(e.target.value)}
                            placeholder="Enter your password"
                            className="w-full px-3.5 py-2.5 pr-14 rounded-lg border border-slate-200 text-xs sm:text-sm text-slate-900 placeholder:text-slate-400 focus:outline-hidden focus:border-blue-500 focus:ring-1 focus:ring-blue-500 transition"
                          />
                          <button
                            type="button"
                            onClick={() => setShowPassword(!showPassword)}
                            className="absolute right-3.5 top-1/2 -translate-y-1/2 text-xs font-semibold text-blue-600 hover:underline cursor-pointer"
                          >
                            {showPassword ? "Hide" : "Show"}
                          </button>
                        </div>
                        <div className="text-right mt-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              setLoginMode("reset")
                              setLoginError("")
                              setResetSentMsg("")
                              setResetCode("")
                              setResetNewPassword("")
                            }}
                            className="text-xs font-semibold text-blue-600 hover:underline cursor-pointer"
                          >
                            Forgot Password?
                          </button>
                        </div>
                      </div>
                    )}
                    </>
                    )}

                    {loginError && (
                      <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-xs font-medium">
                        {loginError}
                      </div>
                    )}

                    <div className="pt-2 space-y-2.5">
                      <button
                        type="submit"
                        disabled={loggingIn || otpSending}
                        className="w-full py-3 rounded-full bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white font-bold text-sm shadow-sm transition cursor-pointer"
                      >
                        {mfaStepRequired
                          ? loggingIn
                            ? "Verifying..."
                            : "Verify & Sign In"
                          : loginMode === "reset"
                          ? resetSentMsg
                            ? loggingIn
                              ? "Resetting password..."
                              : "Reset Password"
                            : otpSending
                              ? "Sending code..."
                              : "Send Reset Code"
                          : loginMode === "otp"
                          ? otpSentMsg
                            ? loggingIn
                              ? "Verifying..."
                              : "Verify & Login"
                            : otpSending
                              ? "Sending OTP..."
                              : "Send Login OTP"
                          : loggingIn
                            ? "Signing in..."
                            : "Login"}
                      </button>

                      {!mfaStepRequired && (
                      <button
                        type="button"
                        disabled={loggingIn || otpSending}
                        onClick={async () => {
                          setLoginError("")
                          if (!getGoogleClientId()) {
                            setLoginError(
                              "Google Sign-In is not configured on this deployment (set VITE_GOOGLE_CLIENT_ID and GOOGLE_CLIENT_ID). Use Email OTP or Password login.",
                            )
                            return
                          }
                          setLoggingIn(true)
                          try {
                            const idToken = await requestGoogleIdToken()
                            const googleUser = await loginWithGoogle(idToken)
                            navigate(getDashboardPathForRole(googleUser.role))
                          } catch (err) {
                            setLoginError(
                              err instanceof Error
                                ? err.message
                                : "Google Sign-In failed. Use Email OTP or Password login.",
                            )
                          } finally {
                            setLoggingIn(false)
                          }
                        }}
                        className="w-full py-2.5 rounded-full border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-semibold text-xs sm:text-sm flex items-center justify-center gap-2 transition cursor-pointer disabled:opacity-60"
                      >
                        <GoogleIcon /> Continue with Google
                      </button>
                      )}
                    </div>
                  </form>

                  {import.meta.env.DEV && (
                    <div className="mt-4 pt-3 border-t border-slate-100 space-y-2">
                      <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400 text-center">
                        Quick Login (Seeded Dev Accounts)
                      </div>
                      <div className="grid grid-cols-3 gap-2">
                        {[
                          { label: "iSpatial (Employer)", email: "enterprise@ispatialtech.com" },
                          { label: "Sri Charan (Candidate)", email: "sri.charan@email.com" },
                          { label: "IST (Admin)", email: "ist@talentnetwork.ai" },
                        ].map((acct) => (
                          <button
                            key={acct.email}
                            type="button"
                            disabled={loggingIn || otpSending}
                            onClick={() => {
                              setOtpSentMsg("")
                              setOtpCode("")
                              setLoginEmail(acct.email)
                              setLoginPassword("Demo@1234")
                              void performLogin(acct.email, "Demo@1234")
                            }}
                            className="px-2 py-2 rounded-lg border border-slate-200 bg-slate-50 hover:bg-blue-50 hover:border-blue-300 text-xs font-semibold text-slate-700 hover:text-blue-700 transition cursor-pointer disabled:opacity-60"
                          >
                            {acct.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="mt-6 pt-4 border-t border-slate-100 text-center text-xs text-slate-500 space-y-2">
                    <div>New to MakersCorner?</div>
                    <div className="flex items-center justify-center gap-3 font-semibold text-blue-600">
                      <button
                        type="button"
                        onClick={() => {
                          closeAuthDrawer()
                          navigate("/candidate/register")
                        }}
                        className="hover:underline cursor-pointer"
                      >
                        Candidate Sign Up
                      </button>
                      <span className="text-slate-300">·</span>
                      <button
                        type="button"
                        onClick={() => {
                          closeAuthDrawer()
                          navigate("/employer/register")
                        }}
                        className="hover:underline cursor-pointer"
                      >
                        Employer Sign Up
                      </button>
                    </div>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Global Toast Notification */}
      {toast && (
        <div className="toast">
          <CheckCircle2 /> {toast}
          <Button variant="ghost" onClick={() => setToast("")}>
            ×
          </Button>
        </div>
      )}
    </div>
  )
}
