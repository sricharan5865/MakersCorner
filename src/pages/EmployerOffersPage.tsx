import { useEffect, useMemo, useState } from "react"
import { getToken } from "../lib/authToken"
import {
  ArrowLeft,
  ArrowRight,
  Calculator,
  CheckCircle2,
  Download,
  FileCheck2,
  FileText,
  Plus,
  RotateCcw,
  Send,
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

export interface OfferCandidate {
  id: string
  name: string
  role: string
  department: string
  baseSalary: string
  variableSalary: string
  esopsGrant: string
  totalCTC: string
  joiningDate: string
  status:
    | "Draft"
    | "Pending Approval"
    | "Offer Released"
    | "Accepted"
    | "Joined"
    | "Declined"
    | "Revoked"
  checklistProgress: number
  recruiter: string
}

const initialOffers: OfferCandidate[] = []

function formatInrFromLakhs(lakhs: number): string {
  const safe = Number.isFinite(lakhs) && lakhs >= 0 ? lakhs : 0
  return `₹${Math.round(safe * 100000).toLocaleString("en-IN")}`
}

function formatInr(amount: number): string {
  const safe = Number.isFinite(amount) && amount >= 0 ? Math.round(amount) : 0
  return `₹${safe.toLocaleString("en-IN")}`
}

interface AnnexureBreakup {
  annualCtcInr: number
  basicAnnual: number
  hraAnnual: number
  specialAllowanceAnnual: number
  employerPfAnnual: number
  bonusAnnual: number
  totalCtcAnnual: number
}

function calculateAnnexureBreakup(annualCtcLpa: number, bonusPercent: number): AnnexureBreakup {
  const safeLpa = Number.isFinite(annualCtcLpa) && annualCtcLpa > 0 ? annualCtcLpa : 0
  const safeBonusPct = Number.isFinite(bonusPercent) ? Math.max(0, Math.min(40, bonusPercent)) : 10
  const annualCtcInr = Math.round(safeLpa * 100000)
  const basicAnnual = Math.round(annualCtcInr * 0.4)
  const hraAnnual = Math.round(annualCtcInr * 0.2)
  const employerPfAnnual = Math.round(basicAnnual * 0.12)
  const bonusAnnual = Math.round(annualCtcInr * (safeBonusPct / 100))
  const specialAllowanceAnnual = Math.max(
    0,
    annualCtcInr - (basicAnnual + hraAnnual + employerPfAnnual + bonusAnnual),
  )
  const totalCtcAnnual =
    basicAnnual + hraAnnual + specialAllowanceAnnual + employerPfAnnual + bonusAnnual

  return {
    annualCtcInr,
    basicAnnual,
    hraAnnual,
    specialAllowanceAnnual,
    employerPfAnnual,
    bonusAnnual,
    totalCtcAnnual,
  }
}

function buildOfferLetterDraft(params: {
  candidateName: string
  role: string
  department: string
  joiningDate: string
  annualCtcLpa: number
  esopLpa: number
  breakup: AnnexureBreakup
}): string {
  const name = params.candidateName.trim() || "[Candidate Name]"
  const joinFormatted = formatJoiningDate(params.joiningDate)
  const { breakup } = params
  const fixedAnnual =
    breakup.basicAnnual +
    breakup.hraAnnual +
    breakup.specialAllowanceAnnual +
    breakup.employerPfAnnual

  return [
    `Date: ${new Date().toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })}`,
    `To,`,
    `${name}`,
    ``,
    `Subject: Offer of Employment – ${params.role}`,
    ``,
    `Dear ${name},`,
    ``,
    `We are pleased to offer you the position of ${params.role} in the ${params.department} team. Your target date of joining is ${joinFormatted}.`,
    ``,
    `Your total Cost to Company (CTC) will be ${formatInr(breakup.totalCtcAnnual)} per annum (${params.annualCtcLpa.toFixed(1)} LPA)${params.esopLpa > 0 ? `, plus an ESOP grant valued at ${formatInrFromLakhs(params.esopLpa)}` : ""}.`,
    ``,
    `ANNEXURE-I: COMPENSATION BREAKUP`,
    `------------------------------------------------------------`,
    `Component                      Monthly (INR)    Annual (INR)`,
    `------------------------------------------------------------`,
    `Basic Salary (40%)             ${formatInr(breakup.basicAnnual / 12).padEnd(16)} ${formatInr(breakup.basicAnnual)}`,
    `House Rent Allowance (20%)     ${formatInr(breakup.hraAnnual / 12).padEnd(16)} ${formatInr(breakup.hraAnnual)}`,
    `Special Allowance              ${formatInr(breakup.specialAllowanceAnnual / 12).padEnd(16)} ${formatInr(breakup.specialAllowanceAnnual)}`,
    `Employer PF Contribution       ${formatInr(breakup.employerPfAnnual / 12).padEnd(16)} ${formatInr(breakup.employerPfAnnual)}`,
    `Fixed Gross + Retirals         ${formatInr(fixedAnnual / 12).padEnd(16)} ${formatInr(fixedAnnual)}`,
    `Performance / Annual Bonus     ${formatInr(breakup.bonusAnnual / 12).padEnd(16)} ${formatInr(breakup.bonusAnnual)}`,
    `------------------------------------------------------------`,
    `Total Annual CTC               ${formatInr(breakup.totalCtcAnnual / 12).padEnd(16)} ${formatInr(breakup.totalCtcAnnual)}`,
    `------------------------------------------------------------`,
    ``,
    `Terms & Conditions:`,
    `1. Probation Period: 6 months from your date of joining.`,
    `2. Statutory Deductions: TDS, Employee PF, and Professional Tax apply as per Indian statutory norms.`,
    `3. Offer Validity: Please confirm your acceptance within 5 business days of receiving this letter.`,
    ``,
    `Warm regards,`,
    `Talent Acquisition & People Operations`,
  ].join("\n")
}

function formatJoiningDate(dateStr?: string | null): string {
  if (!dateStr) return "TBD"
  const parsed = new Date(dateStr)
  if (Number.isNaN(parsed.getTime())) return dateStr
  return parsed.toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  })
}

