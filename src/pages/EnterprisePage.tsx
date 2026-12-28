import { useCallback, useEffect, useState } from "react"
import { useNavigate } from "react-router"
import {
  Building2,
  CheckCircle2,
  ChevronRight,
  KeyRound,
  Lock,
  Plus,
  Shield,
  Trash2,
  Users,
  Workflow,
} from "lucide-react"
import {
  Badge,
  Button,
  Card,
  Input,
  Modal,
} from "../components/ui"
import { fetchWithTimeout } from "../lib/apiClient"
import { getToken } from "../lib/authToken"

export interface BusinessUnit {
  id: string
  name: string
  code: string
  headName: string
  description: string
  activeJobs: number
  createdAt?: string
}

interface SecurityPolicy {
  requireMfa: boolean
  strictDpdp: boolean
  sessionTimeoutMins: number
}

const enterpriseRoles = [
  { id: "super_admin", label: "Super Administrator", desc: "Full multi-tenant platform & cross-company sovereignty" },
  { id: "company_admin", label: "Company Administrator", desc: "Tenant branding, legal entity setup & billing authority" },
  { id: "hr_manager", label: "HR Manager", desc: "Workforce headcount planning & compensation approval" },
  { id: "recruiter", label: "Recruiter", desc: "Job publishing, candidate sourcing, NVite outreach & pipeline" },
  { id: "hiring_manager", label: "Hiring Manager", desc: "JD requirement inputs, interview scorecards & offer approvals" },
  { id: "interviewer", label: "Interviewer", desc: "Calendar panel interviews & objective skill assessment submission" },
  { id: "candidate", label: "Candidate", desc: "Verified career passport, application tracking & interview room" },
  { id: "enterprise_customer", label: "Enterprise Customer", desc: "Executive dashboards, group-level audit & SLA reports" },
  { id: "finance_billing", label: "Finance & Billing Admin", desc: "GSTIN tax invoices, credits & Indian payment reconciliation" },
  { id: "support_admin", label: "Support Administrator", desc: "Tenant diagnostics, integration audits & user access recovery" },
]

