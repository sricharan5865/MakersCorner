import { useCallback, useEffect, useRef, useState } from "react"
import { useNavigate } from "react-router"
import {
  AlertTriangle,
  Building2,
  Check,
  CheckCircle2,
  Copy,
  Download,
  Eye,
  History,
  KeyRound,
  LogOut,
  MonitorSmartphone,
  Plus,
  ShieldCheck,
  Trash2,
} from "lucide-react"
import { Badge, Button, Card, Input } from "../components/ui"
import { openCookieConsentBanner } from "../components/CookieConsentBanner"
import { useAuth } from "../context/AuthContext"

interface SessionItem {
  id: string
  userAgent: string
  ipAddress: string
  lastSeenAt: string
  createdAt: string
  expiresAt: string
  isCurrent: boolean
}

interface ConsentEventItem {
  id: string
  channel: string
  granted: boolean
  policyVersion: string
  source: string
  createdAt: string
}

interface DeletionRequestItem {
  id: string
  status: string
  reason: string
  scheduledFor: string
  cancelledAt: string | null
  completedAt: string | null
  createdAt: string
  updatedAt: string
}

const CONSENT_LABELS: Record<string, string> = {
  allowAiMatching: "Autonomous AI Job Matching",
  allowWhatsAppOutreach: "WhatsApp Business API Outreach",
  allowEmailOutreach: "Email Outreach",
  allowRecruiterDirectView: "Verified Recruiter CV Unlocks",
  allowSalaryBenchmarking: "Anonymous Salary Benchmarking",
  allowTalentPoolRediscovery: "Talent Pool Rediscovery",
}

