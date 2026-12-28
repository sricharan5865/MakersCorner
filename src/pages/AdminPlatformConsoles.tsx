import { useEffect, useState } from "react"
import { useAuth } from "../context/AuthContext"
import { getToken } from "../lib/authToken"
import {
  Building2,
  CheckCircle2,
  Globe,
  Mail,
  Pencil,
  Plus,
  Search,
  Send,
  Settings,
  ShieldCheck,
  Trash2,
  WalletCards,
} from "lucide-react"
import {
  Badge,
  Button,
  Card,
  Input,
  Modal,
  Progress,
  Select,
} from "../components/ui"

interface TenantOrg {
  id: string
  name: string
  industry: string
  plan: "Enterprise" | "Scale" | "Growth"
  seatsUsed: number
  seatsTotal: number
  creditsUsed: number
  creditsCap: number
  jobsCount: number
  arr: string
  status: "Pending Approval" | "Active" | "Trial" | "Suspended"
  region: string
  createdAt?: string
  requesterName?: string
  requesterEmail?: string
  users: { id: string; fullName: string; email: string; role: string }[]
}

interface ApiOrganization {
  id: string
  name: string
  industry?: string | null
  plan?: string | null
  seatsUsed?: number | null
  seatsTotal?: number | null
  creditsUsed?: number | null
  creditsCap?: number | null
  status?: string | null
  region?: string | null
  createdAt?: string | null
  users?: { id: string; fullName: string; email: string; role: string }[]
  _count?: { users: number; jobs: number }
}

function mapOrgPlan(plan?: string | null): TenantOrg["plan"] {
  const p = (plan || "SCALE").toUpperCase()
  if (p === "ENTERPRISE") return "Enterprise"
  if (p === "GROWTH") return "Growth"
  return "Scale"
}

function mapOrgStatus(status?: string | null): TenantOrg["status"] {
  const s = (status || "ACTIVE").toUpperCase()
  if (s === "PENDING_APPROVAL") return "Pending Approval"
  if (s === "TRIAL") return "Trial"
  if (s === "SUSPENDED") return "Suspended"
  return "Active"
}

function mapOrgStatusToApi(status: TenantOrg["status"]): string {
  if (status === "Pending Approval") return "PENDING_APPROVAL"
  if (status === "Trial") return "TRIAL"
  if (status === "Suspended") return "SUSPENDED"
  return "ACTIVE"
}

function mapApiOrganization(org: ApiOrganization): TenantOrg {
  const plan = mapOrgPlan(org.plan)
  const firstUser = org.users?.[0]
  return {
    id: org.id,
    name: org.name,
    industry: org.industry || "Technology",
    plan,
    seatsUsed: org._count?.users ?? org.seatsUsed ?? 0,
    seatsTotal: org.seatsTotal ?? 50,
    creditsUsed: org.creditsUsed ?? 0,
    creditsCap: org.creditsCap ?? 10000,
    jobsCount: org._count?.jobs ?? 0,
    arr: "—",
    status: mapOrgStatus(org.status),
    region: org.region || "ap-south-1",
    createdAt: org.createdAt ?? undefined,
    requesterName: firstUser?.fullName,
    requesterEmail: firstUser?.email,
    users: org.users ?? [],
  }
}

const initialTenants: TenantOrg[] = []

