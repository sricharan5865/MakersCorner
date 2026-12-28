import { useCallback, useEffect, useState, type FormEvent } from "react"
import { EcosystemExtensionsPanel } from "../components/EcosystemExtensionsPanel"
import {
  CheckCircle2,
  Copy,
  CreditCard,
  DollarSign,
  Handshake,
  HelpCircle,
  Link2,
  Megaphone,
  Plus,
  RefreshCw,
  Users,
} from "lucide-react"
import { Badge, Button, Card, Input, Modal, Select } from "../components/ui"
import { apiClient } from "../lib/apiClient"
import { useAuth } from "../context/AuthContext"

type PartnerTab =
  | "overview"
  | "links"
  | "referrals"
  | "commissions"
  | "payout"
  | "support"
  | "marketing"

interface PartnerProfile {
  id: string
  organizationName: string
  partnerType?: string
  contactName?: string
  contactEmail?: string
  contactPhone?: string
  website?: string
  referralCode: string
  termsAccepted?: boolean
  termsVersion?: string
  termsAcceptedAt?: string
  payoutMethod?: string
  payoutAccountHolder?: string
  payoutReference?: string
  payoutTaxId?: string
}

interface PartnerLead {
  id: string
  leadType: "EMPLOYER" | "CANDIDATE"
  name: string
  email: string
  phone?: string
  companyOrRole?: string
  notes?: string
  referralCode: string
  status: string
  estimatedCommission?: number
  createdAt?: string
}

interface PartnerDispute {
  id: string
  leadId?: string
  subject: string
  reason: string
  amountClaimed?: number
  status: string
  createdAt?: string
}

interface PartnerSupportCase {
  id: string
  subject: string
  category: string
  priority: string
  message: string
  status: string
  createdAt?: string
}

interface PartnerOverviewResponse {
  profile: PartnerProfile | null
  referralCode: string
  leads: PartnerLead[]
  disputes: PartnerDispute[]
  supportCases: PartnerSupportCase[]
  commissionRules: Array<{
    id: string
    tier: string
    rewardInr: number
    trigger: string
    payoutCycle: string
  }>
  commissionStatement: {
    totalLeads: number
    employerLeads: number
    candidateLeads: number
    qualifiedLeads: number
    convertedLeads: number
    pendingCommissionInr: number
    earnedCommissionInr: number
    paidCommissionInr: number
    outstandingCommissionInr: number
  }
  marketingKit: Array<{
    id: string
    title: string
    channel: string
    copy: string
  }>
}

const TABS: Array<{ id: PartnerTab; label: string; icon: typeof Handshake }> = [
  { id: "overview", label: "Registration & Terms", icon: Handshake },
  { id: "links", label: "Referral Link & Leads", icon: Link2 },
  { id: "referrals", label: "Employer & Candidate Referrals", icon: Users },
  { id: "commissions", label: "Commission Rules & Earnings", icon: DollarSign },
  { id: "payout", label: "Payout Details", icon: CreditCard },
  { id: "support", label: "Disputes & Support", icon: HelpCircle },
  { id: "marketing", label: "Marketing Kit", icon: Megaphone },
]

