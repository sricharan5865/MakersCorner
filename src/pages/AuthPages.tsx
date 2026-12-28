import { useEffect, useRef, useState } from "react"
import { Link, Navigate, useNavigate, useSearchParams } from "react-router"
import {
  Briefcase,
  Building2,
  CheckCircle2,
  Eye,
  EyeOff,
  GraduationCap,
  Sparkles,
} from "lucide-react"
import { useAuth } from "../context/AuthContext"
import { fetchWithTimeout } from "../lib/apiClient"
import { getGoogleClientId, requestGoogleIdToken } from "../lib/googleAuth"

const CITY_OPTIONS = [
  "Bengaluru",
  "Mumbai",
  "Delhi NCR (Gurugram / Noida)",
  "Hyderabad",
  "Pune",
  "Chennai",
  "Kolkata",
  "Ahmedabad",
  "Remote / Anywhere in India",
]

/** Naukri-style Registration Page for Candidates & Employers */
export function RegisterPage({
  defaultPortal = "candidate",
}: {
  defaultPortal?: "candidate" | "employer"
}) {
  const navigate = useNavigate()
  const { register, loginWithGoogle, user } = useAuth()
  const [params] = useSearchParams()
  const referral = params.get("partner") || ""
  const invite = params.get("invite") || ""
  const validCode = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i
  const groupPath = "/candidate/network?invite=" + encodeURIComponent(invite)

  const [portal, setPortal] = useState<"candidate" | "employer">(defaultPortal)
  const [fullName, setFullName] = useState("")
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [confirmPassword, setConfirmPassword] = useState("")
  const [showPassword, setShowPassword] = useState(false)
  const [phone, setPhone] = useState("")
  const [workStatus, setWorkStatus] = useState<"experienced" | "fresher">("experienced")
  const [noticePeriod, setNoticePeriod] = useState("Immediate")
  const [city, setCity] = useState("Bengaluru")
  const [headline, setHeadline] = useState("")
  const [skillsText, setSkillsText] = useState("")
  const [organizationName, setOrganizationName] = useState("")

  const [error, setError] = useState("")
  const [googleBusy, setGoogleBusy] = useState(false)
  const [pendingNotice, setPendingNotice] = useState("")
  const [submitting, setSubmitting] = useState(false)
  const googleConfigured = Boolean(getGoogleClientId())

  const handleGoogleSignup = async () => {
    setError("")
    if (!googleConfigured) {
      setError(
        "Google Sign-Up is not configured on this deployment (set VITE_GOOGLE_CLIENT_ID and GOOGLE_CLIENT_ID). Please register with your email below.",
      )
      return
    }
    setGoogleBusy(true)
    try {
      const idToken = await requestGoogleIdToken()
      const loggedInUser = await loginWithGoogle(idToken)
      navigate(loggedInUser.role === "CANDIDATE" ? (validCode.test(invite) ? groupPath : "/candidate") : "/employer")
    } catch (err) {
      setError(err instanceof Error ? err.message : "Google Sign-Up failed. Please try email registration.")
    } finally {
      setGoogleBusy(false)
    }
  }

  const REGISTER_DRAFT_TTL_MS = 24 * 60 * 60 * 1000
  const draftKey = `mc_register_draft_${portal}`
  const lastRestoredKeyRef = useRef<string | null>(null)

  useEffect(() => {
    if (lastRestoredKeyRef.current === draftKey) return
    lastRestoredKeyRef.current = draftKey
    try {
      // Scrub any legacy localStorage copy from earlier versions
      localStorage.removeItem(draftKey)
    } catch {
      // Ignore unavailable localStorage
    }
    try {
      const raw = sessionStorage.getItem(draftKey)
      if (!raw) return
      const draft = JSON.parse(raw) as Record<string, unknown>
      if (!draft || typeof draft !== "object") return
      if (typeof draft.savedAt === "number" && Date.now() - draft.savedAt > REGISTER_DRAFT_TTL_MS) {
        sessionStorage.removeItem(draftKey)
        return
      }
      if (typeof draft.fullName === "string") setFullName(draft.fullName)
      if (typeof draft.organizationName === "string") setOrganizationName(draft.organizationName)
      if (draft.workStatus === "experienced" || draft.workStatus === "fresher") {
        setWorkStatus(draft.workStatus)
      }
      if (typeof draft.noticePeriod === "string") setNoticePeriod(draft.noticePeriod)
      if (typeof draft.city === "string") setCity(draft.city)
      if (typeof draft.headline === "string") setHeadline(draft.headline)
      if (typeof draft.skillsText === "string") setSkillsText(draft.skillsText)
    } catch {
      // Ignore malformed or unavailable sessionStorage
    }
  }, [draftKey])

  useEffect(() => {
    if (lastRestoredKeyRef.current !== draftKey || pendingNotice) return
    const hasEdits = Boolean(
      fullName ||
        organizationName ||
        headline ||
        skillsText ||
        workStatus !== "experienced" ||
        noticePeriod !== "Immediate" ||
        city !== "Bengaluru",
    )
    if (!hasEdits) return
    try {
      // Never persist credentials or sensitive contact fields (email, phone, password, confirmPassword)
      sessionStorage.setItem(
        draftKey,
        JSON.stringify({
          savedAt: Date.now(),
          fullName,
          organizationName,
          workStatus,
          noticePeriod,
          city,
          headline,
          skillsText,
        }),
      )
    } catch {
      // Ignore storage quota / privacy mode errors
    }
  }, [draftKey, pendingNotice, fullName, organizationName, workStatus, noticePeriod, city, headline, skillsText])

  const switchPortal = (next: "candidate" | "employer") => {
    if (next === portal) return
    setError("")
    setPendingNotice("")
    setFullName("")
    setEmail("")
    setPhone("")
    setPassword("")
    setConfirmPassword("")
    setOrganizationName("")
    setWorkStatus("experienced")
    setNoticePeriod("Immediate")
    setCity("Bengaluru")
    setHeadline("")
    setSkillsText("")
    setPortal(next)
  }

  const passwordStrength =
    password.length >= 10 && /[A-Z]/.test(password) && /\d/.test(password)
      ? "Strong"
      : password.length >= 8
        ? "Medium"
        : password.length > 0
          ? "Weak"
          : ""

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (pendingNotice) return
    setError("")
    setPendingNotice("")

    if (!fullName.trim()) {
      setError("Full name is required.")
      return
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setError("Enter a valid email address.")
      return
    }
    if (password.length < 8) {
      setError("Password must be at least 8 characters.")
      return
    }
    if (password !== confirmPassword) {
      setError("Passwords do not match.")
      return
    }

    const cleanPhone = phone.replace(/\D/g, "")
    if (portal === "employer") {
      if (!organizationName.trim()) {
        setError("Company name is required.")
        return
      }
    } else {
      // Accept international numbers: +91 98765 43210 is 12 digits.
      if (cleanPhone.length < 10 || cleanPhone.length > 15) {
        setError("Enter a valid mobile number (10-15 digits, including country code).")
        return
      }
      if (!city.trim()) {
        setError("Current city is required.")
        return
      }
      if (!skillsText.trim()) {
        setError("Please enter at least one skill (comma-separated).")
        return
      }
    }

    const parsedSkills = skillsText
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)

    setSubmitting(true)
    try {
      const result = await register({
        email: email.trim(),
        password,
        fullName: fullName.trim(),
        portal,
        phone: cleanPhone || undefined,
        workStatus,
        noticePeriod,
        city: city.trim() || undefined,
        headline: headline.trim() || undefined,
        skills: parsedSkills,
        ...(validCode.test(referral) ? { partnerCode: referral } : {}),
        ...(portal === "employer"
          ? { organizationName: organizationName.trim() }
          : {}),
      })

      try {
        sessionStorage.removeItem(draftKey)
        localStorage.removeItem(draftKey)
      } catch {
        // Ignore storage errors
      }

      if (result.pendingApproval) {
        setPendingNotice(
          result.message ||
            "Your account is pending approval.",
        )
        return
      }

      navigate(portal === "employer" ? "/employer" : validCode.test(invite) ? groupPath : "/candidate")
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to create account.")
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="min-h-screen bg-[#F8F9FA] text-slate-900 font-sans">
      {/* Top Navbar */}
      <header className="bg-white border-b border-slate-200/80 sticky top-0 z-30">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between">
          <Link to="/" className="flex items-center gap-2.5 no-underline">
            <img
              src={`${import.meta.env.BASE_URL}makerscorner-logo.png`}
              alt="MakersCorner"
              width={32}
              height={32}
              loading="lazy"
              decoding="async"
              className="w-8 h-8 rounded-lg bg-white border border-slate-200/80 p-0.5 object-contain shadow-xs"
            />
            <span className="font-extrabold text-xl tracking-tight text-slate-900">
              Makers<span className="text-blue-600">Corner</span>
            </span>
          </Link>

          <div className="text-xs sm:text-sm text-slate-600">
            {validCode.test(referral) && <span className="block">Partner referral · Your signup may earn the referring partner a reward.</span>}
            {validCode.test(invite) && <span className="block">Placement invitation · Review sharing permissions after registering.</span>}
            Already Registered?{" "}
            <Link
              to={validCode.test(invite) && user?.role==="CANDIDATE" ? groupPath : "/?login=1"}
              className="font-semibold text-blue-600 hover:underline"
            >
              Login
            </Link>{" "}
            here
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="max-w-5xl mx-auto px-4 sm:px-6 py-8 sm:py-10">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left Info Card */}
          <aside className="lg:col-span-4 bg-white rounded-2xl border border-slate-200/80 p-6 shadow-2xs lg:sticky lg:top-24">
            <div className="flex justify-center mb-5">
              <div className="w-28 h-28 rounded-full bg-blue-50 border border-blue-100 flex items-center justify-center relative">
                {portal === "candidate" ? (
                  <GraduationCap size={48} className="text-blue-600" />
                ) : (
                  <Building2 size={48} className="text-blue-600" />
                )}
                <span className="absolute -top-1 -right-1 w-5 h-5 rounded-full bg-orange-400/90" />
              </div>
            </div>

            <h2 className="text-base font-bold text-slate-900 text-center mb-4">
              {portal === "candidate"
                ? "On registering, you can"
                : "For verified employers"}
            </h2>

            <ul className="space-y-3 text-xs sm:text-sm text-slate-600">
              {(portal === "candidate"
                ? [
                    "Build your profile and let recruiters find you",
                    "Get job postings delivered right to your email",
                    "Find a job and grow your career",
                  ]
                : [
                    "Access pre-vetted tech & leadership profiles",
                    "Run AI matching, structured interviews & offers",
                    "Fast admin verification before workspace activation",
                  ]
              ).map((item) => (
                <li key={item} className="flex items-start gap-2.5">
                  <CheckCircle2
                    size={16}
                    className="text-emerald-500 shrink-0 mt-0.5"
                  />
                  <span className="leading-snug">{item}</span>
                </li>
              ))}
            </ul>
          </aside>

          {/* Right Form Card */}
          <section className="lg:col-span-8 bg-white rounded-2xl border border-slate-200/80 p-6 sm:p-8 shadow-2xs">
            {/* Portal Switcher */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-6">
              <div>
                <h1 className="text-xl sm:text-2xl font-bold text-slate-900">
                  {portal === "candidate"
                    ? "Create your MakersCorner profile"
                    : "Register your Employer workspace"}
                </h1>
                <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
                  {portal === "candidate"
                    ? "Search & apply to jobs from India's Top Tech & Leadership Network"
                    : "Submit your organization details for quick Admin approval"}
                </p>
              </div>

              <div className="inline-grid grid-cols-2 p-1 bg-slate-100 rounded-xl shrink-0">
                <button
                  type="button"
                  onClick={() => switchPortal("candidate")}
                  className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                    portal === "candidate"
                      ? "bg-white text-blue-600 shadow-2xs"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  Candidate
                </button>
                <button
                  type="button"
                  onClick={() => switchPortal("employer")}
                  className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                    portal === "employer"
                      ? "bg-white text-blue-600 shadow-2xs"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  Employer
                </button>
              </div>
            </div>

            <form onSubmit={handleSubmit} className="space-y-5">
              {/* Full Name */}
              <div>
                <label
                  htmlFor="reg-fullname"
                  className="block text-xs font-bold text-slate-800 mb-1.5"
                >
                  Full name<span className="text-rose-500">*</span>
                </label>
                <input
                  id="reg-fullname"
                  type="text"
                  required
                  maxLength={200}
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="What is your name?"
                  className="w-full px-4 py-2.5 rounded-xl border border-slate-200 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-hidden focus:border-blue-500 focus:ring-1 focus:ring-blue-500 transition"
                />
              </div>

              {/* Email ID */}
              <div>
                <label
                  htmlFor="reg-email"
                  className="block text-xs font-bold text-slate-800 mb-1.5"
                >
                  {portal === "employer" ? "Work Email ID" : "Email ID"}
                  <span className="text-rose-500">*</span>
                </label>
                <input
                  id="reg-email"
                  type="email"
                  autoComplete="email"
                  required
                  maxLength={200}
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder={
                    portal === "employer"
                      ? "you@company.com"
                      : "Tell us your Email ID"
                  }
                  className="w-full px-4 py-2.5 rounded-xl border border-slate-200 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-hidden focus:border-blue-500 focus:ring-1 focus:ring-blue-500 transition"
                />
                <p className="text-[11px] text-slate-400 mt-1">
                  {portal === "candidate"
                    ? "We'll send relevant jobs and updates to this email"
                    : "Your organization approval update will be sent to this address"}
                </p>
              </div>

              {/* Password & Confirm Password */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label
                    htmlFor="reg-password"
                    className="block text-xs font-bold text-slate-800 mb-1.5"
                  >
                    Password<span className="text-rose-500">*</span>
                  </label>
                  <div className="relative">
                    <input
                      id="reg-password"
                      type={showPassword ? "text" : "password"}
                      required
                      minLength={8}
                      maxLength={200}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="(Minimum 8 characters)"
                      className="w-full px-4 py-2.5 pr-12 rounded-xl border border-slate-200 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-hidden focus:border-blue-500 focus:ring-1 focus:ring-blue-500 transition"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword(!showPassword)}
                      aria-label="Toggle password visibility"
                      className="absolute right-3.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                    >
                      {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                    </button>
                  </div>
                  <p className="text-[11px] text-slate-400 mt-1">
                    {passwordStrength ? `Strength: ${passwordStrength}` : "Use 8+ chars with uppercase & numbers"}
                  </p>
                </div>

                <div>
                  <label
                    htmlFor="reg-confirm-password"
                    className="block text-xs font-bold text-slate-800 mb-1.5"
                  >
                    Confirm password<span className="text-rose-500">*</span>
                  </label>
                  <input
                    id="reg-confirm-password"
                    type={showPassword ? "text" : "password"}
                    required
                    minLength={8}
                    maxLength={200}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Re-enter password"
                    className="w-full px-4 py-2.5 rounded-xl border border-slate-200 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-hidden focus:border-blue-500 focus:ring-1 focus:ring-blue-500 transition"
                  />
                </div>
              </div>

              {portal === "employer" ? (
                <div>
                  <label
                    htmlFor="reg-org"
                    className="block text-xs font-bold text-slate-800 mb-1.5"
                  >
                    Organization name<span className="text-rose-500">*</span>
                  </label>
                  <input
                    id="reg-org"
                    type="text"
                    required
                    maxLength={200}
                    value={organizationName}
                    onChange={(e) => setOrganizationName(e.target.value)}
                    placeholder="Your company name"
                    className="w-full px-4 py-2.5 rounded-xl border border-slate-200 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-hidden focus:border-blue-500 focus:ring-1 focus:ring-blue-500 transition"
                  />
                </div>
              ) : (
                <>
                  {/* Mobile Number */}
                  <div>
                    <label
                      htmlFor="reg-phone"
                      className="block text-xs font-bold text-slate-800 mb-1.5"
                    >
                      Mobile number<span className="text-rose-500">*</span>
                    </label>
                    <div className="flex items-center rounded-xl border border-slate-200 focus-within:border-blue-500 focus-within:ring-1 focus-within:ring-blue-500 transition overflow-hidden">
                      <span className="pl-4 pr-2 text-sm font-semibold text-slate-600 select-none">
                        +91
                      </span>
                      <input
                        id="reg-phone"
                        type="tel"
                        autoComplete="tel"
                        required
                        maxLength={32}
                        value={phone}
                        onChange={(e) => setPhone(e.target.value)}
                        placeholder="Enter your mobile number"
                        className="w-full py-2.5 pr-4 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-hidden bg-transparent"
                      />
                    </div>
                    <p className="text-[11px] text-slate-400 mt-1">
                      Recruiters will contact you on this number
                    </p>
                  </div>

                  {/* Work Status */}
                  <div>
                    <span className="block text-xs font-bold text-slate-800 mb-2">
                      Work status<span className="text-rose-500">*</span>
                    </span>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <button
                        type="button"
                        onClick={() => setWorkStatus("experienced")}
                        className={`p-3.5 rounded-2xl border text-left flex items-center justify-between gap-3 transition cursor-pointer ${
                          workStatus === "experienced"
                            ? "border-blue-500 bg-blue-50/40 ring-1 ring-blue-500"
                            : "border-slate-200 hover:border-slate-300 bg-white"
                        }`}
                      >
                        <div>
                          <div className="text-sm font-bold text-slate-900">
                            I&apos;m experienced
                          </div>
                          <div className="text-[11px] text-slate-500 mt-0.5 leading-snug">
                            I have work experience (excluding internships)
                          </div>
                        </div>
                        <div className="w-10 h-10 rounded-xl bg-orange-50 text-orange-600 flex items-center justify-center shrink-0">
                          <Briefcase size={20} />
                        </div>
                      </button>

                      <button
                        type="button"
                        onClick={() => setWorkStatus("fresher")}
                        className={`p-3.5 rounded-2xl border text-left flex items-center justify-between gap-3 transition cursor-pointer ${
                          workStatus === "fresher"
                            ? "border-blue-500 bg-blue-50/40 ring-1 ring-blue-500"
                            : "border-slate-200 hover:border-slate-300 bg-white"
                        }`}
                      >
                        <div>
                          <div className="text-sm font-bold text-slate-900">
                            I&apos;m a fresher
                          </div>
                          <div className="text-[11px] text-slate-500 mt-0.5 leading-snug">
                            I am a student / Haven&apos;t worked after graduation
                          </div>
                        </div>
                        <div className="w-10 h-10 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center shrink-0">
                          <GraduationCap size={20} />
                        </div>
                      </button>
                    </div>
                  </div>

                  {/* Current City Dropdown & Primary Role */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label
                        htmlFor="reg-city"
                        className="block text-xs font-bold text-slate-800 mb-1.5"
                      >
                        Current city<span className="text-rose-500">*</span>
                      </label>
                      <select
                        id="reg-city"
                        required
                        value={city}
                        onChange={(e) => setCity(e.target.value)}
                        className="w-full px-4 py-2.5 rounded-xl border border-slate-200 text-sm text-slate-900 bg-white focus:outline-hidden focus:border-blue-500 focus:ring-1 focus:ring-blue-500 transition"
                      >
                        {CITY_OPTIONS.map((c) => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label
                        htmlFor="reg-headline"
                        className="block text-xs font-bold text-slate-800 mb-1.5"
                      >
                        Primary role / headline{" "}
                        <span className="font-normal text-slate-400">(optional)</span>
                      </label>
                      <input
                        id="reg-headline"
                        type="text"
                        maxLength={200}
                        value={headline}
                        onChange={(e) => setHeadline(e.target.value)}
                        placeholder="e.g. Senior Product Designer"
                        className="w-full px-4 py-2.5 rounded-xl border border-slate-200 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-hidden focus:border-blue-500 focus:ring-1 focus:ring-blue-500 transition"
                      />
                    </div>
                  </div>

                  {/* Notice Period & Top Skills */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label
                        htmlFor="reg-notice"
                        className="block text-xs font-bold text-slate-800 mb-1.5"
                      >
                        Availability / Notice period
                      </label>
                      <select
                        id="reg-notice"
                        value={noticePeriod}
                        onChange={(e) => setNoticePeriod(e.target.value)}
                        className="w-full px-4 py-2.5 rounded-xl border border-slate-200 text-sm text-slate-900 bg-white focus:outline-hidden focus:border-blue-500 focus:ring-1 focus:ring-blue-500 transition"
                      >
                        {["Immediate", "15 days", "30 days", "60 days", "90 days"].map((period) => (
                          <option key={period} value={period}>
                            {period}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label
                        htmlFor="reg-skills"
                        className="block text-xs font-bold text-slate-800 mb-1.5"
                      >
                        Key skills (comma-separated)<span className="text-rose-500">*</span>
                      </label>
                      <input
                        id="reg-skills"
                        type="text"
                        required
                        maxLength={500}
                        value={skillsText}
                        onChange={(e) => setSkillsText(e.target.value)}
                        placeholder="e.g. React, TypeScript, Figma, System Design"
                        className="w-full px-4 py-2.5 rounded-xl border border-slate-200 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-hidden focus:border-blue-500 focus:ring-1 focus:ring-blue-500 transition"
                      />
                    </div>
                  </div>
                </>
              )}

              {error && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-medium">
                  {error}
                </div>
              )}

              {pendingNotice && (
                <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs space-y-1">
                  <strong className="block font-bold">
                    Request Submitted · Pending Admin Approval
                  </strong>
                  <p className="leading-relaxed">{pendingNotice}</p>
                </div>
              )}

              <div className="pt-2 flex flex-wrap items-center gap-3">
                <button
                  type="submit"
                  disabled={submitting || googleBusy || Boolean(pendingNotice)}
                  className="px-7 py-3 rounded-full bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white font-bold text-sm shadow-sm transition cursor-pointer"
                >
                  {submitting
                    ? "Creating account..."
                    : pendingNotice
                      ? "Request Submitted"
                      : portal === "employer"
                        ? "Submit Employer Request"
                        : "Register now"}
                </button>
                <button
                  type="button"
                  disabled={submitting || googleBusy || Boolean(pendingNotice)}
                  onClick={() => void handleGoogleSignup()}
                  className="px-5 py-3 rounded-full border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-60 text-slate-700 font-semibold text-sm transition cursor-pointer"
                  title={
                    googleConfigured
                      ? "Continue with Google"
                      : "Google Sign-Up requires VITE_GOOGLE_CLIENT_ID and GOOGLE_CLIENT_ID"
                  }
                >
                  {googleBusy ? "Connecting to Google..." : "Continue with Google"}
                </button>
              </div>
            </form>
          </section>
        </div>
      </main>
    </div>
  )
}

/** Forgot password 2-step reset flow backed by /api/auth/forgot-password & /reset-password */
function ForgotPasswordPage({ portal }: { portal: "employer" | "candidate" }) {
  const [step, setStep] = useState<"request" | "reset" | "done">("request")
  const [email, setEmail] = useState("")
  const [code, setCode] = useState("")
  const [newPassword, setNewPassword] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")

  const handleRequest = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError("")
    setNotice("")
    try {
      const res = await fetchWithTimeout("/api/auth/forgot-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.trim() }),
      })
      const body = (await res.json().catch(() => ({}))) as { message?: string; error?: string }
      if (!res.ok) {
        setError(body.error || "Unable to send reset code.")
        return
      }
      setNotice(body.message || "Check your email for a 6-digit reset code.")
      setStep("reset")
    } catch {
      setError("Network error. Please try again.")
    } finally {
      setBusy(false)
    }
  }

  const handleReset = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError("")
    try {
      const res = await fetchWithTimeout("/api/auth/reset-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.trim(), code: code.trim(), newPassword }),
      })
      const body = (await res.json().catch(() => ({}))) as { message?: string; error?: string }
      if (!res.ok) {
        setError(body.error || "Invalid or expired reset code.")
        return
      }
      setNotice(body.message || "Password reset successfully.")
      setStep("done")
    } catch {
      setError("Network error. Please try again.")
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="min-h-screen bg-[#f5f8fc] flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-white border border-slate-200 rounded-2xl shadow-xs p-6 sm:p-8 space-y-5">
        <div>
          <span className="inline-flex items-center gap-2 text-xs font-bold text-[#0369A1] uppercase tracking-wider">
            <img
              src={`${import.meta.env.BASE_URL}makerscorner-logo.png`}
              alt="MakersCorner"
              width={20}
              height={20}
              loading="lazy"
              decoding="async"
              className="w-5 h-5 rounded-md bg-white border border-slate-200/80 p-0.5 object-contain"
            />
            MakersCorner · {portal === "employer" ? "Employer" : "Candidate"}
          </span>
          <h1 className="text-xl font-extrabold text-slate-900 mt-1">Reset your password</h1>
          <p className="text-xs text-slate-500 mt-1">
            {step === "request"
              ? "Enter your account email to receive a 6-digit reset code."
              : step === "reset"
                ? "Enter the 6-digit code sent to your email and choose a new password."
                : "Your password has been updated."}
          </p>
        </div>

        {error && <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-medium">{error}</div>}
        {notice && <div className="p-3 rounded-xl bg-sky-50 border border-sky-200 text-sky-900 text-xs font-medium">{notice}</div>}

        {step === "request" && (
          <form onSubmit={handleRequest} className="space-y-4">
            <label className="block text-xs font-bold text-slate-700">
              Email address
              <input
                type="email"
                autoComplete="email"
                required
                maxLength={200}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                className="mt-1.5 w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm text-slate-900"
              />
            </label>
            <button
              type="submit"
              disabled={busy}
              className="w-full py-2.5 rounded-full bg-[#0369A1] hover:bg-[#075985] disabled:opacity-60 text-white font-bold text-sm cursor-pointer"
            >
              {busy ? "Sending code..." : "Send reset code"}
            </button>
          </form>
        )}

        {step === "reset" && (
          <form onSubmit={handleReset} className="space-y-4">
            <label className="block text-xs font-bold text-slate-700">
              6-digit reset code
              <input
                type="text"
                inputMode="numeric"
                pattern="\d{6}"
                maxLength={6}
                required
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                placeholder="123456"
                className="mt-1.5 w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm text-slate-900 tracking-widest"
              />
            </label>
            <label className="block text-xs font-bold text-slate-700">
              New password
              <input
                type="password"
                aria-label="New password"
                autoComplete="new-password"
                minLength={8}
                maxLength={200}
                required
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="At least 8 characters"
                className="mt-1.5 w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm text-slate-900"
              />
            </label>
            <button
              type="submit"
              disabled={busy}
              className="w-full py-2.5 rounded-full bg-[#0369A1] hover:bg-[#075985] disabled:opacity-60 text-white font-bold text-sm cursor-pointer"
            >
              {busy ? "Resetting..." : "Update password"}
            </button>
          </form>
        )}

        <div className="pt-2 border-t border-slate-100 text-center">
          <Link to="/?login=1" className="text-xs font-semibold text-[#0369A1] hover:underline">
            Back to Sign In
          </Link>
        </div>
      </div>
    </div>
  )
}

/** Legacy SimpleAuthPage — delegates register to RegisterPage and forgot to ForgotPasswordPage */
export function SimpleAuthPage({
  kind,
  portal = "employer",
}: {
  kind: "register" | "forgot"
  portal?: "employer" | "candidate"
}) {
  if (kind === "register") {
    return <RegisterPage defaultPortal={portal} />
  }
  return <ForgotPasswordPage portal={portal} />
}
