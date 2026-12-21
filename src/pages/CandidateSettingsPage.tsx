import { useEffect, useState } from "react"
import { useNavigate } from "react-router"
import {
  AlertTriangle,
  Building2,
  Check,
  CheckCircle2,
  Download,
  Eye,
  Plus,
  ShieldCheck,
  Trash2,
} from "lucide-react"
import { Badge, Button, Card, Input } from "../components/ui"
import { useAuth } from "../context/AuthContext"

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

  useEffect(() => {
    let active = true
    fetch("/api/candidates/me/privacy", {
      credentials: "include",
      headers: token ? { Authorization: `Bearer ${token}` } : undefined,
    })
      .then(async (res) => {
        if (!res.ok) return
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
    return () => {
      active = false
    }
  }, [token])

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
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify(payload),
      })
      if (!res.ok) {
        setToast("Failed to save privacy settings to server.")
        return false
      }
      setToast("Privacy settings saved to your account.")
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
    const next = Array.from(new Set([...blockedCompanies, newBlockCompany.trim()]))
    setBlockedCompanies(next)
    setNewBlockCompany("")
    void persistPrivacy({ blockedCompanies: next })
  }

  const handleRemoveBlock = (idx: number) => {
    const next = blockedCompanies.filter((_, i) => i !== idx)
    setBlockedCompanies(next)
    void persistPrivacy({ blockedCompanies: next })
  }

  const handleExportData = async () => {
    try {
      const res = await fetch("/api/candidates/me/export", {
        credentials: "include",
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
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
      URL.revokeObjectURL(url)
      setToast("Exported complete personal data ledger (JSON).")
    } catch {
      setToast("Network error while exporting career data.")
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
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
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
            You own your career data. Control recruiter visibility, block your current employer, manage communication channels, export your ledger, or delete your account.
          </p>
        </div>
        <div className="flex items-center gap-2.5">
          <Button variant="secondary" onClick={handleExportData}>
            <Download size={15} /> Export Career Data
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
                const nextMode = mode.id as typeof visibilityMode
                setVisibilityMode(nextMode)
                void persistPrivacy({ visibilityMode: nextMode })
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
            <div key={idx} className="p-3 bg-gray-50 rounded-xl border border-gray-200 flex items-center justify-between text-xs">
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
        <div className="flex items-center gap-2">
          <ShieldCheck size={18} className="text-emerald-600" />
          <h3 className="text-base font-bold text-gray-900">Digital Personal Data Protection (DPDP) Consents</h3>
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
                checked={item.checked}
                onChange={(e) => {
                  const nextVal = e.target.checked
                  const prevVal = item.checked
                  item.setter(nextVal)
                  const nextConsents = {
                    allowAiMatching,
                    allowWhatsAppOutreach,
                    allowRecruiterDirectView,
                    allowSalaryBenchmarking,
                    [item.key]: nextVal,
                  }
                  void persistPrivacy({ dpdpConsents: nextConsents }).then((ok) => {
                    if (!ok) item.setter(prevVal)
                  })
                }}
                className="w-4 h-4 accent-blue-600 cursor-pointer flex-shrink-0"
              />
            </div>
          ))}
        </div>
      </Card>

      {/* Danger Zone: Account & Data Deletion */}
      <Card className="p-5 border-rose-200 bg-rose-50/30 space-y-3">
        <div className="flex items-center gap-2 text-rose-700">
          <AlertTriangle size={18} />
          <h3 className="text-base font-bold">Permanent Account &amp; Data Deletion</h3>
        </div>
        <p className="text-xs text-gray-600 leading-relaxed">
          Exercise your right to erasure. This permanently deletes your candidate profile, uploaded resumes, applications, and session cookies. Type <strong>DELETE</strong> below to confirm.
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
            <Trash2 size={14} /> {deleting ? "Deleting..." : "Delete My Account"}
          </Button>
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