export function PartnerPortalPage() {
  const { user } = useAuth()
  const [tab, setTab] = useState<PartnerTab>("overview")
  const [data, setData] = useState<PartnerOverviewResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  // Profile form
  const [orgName, setOrgName] = useState(user?.organizationName || "")
  const [partnerType, setPartnerType] = useState("AFFILIATE")
  const [contactName, setContactName] = useState(user?.fullName || "")
  const [contactEmail, setContactEmail] = useState(user?.email || "")
  const [contactPhone, setContactPhone] = useState("")
  const [website, setWebsite] = useState("")

  // Payout form
  const [payoutMethod, setPayoutMethod] = useState("UPI")
  const [accountHolder, setAccountHolder] = useState("")
  const [payoutRef, setPayoutRef] = useState("")
  const [taxId, setTaxId] = useState("")

  // Lead modal
  const [leadModalOpen, setLeadModalOpen] = useState(false)
  const [leadType, setLeadType] = useState<"EMPLOYER" | "CANDIDATE">("EMPLOYER")
  const [leadName, setLeadName] = useState("")
  const [leadEmail, setLeadEmail] = useState("")
  const [leadPhone, setLeadPhone] = useState("")
  const [leadCompanyOrRole, setLeadCompanyOrRole] = useState("")
  const [leadNotes, setLeadNotes] = useState("")

  // Dispute & support forms
  const [disputeLeadId, setDisputeLeadId] = useState("")
  const [disputeSubject, setDisputeSubject] = useState("")
  const [disputeReason, setDisputeReason] = useState("")
  const [disputeAmount, setDisputeAmount] = useState("")
  const [supSubject, setSupSubject] = useState("")
  const [supCategory, setSupCategory] = useState("COMMISSION")
  const [supPriority, setSupPriority] = useState("MEDIUM")
  const [supMessage, setSupMessage] = useState("")

  const loadOverview = useCallback(async () => {
    setLoading(true)
    setError(null)
    const res = await apiClient<PartnerOverviewResponse>("/api/ecosystem/partner/overview")
    if (res.ok && res.data) {
      setData(res.data)
      if (res.data.profile) {
        const p = res.data.profile
        setOrgName(p.organizationName || "")
        setPartnerType(p.partnerType || "AFFILIATE")
        setContactName(p.contactName || user?.fullName || "")
        setContactEmail(p.contactEmail || user?.email || "")
        setContactPhone(p.contactPhone || "")
        setWebsite(p.website || "")
        if (p.payoutMethod) setPayoutMethod(p.payoutMethod)
        if (p.payoutAccountHolder) setAccountHolder(p.payoutAccountHolder)
        if (p.payoutReference) setPayoutRef(p.payoutReference)
        if (p.payoutTaxId) setTaxId(p.payoutTaxId)
      }
    } else {
      setError(res.error || "Unable to load partner portal")
    }
    setLoading(false)
  }, [user?.email, user?.fullName])

  useEffect(() => {
    void loadOverview()
  }, [loadOverview])

  const flash = (msg: string) => {
    setNotice(msg)
    window.setTimeout(() => setNotice(null), 4000)
  }

  const copyText = (text: string, label: string) => {
    void navigator.clipboard.writeText(text).then(
      () => flash(`${label} copied to clipboard.`),
      () => flash("Select text to copy manually."),
    )
  }

  const saveProfile = async (e: FormEvent) => {
    e.preventDefault()
    setSaving(true)
    setError(null)
    const res = await apiClient("/api/ecosystem/partner/register", {
      method: "POST",
      body: {
        organizationName: orgName.trim(),
        partnerType,
        contactName: contactName.trim(),
        contactEmail: contactEmail.trim(),
        contactPhone: contactPhone.trim(),
        website: website.trim(),
      },
    })
    setSaving(false)
    if (res.ok) {
      flash("Partner registration saved.")
      await loadOverview()
    } else {
      setError(res.error || "Failed to save partner profile")
    }
  }

  const acceptTerms = async () => {
    setSaving(true)
    setError(null)
    const res = await apiClient("/api/ecosystem/partner/accept-terms", {
      method: "POST",
      body: { accepted: true, termsVersion: "partner-v1.0" },
    })
    setSaving(false)
    if (res.ok) {
      flash("Partner terms accepted.")
      await loadOverview()
    } else {
      setError(res.error || "Failed to accept terms")
    }
  }

  const savePayout = async (e: FormEvent) => {
    e.preventDefault()
    setSaving(true)
    setError(null)
    const res = await apiClient("/api/ecosystem/partner/payout-details", {
      method: "POST",
      body: {
        payoutMethod,
        accountHolder: accountHolder.trim(),
        payoutReference: payoutRef.trim(),
        taxId: taxId.trim(),
      },
    })
    setSaving(false)
    if (res.ok) {
      flash("Payout details saved securely.")
      await loadOverview()
    } else {
      setError(res.error || "Failed to save payout details")
    }
  }

  const submitLead = async (e: FormEvent) => {
    e.preventDefault()
    setSaving(true)
    setError(null)
    const res = await apiClient("/api/ecosystem/partner/leads", {
      method: "POST",
      body: {
        leadType,
        name: leadName.trim(),
        email: leadEmail.trim(),
        phone: leadPhone.trim(),
        companyOrRole: leadCompanyOrRole.trim(),
        notes: leadNotes.trim(),
        referralCode: data?.referralCode,
      },
    })
    setSaving(false)
    if (res.ok) {
      setLeadModalOpen(false)
      setLeadName("")
      setLeadEmail("")
      setLeadPhone("")
      setLeadCompanyOrRole("")
      setLeadNotes("")
      flash(`${leadType === "EMPLOYER" ? "Employer" : "Candidate"} referral submitted.`)
      await loadOverview()
    } else {
      setError(res.error || "Failed to submit referral lead")
    }
  }

  const submitDispute = async (e: FormEvent) => {
    e.preventDefault()
    setSaving(true)
    setError(null)
    const res = await apiClient("/api/ecosystem/partner/disputes", {
      method: "POST",
      body: {
        leadId: disputeLeadId.trim(),
        subject: disputeSubject.trim(),
        reason: disputeReason.trim(),
        amountClaimed: Number(disputeAmount) || 0,
      },
    })
    setSaving(false)
    if (res.ok) {
      setDisputeLeadId("")
      setDisputeSubject("")
      setDisputeReason("")
      setDisputeAmount("")
      flash("Attribution dispute submitted.")
      await loadOverview()
    } else {
      setError(res.error || "Failed to submit dispute")
    }
  }

  const submitSupport = async (e: FormEvent) => {
    e.preventDefault()
    setSaving(true)
    setError(null)
    const res = await apiClient("/api/ecosystem/partner/support-cases", {
      method: "POST",
      body: {
        subject: supSubject.trim(),
        category: supCategory,
        priority: supPriority,
        message: supMessage.trim(),
      },
    })
    setSaving(false)
    if (res.ok) {
      setSupSubject("")
      setSupMessage("")
      flash("Support ticket created.")
      await loadOverview()
    } else {
      setError(res.error || "Failed to create support case")
    }
  }

  const referralCode = data?.referralCode || "MC-PARTNER"
  const referralUrl = `${window.location.origin}/refer?ref=${encodeURIComponent(referralCode)}`
  const stmt = data?.commissionStatement
  const formatInr = (n: number) => `₹${n.toLocaleString("en-IN")}`

  return (
    <div className="space-y-6 p-4 sm:p-6 max-w-7xl mx-auto">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-extrabold text-[var(--ink)]">
              Referral & Business Partner Portal
            </h1>
            <Badge tone="green">Partner OS</Badge>
          </div>
          <p className="text-sm text-[var(--muted)] mt-1">
            Share your unique tracking link, refer employers & candidates, monitor commissions, and manage payouts.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="secondary" onClick={() => void loadOverview()} disabled={loading}>
            <RefreshCw size={14} className={loading ? "animate-spin" : ""} /> Refresh
          </Button>
          <Button onClick={() => setLeadModalOpen(true)}>
            <Plus size={14} /> Submit Referral
          </Button>
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
          {error}
        </div>
      )}
      {notice && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800 flex items-center gap-2">
          <CheckCircle2 size={16} /> {notice}
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <Card className="p-4">
          <p className="text-xs font-semibold text-[var(--muted)]">Total Leads</p>
          <p className="text-2xl font-extrabold mt-1">{stmt?.totalLeads ?? 0}</p>
        </Card>
        <Card className="p-4">
          <p className="text-xs font-semibold text-[var(--muted)]">Pending Earnings</p>
          <p className="text-2xl font-extrabold mt-1">{formatInr(stmt?.pendingCommissionInr ?? 0)}</p>
        </Card>
        <Card className="p-4">
          <p className="text-xs font-semibold text-[var(--muted)]">Earned</p>
          <p className="text-2xl font-extrabold mt-1">{formatInr(stmt?.earnedCommissionInr ?? 0)}</p>
        </Card>
        <Card className="p-4">
          <p className="text-xs font-semibold text-[var(--muted)]">Paid Out</p>
          <p className="text-2xl font-extrabold mt-1">{formatInr(stmt?.paidCommissionInr ?? 0)}</p>
        </Card>
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-[var(--border)] pb-2">
        {TABS.map((item) => {
          const Icon = item.icon
          const active = tab === item.id
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold transition ${
                active
                  ? "bg-blue-600 text-white"
                  : "bg-[var(--surface)] text-[var(--muted)] hover:text-[var(--ink)] border border-[var(--border)]"
              }`}
            >
              <Icon size={14} /> {item.label}
            </button>
          )
        })}
      </div>

      {tab === "overview" && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <Card className="p-6 space-y-4 lg:col-span-2">
            <h2 className="text-lg font-bold">Partner Registration</h2>
            <form onSubmit={saveProfile} className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <label className="space-y-1 text-xs font-semibold">
                Partner / Company Name *
                <Input value={orgName} onChange={(e) => setOrgName(e.target.value)} required />
              </label>
              <label className="space-y-1 text-xs font-semibold">
                Partner Type
                <Select value={partnerType} onChange={(e) => setPartnerType(e.target.value)}>
                  <option value="AFFILIATE">Affiliate</option>
                  <option value="CONSULTING">Consulting</option>
                  <option value="COMMUNITY">Community</option>
                  <option value="CAMPUS_AMBASSADOR">Campus Ambassador</option>
                  <option value="AGENCY_PARTNER">Agency Partner</option>
                </Select>
              </label>
              <label className="space-y-1 text-xs font-semibold">
                Contact Name *
                <Input value={contactName} onChange={(e) => setContactName(e.target.value)} required />
              </label>
              <label className="space-y-1 text-xs font-semibold">
                Contact Email *
                <Input
                  type="email"
                  value={contactEmail}
                  onChange={(e) => setContactEmail(e.target.value)}
                  required
                />
              </label>
              <label className="space-y-1 text-xs font-semibold">
                Phone
                <Input value={contactPhone} onChange={(e) => setContactPhone(e.target.value)} />
              </label>
              <label className="space-y-1 text-xs font-semibold">
                Website
                <Input value={website} onChange={(e) => setWebsite(e.target.value)} />
              </label>
              <div className="md:col-span-2">
                <Button type="submit" disabled={saving}>
                  {saving ? "Saving..." : "Save Partner Profile"}
                </Button>
              </div>
            </form>
          </Card>

          <Card className="p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold">Partner Terms</h2>
              <Badge tone={data?.profile?.termsAccepted ? "green" : "amber"}>
                {data?.profile?.termsAccepted ? "Accepted" : "Pending"}
              </Badge>
            </div>
            <p className="text-xs text-[var(--muted)] leading-relaxed">
              Version <strong>partner-v1.0</strong>. Referrals are attributed for 90 days from first click or code entry. Commissions become payable 30 days after confirmed activation or hire.
            </p>
            {data?.profile?.termsAccepted ? (
              <p className="text-xs text-emerald-700 font-medium">
                Accepted on{" "}
                {data.profile.termsAcceptedAt
                  ? new Date(data.profile.termsAcceptedAt).toLocaleDateString()
                  : "record"}
              </p>
            ) : (
              <Button onClick={() => void acceptTerms()} disabled={saving}>
                Accept Partner Terms
              </Button>
            )}
          </Card>
        </div>
      )}

      {tab === "links" && (
        <Card className="p-6 space-y-5">
          <h2 className="text-lg font-bold">Your Unique Referral Code & Link</h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="rounded-lg border border-[var(--border)] p-4 space-y-2">
              <p className="text-xs font-semibold text-[var(--muted)]">Reusable Partner Code</p>
              <div className="flex items-center gap-2">
                <Input readOnly value={referralCode} className="font-mono font-bold" />
                <Button variant="secondary" onClick={() => copyText(referralCode, "Partner code")}>
                  <Copy size={14} /> Copy
                </Button>
              </div>
            </div>
            <div className="rounded-lg border border-[var(--border)] p-4 space-y-2">
              <p className="text-xs font-semibold text-[var(--muted)]">Shareable Tracking URL</p>
              <div className="flex items-center gap-2">
                <Input readOnly value={referralUrl} className="text-xs" />
                <Button variant="secondary" onClick={() => copyText(referralUrl, "Referral URL")}>
                  <Copy size={14} /> Copy
                </Button>
              </div>
            </div>
          </div>
          <div className="flex items-center justify-between pt-2 border-t border-[var(--border)]">
            <p className="text-xs text-[var(--muted)]">
              Employer referrals: {stmt?.employerLeads ?? 0} · Candidate referrals:{" "}
              {stmt?.candidateLeads ?? 0}
            </p>
            <Button onClick={() => setLeadModalOpen(true)}>
              <Plus size={14} /> Log Manual Lead
            </Button>
          </div>
        </Card>
      )}

      {tab === "referrals" && (
        <Card className="p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-bold">Employer & Candidate Referrals</h2>
            <Button onClick={() => setLeadModalOpen(true)}>
              <Plus size={14} /> Add Referral
            </Button>
          </div>
          {!data?.leads.length ? (
            <p className="text-sm text-[var(--muted)] py-6 text-center">
              No referrals logged yet. Submit an employer or candidate lead to start earning.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-[var(--border)] text-left text-xs text-[var(--muted)]">
                    <th className="py-2 pr-3">Type</th>
                    <th className="py-2 pr-3">Name</th>
                    <th className="py-2 pr-3">Company / Role</th>
                    <th className="py-2 pr-3">Code</th>
                    <th className="py-2 pr-3">Est. Reward</th>
                    <th className="py-2">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {data.leads.map((lead) => (
                    <tr key={lead.id} className="border-b border-[var(--border)]">
                      <td className="py-3 pr-3">
                        <Badge tone={lead.leadType === "EMPLOYER" ? "purple" : "blue"}>
                          {lead.leadType}
                        </Badge>
                      </td>
                      <td className="py-3 pr-3">
                        <p className="font-semibold">{lead.name}</p>
                        <p className="text-xs text-[var(--muted)]">{lead.email}</p>
                      </td>
                      <td className="py-3 pr-3 text-[var(--muted)]">{lead.companyOrRole || "-"}</td>
                      <td className="py-3 pr-3 font-mono text-xs">{lead.referralCode}</td>
                      <td className="py-3 pr-3 font-semibold">
                        {formatInr(lead.estimatedCommission || 0)}
                      </td>
                      <td className="py-3">
                        <Badge tone={lead.status === "PAID" || lead.status === "CONVERTED" ? "green" : "amber"}>
                          {lead.status}
                        </Badge>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      {tab === "commissions" && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {(data?.commissionRules || []).map((rule) => (
              <Card key={rule.id} className="p-5 space-y-2">
                <div className="flex items-center justify-between">
                  <h3 className="font-bold text-base">{rule.tier}</h3>
                  <Badge tone="green">{formatInr(rule.rewardInr)}</Badge>
                </div>
                <p className="text-xs text-[var(--muted)]">{rule.trigger}</p>
                <p className="text-xs font-semibold">Payout Cycle: {rule.payoutCycle}</p>
              </Card>
            ))}
          </div>
          <Card className="p-6 space-y-3">
            <h2 className="text-lg font-bold">Commission Statement</h2>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-sm">
              <div>
                <p className="text-xs text-[var(--muted)]">Pending</p>
                <p className="font-bold text-lg">{formatInr(stmt?.pendingCommissionInr ?? 0)}</p>
              </div>
              <div>
                <p className="text-xs text-[var(--muted)]">Earned</p>
                <p className="font-bold text-lg">{formatInr(stmt?.earnedCommissionInr ?? 0)}</p>
              </div>
              <div>
                <p className="text-xs text-[var(--muted)]">Paid</p>
                <p className="font-bold text-lg">{formatInr(stmt?.paidCommissionInr ?? 0)}</p>
              </div>
              <div>
                <p className="text-xs text-[var(--muted)]">Outstanding</p>
                <p className="font-bold text-lg">
                  {formatInr(stmt?.outstandingCommissionInr ?? 0)}
                </p>
              </div>
            </div>
          </Card>
        </div>
      )}

      {tab === "payout" && (
        <Card className="p-6 space-y-4 max-w-2xl">
          <h2 className="text-lg font-bold">Payout Details</h2>
          <p className="text-xs text-[var(--muted)]">
            Provide your preferred payout alias or account reference for monthly settlements.
          </p>
          <form onSubmit={savePayout} className="space-y-3">
            <label className="block text-xs font-semibold space-y-1">
              Payout Method
              <Select value={payoutMethod} onChange={(e) => setPayoutMethod(e.target.value)}>
                <option value="UPI">UPI</option>
                <option value="BANK_TRANSFER">Bank Transfer (Reference)</option>
                <option value="PAYPAL">PayPal</option>
                <option value="STRIPE">Stripe Connect</option>
              </Select>
            </label>
            <label className="block text-xs font-semibold space-y-1">
              Account Holder Name *
              <Input
                value={accountHolder}
                onChange={(e) => setAccountHolder(e.target.value)}
                required
              />
            </label>
            <label className="block text-xs font-semibold space-y-1">
              UPI ID / Payment Reference *
              <Input
                value={payoutRef}
                onChange={(e) => setPayoutRef(e.target.value)}
                placeholder="partner@upi"
                required
              />
            </label>
            <label className="block text-xs font-semibold space-y-1">
              Tax ID / PAN (optional)
              <Input value={taxId} onChange={(e) => setTaxId(e.target.value)} />
            </label>
            <Button type="submit" disabled={saving}>
              {saving ? "Saving..." : "Save Payout Details"}
            </Button>
          </form>
        </Card>
      )}

      {tab === "support" && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <Card className="p-6 space-y-4">
            <h2 className="text-lg font-bold">Attribution Disputes</h2>
            <form onSubmit={submitDispute} className="space-y-3">
              <Input
                placeholder="Lead ID (optional)"
                value={disputeLeadId}
                onChange={(e) => setDisputeLeadId(e.target.value)}
              />
              <Input
                placeholder="Subject *"
                value={disputeSubject}
                onChange={(e) => setDisputeSubject(e.target.value)}
                required
              />
              <Input
                type="number"
                placeholder="Amount claimed (INR)"
                value={disputeAmount}
                onChange={(e) => setDisputeAmount(e.target.value)}
              />
              <textarea
                aria-label="Attribution dispute reason"
                className="w-full min-h-[80px] rounded-lg border border-[var(--border)] bg-[var(--surface)] p-3 text-xs"
                placeholder="Explain the attribution dispute..."
                value={disputeReason}
                onChange={(e) => setDisputeReason(e.target.value)}
                required
              />
              <Button type="submit" disabled={saving}>
                Submit Dispute
              </Button>
            </form>
            {(data?.disputes || []).length > 0 && (
              <div className="space-y-2 pt-3 border-t border-[var(--border)]">
                {data!.disputes.map((d) => (
                  <div key={d.id} className="rounded-lg border border-[var(--border)] p-3 text-xs">
                    <div className="flex justify-between font-semibold">
                      <span>{d.subject}</span>
                      <Badge tone="amber">{d.status}</Badge>
                    </div>
                    <p className="text-[var(--muted)] mt-1">{d.reason}</p>
                  </div>
                ))}
              </div>
            )}
          </Card>

          <Card className="p-6 space-y-4">
            <h2 className="text-lg font-bold">Partner Support Cases</h2>
            <form onSubmit={submitSupport} className="space-y-3">
              <Input
                placeholder="Subject *"
                value={supSubject}
                onChange={(e) => setSupSubject(e.target.value)}
                required
              />
              <div className="grid grid-cols-2 gap-3">
                <Select value={supCategory} onChange={(e) => setSupCategory(e.target.value)}>
                  <option value="COMMISSION">Commission</option>
                  <option value="ATTRIBUTION">Attribution</option>
                  <option value="PAYOUT">Payout</option>
                  <option value="MARKETING">Marketing</option>
                  <option value="TECHNICAL">Technical</option>
                  <option value="OTHER">Other</option>
                </Select>
                <Select value={supPriority} onChange={(e) => setSupPriority(e.target.value)}>
                  <option value="LOW">Low</option>
                  <option value="MEDIUM">Medium</option>
                  <option value="HIGH">High</option>
                </Select>
              </div>
              <textarea
                aria-label="Support case message"
                className="w-full min-h-[80px] rounded-lg border border-[var(--border)] bg-[var(--surface)] p-3 text-xs"
                placeholder="How can our partner team help?"
                value={supMessage}
                onChange={(e) => setSupMessage(e.target.value)}
                required
              />
              <Button type="submit" disabled={saving}>
                Open Support Case
              </Button>
            </form>
            {(data?.supportCases || []).length > 0 && (
              <div className="space-y-2 pt-3 border-t border-[var(--border)]">
                {data!.supportCases.map((c) => (
                  <div key={c.id} className="rounded-lg border border-[var(--border)] p-3 text-xs">
                    <div className="flex justify-between font-semibold">
                      <span>{c.subject}</span>
                      <Badge tone="blue">{c.status}</Badge>
                    </div>
                    <p className="text-[var(--muted)] mt-1">
                      {c.category} · {c.priority}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      )}

      {tab === "marketing" && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {(data?.marketingKit || []).map((kit) => (
            <Card key={kit.id} className="p-5 flex flex-col justify-between gap-4">
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <h3 className="font-bold text-sm">{kit.title}</h3>
                  <Badge tone="purple">{kit.channel}</Badge>
                </div>
                <p className="text-xs text-[var(--muted)] leading-relaxed whitespace-pre-wrap">
                  {kit.copy}
                </p>
              </div>
              <Button variant="secondary" onClick={() => copyText(kit.copy, kit.title)}>
                <Copy size={14} /> Copy Template
              </Button>
            </Card>
          ))}
        </div>
      )}

      {/* Submit Referral Modal */}
      <Modal
        open={leadModalOpen}
        onClose={() => setLeadModalOpen(false)}
        title="Submit Referral Lead"
      >
        <form onSubmit={submitLead} className="space-y-3">
          <label className="block text-xs font-semibold space-y-1">
            Referral Type
            <Select
              value={leadType}
              onChange={(e) => setLeadType(e.target.value as "EMPLOYER" | "CANDIDATE")}
            >
              <option value="EMPLOYER">Employer (₹15,000 est.)</option>
              <option value="CANDIDATE">Candidate (₹2,500 est.)</option>
            </Select>
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="block text-xs font-semibold space-y-1">
              Full Name *
              <Input value={leadName} onChange={(e) => setLeadName(e.target.value)} required />
            </label>
            <label className="block text-xs font-semibold space-y-1">
              Email *
              <Input
                type="email"
                value={leadEmail}
                onChange={(e) => setLeadEmail(e.target.value)}
                required
              />
            </label>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <label className="block text-xs font-semibold space-y-1">
              Phone
              <Input value={leadPhone} onChange={(e) => setLeadPhone(e.target.value)} />
            </label>
            <label className="block text-xs font-semibold space-y-1">
              {leadType === "EMPLOYER" ? "Company Name" : "Target Role"}
              <Input
                value={leadCompanyOrRole}
                onChange={(e) => setLeadCompanyOrRole(e.target.value)}
              />
            </label>
          </div>
          <label className="block text-xs font-semibold space-y-1">
            Notes
            <Input value={leadNotes} onChange={(e) => setLeadNotes(e.target.value)} />
          </label>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" onClick={() => setLeadModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? "Submitting..." : "Submit Referral"}
            </Button>
          </div>
        </form>
      </Modal>
      <EcosystemExtensionsPanel portal="partner" />
    </div>
  )
}

export default PartnerPortalPage