export function AdminOrganizationsPage() {
  const { user, token } = useAuth()
  const [tenants, setTenants] = useState<TenantOrg[]>(initialTenants)
  const [search, setSearch] = useState("")
  const [provisionOpen, setProvisionOpen] = useState(false)
  const [newName, setNewName] = useState("")
  const [newIndustry, setNewIndustry] = useState("Technology")
  const [newPlan, setNewPlan] = useState<TenantOrg["plan"]>("Enterprise")
  const [newSeats, setNewSeats] = useState("50")
  const [newAdminName, setNewAdminName] = useState("")
  const [newAdminEmail, setNewAdminEmail] = useState("")
  const [newAdminPassword, setNewAdminPassword] = useState("")
  const [actionError, setActionError] = useState("")
  const [creatingTenant, setCreatingTenant] = useState(false)
  const [decidingOrgId, setDecidingOrgId] = useState<string | null>(null)

  useEffect(() => {
    if ((token && token.startsWith("demo-local-")) || user?.role !== "SUPER_ADMIN") return
    let active = true
    void (async () => {
      try {
        const res = await fetch("/api/admin/organizations", {
          credentials: "include",
          headers: token ? { Authorization: `Bearer ${token}` } : {},
          signal: AbortSignal.timeout(20000),
        })
        if (!res.ok) return
        const data = (await res.json()) as { organizations?: ApiOrganization[] }
        if (!active || !Array.isArray(data.organizations)) return
        setTenants(data.organizations.map(mapApiOrganization))
      } catch (err) {
        console.warn("Failed to load admin organizations:", err)
        if (active) setActionError("Unable to load organizations.")
      }
    })()
    return () => {
      active = false
    }
  }, [token, user?.role])

  const handleDecision = async (orgId: string, decision: "approve" | "reject") => {
    if (decidingOrgId) return
    setDecidingOrgId(orgId)
    setActionError("")
    try {
      const res = await fetch(`/api/admin/organizations/${encodeURIComponent(orgId)}/${decision}`, {
        method: "PATCH",
        credentials: "include",
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        signal: AbortSignal.timeout(20000),
      })
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string }
        setActionError(body.error || `Failed to ${decision} organization (HTTP ${res.status})`)
        return
      }
      setTenants((prev) =>
        prev.map((t) =>
          t.id === orgId
            ? { ...t, status: decision === "approve" ? "Active" : "Suspended" }
            : t,
        ),
      )
    } catch {
      setActionError(`Network error while attempting to ${decision} organization.`)
    } finally {
      setDecidingOrgId(null)
    }
  }

  const [deletingOrgId, setDeletingOrgId] = useState<string | null>(null)
  const [suspendTarget, setSuspendTarget] = useState<{ id: string; name: string } | null>(null)
  const [editingOrg, setEditingOrg] = useState<TenantOrg | null>(null)
  const [editName, setEditName] = useState("")
  const [editIndustry, setEditIndustry] = useState("")
  const [editPlan, setEditPlan] = useState<TenantOrg["plan"]>("Scale")
  const [editStatus, setEditStatus] = useState<TenantOrg["status"]>("Active")
  const [editRegion, setEditRegion] = useState("ap-south-1")
  const [editSeatsTotal, setEditSeatsTotal] = useState("50")
  const [editCreditsCap, setEditCreditsCap] = useState("10000")
  const [savingEdit, setSavingEdit] = useState(false)

  const openEditOrganization = (org: TenantOrg) => {
    setEditingOrg(org)
    setEditName(org.name)
    setEditIndustry(org.industry)
    setEditPlan(org.plan)
    setEditStatus(org.status)
    setEditRegion(org.region)
    setEditSeatsTotal(String(org.seatsTotal))
    setEditCreditsCap(String(org.creditsCap))
    setActionError("")
  }

  const handleSaveOrganization = async () => {
    if (!editingOrg || !editName.trim()) return
    setActionError("")
    setSavingEdit(true)
    try {
      const res = await fetch(`/api/admin/organizations/${encodeURIComponent(editingOrg.id)}`, {
        method: "PATCH",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        signal: AbortSignal.timeout(20000),
        body: JSON.stringify({
          name: editName.trim(),
          industry: editIndustry.trim() || "Technology",
          plan: editPlan.toUpperCase(),
          status: mapOrgStatusToApi(editStatus),
          region: editRegion.trim() || "ap-south-1",
          seatsTotal: Math.max(1, Number(editSeatsTotal) || 50),
          creditsCap: Math.max(0, Number(editCreditsCap) || 0),
        }),
      })
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string }
        setActionError(body.error || `Failed to update organization (HTTP ${res.status})`)
        return
      }
      const data = (await res.json()) as { organization?: ApiOrganization }
      if (data.organization) {
        const mapped = mapApiOrganization(data.organization)
        setTenants((prev) => prev.map((t) => (t.id === mapped.id ? mapped : t)))
      }
      setEditingOrg(null)
    } catch {
      setActionError("Network error while updating organization.")
    } finally {
      setSavingEdit(false)
    }
  }

  const handleDeleteOrganization = (orgId: string, orgName: string) => {
    setSuspendTarget({ id: orgId, name: orgName })
  }

  const confirmSuspendOrganization = async () => {
    if (!suspendTarget) return
    const { id: orgId } = suspendTarget
    setSuspendTarget(null)
    setActionError("")
    setDeletingOrgId(orgId)
    try {
      const res = await fetch(`/api/admin/organizations/${encodeURIComponent(orgId)}`, {
        method: "DELETE",
        credentials: "include",
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        signal: AbortSignal.timeout(20000),
      })
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string }
        setActionError(body.error || `Failed to suspend organization (HTTP ${res.status})`)
        return
      }
      setTenants((prev) =>
        prev.map((t) => (t.id === orgId ? { ...t, status: "Suspended" } : t)),
      )
    } catch {
      setActionError("Network error while attempting to suspend organization.")
    } finally {
      setDeletingOrgId(null)
    }
  }

  const enterpriseTenants = tenants.filter(
    (t) => t.name.trim().toUpperCase() !== "IST",
  )

  const pendingRequests = enterpriseTenants.filter((t) => t.status === "Pending Approval")

  const filtered = enterpriseTenants.filter((t) => {
    const qOk = t.name.toLowerCase().includes(search.toLowerCase()) || t.industry.toLowerCase().includes(search.toLowerCase())
    return qOk
  })

  return (
    <div className="space-y-6">
      <div className="page-header">
        <div>
          <span className="eyebrow">Platform Core · Multi-Tenant Directory</span>
          <h1>Organizations ({enterpriseTenants.length} {enterpriseTenants.length === 1 ? "Tenant" : "Tenants"})</h1>
          <p>Provision tenants, approve employer signup requests, and manage workspace status across all plans.</p>
        </div>
        <Button onClick={() => setProvisionOpen(true)}>
          <Plus size={16} /> Provision Organization
        </Button>
      </div>

      {actionError && (
        <div className="p-3 rounded-xl border border-rose-200 bg-rose-50 text-rose-800 text-xs flex items-center justify-between">
          <span>{actionError}</span>
          <button type="button" onClick={() => setActionError("")} className="font-bold">×</button>
        </div>
      )}

      {pendingRequests.length > 0 && (
        <Card className="p-4 border-l-4 border-l-amber-500 space-y-3">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-base font-bold">Pending Employer Approval Requests</h2>
              <p className="text-xs text-gray-500">
                Approve organizations below to grant them access to the Employer workspace.
              </p>
            </div>
            <Badge tone="amber">{pendingRequests.length} Pending</Badge>
          </div>
          <div className="space-y-2.5">
            {pendingRequests.map((reqOrg) => (
              <div
                key={reqOrg.id}
                className="p-3 rounded-xl border border-amber-200 bg-amber-50/40 flex flex-wrap items-center justify-between gap-3"
              >
                <div>
                  <strong className="block text-sm">{reqOrg.name}</strong>
                  <small className="text-xs text-gray-600">
                    Requested by {reqOrg.requesterName || "Employer Admin"}{" "}
                    {reqOrg.requesterEmail ? `(${reqOrg.requesterEmail})` : ""}
                  </small>
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    variant="secondary"
                    disabled={decidingOrgId === reqOrg.id}
                    onClick={() => void handleDecision(reqOrg.id, "reject")}
                  >
                    {decidingOrgId === reqOrg.id ? "Working…" : "Reject"}
                  </Button>
                  <Button
                    disabled={decidingOrgId === reqOrg.id}
                    onClick={() => void handleDecision(reqOrg.id, "approve")}
                  >
                    {decidingOrgId === reqOrg.id ? "Working…" : "Approve Employer"}
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </Card>
      )}

      <Card className="p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="w-72">
          <Input
            placeholder="Search organization or industry..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <div className="flex gap-2">
          <Badge tone="purple">All Plans</Badge>
        </div>
      </Card>

      <div className="grid gap-3">
        {filtered.map((org) => {
          const pct = org.seatsTotal > 0 ? Math.min(100, Math.round((org.seatsUsed / org.seatsTotal) * 100)) : 0
          return (
            <Card key={org.id} className="p-4 flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-center gap-3 min-w-[240px]">
                <span className="company-logo"><Building2 size={18} /></span>
                <div>
                  <strong className="block text-sm">{org.name}</strong>
                  <small className="text-xs text-gray-500">
                    {org.industry} · {org.region}
                  </small>
                  {org.requesterEmail && (
                    <small className="block text-xs text-gray-500">
                      Admin: {org.requesterName || "Owner"} ({org.requesterEmail})
                    </small>
                  )}
                </div>
              </div>
              <Badge tone={org.plan === "Enterprise" ? "purple" : org.plan === "Scale" ? "blue" : "neutral"}>
                {org.plan}
              </Badge>
              <div className="w-44">
                <div className="flex justify-between text-xs mb-1">
                  <span>Seats: {org.seatsUsed}/{org.seatsTotal}</span>
                  <strong>{pct}%</strong>
                </div>
                <Progress value={pct} tone={pct > 85 ? "purple" : "blue"} />
              </div>
              <div className="text-xs text-gray-600 min-w-[140px]">
                <div>Credits: <strong>{org.creditsUsed.toLocaleString()}</strong> / {org.creditsCap.toLocaleString()}</div>
                <div>Open Jobs: <strong>{org.jobsCount}</strong></div>
              </div>
              <div className="flex items-center gap-2">
                <div className="text-right mr-1">
                  <strong className="block text-sm">
                    {org.arr === "—" ? "ARR not recorded" : `${org.arr} ARR`}
                  </strong>
                  <Badge tone={org.status === "Active" ? "green" : "amber"}>{org.status}</Badge>
                </div>
                <Button
                  variant="secondary"
                  onClick={() => openEditOrganization(org)}
                >
                  <Pencil size={14} /> Edit
                </Button>
                <Button
                  variant="danger"
                  disabled={deletingOrgId === org.id}
                  onClick={() => handleDeleteOrganization(org.id, org.name)}
                >
                  <Trash2 size={14} /> {deletingOrgId === org.id ? "Suspending…" : "Suspend"}
                </Button>
              </div>
            </Card>
          )
        })}
      </div>

      <Modal
        open={provisionOpen}
        onClose={() => setProvisionOpen(false)}
        title="Provision New Tenant Organization"
        footer={
          <>
            <Button variant="secondary" onClick={() => setProvisionOpen(false)}>Cancel</Button>
            <Button
              disabled={creatingTenant || !newName.trim()}
              onClick={async () => {
                if (creatingTenant || !newName.trim()) return
                setCreatingTenant(true)
                setActionError("")
                try {
                  const res = await fetch("/api/admin/organizations", {
                    method: "POST",
                    credentials: "include",
                    headers: {
                      "Content-Type": "application/json",
                      ...(token ? { Authorization: `Bearer ${token}` } : {}),
                    },
                    signal: AbortSignal.timeout(20000),
                    body: JSON.stringify({
                      name: newName.trim(),
                      industry: newIndustry.trim() || "Technology",
                      plan: newPlan.toUpperCase(),
                      seatsTotal: Math.max(1, Number(newSeats) || 50),
                      ...(newAdminEmail.trim() && newAdminPassword
                        ? {
                            adminName: newAdminName.trim() || undefined,
                            adminEmail: newAdminEmail.trim(),
                            adminPassword: newAdminPassword,
                          }
                        : {}),
                    }),
                  })
                  if (!res.ok) {
                    const body = (await res.json().catch(() => ({}))) as { error?: string }
                    setActionError(body.error || "Failed to provision organization")
                    return
                  }
                  const data = (await res.json()) as { organization?: ApiOrganization }
                  const org = data.organization
                  if (org) {
                    setTenants((prev) => [mapApiOrganization(org), ...prev])
                  }
                  setNewName("")
                  setNewAdminName("")
                  setNewAdminEmail("")
                  setNewAdminPassword("")
                  setProvisionOpen(false)
                } catch {
                  setActionError("Network error while provisioning organization.")
                } finally {
                  setCreatingTenant(false)
                }
              }}
            >
              {creatingTenant ? "Creating…" : "Create Tenant"}
            </Button>
          </>
        }
      >
        <div className="form-grid">
          <label className="span-2">
            Organization Name
            <Input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="e.g. Horizon AI Systems" />
          </label>
          <label>
            Industry
            <Input value={newIndustry} onChange={(e) => setNewIndustry(e.target.value)} />
          </label>
          <label>
            Plan Tier
            <Select value={newPlan} onChange={(e) => setNewPlan(e.target.value as TenantOrg["plan"])}>
              <option value="Enterprise">Enterprise</option>
              <option value="Scale">Scale</option>
              <option value="Growth">Growth</option>
            </Select>
          </label>
          <label className="span-2">
            Allocated Seats
            <Input type="number" value={newSeats} onChange={(e) => setNewSeats(e.target.value)} />
          </label>
          <label>
            Enterprise Admin Name
            <Input value={newAdminName} onChange={(e) => setNewAdminName(e.target.value)} placeholder="e.g. Rajeswari" />
          </label>
          <label>
            Enterprise Admin Email
            <Input type="email" value={newAdminEmail} onChange={(e) => setNewAdminEmail(e.target.value)} placeholder="admin@company.com" />
          </label>
          <label className="span-2">
            Enterprise Admin Password
            <Input type="password" value={newAdminPassword} onChange={(e) => setNewAdminPassword(e.target.value)} placeholder="Minimum 8 characters" />
          </label>
        </div>
      </Modal>

      <Modal
        open={Boolean(editingOrg)}
        onClose={() => setEditingOrg(null)}
        title={editingOrg ? `Edit Organization · ${editingOrg.name}` : "Edit Organization"}
        footer={
          <>
            <Button variant="secondary" onClick={() => setEditingOrg(null)}>Cancel</Button>
            <Button disabled={savingEdit || !editName.trim()} onClick={handleSaveOrganization}>
              {savingEdit ? "Saving…" : "Save Changes"}
            </Button>
          </>
        }
      >
        {editingOrg && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3 rounded-lg bg-gray-50 p-3 text-xs text-gray-600">
              <div><span className="block text-gray-400">Tenant ID</span><strong className="font-mono text-gray-800">{editingOrg.id}</strong></div>
              <div><span className="block text-gray-400">Created</span><strong className="text-gray-800">{editingOrg.createdAt ? new Date(editingOrg.createdAt).toLocaleDateString() : "—"}</strong></div>
              <div><span className="block text-gray-400">Seats Used / Jobs</span><strong className="text-gray-800">{editingOrg.seatsUsed} users · {editingOrg.jobsCount} jobs</strong></div>
              <div><span className="block text-gray-400">AI Credits Used</span><strong className="text-gray-800">{editingOrg.creditsUsed.toLocaleString()} / {editingOrg.creditsCap.toLocaleString()}</strong></div>
            </div>

            {editingOrg.users.length > 0 && (
              <div className="rounded-lg border border-gray-200 p-3">
                <div className="text-xs font-semibold text-gray-700 mb-2">Organization Members ({editingOrg.users.length})</div>
                <div className="space-y-1 max-h-28 overflow-y-auto text-xs">
                  {editingOrg.users.map((member) => (
                    <div key={member.id} className="flex items-center justify-between text-gray-600">
                      <span>{member.fullName} ({member.email})</span>
                      <Badge tone="neutral">{member.role}</Badge>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="form-grid">
              <label className="span-2">
                Organization Name
                <Input value={editName} onChange={(e) => setEditName(e.target.value)} />
              </label>
              <label>
                Industry
                <Input value={editIndustry} onChange={(e) => setEditIndustry(e.target.value)} />
              </label>
              <label>
                Region
                <Input value={editRegion} onChange={(e) => setEditRegion(e.target.value)} placeholder="ap-south-1" />
              </label>
              <label>
                Plan Tier
                <Select value={editPlan} onChange={(e) => setEditPlan(e.target.value as TenantOrg["plan"])}>
                  <option value="Enterprise">Enterprise</option>
                  <option value="Scale">Scale</option>
                  <option value="Growth">Growth</option>
                </Select>
              </label>
              <label>
                Status
                <Select value={editStatus} onChange={(e) => setEditStatus(e.target.value as TenantOrg["status"])}>
                  <option value="Active">Active</option>
                  <option value="Trial">Trial</option>
                  <option value="Suspended">Suspended</option>
                  <option value="Pending Approval">Pending Approval</option>
                </Select>
              </label>
              <label>
                Allocated Seats
                <Input type="number" min={1} value={editSeatsTotal} onChange={(e) => setEditSeatsTotal(e.target.value)} />
              </label>
              <label>
                AI Credits Cap
                <Input type="number" min={0} value={editCreditsCap} onChange={(e) => setEditCreditsCap(e.target.value)} />
              </label>
            </div>
          </div>
        )}
      </Modal>

      <Modal
        open={Boolean(suspendTarget)}
        onClose={() => setSuspendTarget(null)}
        title="Suspend Organization"
        footer={
          <>
            <Button variant="secondary" onClick={() => setSuspendTarget(null)}>Cancel</Button>
            <Button variant="danger" onClick={() => void confirmSuspendOrganization()}>
              Suspend Organization
            </Button>
          </>
        }
      >
        <p className="text-sm text-gray-700">
          Suspend organization <strong>{suspendTarget?.name}</strong>? This deactivates tenant access and pauses its active jobs while preserving hiring history.
        </p>
      </Modal>
    </div>
  )
}

interface TenantQuotaItem {
  id: string
  org: string
  plan: string
  arr: string
  creditsUsed: number
  creditsCap: number
  renewal: string
  status: string
}

export function AdminSubscriptionsPage() {
  const { user, token } = useAuth()
  const [quotas, setQuotas] = useState<TenantQuotaItem[]>([])
  const [boostId, setBoostId] = useState<string | null>(null)
  const [boostingOrgId, setBoostingOrgId] = useState<string | null>(null)
  const [quotaError, setQuotaError] = useState("")
  const [activeOrgCount, setActiveOrgCount] = useState(0)

  useEffect(() => {
    if ((token && token.startsWith("demo-local-")) || user?.role !== "SUPER_ADMIN") return
    let active = true
    void (async () => {
      try {
        const res = await fetch("/api/admin/organizations", {
          credentials: "include",
          headers: token ? { Authorization: `Bearer ${token}` } : {},
          signal: AbortSignal.timeout(20000),
        })
        if (!res.ok) {
          if (active) setQuotaError(`Unable to load tenant quotas (HTTP ${res.status}).`)
          return
        }
        const data = (await res.json()) as { organizations?: ApiOrganization[] }
        if (!active || !Array.isArray(data.organizations)) return
        setActiveOrgCount(
          data.organizations.filter((o) => ["ACTIVE", "TRIAL"].includes((o.status || "").toUpperCase())).length,
        )
        setQuotas(
          data.organizations.map((org) => {
            const plan = mapOrgPlan(org.plan)
            const creditsUsed = org.creditsUsed ?? 0
            const creditsCap = org.creditsCap ?? 10000
            const pct = creditsCap > 0 ? creditsUsed / creditsCap : 0
            const statusText = mapOrgStatus(org.status)
            return {
              id: org.id,
              org: org.name,
              plan,
              arr: statusText,
              creditsUsed,
              creditsCap,
              renewal: "Active Cycle",
              status: statusText === "Active" || statusText === "Trial"
                ? (pct >= 0.85 ? "Near Cap" : "Healthy")
                : statusText,
            }
          }),
        )
      } catch {
        if (active) setQuotaError("Network error while loading tenant quotas.")
      }
    })()
    return () => {
      active = false
    }
  }, [token, user?.role])

  const totalCreditsUsed = quotas.reduce((sum, q) => sum + q.creditsUsed, 0)
  const totalCreditsCap = quotas.reduce((sum, q) => sum + q.creditsCap, 0)
  const nearCapCount = quotas.filter((q) => q.status === "Near Cap").length

  return (
    <div className="space-y-6">
      <div className="page-header">
        <div>
          <span className="eyebrow">Platform Plans &amp; Quotas</span>
          <h1>Subscriptions &amp; AI Credit Quotas</h1>
          <p>Monitor live tenant status, seat allocations, and AI credit consumption across all organizations.</p>
        </div>
        <Badge tone="blue"><WalletCards size={14} /> Billing gateway not connected</Badge>
      </div>

      {quotaError && (
        <div className="p-3 rounded-xl border border-rose-200 bg-rose-50 text-rose-800 text-xs">{quotaError}</div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <Card className="p-4">
          <small className="text-xs text-gray-500">Total AI Credits Consumed</small>
          <strong className="block text-2xl font-bold mt-1">{totalCreditsUsed.toLocaleString()}</strong>
          <Badge tone="blue">of {totalCreditsCap.toLocaleString()} allocated</Badge>
        </Card>
        <Card className="p-4">
          <small className="text-xs text-gray-500">Active / Trial Tenants</small>
          <strong className="block text-2xl font-bold mt-1">{activeOrgCount}</strong>
          <Badge tone="green">{quotas.length} total organizations</Badge>
        </Card>
        <Card className="p-4">
          <small className="text-xs text-gray-500">Tenants Near Credit Cap</small>
          <strong className="block text-2xl font-bold mt-1">{nearCapCount} Orgs</strong>
          <Badge tone={nearCapCount > 0 ? "amber" : "green"}>{nearCapCount > 0 ? "Action Needed" : "Healthy"}</Badge>
        </Card>
      </div>

      <Card className="p-4 space-y-3">
        <h2 className="text-base font-bold">Tenant Credit Quotas &amp; Renewals</h2>
        {quotas.map((q) => {
          const pct = q.creditsCap > 0 ? Math.min(100, Math.round((q.creditsUsed / q.creditsCap) * 100)) : 0
          return (
            <div key={q.id} className="p-3 rounded-xl border border-gray-200 flex flex-wrap items-center justify-between gap-4">
              <div className="min-w-[180px]">
                <strong className="block text-sm">{q.org}</strong>
                <small className="text-xs text-gray-500">{q.plan} · {q.arr} · {q.renewal}</small>
              </div>
              <div className="w-56">
                <div className="flex justify-between text-xs mb-1">
                  <span>AI Credits: {q.creditsUsed.toLocaleString()} / {q.creditsCap.toLocaleString()}</span>
                  <strong>{pct}%</strong>
                </div>
                <Progress value={pct} tone={pct > 90 ? "purple" : "green"} />
              </div>
              <div className="flex items-center gap-2">
                <Badge tone={q.status === "Near Cap" ? "amber" : q.status === "Healthy" ? "green" : "neutral"}>{q.status}</Badge>
                <Button
                  variant="secondary"
                  disabled={boostingOrgId === q.id}
                  onClick={async () => {
                    if (boostingOrgId) return
                    setQuotaError("")
                    setBoostingOrgId(q.id)
                    try {
                      const res = await fetch(`/api/admin/organizations/${encodeURIComponent(q.id)}/credits`, {
                        method: "POST",
                        credentials: "include",
                        headers: {
                          "Content-Type": "application/json",
                          ...(token ? { Authorization: `Bearer ${token}` } : {}),
                        },
                        body: JSON.stringify({ addCredits: 5000 }),
                        signal: AbortSignal.timeout(20000),
                      })
                      const data = (await res.json().catch(() => ({}))) as { organization?: { creditsCap?: number }; error?: string }
                      if (!res.ok) {
                        setQuotaError(data.error || `Failed to grant credits (HTTP ${res.status}).`)
                        return
                      }
                      const nextCap = data.organization?.creditsCap ?? q.creditsCap + 5000
                      setQuotas((prev) =>
                        prev.map((item) =>
                          item.id === q.id
                            ? {
                                ...item,
                                creditsCap: nextCap,
                                status: nextCap > 0 && item.creditsUsed / nextCap >= 0.85 ? "Near Cap" : "Healthy",
                              }
                            : item,
                        ),
                      )
                      setBoostId(q.org)
                    } catch {
                      setQuotaError("Network error while adding AI credits.")
                    } finally {
                      setBoostingOrgId(null)
                    }
                  }}
                >
                  {boostingOrgId === q.id ? "Adding…" : "+5k Credits"}
                </Button>
              </div>
            </div>
          )
        })}
        {boostId && (
          <p className="text-xs text-emerald-700 font-semibold">
            Granted +5,000 bonus AI credits to {boostId}.
          </p>
        )}
      </Card>
    </div>
  )
}

export function AdminGlobalSettingsPage() {
  const POLICY_KEY = "tn-admin-global-policy"
  const [flags, setFlags] = useState(() => {
    try {
      const raw = localStorage.getItem(POLICY_KEY)
      const parsed = raw ? (JSON.parse(raw) as { flags?: Record<string, boolean> }) : null
      if (parsed?.flags) {
        return {
          autonomousMatching: Boolean(parsed.flags.autonomousMatching),
          whatsappOutreach: Boolean(parsed.flags.whatsappOutreach),
          enforceSsoEnterprise: Boolean(parsed.flags.enforceSsoEnterprise),
          aiBiasGuardrails: Boolean(parsed.flags.aiBiasGuardrails),
        }
      }
    } catch { /* ignore */ }
    return {
      autonomousMatching: true,
      whatsappOutreach: true,
      enforceSsoEnterprise: true,
      aiBiasGuardrails: true,
    }
  })
  const [retentionDays, setRetentionDays] = useState(() => {
    try {
      const raw = localStorage.getItem(POLICY_KEY)
      const parsed = raw ? (JSON.parse(raw) as { retentionDays?: string }) : null
      return parsed?.retentionDays || "365"
    } catch {
      return "365"
    }
  })
  const [defaultRegion, setDefaultRegion] = useState(() => {
    try {
      const raw = localStorage.getItem(POLICY_KEY)
      const parsed = raw ? (JSON.parse(raw) as { defaultRegion?: string }) : null
      return parsed?.defaultRegion || "ap-south-1 (Mumbai)"
    } catch {
      return "ap-south-1 (Mumbai)"
    }
  })
  const [saved, setSaved] = useState(false)

  // Global Platform Mail (Google / Outlook SMTP)
  const [mailProvider, setMailProvider] = useState<"google" | "outlook" | "custom">("google")
  const [smtpHost, setSmtpHost] = useState("smtp.gmail.com")
  const [smtpPort, setSmtpPort] = useState("587")
  const [smtpSecure, setSmtpSecure] = useState(false)
  const [smtpUser, setSmtpUser] = useState("")
  const [smtpPass, setSmtpPass] = useState("")
  const [smtpFrom, setSmtpFrom] = useState("")
  const [hasSmtpPass, setHasSmtpPass] = useState(false)
  const [smtpConnected, setSmtpConnected] = useState(false)
  const [mailSaving, setMailSaving] = useState(false)
  const [mailTesting, setMailTesting] = useState(false)
  const [testRecipient, setTestRecipient] = useState("")
  const [mailStatus, setMailStatus] = useState<{ ok: boolean; msg: string } | null>(null)

  useEffect(() => {
    const token = getToken()
    fetch("/api/settings/ai", {
      credentials: "include",
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      signal: AbortSignal.timeout(20000),
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        const s = data?.settings
        if (!s) return
        const host = String(s.smtpHost || "")
        if (host.includes("gmail")) setMailProvider("google")
        else if (host.includes("office365") || host.includes("outlook")) setMailProvider("outlook")
        else if (host) setMailProvider("custom")
        if (host) setSmtpHost(host)
        if (s.smtpPort) setSmtpPort(String(s.smtpPort))
        setSmtpSecure(Boolean(s.smtpSecure))
        if (s.smtpUser) setSmtpUser(String(s.smtpUser))
        if (s.smtpFrom) setSmtpFrom(String(s.smtpFrom))
        setHasSmtpPass(Boolean(s.hasSmtpPass))
        setSmtpConnected(Boolean(s.smtpConnected))
      })
      .catch((err) => {
        console.warn("[AdminPlatformConsoles] load SMTP settings failed", err)
      })
  }, [])

  const applyMailPreset = (preset: "google" | "outlook") => {
    setMailProvider(preset)
    if (preset === "google") {
      setSmtpHost("smtp.gmail.com")
      setSmtpPort("587")
      setSmtpSecure(false)
    } else {
      setSmtpHost("smtp.office365.com")
      setSmtpPort("587")
      setSmtpSecure(false)
    }
    setMailStatus(null)
  }

  const handleSaveMail = async () => {
    if (mailSaving) return
    setMailSaving(true)
    setMailStatus(null)
    try {
      const token = getToken()
      const res = await fetch("/api/settings/ai", {
        method: "PUT",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        signal: AbortSignal.timeout(20000),
        body: JSON.stringify({
          smtpHost: smtpHost.trim(),
          smtpPort: Number(smtpPort) || 587,
          smtpSecure,
          smtpUser: smtpUser.trim(),
          ...(smtpPass.trim() ? { smtpPass: smtpPass.trim() } : {}),
          smtpFrom: smtpFrom.trim() || smtpUser.trim(),
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        setMailStatus({ ok: false, msg: data.error || "Unable to save mail settings." })
        return
      }
      setSmtpPass("")
      setHasSmtpPass(Boolean(data.settings?.hasSmtpPass))
      setSmtpConnected(Boolean(data.settings?.smtpConnected))
      setMailStatus({ ok: true, msg: "Mail settings saved securely (encrypted at rest)." })
    } catch {
      setMailStatus({ ok: false, msg: "Network error while saving mail settings." })
    } finally {
      setMailSaving(false)
    }
  }

  const handleTestMail = async () => {
    if (mailTesting) return
    setMailTesting(true)
    setMailStatus(null)
    try {
      const token = getToken()
      const res = await fetch("/api/settings/smtp/test", {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        signal: AbortSignal.timeout(20000),
        body: JSON.stringify({
          ...(testRecipient.trim() ? { toEmail: testRecipient.trim() } : {}),
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        setMailStatus({ ok: false, msg: data.error || "SMTP test failed." })
        return
      }
      setMailStatus({
        ok: true,
        msg: data.message || `Test email sent${testRecipient.trim() ? ` to ${testRecipient.trim()}` : ""}.`,
      })
    } catch {
      setMailStatus({ ok: false, msg: "Network error while testing SMTP." })
    } finally {
      setMailTesting(false)
    }
  }

  const [policySaving, setPolicySaving] = useState(false)
  const [policyError, setPolicyError] = useState("")
  const [policyLoadError, setPolicyLoadError] = useState("")
  const [policyStale, setPolicyStale] = useState(false)

  useEffect(() => {
    const token = getToken()
    fetch("/api/admin/policy", {
      credentials: "include",
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      signal: AbortSignal.timeout(20000),
    })
      .then(async (res) => {
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`)
        }
        return res.json()
      })
      .then((data) => {
        const p = data?.policy
        if (!p) {
          throw new Error("Missing policy payload")
        }
        if (p.flags) {
          setFlags({
            autonomousMatching: Boolean(p.flags.autonomousMatching),
            whatsappOutreach: Boolean(p.flags.whatsappOutreach),
            enforceSsoEnterprise: Boolean(p.flags.enforceSsoEnterprise),
            aiBiasGuardrails: Boolean(p.flags.aiBiasGuardrails),
          })
        }
        if (p.retentionDays) setRetentionDays(String(p.retentionDays))
        if (p.defaultRegion) setDefaultRegion(String(p.defaultRegion))
        setPolicyStale(false)
        setPolicyLoadError("")
      })
      .catch((err) => {
        console.warn("[AdminPlatformConsoles] load platform policy failed", err)
        setPolicyStale(true)
        setPolicyLoadError(
          "Unable to load live policy from the server. Cached policy values shown below may be stale.",
        )
      })
  }, [])

  const handleSavePolicy = async () => {
    if (policySaving) return
    setPolicySaving(true)
    setPolicyError("")
    try {
      const token = getToken()
      const res = await fetch("/api/admin/policy", {
        method: "PUT",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        signal: AbortSignal.timeout(20000),
        body: JSON.stringify({ flags, retentionDays, defaultRegion }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        setPolicyError(data.error || `Failed to save policy (HTTP ${res.status}).`)
        return
      }
      try {
        localStorage.setItem(POLICY_KEY, JSON.stringify({ flags, retentionDays, defaultRegion }))
      } catch { /* ignore storage errors */ }
      setPolicyStale(false)
      setPolicyLoadError("")
      setSaved(true)
    } catch {
      setPolicyError("Network error while saving platform policy.")
    } finally {
      setPolicySaving(false)
    }
  }

  return (
    <div className="space-y-6">
      <div className="page-header">
        <div>
          <span className="eyebrow">Governance &amp; Trust</span>
          <h1>Global Platform Settings</h1>
          <p>Configure platform-wide feature flags, data retention policies, and regional defaults (persisted to PostgreSQL).</p>
        </div>
        <Button disabled={policySaving} onClick={() => void handleSavePolicy()}>
          {policySaving ? "Saving…" : "Save Global Policy"}
        </Button>
      </div>
      {policyStale && policyLoadError && (
        <div
          role="alert"
          className="p-3 rounded-xl border border-amber-300 bg-amber-50 text-amber-900 text-xs font-medium"
        >
          {policyLoadError}
        </div>
      )}
      {policyError && (
        <div className="p-3 rounded-xl border border-rose-200 bg-rose-50 text-rose-800 text-xs">{policyError}</div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card className="p-5 space-y-4">
          <div className="flex items-center gap-2">
            <Settings size={18} />
            <h2 className="text-base font-bold">Global Feature Flags</h2>
          </div>
          {[
            { key: "autonomousMatching", label: "Autonomous AI Match & Ranking Engine", desc: "Enable explainable matching across all tenants." },
            { key: "whatsappOutreach", label: "WhatsApp Business API Outreach", desc: "Allow consented candidate messaging via NVite." },
            { key: "enforceSsoEnterprise", label: "Enforce SAML 2.0 SSO for Enterprise", desc: "Require IdP authentication for Enterprise tier." },
            { key: "aiBiasGuardrails", label: "Strict Responsible AI Guardrails", desc: "Redact protected demographic attributes during scoring." },
          ].map((item) => {
            const k = item.key as keyof typeof flags
            return (
              <div key={item.key} className="flex items-center justify-between gap-3 p-3 rounded-xl border border-gray-200">
                <div>
                  <strong className="block text-sm">{item.label}</strong>
                  <small className="text-xs text-gray-500">{item.desc}</small>
                </div>
                <Button
                  variant={flags[k] ? "primary" : "secondary"}
                  onClick={() => setFlags({ ...flags, [k]: !flags[k] })}
                >
                  {flags[k] ? "Enabled" : "Disabled"}
                </Button>
              </div>
            )
          })}
        </Card>

        <Card className="p-5 space-y-4">
          <div className="flex items-center gap-2">
            <Globe size={18} />
            <h2 className="text-base font-bold">Data Retention &amp; Residency</h2>
          </div>
          <label className="block text-xs font-semibold">
            Candidate PII &amp; Audit Log Retention
            <Select value={retentionDays} onChange={(e) => setRetentionDays(e.target.value)} className="mt-1">
              <option value="180">180 Days</option>
              <option value="365">365 Days (DPDP Standard)</option>
              <option value="730">730 Days (Enterprise Archive)</option>
            </Select>
          </label>
          <label className="block text-xs font-semibold">
            Default Data Residency Region
            <Select value={defaultRegion} onChange={(e) => setDefaultRegion(e.target.value)} className="mt-1">
              <option>ap-south-1 (Mumbai)</option>
              <option>ap-southeast-1 (Singapore)</option>
              <option>eu-central-1 (Frankfurt)</option>
            </Select>
          </label>
          <div className="p-3 rounded-xl bg-gray-50 border border-gray-200 flex items-center gap-2 text-xs">
            <ShieldCheck size={16} />
            <span>SOC 2 Type II &amp; India DPDP Act compliance mode active.</span>
          </div>
        </Card>
      </div>

      {/* Platform Mail Delivery: Google & Outlook */}
      <Card className="p-6 space-y-5">
        <div className="flex items-start justify-between gap-4 flex-wrap">
          <div className="flex items-center gap-2">
            <Mail size={18} />
            <div>
              <h2 className="text-base font-bold">Platform Mail Delivery (Google &amp; Outlook)</h2>
              <p className="text-xs text-gray-500">
                Used for candidate registration welcome emails, 6-digit login OTPs, and platform notifications.
              </p>
            </div>
          </div>
          <Badge tone={smtpConnected ? "green" : "amber"}>
            {smtpConnected ? "Connected" : "Not configured"}
          </Badge>
        </div>

        {/* Side-by-side Google & Outlook Presets */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
          <button
            type="button"
            onClick={() => applyMailPreset("google")}
            className={`p-4 rounded-xl border text-left transition cursor-pointer ${
              mailProvider === "google"
                ? "border-[var(--primary)] bg-[var(--primary-soft)]"
                : "border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--surface-2)]"
            }`}
          >
            <div className="flex items-center justify-between">
              <strong className="text-sm text-[var(--ink)]">Google (Gmail / Workspace)</strong>
              {mailProvider === "google" && <Badge tone="blue">Selected</Badge>}
            </div>
            <p className="text-[var(--muted)] mt-1">
              Host: <code>smtp.gmail.com</code> · Port <code>587</code> (STARTTLS). Use a 16-char Google App Password with 2-Step Verification.
            </p>
          </button>

          <button
            type="button"
            onClick={() => applyMailPreset("outlook")}
            className={`p-4 rounded-xl border text-left transition cursor-pointer ${
              mailProvider === "outlook"
                ? "border-[var(--primary)] bg-[var(--primary-soft)]"
                : "border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--surface-2)]"
            }`}
          >
            <div className="flex items-center justify-between">
              <strong className="text-sm text-[var(--ink)]">Microsoft Outlook / 365</strong>
              {mailProvider === "outlook" && <Badge tone="blue">Selected</Badge>}
            </div>
            <p className="text-[var(--muted)] mt-1">
              Host: <code>smtp.office365.com</code> · Port <code>587</code> (STARTTLS). Supports Outlook.com and Microsoft 365 SMTP AUTH.
            </p>
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
          <label className="block font-semibold">
            {mailProvider === "google" ? "Gmail / Workspace Email" : mailProvider === "outlook" ? "Outlook / Microsoft 365 Email" : "SMTP Username"}
            <Input
              type="email"
              value={smtpUser}
              onChange={(e) => setSmtpUser(e.target.value)}
              placeholder={mailProvider === "outlook" ? "you@outlook.com" : "you@gmail.com"}
              className="mt-1"
            />
          </label>
          <label className="block font-semibold">
            {mailProvider === "google" ? "Google App Password" : "SMTP / App Password"}
            <Input
              type="password"
              value={smtpPass}
              onChange={(e) => setSmtpPass(e.target.value)}
              placeholder={hasSmtpPass ? "•••••••••••• (saved — leave blank to keep)" : "Enter app password"}
              className="mt-1"
            />
          </label>
          <label className="block font-semibold">
            Display From Address
            <Input
              value={smtpFrom}
              onChange={(e) => setSmtpFrom(e.target.value)}
              placeholder="MakersCorner <you@gmail.com>"
              className="mt-1"
            />
          </label>
          <label className="block font-semibold">
            SMTP Host
            <Input value={smtpHost} onChange={(e) => setSmtpHost(e.target.value)} className="mt-1" />
          </label>
          <label className="block font-semibold">
            Port
            <Input value={smtpPort} onChange={(e) => setSmtpPort(e.target.value)} className="mt-1" />
          </label>
          <label className="flex items-center gap-2 font-semibold pt-5 cursor-pointer">
            <input
              type="checkbox"
              checked={smtpSecure}
              onChange={(e) => setSmtpSecure(e.target.checked)}
            />
            Use implicit TLS/SSL (port 465)
          </label>
          <label className="block font-semibold">
            Test Recipient Email
            <Input
              type="email"
              value={testRecipient}
              onChange={(e) => setTestRecipient(e.target.value)}
              placeholder="recipient@example.com"
              className="mt-1"
            />
          </label>
        </div>

        {mailStatus && (
          <div
            className={`p-3 rounded-lg border text-xs font-medium ${
              mailStatus.ok
                ? "bg-emerald-50 border-emerald-200 text-emerald-800"
                : "bg-rose-50 border-rose-200 text-rose-700"
            }`}
          >
            {mailStatus.msg}
          </div>
        )}

        <div className="flex items-center gap-2 flex-wrap">
          <Button disabled={mailSaving} onClick={() => void handleSaveMail()}>
            {mailSaving ? "Saving…" : "Save Mail Settings"}
          </Button>
          <Button variant="secondary" disabled={mailTesting} onClick={() => void handleTestMail()}>
            <Send size={14} /> {mailTesting ? "Sending Test…" : "Send Test Email"}
          </Button>
        </div>
      </Card>

      <Modal open={saved} onClose={() => setSaved(false)} title="Global Policy Updated">
        <div className="flex items-center gap-2 text-sm">
          <CheckCircle2 size={18} />
          <span>Platform feature flags and {retentionDays}-day retention policy saved.</span>
        </div>
      </Modal>
    </div>
  )
}