export function CandidateSettingsPage() {
  const navigate = useNavigate()
  const { token, logout } = useAuth()
  const [toast, setToast] = useState("")
  const [saving, setSaving] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [deleteConfirm, setDeleteConfirm] = useState("")

  // DPDP Consent toggles
  const [allowAiMatching, setAllowAiMatching] = useState(true)
  const [allowWhatsAppOutreach, setAllowWhatsAppOutreach] = useState(true)
  const [allowRecruiterDirectView, setAllowRecruiterDirectView] = useState(true)
  const [allowSalaryBenchmarking, setAllowSalaryBenchmarking] = useState(true)

  // Blocked Employers List
  const [blockedCompanies, setBlockedCompanies] = useState<string[]>([])
  const [newBlockCompany, setNewBlockCompany] = useState("")

  // Profile visibility
  const [visibilityMode, setVisibilityMode] = useState<"active" | "stealth" | "private">("stealth")
  const [privacyLoaded, setPrivacyLoaded] = useState(false)
  const consentsRef = useRef({
    allowAiMatching,
    allowWhatsAppOutreach,
    allowRecruiterDirectView,
    allowSalaryBenchmarking,
  })
  consentsRef.current = {
    allowAiMatching,
    allowWhatsAppOutreach,
    allowRecruiterDirectView,
    allowSalaryBenchmarking,
  }

  // IMP-051: Two-Factor Authentication (TOTP)
  const [mfaEnabled, setMfaEnabled] = useState(false)
  const [recoveryRemaining, setRecoveryRemaining] = useState(0)
  const [mfaSetupSecret, setMfaSetupSecret] = useState("")
  const [mfaSetupUri, setMfaSetupUri] = useState("")
  const [mfaEnableCode, setMfaEnableCode] = useState("")
  const [mfaRecoveryCodes, setMfaRecoveryCodes] = useState<string[]>([])
  const [mfaDisablePassword, setMfaDisablePassword] = useState("")
  const [mfaDisableCode, setMfaDisableCode] = useState("")
  const [mfaBusy, setMfaBusy] = useState(false)

  // IMP-052: Sessions & Devices
  const [sessions, setSessions] = useState<SessionItem[]>([])
  const [sessionsLoading, setSessionsLoading] = useState(false)
  const [revokingId, setRevokingId] = useState<string | null>(null)
  const [revokingAll, setRevokingAll] = useState(false)

  // IMP-053: Consent History
  const [consentHistory, setConsentHistory] = useState<ConsentEventItem[]>([])
  const [consentLoading, setConsentLoading] = useState(false)

  // IMP-054: Scheduled Account Deletion (30-day grace)
  const [deletionRequest, setDeletionRequest] = useState<DeletionRequestItem | null>(null)
  const [deletionReason, setDeletionReason] = useState("")
  const [deletionBusy, setDeletionBusy] = useState(false)

  const authHeaders = useCallback(
    (json = false): HeadersInit => ({
      ...(json ? { "Content-Type": "application/json" } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    }),
    [token],
  )

  const loadConsentHistory = useCallback(async () => {
    setConsentLoading(true)
    try {
      const res = await fetch("/api/candidates/me/consent-history", {
        credentials: "include",
        headers: authHeaders(),
        signal: AbortSignal.timeout(20000),
      })
      if (!res.ok) return
      const data = (await res.json()) as { events?: ConsentEventItem[] }
      if (Array.isArray(data.events)) setConsentHistory(data.events)
    } catch (err) {
      console.warn("Failed to load consent history:", err)
    } finally {
      setConsentLoading(false)
    }
  }, [authHeaders])

  const loadSessions = useCallback(async () => {
    setSessionsLoading(true)
    try {
      const res = await fetch("/api/auth/sessions", {
        credentials: "include",
        headers: authHeaders(),
        signal: AbortSignal.timeout(20000),
      })
      if (!res.ok) return
      const data = (await res.json()) as { sessions?: SessionItem[] }
      if (Array.isArray(data.sessions)) setSessions(data.sessions)
    } catch (err) {
      console.warn("Failed to load active sessions:", err)
    } finally {
      setSessionsLoading(false)
    }
  }, [authHeaders])

  const loadMfaStatus = useCallback(async () => {
    try {
      const res = await fetch("/api/auth/mfa/status", {
        credentials: "include",
        headers: authHeaders(),
        signal: AbortSignal.timeout(20000),
      })
      if (!res.ok) return
      const data = (await res.json()) as { mfaEnabled?: boolean; recoveryCodesRemaining?: number }
      setMfaEnabled(Boolean(data.mfaEnabled))
      setRecoveryRemaining(Number(data.recoveryCodesRemaining ?? 0))
    } catch (err) {
      console.warn("Failed to load MFA status:", err)
    }
  }, [authHeaders])

  const loadDeletionRequest = useCallback(async () => {
    try {
      const res = await fetch("/api/auth/me/deletion-request", {
        credentials: "include",
        headers: authHeaders(),
        signal: AbortSignal.timeout(20000),
      })
      if (!res.ok) return
      const data = (await res.json()) as { deletionRequest?: DeletionRequestItem | null }
      setDeletionRequest(data.deletionRequest ?? null)
    } catch (err) {
      console.warn("Failed to load deletion request status:", err)
    }
  }, [authHeaders])

  useEffect(() => {
    let active = true
    fetch("/api/candidates/me/privacy", {
      credentials: "include",
      headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      signal: AbortSignal.timeout(20000),
    })
      .then(async (res) => {
        if (!res.ok) {
          if (active) setToast("Could not load current privacy settings. Refresh before saving.")
          return
        }
        const data = (await res.json()) as {
          privacy?: {
            visibilityMode?: "active" | "stealth" | "private"
            blockedCompanies?: string[]
            dpdpConsents?: {
              allowAiMatching?: boolean
              allowWhatsAppOutreach?: boolean
              allowRecruiterDirectView?: boolean
              allowSalaryBenchmarking?: boolean
            }
          }
        }
        if (!active) return
        if (data.privacy) {
          if (data.privacy.visibilityMode) setVisibilityMode(data.privacy.visibilityMode)
          if (Array.isArray(data.privacy.blockedCompanies)) setBlockedCompanies(data.privacy.blockedCompanies)
          if (data.privacy.dpdpConsents) {
            if (typeof data.privacy.dpdpConsents.allowAiMatching === "boolean") setAllowAiMatching(data.privacy.dpdpConsents.allowAiMatching)
            if (typeof data.privacy.dpdpConsents.allowWhatsAppOutreach === "boolean") setAllowWhatsAppOutreach(data.privacy.dpdpConsents.allowWhatsAppOutreach)
            if (typeof data.privacy.dpdpConsents.allowRecruiterDirectView === "boolean") setAllowRecruiterDirectView(data.privacy.dpdpConsents.allowRecruiterDirectView)
            if (typeof data.privacy.dpdpConsents.allowSalaryBenchmarking === "boolean") setAllowSalaryBenchmarking(data.privacy.dpdpConsents.allowSalaryBenchmarking)
          }
        }
        setPrivacyLoaded(true)
      })
      .catch(() => {
        if (active) setToast("Could not load current privacy settings. Refresh before saving.")
      })

    void loadMfaStatus()
    void loadSessions()
    void loadConsentHistory()
    void loadDeletionRequest()

    return () => {
      active = false
    }
  }, [token, loadMfaStatus, loadSessions, loadConsentHistory, loadDeletionRequest])

  const copyText = async (value: string, label: string) => {
    try {
      await navigator.clipboard.writeText(value)
      setToast(`${label} copied to clipboard.`)
    } catch {
      setToast(`Could not copy ${label.toLowerCase()}. Please select and copy manually.`)
    }
  }

  const persistPrivacy = async (override?: Partial<{
    visibilityMode: "active" | "stealth" | "private"
    blockedCompanies: string[]
    dpdpConsents: {
      allowAiMatching: boolean
      allowWhatsAppOutreach: boolean
      allowRecruiterDirectView: boolean
      allowSalaryBenchmarking: boolean
    }
  }>) => {
    if (!privacyLoaded) {
      setToast("Privacy settings are still loading. Please retry in a moment.")
      return
    }
    setSaving(true)
    try {
      const payload = {
        visibilityMode: override?.visibilityMode ?? visibilityMode,
        blockedCompanies: override?.blockedCompanies ?? blockedCompanies,
        dpdpConsents: override?.dpdpConsents ?? {
          allowAiMatching,
          allowWhatsAppOutreach,
          allowRecruiterDirectView,
          allowSalaryBenchmarking,
        },
      }
      const res = await fetch("/api/candidates/me/privacy", {
        method: "PUT",
        credentials: "include",
        headers: authHeaders(true),
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(20000),
      })
      if (!res.ok) {
        setToast("Failed to save privacy settings to server.")
        return false
      }
      setToast("Privacy settings saved to your account.")
      void loadConsentHistory()
      return true
    } catch {
      setToast("Network error while saving privacy settings.")
      return false
    } finally {
      setSaving(false)
    }
  }

  const handleAddBlockCompany = (e: React.FormEvent) => {
    e.preventDefault()
    if (!newBlockCompany.trim()) return
    const prev = blockedCompanies
    const next = Array.from(new Set([...blockedCompanies, newBlockCompany.trim()]))
    setBlockedCompanies(next)
    setNewBlockCompany("")
    void persistPrivacy({ blockedCompanies: next }).then((ok) => {
      if (!ok) setBlockedCompanies(prev)
    })
  }

  const handleRemoveBlock = (idx: number) => {
    const prev = blockedCompanies
    const next = blockedCompanies.filter((_, i) => i !== idx)
    setBlockedCompanies(next)
    void persistPrivacy({ blockedCompanies: next }).then((ok) => {
      if (!ok) setBlockedCompanies(prev)
    })
  }

  const handleExportData = async () => {
    try {
      const res = await fetch("/api/auth/me/export", {
        credentials: "include",
        headers: authHeaders(),
        signal: AbortSignal.timeout(20000),
      })
      if (!res.ok) {
        setToast("Unable to export career data right now.")
        return
      }
      const blob = await res.blob()
      const url = URL.createObjectURL(blob)
      const a = document.createElement("a")
      a.href = url
      a.download = "makerscorner_career_data.json"
      document.body.appendChild(a)
      a.click()
      a.remove()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
      setToast("Exported complete personal data ledger (JSON).")
    } catch {
      setToast("Network error while exporting career data.")
    }
  }

  const handleStartMfaSetup = async () => {
    setMfaBusy(true)
    setMfaRecoveryCodes([])
    try {
      const res = await fetch("/api/auth/mfa/setup", {
        method: "POST",
        credentials: "include",
        headers: authHeaders(),
        signal: AbortSignal.timeout(20000),
      })
      const data = (await res.json().catch(() => ({}))) as { secret?: string; otpauthUri?: string; error?: string }
      if (!res.ok || !data.secret || !data.otpauthUri) {
        setToast(data.error || "Unable to start 2FA setup.")
        return
      }
      setMfaSetupSecret(data.secret)
      setMfaSetupUri(data.otpauthUri)
      setMfaEnableCode("")
    } catch {
      setToast("Network error while starting 2FA setup.")
    } finally {
      setMfaBusy(false)
    }
  }

  const handleEnableMfa = async (e: React.FormEvent) => {
    e.preventDefault()
    setMfaBusy(true)
    try {
      const res = await fetch("/api/auth/mfa/enable", {
        method: "POST",
        credentials: "include",
        headers: authHeaders(true),
        body: JSON.stringify({ code: mfaEnableCode.trim() }),
        signal: AbortSignal.timeout(20000),
      })
      const data = (await res.json().catch(() => ({}))) as { enabled?: boolean; recoveryCodes?: string[]; error?: string }
      if (!res.ok || !data.enabled) {
        setToast(data.error || "Invalid authenticator code.")
        return
      }
      setMfaEnabled(true)
      setMfaRecoveryCodes(Array.isArray(data.recoveryCodes) ? data.recoveryCodes : [])
      setRecoveryRemaining(Array.isArray(data.recoveryCodes) ? data.recoveryCodes.length : 0)
      setMfaSetupSecret("")
      setMfaSetupUri("")
      setMfaEnableCode("")
      setToast("Two-factor authentication enabled. Save your recovery codes!")
    } catch {
      setToast("Network error while enabling 2FA.")
    } finally {
      setMfaBusy(false)
    }
  }

  const handleDisableMfa = async (e: React.FormEvent) => {
    e.preventDefault()
    setMfaBusy(true)
    try {
      const res = await fetch("/api/auth/mfa/disable", {
        method: "POST",
        credentials: "include",
        headers: authHeaders(true),
        body: JSON.stringify({ password: mfaDisablePassword, code: mfaDisableCode.trim() }),
        signal: AbortSignal.timeout(20000),
      })
      const data = (await res.json().catch(() => ({}))) as { disabled?: boolean; error?: string }
      if (!res.ok || !data.disabled) {
        setToast(data.error || "Could not disable 2FA.")
        return
      }
      setMfaEnabled(false)
      setRecoveryRemaining(0)
      setMfaRecoveryCodes([])
      setMfaDisablePassword("")
      setMfaDisableCode("")
      setToast("Two-factor authentication disabled.")
    } catch {
      setToast("Network error while disabling 2FA.")
    } finally {
      setMfaBusy(false)
    }
  }

  const handleRevokeSession = async (sessionId: string, isCurrent: boolean) => {
    setRevokingId(sessionId)
    try {
      const res = await fetch(`/api/auth/sessions/${encodeURIComponent(sessionId)}`, {
        method: "DELETE",
        credentials: "include",
        headers: authHeaders(),
        signal: AbortSignal.timeout(20000),
      })
      if (!res.ok) {
        setToast("Unable to revoke session.")
        return
      }
      if (isCurrent) {
        await logout()
        navigate("/", { replace: true })
        return
      }
      setSessions((prev) => prev.filter((s) => s.id !== sessionId))
      setToast("Session revoked.")
    } catch {
      setToast("Network error while revoking session.")
    } finally {
      setRevokingId(null)
    }
  }

  const handleRevokeAllSessions = async () => {
    setRevokingAll(true)
    try {
      const res = await fetch("/api/auth/sessions/revoke-all", {
        method: "POST",
        credentials: "include",
        headers: authHeaders(),
        signal: AbortSignal.timeout(20000),
      })
      if (!res.ok) {
        setToast("Unable to log out all devices.")
        return
      }
      await logout()
      navigate("/", { replace: true })
    } catch {
      setToast("Network error while revoking all sessions.")
    } finally {
      setRevokingAll(false)
    }
  }

  const handleScheduleDeletion = async () => {
    setDeletionBusy(true)
    try {
      const res = await fetch("/api/auth/me/deletion-request", {
        method: "POST",
        credentials: "include",
        headers: authHeaders(true),
        body: JSON.stringify({ reason: deletionReason.trim() || undefined }),
        signal: AbortSignal.timeout(20000),
      })
      const data = (await res.json().catch(() => ({}))) as { deletionRequest?: DeletionRequestItem; error?: string }
      if (!res.ok || !data.deletionRequest) {
        setToast(data.error || "Unable to schedule deletion request.")
        return
      }
      setDeletionRequest(data.deletionRequest)
      setDeletionReason("")
      setToast("Account deletion scheduled with a 30-day grace period.")
    } catch {
      setToast("Network error while scheduling deletion.")
    } finally {
      setDeletionBusy(false)
    }
  }

  const handleCancelDeletion = async () => {
    setDeletionBusy(true)
    try {
      const res = await fetch("/api/auth/me/deletion-request", {
        method: "DELETE",
        credentials: "include",
        headers: authHeaders(),
        signal: AbortSignal.timeout(20000),
      })
      const data = (await res.json().catch(() => ({}))) as { deletionRequest?: DeletionRequestItem; error?: string }
      if (!res.ok) {
        setToast(data.error || "Unable to cancel deletion request.")
        return
      }
      setDeletionRequest(data.deletionRequest ?? null)
      setToast("Scheduled account deletion cancelled.")
    } catch {
      setToast("Network error while cancelling deletion.")
    } finally {
      setDeletionBusy(false)
    }
  }

  const handleDeleteAccount = async () => {
    if (deleteConfirm.trim().toUpperCase() !== "DELETE") {
      setToast('Type "DELETE" to confirm permanent account erasure.')
      return
    }
    setDeleting(true)
    try {
      const res = await fetch("/api/auth/me", {
        method: "DELETE",
        credentials: "include",
        headers: authHeaders(),
        signal: AbortSignal.timeout(20000),
      })
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string }
        setToast(data.error || "Unable to delete account right now.")
        return
      }
      await logout()
      navigate("/", { replace: true })
    } catch {
      setToast("Network error while deleting account.")
    } finally {
      setDeleting(false)
    }
  }

  return (
    <div className="space-y-6 max-w-7xl mx-auto px-4 py-2">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-gray-200/80 pb-5">
        <div>
          <div className="flex items-center gap-2">
            <span className="eyebrow text-blue-700">Candidate Privacy Sovereignty</span>
            <Badge tone="green">DPDPA 2023 Compliant</Badge>
            <Badge tone="purple">{visibilityMode === "stealth" ? "Stealth Mode Active" : visibilityMode.toUpperCase()}</Badge>
          </div>
          <h1 className="text-2xl md:text-3xl font-extrabold text-gray-900 tracking-tight mt-1">
            Privacy Controls, Blocklist &amp; Settings
          </h1>
          <p className="text-sm text-gray-600 mt-1 max-w-2xl">
            You own your career data. Control recruiter visibility, manage 2FA and active sessions, review consent history, export your ledger, or schedule account deletion.
          </p>
        </div>
        <div className="flex items-center gap-2.5">
          <Button variant="secondary" onClick={handleExportData}>
            <Download size={15} /> Download My Data (JSON)
          </Button>
          <Button onClick={() => void persistPrivacy()} disabled={saving}>
            <Check size={15} /> {saving ? "Saving..." : "Save Changes"}
          </Button>
        </div>
      </div>

      {/* Profile Visibility Tier */}
      <Card className="p-5 space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Eye size={18} className="text-blue-600" />
            <h3 className="text-base font-bold text-gray-900">Profile Searchability &amp; Visibility</h3>
          </div>
          <Badge tone={visibilityMode === "stealth" ? "purple" : visibilityMode === "active" ? "green" : "neutral"}>
            {visibilityMode === "stealth" ? "Stealth Mode (Recommended)" : visibilityMode.toUpperCase()}
          </Badge>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-2">
          {[
            {
              id: "stealth",
              title: "Stealth Mode (Recommended)",
              desc: "Visible to verified recruiters, but hidden from your blocked employers.",
            },
            {
              id: "active",
              title: "Open to All Opportunities",
              desc: "Maximum reach across verified hiring teams on MakersCorner.",
            },
            {
              id: "private",
              title: "Private / Application Only",
              desc: "Hidden from candidate search. Only companies you apply to can view your CV.",
            },
          ].map((mode) => (
            <button
              key={mode.id}
              type="button"
              onClick={() => {
                const prevMode = visibilityMode
                const nextMode = mode.id as typeof visibilityMode
                setVisibilityMode(nextMode)
                void persistPrivacy({ visibilityMode: nextMode }).then((ok) => {
                  if (!ok) setVisibilityMode(prevMode)
                })
              }}
              className={`text-left p-3.5 rounded-xl border text-xs cursor-pointer transition ${
                visibilityMode === mode.id
                  ? "border-blue-600 bg-blue-50/30 shadow-xs"
                  : "border-gray-200 hover:border-gray-300 bg-white"
              }`}
            >
              <strong className="block font-bold text-gray-900">{mode.title}</strong>
              <span className="text-gray-500 mt-1 block leading-relaxed">{mode.desc}</span>
            </button>
          ))}
        </div>
      </Card>

      {/* Two-Factor Authentication (TOTP) */}
      <Card className="p-5 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <KeyRound size={18} className="text-indigo-600" />
            <div>
              <h3 className="text-base font-bold text-gray-900">Two-Factor Authentication (TOTP)</h3>
              <p className="text-xs text-gray-500">Protect your account with an authenticator app and one-time recovery codes.</p>
            </div>
          </div>
          <Badge tone={mfaEnabled ? "green" : "neutral"}>
            {mfaEnabled ? `Enabled (${recoveryRemaining} recovery left)` : "Disabled"}
          </Badge>
        </div>

        {mfaRecoveryCodes.length > 0 && (
          <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 space-y-2 text-xs">
            <div className="flex items-center justify-between">
              <strong className="text-amber-900">Save your one-time recovery codes</strong>
              <Button
                variant="secondary"
                className="h-7 text-xs px-2.5"
                onClick={() => void copyText(mfaRecoveryCodes.join("\n"), "Recovery codes")}
              >
                <Copy size={12} /> Copy All
              </Button>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 font-mono text-amber-950">
              {mfaRecoveryCodes.map((code) => (
                <div key={code} className="px-2 py-1 bg-white rounded border border-amber-200 text-center">
                  {code}
                </div>
              ))}
            </div>
          </div>
        )}

        {!mfaEnabled && !mfaSetupSecret && (
          <div>
            <Button variant="secondary" disabled={mfaBusy} onClick={() => void handleStartMfaSetup()}>
              <ShieldCheck size={14} /> {mfaBusy ? "Starting..." : "Start 2FA Setup"}
            </Button>
          </div>
        )}

        {!mfaEnabled && mfaSetupSecret && (
          <div className="space-y-3 p-4 rounded-xl bg-gray-50 border border-gray-200 text-xs">
            <div className="space-y-1">
              <span className="font-semibold text-gray-700 block">1. Add this secret key to your authenticator app:</span>
              <div className="flex items-center gap-2">
                <code className="px-2.5 py-1.5 bg-white border border-gray-200 rounded font-mono text-gray-900 break-all flex-1">
                  {mfaSetupSecret}
                </code>
                <Button variant="secondary" className="h-8 text-xs px-2.5" onClick={() => void copyText(mfaSetupSecret, "Secret key")}>
                  <Copy size={12} /> Copy
                </Button>
              </div>
            </div>
            <div className="space-y-1">
              <span className="font-semibold text-gray-700 block">Or copy the otpauth:// URI:</span>
              <div className="flex items-center gap-2">
                <code className="px-2.5 py-1.5 bg-white border border-gray-200 rounded font-mono text-gray-700 break-all flex-1 text-[11px]">
                  {mfaSetupUri}
                </code>
                <Button variant="secondary" className="h-8 text-xs px-2.5" onClick={() => void copyText(mfaSetupUri, "otpauth URI")}>
                  <Copy size={12} /> Copy
                </Button>
              </div>
            </div>
            <form onSubmit={handleEnableMfa} className="flex flex-col sm:flex-row gap-2 pt-1">
              <Input
                inputMode="numeric"
                maxLength={6}
                placeholder="Enter 6-digit code from app"
                value={mfaEnableCode}
                onChange={(e) => setMfaEnableCode(e.target.value.replace(/\D/g, ""))}
                className="h-9 text-xs font-mono max-w-[220px] bg-white"
              />
              <Button type="submit" disabled={mfaBusy || mfaEnableCode.length !== 6} className="h-9 text-xs">
                {mfaBusy ? "Verifying..." : "Enable 2FA"}
              </Button>
              <Button
                type="button"
                variant="ghost"
                className="h-9 text-xs"
                onClick={() => {
                  setMfaSetupSecret("")
                  setMfaSetupUri("")
                  setMfaEnableCode("")
                }}
              >
                Cancel
              </Button>
            </form>
          </div>
        )}

        {mfaEnabled && (
          <form onSubmit={handleDisableMfa} className="flex flex-col sm:flex-row gap-2 pt-1">
            <Input
              type="password"
              placeholder="Current password"
              value={mfaDisablePassword}
              onChange={(e) => setMfaDisablePassword(e.target.value)}
              className="h-9 text-xs flex-1 max-w-xs"
              required
            />
            <Input
              placeholder="6-digit code or recovery code"
              value={mfaDisableCode}
              onChange={(e) => setMfaDisableCode(e.target.value)}
              className="h-9 text-xs flex-1 max-w-xs font-mono"
              required
            />
            <Button
              type="submit"
              variant="secondary"
              disabled={mfaBusy || !mfaDisablePassword || !mfaDisableCode.trim()}
              className="h-9 text-xs text-rose-700 border-rose-200 hover:bg-rose-50"
            >
              {mfaBusy ? "Disabling..." : "Disable 2FA"}
            </Button>
          </form>
        )}
      </Card>

      {/* Active Sessions & Devices */}
      <Card className="p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <MonitorSmartphone size={18} className="text-blue-600" />
            <div>
              <h3 className="text-base font-bold text-gray-900">Active Sessions &amp; Devices</h3>
              <p className="text-xs text-gray-500">Review signed-in browsers and revoke any session you don&apos;t recognize.</p>
            </div>
          </div>
          <Button
            variant="secondary"
            disabled={revokingAll}
            onClick={() => void handleRevokeAllSessions()}
            className="h-8 text-xs text-rose-700 border-rose-200 hover:bg-rose-50"
          >
            <LogOut size={13} /> {revokingAll ? "Revoking..." : "Log out all devices"}
          </Button>
        </div>

        <div className="space-y-2 text-xs">
          {sessionsLoading && sessions.length === 0 && (
            <p className="text-gray-500">Loading active sessions...</p>
          )}
          {!sessionsLoading && sessions.length === 0 && (
            <p className="text-gray-500">No tracked active sessions found.</p>
          )}
          {sessions.map((s) => (
            <div key={s.id} className="p-3 rounded-xl bg-gray-50 border border-gray-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="space-y-0.5 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-semibold text-gray-900 truncate max-w-md">
                    {s.userAgent || "Unknown browser / device"}
                  </span>
                  {s.isCurrent && <Badge tone="green">Current</Badge>}
                </div>
                <div className="text-gray-500 flex items-center gap-2 flex-wrap">
                  <span>IP: {s.ipAddress || "—"}</span>
                  <span>·</span>
                  <span>Last seen: {new Date(s.lastSeenAt).toLocaleString()}</span>
                </div>
              </div>
              <Button
                variant="secondary"
                disabled={revokingId === s.id}
                onClick={() => void handleRevokeSession(s.id, s.isCurrent)}
                className="h-8 text-xs shrink-0"
              >
                {revokingId === s.id ? "Revoking..." : s.isCurrent ? "Sign out" : "Revoke"}
              </Button>
            </div>
          ))}
        </div>
      </Card>

      {/* Blocked Employers List */}
      <Card className="p-5 space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-base font-bold text-gray-900">Current Employer Blocklist</h3>
            <p className="text-xs text-gray-500">Recruiters from these corporate domains are blocked from seeing your profile.</p>
          </div>
          <Badge tone="blue">{blockedCompanies.length} Blocked</Badge>
        </div>

        <div className="space-y-2">
          {blockedCompanies.length === 0 && (
            <p className="text-xs text-gray-500">
              No employers blocked yet. Add your current employer to stay hidden from them.
            </p>
          )}
          {blockedCompanies.map((comp, idx) => (
            <div key={comp} className="p-3 bg-gray-50 rounded-xl border border-gray-200 flex items-center justify-between text-xs">
              <div className="flex items-center gap-2">
                <Building2 size={15} className="text-gray-400" />
                <span className="font-semibold text-gray-900">{comp}</span>
              </div>
              <button type="button" className="text-red-600 hover:text-red-800 font-semibold cursor-pointer" onClick={() => handleRemoveBlock(idx)}>
                Unblock
              </button>
            </div>
          ))}
        </div>

        <form onSubmit={handleAddBlockCompany} className="flex gap-2 pt-2">
          <Input
            placeholder="Add company name or domain (e.g. razorpay.com)..."
            value={newBlockCompany}
            onChange={(e) => setNewBlockCompany(e.target.value)}
            className="h-9 text-xs flex-1"
          />
          <Button type="submit" variant="secondary" className="text-xs h-9">
            <Plus size={14} /> Add to Blocklist
          </Button>
        </form>
      </Card>

      {/* DPDPA 2023 Consent Toggles */}
      <Card className="p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ShieldCheck size={18} className="text-emerald-600" />
            <h3 className="text-base font-bold text-gray-900">Digital Personal Data Protection (DPDP) Consents</h3>
          </div>
          <Button type="button" variant="secondary" className="text-xs" onClick={openCookieConsentBanner}>
            Manage Cookie Preferences
          </Button>
        </div>

        <div className="divide-y divide-gray-100 text-xs">
          {[
            {
              key: "allowAiMatching",
              title: "Autonomous AI Job Matching",
              desc: "Permits AI matching against open requisitions.",
              checked: allowAiMatching,
              setter: setAllowAiMatching,
            },
            {
              key: "allowWhatsAppOutreach",
              title: "WhatsApp Business API Outreach",
              desc: "Allows verified employers to send interview invites via WhatsApp.",
              checked: allowWhatsAppOutreach,
              setter: setAllowWhatsAppOutreach,
            },
            {
              key: "allowRecruiterDirectView",
              title: "Verified Recruiter CV Unlocks",
              desc: "Allows verified hiring managers to download your default CV.",
              checked: allowRecruiterDirectView,
              setter: setAllowRecruiterDirectView,
            },
            {
              key: "allowSalaryBenchmarking",
              title: "Anonymous Salary Benchmarking",
              desc: "Contributes anonymized compensation datapoints.",
              checked: allowSalaryBenchmarking,
              setter: setAllowSalaryBenchmarking,
            },
          ].map((item) => (
            <div key={item.key} className="py-3.5 flex items-center justify-between gap-4">
              <div>
                <strong className="block text-gray-900 font-bold">{item.title}</strong>
                <span className="text-gray-500 mt-0.5 block leading-relaxed">{item.desc}</span>
              </div>
              <input
                type="checkbox"
                aria-label={item.title}
                checked={item.checked}
                disabled={!privacyLoaded}
                onChange={(e) => {
                  const nextVal = e.target.checked
                  const prevVal = item.checked
                  item.setter(nextVal)
                  const nextConsents = {
                    ...consentsRef.current,
                    [item.key]: nextVal,
                  }
                  consentsRef.current = nextConsents
                  void persistPrivacy({ dpdpConsents: nextConsents }).then((ok) => {
                    if (!ok) {
                      item.setter(prevVal)
                      consentsRef.current = { ...consentsRef.current, [item.key]: prevVal }
                    }
                  })
                }}
                className="w-4 h-4 accent-blue-600 cursor-pointer flex-shrink-0"
              />
            </div>
          ))}
        </div>
      </Card>

      {/* Consent History */}
      <Card className="p-5 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <History size={18} className="text-slate-600" />
            <div>
              <h3 className="text-base font-bold text-gray-900">Consent History</h3>
              <p className="text-xs text-gray-500">Audit trail of your last 50 privacy and outreach consent updates.</p>
            </div>
          </div>
          <Badge tone="neutral">{consentHistory.length} events</Badge>
        </div>

        <div className="space-y-1.5 text-xs max-h-64 overflow-y-auto">
          {consentLoading && consentHistory.length === 0 && (
            <p className="text-gray-500">Loading consent history...</p>
          )}
          {!consentLoading && consentHistory.length === 0 && (
            <p className="text-gray-500">No consent changes recorded yet.</p>
          )}
          {consentHistory.map((ev) => (
            <div key={ev.id} className="px-3 py-2 rounded-lg bg-gray-50 border border-gray-100 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <span className="font-semibold text-gray-900">{CONSENT_LABELS[ev.channel] ?? ev.channel}</span>
                <span className="text-gray-400 mx-1.5">·</span>
                <span className="text-gray-500">v{ev.policyVersion} ({ev.source})</span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <Badge tone={ev.granted ? "green" : "neutral"}>{ev.granted ? "Granted" : "Revoked"}</Badge>
                <span className="text-gray-400">{new Date(ev.createdAt).toLocaleString()}</span>
              </div>
            </div>
          ))}
        </div>
      </Card>

      {/* Data Export & Scheduled Account Deletion */}
      <Card className="p-5 border-rose-200 bg-rose-50/30 space-y-4">
        <div className="flex items-center gap-2 text-rose-700">
          <AlertTriangle size={18} />
          <h3 className="text-base font-bold">Data Export &amp; Account Deletion</h3>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button variant="secondary" onClick={handleExportData} className="h-9 text-xs bg-white">
            <Download size={14} /> Download My Data (JSON)
          </Button>
          <span className="text-xs text-gray-600">
            Includes your profile, resumes metadata, applications, consent events, and notifications.
          </span>
        </div>

        <div className="border-t border-rose-200/70 pt-3 space-y-2.5 text-xs">
          <strong className="block text-rose-900">Scheduled Deletion (30-day grace period)</strong>
          {deletionRequest && deletionRequest.status === "SCHEDULED" ? (
            <div className="p-3 rounded-xl bg-white border border-rose-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <span className="font-semibold text-rose-800 block">
                  Deletion scheduled for {new Date(deletionRequest.scheduledFor).toLocaleDateString()}
                </span>
                {deletionRequest.reason && (
                  <span className="text-gray-500 block mt-0.5">Reason: {deletionRequest.reason}</span>
                )}
              </div>
              <Button
                variant="secondary"
                disabled={deletionBusy}
                onClick={() => void handleCancelDeletion()}
                className="h-8 text-xs shrink-0"
              >
                {deletionBusy ? "Cancelling..." : "Cancel Request"}
              </Button>
            </div>
          ) : (
            <div className="flex flex-col sm:flex-row gap-2 max-w-xl">
              <Input
                value={deletionReason}
                onChange={(e) => setDeletionReason(e.target.value)}
                placeholder="Optional reason for leaving..."
                className="h-9 text-xs bg-white flex-1"
                maxLength={500}
              />
              <Button
                variant="secondary"
                disabled={deletionBusy}
                onClick={() => void handleScheduleDeletion()}
                className="text-rose-700 border-rose-300 hover:bg-rose-100 h-9 text-xs shrink-0"
              >
                <Trash2 size={14} /> {deletionBusy ? "Scheduling..." : "Request Deletion (30-day grace)"}
              </Button>
            </div>
          )}
        </div>

        <div className="border-t border-rose-200/70 pt-3 space-y-2.5">
          <p className="text-xs text-gray-600 leading-relaxed">
            Need immediate erasure? Type <strong>DELETE</strong> below to permanently delete your candidate profile, uploaded resumes, applications, and session cookies now.
          </p>
          <div className="flex flex-col sm:flex-row gap-2 max-w-md">
            <Input
              value={deleteConfirm}
              onChange={(e) => setDeleteConfirm(e.target.value)}
              placeholder='Type "DELETE" to confirm'
              className="h-9 text-xs bg-white"
            />
            <Button
              variant="secondary"
              disabled={deleting || deleteConfirm.trim().toUpperCase() !== "DELETE"}
              onClick={handleDeleteAccount}
              className="text-rose-700 border-rose-300 hover:bg-rose-100 h-9 text-xs"
            >
              <Trash2 size={14} /> {deleting ? "Deleting..." : "Delete Immediately"}
            </Button>
          </div>
        </div>
      </Card>

      {toast && (
        <div className="toast">
          <CheckCircle2 /> {toast}
          <Button variant="ghost" onClick={() => setToast("")}>×</Button>
        </div>
      )}
    </div>
  )
}