function mapApiOfferStatus(status?: string | null): OfferCandidate["status"] {
  const s = (status || "").toUpperCase().replace(/\s+/g, "_")
  if (s === "DRAFT") return "Draft"
  if (s === "OFFER_RELEASED" || s === "RELEASED") return "Offer Released"
  if (s === "ACCEPTED") return "Accepted"
  if (s === "JOINED") return "Joined"
  if (s === "DECLINED") return "Declined"
  if (s === "REVOKED") return "Revoked"
  return "Pending Approval"
}

export function EmployerOffersPage() {
  const [offersList, setOffersList] = useState<OfferCandidate[]>(initialOffers)
  const [createOfferOpen, setCreateOfferOpen] = useState(false)
  const [selectedOffer, setSelectedOffer] = useState<OfferCandidate | null>(null)
  const [toast, setToast] = useState("")

  // New offer form (2-step CTC-to-Annexure-I calculator + editable preview)
  const [offerStep, setOfferStep] = useState<1 | 2>(1)
  const [eligibleApps, setEligibleApps] = useState<
    Array<{
      id: string
      stage: string
      candidateName: string
      jobTitle: string
      department: string
    }>
  >([])
  const [selectedApplicationId, setSelectedApplicationId] = useState("")
  const [annualCtcLpa, setAnnualCtcLpa] = useState(34)
  const [bonusPercent, setBonusPercent] = useState(10)
  const [esopVal, setEsopVal] = useState(10)
  // Default to a future date; the API rejects past joining dates.
  const [targetJoinDate, setTargetJoinDate] = useState(() => {
    const d = new Date()
    d.setDate(d.getDate() + 30)
    return d.toISOString().slice(0, 10)
  })
  const [offerLetterPreview, setOfferLetterPreview] = useState("")

  const selectedApplication = useMemo(
    () => eligibleApps.find((a) => a.id === selectedApplicationId) ?? null,
    [eligibleApps, selectedApplicationId],
  )
  const candidateName = selectedApplication?.candidateName ?? ""
  const candidateRole = selectedApplication?.jobTitle ?? ""
  const candidateDepartment = selectedApplication?.department ?? "—"

  const annexureBreakup = useMemo(
    () => calculateAnnexureBreakup(annualCtcLpa, bonusPercent),
    [annualCtcLpa, bonusPercent],
  )

  const openCreateOfferModal = () => {
    setOfferStep(1)
    if (!selectedApplicationId && eligibleApps.length > 0) {
      setSelectedApplicationId(eligibleApps[0].id)
    }
    setCreateOfferOpen(true)
  }

  const goToOfferPreview = () => {
    if (!selectedApplication) {
      setToast("Please select a candidate application before previewing.")
      return
    }
    setOfferLetterPreview(
      buildOfferLetterDraft({
        candidateName: selectedApplication.candidateName,
        role: candidateRole,
        department: candidateDepartment,
        joiningDate: targetJoinDate,
        annualCtcLpa,
        esopLpa: esopVal,
        breakup: annexureBreakup,
      }),
    )
    setOfferStep(2)
  }

  useEffect(() => {
    // Cookie (`tn_session`) sessions have no in-memory token after a hard
    // reload; fetch with credentials instead of bailing out.
    const token = getToken()
    let active = true
    void (async () => {
      try {
        const headers: Record<string, string> = token
          ? { Authorization: `Bearer ${token}` }
          : {}
        const allOffers: Array<{
          id: string
          candidateName?: string
          roleTitle?: string
          compensation?: string
          joiningDate?: string
          status?: string
          job?: { title?: string; department?: string } | null
          organization?: { name?: string } | null
        }> = []
        let offersOk = false
        for (let page = 1; active; page += 1) {
          const res = await fetch(`/api/offers?page=${page}&limit=100`, {
            credentials: "include",
            headers,
          })
          if (!res.ok) {
            offersOk = false
            break
          }
          const data = (await res.json()) as { offers?: typeof allOffers; total?: number }
          if (!Array.isArray(data.offers)) break
          offersOk = true
          allOffers.push(...data.offers)
          if (data.offers.length < 100 || (typeof data.total === "number" && allOffers.length >= data.total)) {
            break
          }
        }
        if (active && offersOk) {
          setOffersList(
            allOffers.map((o) => ({
              id: o.id,
              name: o.candidateName || "Candidate",
              role: o.roleTitle || o.job?.title || "Role",
              department: o.job?.department || "—",
              baseSalary: o.compensation || "Not specified",
              variableSalary: "Not recorded",
              esopsGrant: "Not recorded",
              totalCTC: o.compensation || "Not specified",
              joiningDate: formatJoiningDate(o.joiningDate),
              status: mapApiOfferStatus(o.status),
              checklistProgress: 0,
              recruiter: o.organization?.name || "Hiring Team",
            })),
          )
        }
      } catch {
        // Keep current state when offline
      }
    })()

    void (async () => {
      try {
        const headers: Record<string, string> = token
          ? { Authorization: `Bearer ${token}` }
          : {}
        const allApps: Array<{
          id: string
          stage: string
          candidate?: { user?: { fullName?: string } }
          job?: { title?: string; department?: string }
        }> = []
        let appsOk = false
        for (let page = 1; active; page += 1) {
          const res = await fetch(`/api/applications?page=${page}&limit=100`, {
            credentials: "include",
            headers,
          })
          if (!res.ok) {
            appsOk = false
            break
          }
          const data = (await res.json()) as { applications?: typeof allApps; total?: number }
          if (!Array.isArray(data.applications)) break
          appsOk = true
          allApps.push(...data.applications)
          if (data.applications.length < 100 || (typeof data.total === "number" && allApps.length >= data.total)) {
            break
          }
        }
        if (!active || !appsOk) return
        const excluded = new Set(["Rejected", "Withdrawn", "Hired", "Joined"])
        const activeApps = allApps
          .filter((a) => !excluded.has(a.stage))
          .map((a) => ({
            id: a.id,
            stage: a.stage,
            candidateName: a.candidate?.user?.fullName || "Candidate",
            jobTitle: a.job?.title || "Role",
            department: a.job?.department || "—",
          }))
        setEligibleApps(activeApps)
        if (activeApps.length > 0) {
          setSelectedApplicationId((prev) => prev || activeApps[0].id)
        }
      } catch {
        // Keep current state when offline
      }
    })()
    return () => {
      active = false
    }
  }, [])

  // A real download instead of a toast that claimed a report was exported.
  const handleExportReport = () => {
    const header = ["Candidate", "Role", "Department", "Total CTC", "Joining Date", "Status"]
    const rows = offersList.map((o) => [
      o.name,
      o.role,
      o.department,
      o.totalCTC,
      o.joiningDate,
      o.status,
    ])
    const csv = [header, ...rows]
      .map((row) => row.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(","))
      .join("\n")
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" })
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement("a")
    anchor.href = url
    anchor.download = `offers-report-${new Date().toISOString().slice(0, 10)}.csv`
    anchor.click()
    URL.revokeObjectURL(url)
    setToast("Offers report downloaded.")
  }

  const handleCreateOffer = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!selectedApplication) {
      setToast("Select a candidate application first.")
      return
    }
    const fixedAnnual =
      annexureBreakup.basicAnnual +
      annexureBreakup.hraAnnual +
      annexureBreakup.specialAllowanceAnnual +
      annexureBreakup.employerPfAnnual
    const esopNum = Number(esopVal) || 0
    // Cash CTC excludes ESOP grant so placement hike calculations stay accurate (#35).
    const cashCtcInr = annexureBreakup.totalCtcAnnual
    const tempId = `off-${Date.now()}`
    const newOffer: OfferCandidate = {
      id: tempId,
      name: selectedApplication.candidateName,
      role: selectedApplication.jobTitle,
      department: selectedApplication.department,
      baseSalary: formatInr(fixedAnnual),
      variableSalary: formatInr(annexureBreakup.bonusAnnual),
      esopsGrant: formatInrFromLakhs(esopNum),
      totalCTC: formatInr(cashCtcInr),
      joiningDate: formatJoiningDate(targetJoinDate),
      status: "Pending Approval",
      checklistProgress: 15,
      recruiter: "Hiring Team",
    }
    setOffersList((prev) => [newOffer, ...prev])

    const token = getToken()
    try {
      const res = await fetch("/api/offers", {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          applicationId: selectedApplication.id,
          compensation: newOffer.totalCTC,
          joiningDate: targetJoinDate,
        }),
      })
      const data = (await res.json().catch(() => ({}))) as {
        offer?: { id: string }
        error?: string
      }
      if (res.ok && data.offer?.id) {
        setOffersList((prev) =>
          prev.map((o) => (o.id === tempId ? { ...o, id: data.offer!.id } : o)),
        )
        setOfferStep(1)
        setCreateOfferOpen(false)
        setToast(`Created offer for ${newOffer.name} (${newOffer.role})`)
      } else {
        setOffersList((prev) => prev.filter((o) => o.id !== tempId))
        setToast(data.error || "Failed to create offer.")
      }
    } catch {
      setOffersList((prev) => prev.filter((o) => o.id !== tempId))
      setToast("Network error while creating offer.")
    }
  }

  const approveAndRelease = async (id: string) => {
    const existing = offersList.find((o) => o.id === id)
    if (!existing) return
    const targetName = existing.name
    const previousStatus = existing.status
    const previousProgress = existing.checklistProgress
    setOffersList((prev) =>
      prev.map((o) =>
        o.id === id ? { ...o, status: "Offer Released", checklistProgress: 45 } : o,
      ),
    )

    const token = getToken()
    if (!id.startsWith("off-")) {
      try {
        const res = await fetch(`/api/offers/${encodeURIComponent(id)}/status`, {
          method: "PATCH",
          credentials: "include",
          headers: {
            "Content-Type": "application/json",
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
          body: JSON.stringify({ status: "Offer Released" }),
        })
        if (!res.ok) {
          setOffersList((prev) =>
            prev.map((o) =>
              o.id === id
                ? { ...o, status: previousStatus, checklistProgress: previousProgress }
                : o,
            ),
          )
          setToast("Failed to update offer status on server.")
          return
        }
      } catch {
        setOffersList((prev) =>
          prev.map((o) =>
            o.id === id
              ? { ...o, status: previousStatus, checklistProgress: previousProgress }
              : o,
          ),
        )
        setToast("Network error updating offer status.")
        return
      }
    }
    setToast(`Authorized and released formal digital offer letter to ${targetName}!`)
  }

  return (
    <div className="space-y-6 max-w-7xl mx-auto px-4 py-2">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-gray-200/80 pb-5">
        <div>
          <div className="flex items-center gap-2">
            <span className="eyebrow text-blue-700">Talent Acquisition Lifecycle</span>
            <Badge tone="green">Offer & Joining Operations</Badge>
            <Badge tone="purple">Digital Signature Enabled</Badge>
          </div>
          <h1 className="text-2xl md:text-3xl font-extrabold text-gray-900 tracking-tight mt-1">
            Offers & Onboarding Hub
          </h1>
          <p className="text-sm text-gray-600 mt-1 max-w-2xl">
            Streamline compensation approvals, India-compliant appointment letters, background checks, and candidate onboarding checklists.
          </p>
        </div>
        <div className="flex items-center gap-2.5">
          <Button variant="secondary" onClick={handleExportReport}>
            <Download size={15} /> Export Report
          </Button>
          <Button onClick={openCreateOfferModal}>
            <Plus size={15} /> Create Offer Letter
          </Button>
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3.5">
        <Card className="p-4 border-l-4 border-l-blue-600">
          <span className="text-xs font-semibold text-gray-500 uppercase tracking-wider block">
            Offers Released (Nov)
          </span>
          <strong className="text-2xl font-extrabold text-gray-900 mt-1 block">
            {offersList.length} Offers
          </strong>
          <small className="text-xs text-blue-600 font-bold mt-1 block">
            {offersList.length === 0 ? "No offers released yet" : "Tracked in this workspace"}
          </small>
        </Card>

        <Card className="p-4 border-l-4 border-l-emerald-600">
          <span className="text-xs font-semibold text-gray-500 uppercase tracking-wider block">
            Offer Acceptance Ratio
          </span>
          <strong className="text-2xl font-extrabold text-emerald-700 mt-1 block">
            {offersList.length === 0
              ? "—"
              : `${Math.round(
                  (offersList.filter(
                    (offer) => offer.status === "Accepted" || offer.status === "Joined",
                  ).length /
                    offersList.length) *
                    100,
                )}%`}
          </strong>
          <small className="text-xs text-emerald-600 font-bold mt-1 block">
            {offersList.length === 0
              ? "No offers to measure yet"
              : `Based on ${offersList.length} released ${offersList.length === 1 ? "offer" : "offers"}`}
          </small>
        </Card>

        <Card className="p-4 border-l-4 border-l-purple-600">
          <span className="text-xs font-semibold text-gray-500 uppercase tracking-wider block">
            Upcoming Joiners
          </span>
          <strong className="text-2xl font-extrabold text-purple-700 mt-1 block">
            {offersList.filter((offer) => offer.status === "Accepted").length} Candidates
          </strong>
          <small className="text-xs text-purple-600 font-medium mt-1 block">Pre-boarding underway</small>
        </Card>

        <Card className="p-4 border-l-4 border-l-amber-500">
          <span className="text-xs font-semibold text-gray-500 uppercase tracking-wider block">
            Avg Turnaround Time
          </span>
          <strong className="text-2xl font-extrabold text-amber-700 mt-1 block">
            {offersList.length > 0
              ? `${offersList.filter((o) => o.status === "Accepted" || o.status === "Joined").length}/${offersList.length}`
              : "—"}
          </strong>
          <small className="text-xs text-gray-500 mt-1 block">
            Accepted offers / total (turnaround is not tracked yet)
          </small>
        </Card>
      </div>

      {/* Offers Table */}
      <Card className="p-5">
        <div className="flex items-center justify-between border-b border-gray-100 pb-3 mb-4">
          <h3 className="text-base font-bold text-gray-900">Active Offer Queue & Onboarding</h3>
          <Button variant="secondary" className="text-xs h-8" onClick={openCreateOfferModal}>
            <Plus size={13} /> New Offer
          </Button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs text-gray-600">
            <thead className="bg-gray-50 text-gray-800 font-bold uppercase text-[10px] tracking-wider border-b border-gray-200">
              <tr>
                <th className="py-2.5 px-3">Candidate</th>
                <th className="py-2.5 px-3">Role & Squad</th>
                <th className="py-2.5 px-3">Total Package (CTC)</th>
                <th className="py-2.5 px-3">Target Joining</th>
                <th className="py-2.5 px-3">Status</th>
                <th className="py-2.5 px-3">Onboarding Checklist</th>
                <th className="py-2.5 px-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {offersList.map((off) => (
                <tr key={off.id} className="hover:bg-gray-50/70 transition">
                  <td className="py-3 px-3">
                    <strong className="text-gray-900 block text-sm">{off.name}</strong>
                    <span className="text-gray-400 text-[11px]">Recruiter: {off.recruiter}</span>
                  </td>
                  <td className="py-3 px-3">
                    <span className="text-gray-800 font-semibold block">{off.role}</span>
                    <span className="text-gray-400 text-[11px]">{off.department}</span>
                  </td>
                  <td className="py-3 px-3 font-mono font-bold text-emerald-700">
                    {off.totalCTC}
                    <span className="text-[10px] text-gray-400 block font-normal">Base: {off.baseSalary}</span>
                  </td>
                  <td className="py-3 px-3">{off.joiningDate}</td>
                  <td className="py-3 px-3">
                    <Badge
                      tone={
                        off.status === "Accepted"
                          ? "green"
                          : off.status === "Offer Released"
                            ? "blue"
                            : "amber"
                      }
                    >
                      {off.status}
                    </Badge>
                  </td>
                  <td className="py-3 px-3 w-40">
                    <div className="space-y-1">
                      <div className="flex justify-between text-[11px]">
                        <span>Checklist</span>
                        <span className="font-bold">{off.checklistProgress}%</span>
                      </div>
                      <Progress value={off.checklistProgress} tone="green" />
                    </div>
                  </td>
                  <td className="py-3 px-3 text-right space-x-1.5">
                    {off.status === "Pending Approval" && (
                      <Button
                        className="h-7 text-xs px-2.5 bg-blue-600 hover:bg-blue-700 text-white font-bold"
                        onClick={() => approveAndRelease(off.id)}
                      >
                        <Send size={12} /> Release
                      </Button>
                    )}
                    {!off.id.startsWith("off-") && (
                      <Button
                        variant="secondary"
                        className="h-7 text-xs px-2"
                        onClick={async () => {
                          const token = getToken()
                          try {
                            const res = await fetch(`/api/offers/${encodeURIComponent(off.id)}/document`, {
                              credentials: "include",
                              headers: token ? { Authorization: `Bearer ${token}` } : {},
                            })
                            if (!res.ok) {
                              setToast("Failed to generate offer letter DOCX.")
                              return
                            }
                            const blob = await res.blob()
                            const url = URL.createObjectURL(blob)
                            const a = document.createElement("a")
                            a.href = url
                            a.download = `Offer_Letter_${off.name.replace(/\s+/g, "_")}.docx`
                            document.body.appendChild(a)
                            a.click()
                            a.remove()
                            URL.revokeObjectURL(url)
                            setToast(`Downloaded Offer_Letter_${off.name.replace(/\s+/g, "_")}.docx`)
                          } catch {
                            setToast("Network error downloading offer letter.")
                          }
                        }}
                      >
                        <Download size={12} /> DOCX
                      </Button>
                    )}
                    <Button
                      variant="secondary"
                      className="h-7 text-xs px-2.5"
                      onClick={() => setSelectedOffer(off)}
                    >
                      View Details
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      {/* CREATE OFFER MODAL (2-Step CTC-to-Annexure-I Calculator + Editable Offer Preview) */}
      {createOfferOpen && (
        <Modal
          open={createOfferOpen}
          onClose={() => {
            setCreateOfferOpen(false)
            setOfferStep(1)
          }}
          title={
            offerStep === 1
              ? "Step 1 of 2 · CTC-to-Annexure-I Salary Breakup"
              : "Step 2 of 2 · Editable Offer Letter Preview"
          }
          footer={
            offerStep === 1 ? (
              <>
                <Button
                  variant="secondary"
                  onClick={() => {
                    setCreateOfferOpen(false)
                    setOfferStep(1)
                  }}
                >
                  Cancel
                </Button>
                <Button onClick={goToOfferPreview}>
                  Next: Preview Offer Letter <ArrowRight size={14} />
                </Button>
              </>
            ) : (
              <>
                <Button variant="secondary" onClick={() => setOfferStep(1)}>
                  <ArrowLeft size={14} /> Back to Calculator
                </Button>
                <Button
                  variant="secondary"
                  onClick={() => {
                    setCreateOfferOpen(false)
                    setOfferStep(1)
                  }}
                >
                  Cancel
                </Button>
                <Button type="submit" form="create-offer-form">
                  <FileCheck2 size={14} /> Submit Offer for VP Sign-off
                </Button>
              </>
            )
          }
        >
          {/* 2-Step Progress Pill */}
          <div className="flex items-center gap-2 mb-4 text-[11px] font-semibold">
            <button
              type="button"
              onClick={() => setOfferStep(1)}
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded-full border transition ${
                offerStep === 1
                  ? "bg-blue-50 border-blue-300 text-blue-700"
                  : "bg-emerald-50 border-emerald-200 text-emerald-700"
              }`}
            >
              <Calculator size={12} /> 1. CTC & Annexure-I
            </button>
            <span className="text-gray-300">→</span>
            <button
              type="button"
              onClick={goToOfferPreview}
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded-full border transition ${
                offerStep === 2
                  ? "bg-blue-50 border-blue-300 text-blue-700"
                  : "bg-gray-50 border-gray-200 text-gray-500"
              }`}
            >
              <FileText size={12} /> 2. Offer Letter Preview
            </button>
          </div>

          <form id="create-offer-form" onSubmit={handleCreateOffer} className="space-y-4 text-xs text-gray-700">
            {offerStep === 1 ? (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <label className="font-bold text-gray-800 block sm:col-span-2">
                    Candidate Application
                    <Select
                      value={selectedApplicationId}
                      onChange={(e) => setSelectedApplicationId(e.target.value)}
                      className="mt-1"
                      required
                    >
                      {eligibleApps.length === 0 ? (
                        <option value="">No active candidate applications available</option>
                      ) : (
                        eligibleApps.map((app) => (
                          <option key={app.id} value={app.id}>
                            {app.candidateName} — {app.jobTitle} ({app.stage})
                          </option>
                        ))
                      )}
                    </Select>
                  </label>

                  <label className="font-bold text-gray-800 block">
                    Role &amp; Department
                    <Input
                      value={selectedApplication ? `${candidateRole} · ${candidateDepartment}` : "—"}
                      readOnly
                      className="mt-1 bg-gray-50 text-gray-600"
                    />
                  </label>
                </div>

                <div className="p-3 bg-gray-50 border border-gray-200 rounded-xl space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-gray-900 text-xs">
                      CTC-to-Annexure-I Salary Breakup Calculator
                    </span>
                    <Badge tone="blue">India Statutory Compliant</Badge>
                  </div>

                  <div className="grid grid-cols-3 gap-2">
                    <label className="block font-semibold text-gray-700">
                      Annual CTC (₹ LPA)
                      <Input
                        type="number"
                        step="0.5"
                        min="1"
                        value={annualCtcLpa}
                        onChange={(e) => setAnnualCtcLpa(Number(e.target.value))}
                        className="mt-1"
                      />
                    </label>
                    <label className="block font-semibold text-gray-700">
                      Bonus (% of CTC)
                      <Input
                        type="number"
                        min="0"
                        max="40"
                        value={bonusPercent}
                        onChange={(e) => setBonusPercent(Number(e.target.value))}
                        className="mt-1"
                      />
                    </label>
                    <label className="block font-semibold text-gray-700">
                      ESOPs Grant (₹ Lakhs)
                      <Input
                        type="number"
                        min="0"
                        step="0.5"
                        value={esopVal}
                        onChange={(e) => setEsopVal(Number(e.target.value))}
                        className="mt-1"
                      />
                    </label>
                  </div>

                  {/* Annexure-I Auto-Calculated Table */}
                  <div className="overflow-hidden rounded-lg border border-gray-200 bg-white">
                    <table className="w-full text-left text-[11px]">
                      <thead className="bg-gray-100 text-gray-700 font-bold uppercase text-[10px]">
                        <tr>
                          <th className="py-1.5 px-2.5">Annexure-I Component</th>
                          <th className="py-1.5 px-2.5 text-right">Monthly (₹)</th>
                          <th className="py-1.5 px-2.5 text-right">Annual (₹)</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-100 font-mono">
                        <tr>
                          <td className="py-1.5 px-2.5 font-sans font-medium text-gray-800">
                            Basic Salary (40% of CTC)
                          </td>
                          <td className="py-1.5 px-2.5 text-right">
                            {formatInr(annexureBreakup.basicAnnual / 12)}
                          </td>
                          <td className="py-1.5 px-2.5 text-right font-semibold">
                            {formatInr(annexureBreakup.basicAnnual)}
                          </td>
                        </tr>
                        <tr>
                          <td className="py-1.5 px-2.5 font-sans font-medium text-gray-800">
                            House Rent Allowance (HRA · 20%)
                          </td>
                          <td className="py-1.5 px-2.5 text-right">
                            {formatInr(annexureBreakup.hraAnnual / 12)}
                          </td>
                          <td className="py-1.5 px-2.5 text-right font-semibold">
                            {formatInr(annexureBreakup.hraAnnual)}
                          </td>
                        </tr>
                        <tr>
                          <td className="py-1.5 px-2.5 font-sans font-medium text-gray-800">
                            Special Allowance
                          </td>
                          <td className="py-1.5 px-2.5 text-right">
                            {formatInr(annexureBreakup.specialAllowanceAnnual / 12)}
                          </td>
                          <td className="py-1.5 px-2.5 text-right font-semibold">
                            {formatInr(annexureBreakup.specialAllowanceAnnual)}
                          </td>
                        </tr>
                        <tr>
                          <td className="py-1.5 px-2.5 font-sans font-medium text-gray-800">
                            Employer PF Contribution (12% of Basic)
                          </td>
                          <td className="py-1.5 px-2.5 text-right">
                            {formatInr(annexureBreakup.employerPfAnnual / 12)}
                          </td>
                          <td className="py-1.5 px-2.5 text-right font-semibold">
                            {formatInr(annexureBreakup.employerPfAnnual)}
                          </td>
                        </tr>
                        <tr>
                          <td className="py-1.5 px-2.5 font-sans font-medium text-gray-800">
                            Performance / Annual Bonus ({bonusPercent}%)
                          </td>
                          <td className="py-1.5 px-2.5 text-right">
                            {formatInr(annexureBreakup.bonusAnnual / 12)}
                          </td>
                          <td className="py-1.5 px-2.5 text-right font-semibold">
                            {formatInr(annexureBreakup.bonusAnnual)}
                          </td>
                        </tr>
                        <tr className="bg-emerald-50 font-bold text-emerald-900">
                          <td className="py-2 px-2.5 font-sans">Total Annual CTC</td>
                          <td className="py-2 px-2.5 text-right">
                            {formatInr(annexureBreakup.totalCtcAnnual / 12)}
                          </td>
                          <td className="py-2 px-2.5 text-right">
                            {formatInr(annexureBreakup.totalCtcAnnual)}
                          </td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                </div>

                <label className="font-bold text-gray-800 block">
                  Agreed Target Joining Date
                  <Input
                    type="date"
                    value={targetJoinDate}
                    onChange={(e) => setTargetJoinDate(e.target.value)}
                    className="mt-1"
                  />
                </label>
              </>
            ) : (
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <div>
                    <strong className="text-gray-900 block text-xs">
                      Editable Offer Letter & Annexure-I Preview
                    </strong>
                    <span className="text-[11px] text-gray-500">
                      Review or customize clauses, probation terms, and compensation wording before submitting.
                    </span>
                  </div>
                  <Button
                    variant="secondary"
                    className="h-7 text-[11px] px-2.5"
                    onClick={() =>
                      setOfferLetterPreview(
                        buildOfferLetterDraft({
                          candidateName,
                          role: candidateRole,
                          department: candidateDepartment,
                          joiningDate: targetJoinDate,
                          annualCtcLpa,
                          esopLpa: esopVal,
                          breakup: annexureBreakup,
                        }),
                      )
                    }
                  >
                    <RotateCcw size={12} /> Regenerate Draft
                  </Button>
                </div>

                <textarea
                  value={offerLetterPreview}
                  onChange={(e) => setOfferLetterPreview(e.target.value)}
                  rows={16}
                  className="w-full rounded-xl border border-gray-300 bg-gray-50/60 p-3 font-mono text-[11px] leading-relaxed text-gray-800 focus:border-blue-500 focus:bg-white focus:outline-none"
                />

                <div className="flex items-center justify-between rounded-lg bg-emerald-50 border border-emerald-200 px-3 py-2 text-[11px] text-emerald-800">
                  <span>
                    Candidate: <strong>{candidateName}</strong> · Role: <strong>{candidateRole}</strong>
                  </span>
                  <span className="font-mono font-bold">
                    Total Package: {formatInr(annexureBreakup.totalCtcAnnual + Math.round((Number(esopVal) || 0) * 100000))}
                  </span>
                </div>
              </div>
            )}
          </form>
        </Modal>
      )}

      {/* VIEW OFFER DETAILS MODAL */}
      {selectedOffer && (
        <Modal
          open={Boolean(selectedOffer)}
          onClose={() => setSelectedOffer(null)}
          title={`Offer Letter Package · ${selectedOffer.name}`}
          footer={
            <div className="w-full flex items-center justify-between text-xs">
              <span className="text-gray-500">Status: {selectedOffer.status}</span>
              <Button onClick={() => setSelectedOffer(null)}>Close</Button>
            </div>
          }
        >
          <div className="space-y-4 text-xs text-gray-700">
            <div className="p-3.5 bg-gray-50 rounded-xl border border-gray-200 space-y-1">
              <h3 className="text-base font-bold text-gray-900">{selectedOffer.name}</h3>
              <p className="text-gray-600">{selectedOffer.role} · {selectedOffer.department}</p>
              <p className="text-emerald-700 font-bold font-mono text-sm pt-1">
                Total CTC: {selectedOffer.totalCTC}
              </p>
            </div>

            <div className="space-y-2">
              <strong className="block text-gray-900 font-bold uppercase text-[11px]">
                Pre-Joining Verification Checklist
              </strong>
              <div className="space-y-1.5">
                {[
                  { task: "PAN & Aadhaar Government Identity Verification", done: true },
                  { task: "Previous Employer Relieving Letter & Form 16", done: selectedOffer.checklistProgress >= 40 },
                  { task: "Educational Degree Verification (University Registry)", done: selectedOffer.checklistProgress >= 80 },
                  { task: "IT Asset & Laptop Dispatch Provisioning", done: selectedOffer.checklistProgress >= 85 },
                ].map((item, idx) => (
                  <div key={idx} className="flex items-center gap-2 p-2 rounded-lg bg-gray-50 border border-gray-100">
                    <CheckCircle2 size={14} className={item.done ? "text-emerald-600" : "text-gray-300"} />
                    <span className={item.done ? "text-gray-800 font-medium" : "text-gray-400"}>{item.task}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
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