export function EnterprisePage() {
  const navigate = useNavigate()
  const [activeTab, setActiveTab] = useState<"units" | "rbac" | "pools" | "sso" | "governance">("units")
  const [units, setUnits] = useState<BusinessUnit[]>([])
  const [loadingUnits, setLoadingUnits] = useState(true)
  const [unitsError, setUnitsError] = useState("")
  const [toast, setToast] = useState("")

  // New BU modal
  const [addBuOpen, setAddBuOpen] = useState(false)
  const [newBuName, setNewBuName] = useState("")
  const [newBuCode, setNewBuCode] = useState("")
  const [newBuHead, setNewBuHead] = useState("")
  const [newBuDesc, setNewBuDesc] = useState("")
  const [creatingUnit, setCreatingUnit] = useState(false)
  const [deletingUnitId, setDeletingUnitId] = useState<string | null>(null)
  const [buFormError, setBuFormError] = useState("")

  // Security policy state (IMP-010)
  const [policy, setPolicy] = useState<SecurityPolicy>({
    requireMfa: false,
    strictDpdp: false,
    sessionTimeoutMins: 480,
  })
  const [loadingPolicy, setLoadingPolicy] = useState(true)
  const [savingPolicy, setSavingPolicy] = useState(false)
  const [policyError, setPolicyError] = useState("")

  const authHeaders = useCallback((): Record<string, string> => {
    const token = getToken()
    return token ? { Authorization: `Bearer ${token}` } : {}
  }, [])

  const loadUnits = useCallback(async (signal?: AbortSignal) => {
    setLoadingUnits(true)
    setUnitsError("")
    try {
      const res = await fetchWithTimeout("/api/settings/business-units", {
        credentials: "include",
        headers: authHeaders(),
        signal,
      })
      if (signal?.aborted) return
      const body = (await res.json().catch(() => ({}))) as {
        businessUnits?: BusinessUnit[]
        error?: string
      }
      if (signal?.aborted) return
      if (!res.ok) {
        setUnitsError(body.error || `Failed to load business units (HTTP ${res.status}).`)
        return
      }
      setUnits(Array.isArray(body.businessUnits) ? body.businessUnits : [])
    } catch (err) {
      if (!signal?.aborted) {
        setUnitsError(err instanceof Error ? err.message : "Network error loading business units.")
      }
    } finally {
      if (!signal?.aborted) setLoadingUnits(false)
    }
  }, [authHeaders])

  const loadSecurityPolicy = useCallback(async (signal?: AbortSignal) => {
    setLoadingPolicy(true)
    setPolicyError("")
    try {
      const res = await fetchWithTimeout("/api/settings/security-policy", {
        credentials: "include",
        headers: authHeaders(),
        signal,
      })
      if (signal?.aborted) return
      const body = (await res.json().catch(() => ({}))) as {
        policy?: SecurityPolicy
        error?: string
      }
      if (signal?.aborted) return
      if (!res.ok) {
        setPolicyError(body.error || `Failed to load security policy (HTTP ${res.status}).`)
        return
      }
      if (body.policy) {
        setPolicy({
          requireMfa: Boolean(body.policy.requireMfa),
          strictDpdp: Boolean(body.policy.strictDpdp),
          sessionTimeoutMins: Number(body.policy.sessionTimeoutMins) || 480,
        })
      }
    } catch (err) {
      if (!signal?.aborted) {
        setPolicyError(err instanceof Error ? err.message : "Network error loading security policy.")
      }
    } finally {
      if (!signal?.aborted) setLoadingPolicy(false)
    }
  }, [authHeaders])

  useEffect(() => {
    const controller = new AbortController()
    void loadUnits(controller.signal)
    void loadSecurityPolicy(controller.signal)
    return () => {
      controller.abort()
    }
  }, [loadUnits, loadSecurityPolicy])

  const handleAddUnit = async (e: React.FormEvent) => {
    e.preventDefault()
    const trimmedName = newBuName.trim()
    if (!trimmedName || creatingUnit) return
    setCreatingUnit(true)
    setBuFormError("")
    try {
      const res = await fetchWithTimeout("/api/settings/business-units", {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          ...authHeaders(),
        },
        body: JSON.stringify({
          name: trimmedName,
          ...(newBuCode.trim() ? { code: newBuCode.trim() } : {}),
          ...(newBuHead.trim() ? { headName: newBuHead.trim() } : {}),
          ...(newBuDesc.trim() ? { description: newBuDesc.trim() } : {}),
        }),
      })
      const body = (await res.json().catch(() => ({}))) as {
        businessUnit?: BusinessUnit
        error?: string
      }
      if (!res.ok || !body.businessUnit) {
        setBuFormError(body.error || `Failed to create business unit (HTTP ${res.status}).`)
        return
      }
      setUnits((prev) => [body.businessUnit!, ...prev])
      setNewBuName("")
      setNewBuCode("")
      setNewBuHead("")
      setNewBuDesc("")
      setAddBuOpen(false)
      setToast(`Registered business unit "${body.businessUnit.name}".`)
    } catch (err) {
      setBuFormError(err instanceof Error ? err.message : "Network error creating business unit.")
    } finally {
      setCreatingUnit(false)
    }
  }

  const handleDeleteUnit = async (unit: BusinessUnit) => {
    if (deletingUnitId) return
    setDeletingUnitId(unit.id)
    setUnitsError("")
    try {
      const res = await fetchWithTimeout(`/api/settings/business-units/${encodeURIComponent(unit.id)}`, {
        method: "DELETE",
        credentials: "include",
        headers: authHeaders(),
      })
      const body = (await res.json().catch(() => ({}))) as { error?: string }
      if (!res.ok) {
        setUnitsError(body.error || `Failed to delete business unit (HTTP ${res.status}).`)
        return
      }
      setUnits((prev) => prev.filter((item) => item.id !== unit.id))
      setToast(`Removed business unit "${unit.name}".`)
    } catch (err) {
      setUnitsError(err instanceof Error ? err.message : "Network error deleting business unit.")
    } finally {
      setDeletingUnitId(null)
    }
  }

  const handleSaveSecurityPolicy = async (next: SecurityPolicy) => {
    if (savingPolicy) return
    const prev = policy
    setPolicy(next)
    setSavingPolicy(true)
    setPolicyError("")
    try {
      const res = await fetchWithTimeout("/api/settings/security-policy", {
        method: "PUT",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          ...authHeaders(),
        },
        body: JSON.stringify(next),
      })
      const body = (await res.json().catch(() => ({}))) as {
        policy?: SecurityPolicy
        error?: string
      }
      if (!res.ok || !body.policy) {
        setPolicy(prev)
        setPolicyError(body.error || `Failed to save security policy (HTTP ${res.status}).`)
        return
      }
      setPolicy(body.policy)
      setToast("Security policy updated.")
    } catch (err) {
      setPolicy(prev)
      setPolicyError(err instanceof Error ? err.message : "Network error updating security policy.")
    } finally {
      setSavingPolicy(false)
    }
  }

  return (
    <div className="space-y-6 max-w-7xl mx-auto px-4 py-2">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-gray-200/80 pb-5">
        <div>
          <div className="flex items-center gap-2">
            <span className="eyebrow text-blue-700">Multi-Entity Enterprise Hub</span>
            <Badge tone="purple">Enterprise Tenant</Badge>
            <Badge tone="green">
              {units.length} {units.length === 1 ? "business unit" : "business units"}
            </Badge>
            <Badge tone="neutral">SSO: Not Configured</Badge>
          </div>
          <h1 className="text-2xl md:text-3xl font-extrabold text-gray-900 tracking-tight mt-1">
            Enterprise Recruitment Operating System
          </h1>
          <p className="text-sm text-gray-600 mt-1 max-w-2xl">
            Centralized recruitment governance across distributed operating subsidiaries, shared group talent pools, and enterprise role-based security.
          </p>
        </div>
        <div className="flex items-center gap-2.5">
          <Button variant="secondary" onClick={() => setActiveTab("sso")}>
            <KeyRound size={15} /> SSO & IAM Configuration
          </Button>
          <Button onClick={() => setAddBuOpen(true)}>
            <Plus size={15} /> Add Business Unit
          </Button>
        </div>
      </div>

      {/* Enterprise KPI strip */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3.5">
        <Card className="p-4 border-l-4 border-l-blue-600">
          <span className="text-xs font-semibold text-gray-500 uppercase tracking-wider block">Configured Business Units</span>
          <strong className="text-2xl font-extrabold text-gray-900 mt-1 block">
            {units.length}
          </strong>
          <span className="text-xs text-blue-600 font-bold mt-1 block">
            Persisted to workspace database
          </span>
        </Card>

        <Card className="p-4 border-l-4 border-l-purple-600">
          <span className="text-xs font-semibold text-gray-500 uppercase tracking-wider block">Active Open Requisitions</span>
          <strong className="text-2xl font-extrabold text-purple-700 mt-1 block">
            {units.reduce((sum, unit) => sum + unit.activeJobs, 0)}
          </strong>
          <span className="text-xs text-gray-500 mt-1 block">Reported by business units</span>
        </Card>

        <Card className="p-4 border-l-4 border-l-emerald-600">
          <span className="text-xs font-semibold text-gray-500 uppercase tracking-wider block">Shared Cross-Unit Talent Pools</span>
          <strong className="text-2xl font-extrabold text-gray-900 mt-1 block">0</strong>
          <span className="text-xs text-emerald-600 font-bold mt-1 block">No pools configured</span>
        </Card>

        <Card className="p-4 border-l-4 border-l-amber-500">
          <span className="text-xs font-semibold text-gray-500 uppercase tracking-wider block">Enterprise IAM Security</span>
          <strong className="text-2xl font-extrabold text-amber-700 mt-1 block">
            SSO: Not Configured
          </strong>
          <span className="text-xs text-gray-500 mt-1 block">Requires IdP provisioning</span>
        </Card>
      </div>

      {/* Tabs */}
      <div className="border-b border-gray-200">
        <nav className="flex gap-6 overflow-x-auto text-sm font-semibold">
          {[
            { id: "units", label: "Business Units & Subsidiaries", icon: Building2 },
            { id: "rbac", label: `Role-Based Access (${enterpriseRoles.length} Roles)`, icon: Shield },
            { id: "pools", label: "Shared Cross-Entity Talent Pools", icon: Users },
            { id: "sso", label: "SSO & SAML Identity Federation", icon: Lock },
            { id: "governance", label: "Group SLA & Compliance Ledger", icon: Workflow },
          ].map((tab) => {
            const Icon = tab.icon
            const isActive = activeTab === tab.id
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id as typeof activeTab)}
                className={`flex items-center gap-2 py-3 px-1 border-b-2 transition whitespace-nowrap cursor-pointer ${
                  isActive
                    ? "border-blue-600 text-blue-700 font-bold"
                    : "border-transparent text-gray-500 hover:text-gray-900 hover:border-gray-300"
                }`}
              >
                <Icon size={16} />
                {tab.label}
              </button>
            )
          })}
        </nav>
      </div>

      {/* TAB 1: BUSINESS UNITS */}
      {activeTab === "units" && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-base font-bold text-gray-900">Federated Operating Subsidiaries</h3>
              <p className="text-xs text-gray-500">Each entity manages independent recruiter squads while adhering to group-level hiring compliance.</p>
            </div>
            <Button variant="secondary" className="text-xs h-8" onClick={() => setAddBuOpen(true)}>
              <Plus size={13} /> Add Entity
            </Button>
          </div>

          {unitsError && (
            <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
              {unitsError}
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {loadingUnits && (
              <p role="status" className="text-xs text-gray-500">
                Loading business units...
              </p>
            )}
            {!loadingUnits && units.length === 0 && (
              <p className="text-xs text-gray-500">
                No business units configured yet. Add your first subsidiary to start.
              </p>
            )}
            {units.map((u) => (
              <Card key={u.id} className="p-5 hover:border-blue-400 transition flex flex-col justify-between">
                <div>
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2">
                        <h4 className="text-base font-bold text-gray-900">{u.name}</h4>
                        {u.code && <Badge tone="blue">{u.code}</Badge>}
                      </div>
                      {u.description && (
                        <span className="text-xs text-gray-500 font-medium block mt-0.5">{u.description}</span>
                      )}
                    </div>
                    <Badge tone="purple">{u.activeJobs} Active Jobs</Badge>
                  </div>

                  <div className="mt-3.5 space-y-1.5 text-xs text-gray-700 bg-gray-50 p-3 rounded-xl border border-gray-100">
                    <div>Unit Leadership: <strong>{u.headName || "Unassigned"}</strong></div>
                    <div>Code: <strong className="font-mono">{u.code || "—"}</strong></div>
                  </div>
                </div>

                <div className="mt-4 pt-3 border-t border-gray-100 flex items-center justify-between gap-2 text-xs">
                  <Button
                    variant="ghost"
                    className="h-8 text-xs px-2 text-rose-600 hover:text-rose-700"
                    aria-label={`Delete business unit ${u.name}`}
                    disabled={deletingUnitId === u.id}
                    onClick={() => void handleDeleteUnit(u)}
                  >
                    <Trash2 size={13} /> {deletingUnitId === u.id ? "Removing..." : "Delete"}
                  </Button>
                  <Button
                    variant="secondary"
                    className="h-8 text-xs px-2.5"
                    onClick={() => {
                      navigate("/employer/jobs")
                      setToast(`Switched workspace context to ${u.name}`)
                    }}
                  >
                    View Requisitions <ChevronRight size={13} />
                  </Button>
                </div>
              </Card>
            ))}
          </div>
        </div>
      )}

      {/* TAB 2: ROLE-BASED ACCESS CONTROL (10 ROLES) */}
      {activeTab === "rbac" && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-base font-bold text-gray-900">Enterprise Roles Reference (RBAC)</h3>
              <p className="text-xs text-gray-500">Reference matrix of recruitment personas. Role preview and PDF export are not yet enabled.</p>
            </div>
            <Badge tone="neutral">Reference only</Badge>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            {enterpriseRoles.map((role, idx) => (
              <Card key={role.id} className="p-4 flex items-start justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="w-5 h-5 rounded-full bg-blue-100 text-blue-700 text-xs font-bold grid place-items-center">
                      {idx + 1}
                    </span>
                    <h4 className="text-sm font-bold text-gray-900">{role.label}</h4>
                    <Badge tone={idx === 0 ? "purple" : idx <= 3 ? "blue" : "neutral"}>
                      {idx === 0 ? "Global Sovereign" : idx <= 3 ? "Administrative" : "Functional"}
                    </Badge>
                  </div>
                  <p className="text-xs text-gray-600 mt-1 leading-relaxed">{role.desc}</p>
                </div>
              </Card>
            ))}
          </div>
        </div>
      )}

      {/* TAB 3: SHARED TALENT POOLS */}
      {activeTab === "pools" && (
        <div className="space-y-4">
          <div className="p-4 bg-gray-50 border border-gray-200 rounded-xl">
            <h4 className="text-sm font-bold text-gray-900">Cross-Entity Talent Mobility Pool</h4>
            <p className="text-xs text-gray-600 mt-0.5">
              Shared pools make candidates discoverable across your business units,
              within the consent boundaries each candidate has set.
            </p>
          </div>
          <p className="text-xs text-gray-500">No shared pools have been configured yet.</p>
        </div>
      )}

      {/* TAB 4: SSO & SAML IDENTITY FEDERATION */}
      {activeTab === "sso" && (
        <Card className="p-6 max-w-2xl space-y-4">
          <div className="flex items-center justify-between gap-3 border-b border-gray-100 pb-3">
            <div className="flex items-center gap-2">
              <Lock size={18} className="text-gray-500" />
              <h3 className="text-base font-bold text-gray-900">Enterprise SSO (SAML 2.0 / OIDC)</h3>
            </div>
            <Badge tone="neutral">Not Configured</Badge>
          </div>

          <div className="space-y-3 text-xs text-gray-700 leading-relaxed">
            <p>
              Live Single Sign-On (SAML 2.0 / OpenID Connect) enforcement is not yet provisioned for this workspace.
              Connecting an Identity Provider such as Okta, Microsoft Entra ID, Google Workspace, or PingFederate
              requires backend IdP metadata and certificate provisioning.
            </p>
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-amber-900">
              <strong className="block font-bold">Coming Soon · Admin Provisioning Required</strong>
              <span className="block mt-0.5">
                Standard email/password and OTP authentication remain active. Contact your platform administrator
                to request enterprise SSO onboarding once backend IdP provisioning is available.
              </span>
            </div>
          </div>
        </Card>
      )}

      {/* TAB 5: GOVERNANCE & SLA */}
      {activeTab === "governance" && (
        <div className="space-y-4">
          <Card className="p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-gray-100 pb-3">
              <div>
                <h3 className="text-base font-bold text-gray-900">Organization Security Policy</h3>
                <p className="text-xs text-gray-500">
                  Persisted server-side security guardrails for your enterprise tenant. Changes are recorded in the audit log.
                </p>
              </div>
              <Badge tone={policy.requireMfa || policy.strictDpdp ? "green" : "neutral"}>
                {loadingPolicy ? "Loading..." : savingPolicy ? "Saving..." : "Synced"}
              </Badge>
            </div>

            {policyError && (
              <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
                {policyError}
              </div>
            )}

            <div className="divide-y divide-gray-100 text-xs">
              <div className="py-3 flex items-center justify-between gap-4">
                <div>
                  <strong className="text-gray-900 block">Require MFA for Staff Accounts</strong>
                  <span className="text-gray-500">Enforce multi-factor authentication policy for all organization members.</span>
                </div>
                <input
                  type="checkbox"
                  aria-label="Require MFA for staff accounts"
                  checked={policy.requireMfa}
                  disabled={loadingPolicy || savingPolicy}
                  onChange={(e) =>
                    void handleSaveSecurityPolicy({ ...policy, requireMfa: e.target.checked })
                  }
                  className="h-4 w-4 accent-blue-600 cursor-pointer"
                />
              </div>

              <div className="py-3 flex items-center justify-between gap-4">
                <div>
                  <strong className="text-gray-900 block">Strict DPDP Mode</strong>
                  <span className="text-gray-500">Apply stricter candidate consent and data minimization controls under India&apos;s DPDP Act.</span>
                </div>
                <input
                  type="checkbox"
                  aria-label="Enable strict DPDP mode"
                  checked={policy.strictDpdp}
                  disabled={loadingPolicy || savingPolicy}
                  onChange={(e) =>
                    void handleSaveSecurityPolicy({ ...policy, strictDpdp: e.target.checked })
                  }
                  className="h-4 w-4 accent-blue-600 cursor-pointer"
                />
              </div>

              <div className="py-3 flex flex-wrap items-center justify-between gap-4">
                <div>
                  <strong className="text-gray-900 block">Session Timeout (minutes)</strong>
                  <span className="text-gray-500">Idle session duration limit between 15 and 1440 minutes.</span>
                </div>
                <div className="flex items-center gap-2">
                  <Input
                    type="number"
                    aria-label="Session timeout in minutes"
                    min={15}
                    max={1440}
                    value={policy.sessionTimeoutMins}
                    disabled={loadingPolicy || savingPolicy}
                    onChange={(e) =>
                      setPolicy((prev) => ({
                        ...prev,
                        sessionTimeoutMins: Math.min(1440, Math.max(15, Number(e.target.value) || 480)),
                      }))
                    }
                    className="w-24 h-8 text-xs text-center"
                  />
                  <Button
                    variant="secondary"
                    className="h-8 text-xs"
                    disabled={loadingPolicy || savingPolicy}
                    onClick={() => void handleSaveSecurityPolicy(policy)}
                  >
                    Save
                  </Button>
                </div>
              </div>
            </div>
          </Card>

          <Card className="p-5 space-y-2">
            <h3 className="text-base font-bold text-gray-900">Group SLA Compliance &amp; Audit Ledger</h3>
            <p className="text-xs text-gray-500">
              SLA metrics appear here once applications and interviews are recorded in
              your workspace.
            </p>
          </Card>
        </div>
      )}

      {/* ADD BUSINESS UNIT MODAL */}
      {addBuOpen && (
        <Modal
          open={addBuOpen}
          onClose={() => {
            setAddBuOpen(false)
            setBuFormError("")
          }}
          title="Register New Subsidiary Business Unit"
          footer={
            <>
              <Button variant="secondary" onClick={() => setAddBuOpen(false)} disabled={creatingUnit}>
                Cancel
              </Button>
              <Button type="submit" form="add-bu-form" disabled={creatingUnit}>
                {creatingUnit ? "Registering..." : "Register Business Unit"}
              </Button>
            </>
          }
        >
          <form id="add-bu-form" onSubmit={(e) => void handleAddUnit(e)} className="space-y-3 text-xs text-gray-700">
            {buFormError && (
              <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-rose-700">
                {buFormError}
              </div>
            )}
            <label className="font-bold text-gray-800 block">
              Subsidiary / Legal Entity Name
              <Input
                value={newBuName}
                onChange={(e) => setNewBuName(e.target.value)}
                placeholder="e.g. Acme Manufacturing Pvt Ltd"
                className="mt-1"
                maxLength={120}
                required
              />
            </label>

            <label className="font-bold text-gray-800 block">
              Entity Code (optional)
              <Input
                value={newBuCode}
                onChange={(e) => setNewBuCode(e.target.value)}
                placeholder="e.g. ACME-BU"
                className="mt-1 font-mono"
                maxLength={32}
              />
            </label>

            <label className="font-bold text-gray-800 block">
              Unit Leadership (optional)
              <Input
                value={newBuHead}
                onChange={(e) => setNewBuHead(e.target.value)}
                placeholder="e.g. VP Engineering"
                className="mt-1"
                maxLength={120}
              />
            </label>

            <label className="font-bold text-gray-800 block">
              Description / Location (optional)
              <Input
                value={newBuDesc}
                onChange={(e) => setNewBuDesc(e.target.value)}
                placeholder="e.g. Bengaluru · Core Platform"
                className="mt-1"
                maxLength={500}
              />
            </label>
          </form>
        </Modal>
      )}

      {/* Global Toast */}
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
