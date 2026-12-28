import { useEffect, useMemo, useState } from "react"
import { AlertTriangle, FolderPlus, Users } from "lucide-react"
import { Badge, Button, Card, EmptyState, Input, Modal } from "../components/ui"
import { useAuth } from "../context/AuthContext"

type Pool = {
  id: string
  name: string
  description: string
  updatedAt?: string | null
  members: Array<{
    id: string
    tags: string[]
    note: string
    createdAt?: string | null
    candidate: { id: string; headline: string; city: string; user: { fullName: string; email: string } }
  }>
}

type DeferralRecord = {
  jobTitle: string
  reason: string
  recordedAt: string
}

type SuppressionRecord = {
  suppressed: boolean
  reason: string
  updatedAt: string
}

type MembershipSnapshot = {
  lastCount: number
  lastChangedAt: string | null
}

// MC-023: Move records preserving original sourcing date & source pool (local)
type PoolMoveRecord = {
  memberId: string
  candidateId: string
  sourcePoolId: string
  sourcePoolName: string
  targetPoolId: string
  originalSourcedAt: string | null
  movedAt: string
}

// MC-026: Recurring pool review date & named owner (local)
type PoolGovernance = {
  owner: string
  reviewDate: string // YYYY-MM-DD
}

// MC-028: Dynamic pool saved search rule with explicit include/exclude overrides (local)
type DynamicPoolRule = {
  id: string
  name: string
  query: string
  includeIds: string[]
  excludeIds: string[]
  lastRefreshedAt: string
}

// MC-029: Single attributed pool per application ref (local)
type PoolAttribution = {
  applicationRef: string
  candidateId: string
  candidateName: string
  poolId: string
  poolName: string
  recordedAt: string
}

type MemberSort = "default" | "joined_desc" | "joined_asc"

const DEFERRAL_STORAGE_KEY = "mc_talent_pool_deferrals_v1"
const SUPPRESSION_STORAGE_KEY = "mc_talent_pool_contactability_v1"
const JOINED_DATES_STORAGE_KEY = "mc_talent_pool_joined_dates_v1"
const MEMBERSHIP_CHANGE_STORAGE_KEY = "mc_talent_pool_membership_changes_v1"
const POOL_MOVES_STORAGE_KEY = "mc_talent_pool_moves_v1"
const POOL_GOVERNANCE_STORAGE_KEY = "mc_talent_pool_governance_v1"
const DYNAMIC_RULES_STORAGE_KEY = "mc_talent_pool_dynamic_rules_v1"
const ATTRIBUTIONS_STORAGE_KEY = "mc_talent_pool_attributions_v1"

const SUPPRESSION_TAGS = ["do-not-contact", "dnc", "unsubscribed", "suppressed", "opted-out", "opt-out"]

function loadJsonMap<T>(key: string): Record<string, T> {
  try {
    const raw = window.localStorage.getItem(key)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as unknown
    return parsed && typeof parsed === "object" ? (parsed as Record<string, T>) : {}
  } catch {
    return {}
  }
}

function saveJsonMap<T>(key: string, map: Record<string, T>) {
  try {
    window.localStorage.setItem(key, JSON.stringify(map))
  } catch {
    // Ignore storage quota errors
  }
}

function loadDeferrals(): Record<string, DeferralRecord> {
  return loadJsonMap<DeferralRecord>(DEFERRAL_STORAGE_KEY)
}

function saveDeferrals(map: Record<string, DeferralRecord>) {
  saveJsonMap(DEFERRAL_STORAGE_KEY, map)
}

export function TalentPoolsPage() {
  const { token } = useAuth()
  const [pools, setPools] = useState<Pool[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState("")
  const [creating, setCreating] = useState(false)
  const [name, setName] = useState("")
  const [description, setDescription] = useState("")
  const [toast, setToast] = useState("")
  const [selectedPoolId, setSelectedPoolId] = useState<string | null>(null)
  const [campaignTag, setCampaignTag] = useState("")
  const [selectedMemberIds, setSelectedMemberIds] = useState<Record<string, boolean>>({})
  const [confirmBulkOpen, setConfirmBulkOpen] = useState(false)
  const [deferrals, setDeferrals] = useState<Record<string, DeferralRecord>>(() => loadDeferrals())
  const [deferTarget, setDeferTarget] = useState<{ poolId: string; memberId: string; name: string } | null>(null)
  const [deferJobTitle, setDeferJobTitle] = useState("")
  const [deferReason, setDeferReason] = useState("")
  // MC-022: Contactability / suppression flags (local until backend adds consent fields)
  const [suppressions, setSuppressions] = useState<Record<string, SuppressionRecord>>(() =>
    loadJsonMap<SuppressionRecord>(SUPPRESSION_STORAGE_KEY),
  )
  // MC-027: Immutable join dates per poolId:memberId (local fallback when API lacks createdAt)
  const [joinedDates, setJoinedDates] = useState<Record<string, string>>(() =>
    loadJsonMap<string>(JOINED_DATES_STORAGE_KEY),
  )
  const [memberSort, setMemberSort] = useState<MemberSort>("default")
  // MC-030: Empty pools filter + last membership change tracking
  const [poolViewFilter, setPoolViewFilter] = useState<"all" | "empty">("all")
  const [membershipChanges, setMembershipChanges] = useState<Record<string, MembershipSnapshot>>(() =>
    loadJsonMap<MembershipSnapshot>(MEMBERSHIP_CHANGE_STORAGE_KEY),
  )
  // MC-023: Move selected members between pools (local overlay preserving original sourcing date)
  const [moveRecords, setMoveRecords] = useState<PoolMoveRecord[]>(() => {
    try {
      const raw = window.localStorage.getItem(POOL_MOVES_STORAGE_KEY)
      const parsed = raw ? (JSON.parse(raw) as unknown) : []
      return Array.isArray(parsed) ? (parsed as PoolMoveRecord[]) : []
    } catch {
      return []
    }
  })
  const [moveTargetPoolId, setMoveTargetPoolId] = useState("")
  // MC-025: Pool overlap report
  const [overlapPoolA, setOverlapPoolA] = useState("")
  const [overlapPoolB, setOverlapPoolB] = useState("")
  const [overlapConfirmed, setOverlapConfirmed] = useState("")
  // MC-026: Pool review date & owner governance
  const [governanceMap, setGovernanceMap] = useState<Record<string, PoolGovernance>>(() =>
    loadJsonMap<PoolGovernance>(POOL_GOVERNANCE_STORAGE_KEY),
  )
  const [govTarget, setGovTarget] = useState<Pool | null>(null)
  const [govOwner, setGovOwner] = useState("")
  const [govReviewDate, setGovReviewDate] = useState("")
  // MC-028: Dynamic pool saved search with explicit include/exclude overrides
  const [dynamicRules, setDynamicRules] = useState<DynamicPoolRule[]>(() => {
    try {
      const raw = window.localStorage.getItem(DYNAMIC_RULES_STORAGE_KEY)
      const parsed = raw ? (JSON.parse(raw) as unknown) : []
      return Array.isArray(parsed) ? (parsed as DynamicPoolRule[]) : []
    } catch {
      return []
    }
  })
  const [dynRuleName, setDynRuleName] = useState("")
  const [dynRuleQuery, setDynRuleQuery] = useState("")
  // MC-029: Single-source pool attribution per application
  const [attributions, setAttributions] = useState<PoolAttribution[]>(() => {
    try {
      const raw = window.localStorage.getItem(ATTRIBUTIONS_STORAGE_KEY)
      const parsed = raw ? (JSON.parse(raw) as unknown) : []
      return Array.isArray(parsed) ? (parsed as PoolAttribution[]) : []
    } catch {
      return []
    }
  })
  const [attrTarget, setAttrTarget] = useState<{
    poolId: string
    poolName: string
    candidateId: string
    candidateName: string
  } | null>(null)
  const [attrAppRef, setAttrAppRef] = useState("")
  const [attrPoolId, setAttrPoolId] = useState("")

  const saveMoves = (next: PoolMoveRecord[]) => {
    setMoveRecords(next)
    try {
      window.localStorage.setItem(POOL_MOVES_STORAGE_KEY, JSON.stringify(next))
    } catch {
      // Ignore quota errors
    }
  }

  const saveDynamicRules = (next: DynamicPoolRule[]) => {
    setDynamicRules(next)
    try {
      window.localStorage.setItem(DYNAMIC_RULES_STORAGE_KEY, JSON.stringify(next))
    } catch {
      // Ignore quota errors
    }
  }

  const saveAttributions = (next: PoolAttribution[]) => {
    setAttributions(next)
    try {
      window.localStorage.setItem(ATTRIBUTIONS_STORAGE_KEY, JSON.stringify(next))
    } catch {
      // Ignore quota errors
    }
  }

  // Unique candidate catalog across all loaded pools (for MC-028 dynamic rules & MC-029)
  const allCandidatesCatalog = useMemo(() => {
    const byId = new Map<
      string,
      Pool["members"][number]["candidate"] & { poolNames: string[]; poolIds: string[] }
    >()
    for (const p of pools) {
      for (const m of p.members || []) {
        const cid = m.candidate?.id
        if (!cid) continue
        const existing = byId.get(cid)
        if (existing) {
          if (!existing.poolIds.includes(p.id)) {
            existing.poolIds.push(p.id)
            existing.poolNames.push(p.name)
          }
        } else {
          byId.set(cid, {
            ...m.candidate,
            poolIds: [p.id],
            poolNames: [p.name],
          })
        }
      }
    }
    return Array.from(byId.values())
  }, [pools])

  // Effective members for a pool including local MC-023 moves
  const getEffectiveMembers = (pool: Pool): Array<Pool["members"][number] & { moveInfo?: PoolMoveRecord }> => {
    const movedOutIds = new Set(
      moveRecords.filter((r) => r.sourcePoolId === pool.id).map((r) => r.memberId),
    )
    const base: Array<Pool["members"][number] & { moveInfo?: PoolMoveRecord }> = (pool.members || []).filter(
      (m) => !movedOutIds.has(m.id),
    )
    const movedIn = moveRecords.filter((r) => r.targetPoolId === pool.id)
    for (const mv of movedIn) {
      if (base.some((m) => m.candidate?.id === mv.candidateId)) continue
      const srcPool = pools.find((p) => p.id === mv.sourcePoolId)
      const origMember = srcPool?.members.find((m) => m.id === mv.memberId)
      if (!origMember) continue
      base.push({
        ...origMember,
        createdAt: mv.originalSourcedAt ?? origMember.createdAt ?? null,
        moveInfo: mv,
      })
    }
    return base
  }

  const handleMoveSelectedMembers = () => {
    if (!activePool || !moveTargetPoolId || moveTargetPoolId === activePool.id) {
      setToast("Select a different destination pool before moving.")
      return
    }
    const targetPool = pools.find((p) => p.id === moveTargetPoolId)
    if (!targetPool) return
    const selected = getEffectiveMembers(activePool).filter((m) => selectedMemberIds[m.id])
    if (selected.length === 0) return
    const now = new Date().toISOString()
    const nextMoves = [...moveRecords]
    for (const m of selected) {
      const existingIdx = nextMoves.findIndex((r) => r.memberId === m.id)
      const origDate =
        m.moveInfo?.originalSourcedAt ?? getJoinedTimestamp(activePool.id, m).iso ?? now
      const origSourceId = m.moveInfo?.sourcePoolId ?? activePool.id
      const origSourceName = m.moveInfo?.sourcePoolName ?? activePool.name
      const record: PoolMoveRecord = {
        memberId: m.id,
        candidateId: m.candidate.id,
        sourcePoolId: origSourceId,
        sourcePoolName: origSourceName,
        targetPoolId: targetPool.id,
        originalSourcedAt: origDate,
        movedAt: now,
      }
      if (existingIdx >= 0) nextMoves[existingIdx] = record
      else nextMoves.push(record)
    }
    saveMoves(nextMoves)
    setSelectedMemberIds({})
    setMoveTargetPoolId("")
    setToast(
      `Moved ${selected.length} member(s) to "${targetPool.name}" preserving original sourcing date & source (local).`,
    )
  }

  const handleSaveGovernance = (e: React.FormEvent) => {
    e.preventDefault()
    if (!govTarget) return
    const next: Record<string, PoolGovernance> = {
      ...governanceMap,
      [govTarget.id]: {
        owner: govOwner.trim(),
        reviewDate: govReviewDate,
      },
    }
    setGovernanceMap(next)
    saveJsonMap(POOL_GOVERNANCE_STORAGE_KEY, next)
    setToast(`Saved review schedule for "${govTarget.name}" (local).`)
    setGovTarget(null)
  }

  const handleAddDynamicRule = (e: React.FormEvent) => {
    e.preventDefault()
    if (!dynRuleName.trim()) return
    const rule: DynamicPoolRule = {
      id: `dyn-${Date.now()}`,
      name: dynRuleName.trim(),
      query: dynRuleQuery.trim(),
      includeIds: [],
      excludeIds: [],
      lastRefreshedAt: new Date().toISOString(),
    }
    saveDynamicRules([rule, ...dynamicRules])
    setDynRuleName("")
    setDynRuleQuery("")
    setToast(`Created dynamic pool rule "${rule.name}" (local).`)
  }

  const toggleDynamicOverride = (ruleId: string, candidateId: string, kind: "include" | "exclude") => {
    const next = dynamicRules.map((r) => {
      if (r.id !== ruleId) return r
      if (kind === "exclude") {
        const excluded = r.excludeIds.includes(candidateId)
        return {
          ...r,
          excludeIds: excluded ? r.excludeIds.filter((id) => id !== candidateId) : [...r.excludeIds, candidateId],
          includeIds: r.includeIds.filter((id) => id !== candidateId),
        }
      }
      const included = r.includeIds.includes(candidateId)
      return {
        ...r,
        includeIds: included ? r.includeIds.filter((id) => id !== candidateId) : [...r.includeIds, candidateId],
        excludeIds: r.excludeIds.filter((id) => id !== candidateId),
      }
    })
    saveDynamicRules(next)
  }

  const refreshDynamicRule = (ruleId: string) => {
    const next = dynamicRules.map((r) =>
      r.id === ruleId ? { ...r, lastRefreshedAt: new Date().toISOString() } : r,
    )
    saveDynamicRules(next)
    setToast("Dynamic rule refreshed from loaded pools. Manual exclusions preserved.")
  }

  const handleSaveAttribution = (e: React.FormEvent) => {
    e.preventDefault()
    if (!attrTarget || !attrAppRef.trim() || !attrPoolId) return
    const chosenPool = pools.find((p) => p.id === attrPoolId)
    if (!chosenPool) return
    const keyRef = attrAppRef.trim()
    const filtered = attributions.filter(
      (a) => a.applicationRef.toLowerCase() !== keyRef.toLowerCase(),
    )
    const entry: PoolAttribution = {
      applicationRef: keyRef,
      candidateId: attrTarget.candidateId,
      candidateName: attrTarget.candidateName,
      poolId: chosenPool.id,
      poolName: chosenPool.name,
      recordedAt: new Date().toISOString(),
    }
    saveAttributions([entry, ...filtered])
    setAttrTarget(null)
    setAttrAppRef("")
    setToast(`Attributed "${keyRef}" strictly to "${chosenPool.name}" (1 source per application, local).`)
  }

  // MC-026: Deduplicated overdue pools grouped by owner
  const overdueByOwner = useMemo(() => {
    const today = new Date().toISOString().slice(0, 10)
    const seenPoolIds = new Set<string>()
    const groups = new Map<string, Array<{ pool: Pool; gov: PoolGovernance }>>()
    for (const p of pools) {
      const gov = governanceMap[p.id]
      if (!gov?.reviewDate || gov.reviewDate >= today) continue
      if (seenPoolIds.has(p.id)) continue
      seenPoolIds.add(p.id)
      const ownerKey = gov.owner.trim() || "Unassigned"
      const list = groups.get(ownerKey) || []
      list.push({ pool: p, gov })
      groups.set(ownerKey, list)
    }
    return Array.from(groups.entries())
  }, [pools, governanceMap])

  // MC-025: Overlap computation between Pool A and Pool B
  const overlapStats = useMemo(() => {
    const a = pools.find((p) => p.id === overlapPoolA)
    const b = pools.find((p) => p.id === overlapPoolB)
    if (!a || !b || a.id === b.id) return null
    const aMembers = getEffectiveMembers(a)
    const bMembers = getEffectiveMembers(b)
    const aIds = new Set(aMembers.map((m) => m.candidate.id))
    const bIds = new Set(bMembers.map((m) => m.candidate.id))
    const sharedIds = Array.from(aIds).filter((id) => bIds.has(id))
    const uniqueCount = new Set([...aIds, ...bIds]).size
    return {
      poolAName: a.name,
      poolBName: b.name,
      aCount: aIds.size,
      bCount: bIds.size,
      sharedCount: sharedIds.length,
      uniqueCount,
      onlyACount: aIds.size - sharedIds.length,
      onlyBCount: bIds.size - sharedIds.length,
    }
  }, [pools, overlapPoolA, overlapPoolB, moveRecords])

  const getSuppressionReason = (poolId: string, member: Pool["members"][number]): string | null => {
    const manual = suppressions[`${poolId}:${member.id}`]
    if (manual?.suppressed) return manual.reason || "Suppressed (local)"
    if (!member.candidate?.user?.email?.trim()) return "No email channel"
    const tagMatch = (member.tags || []).find((t) =>
      SUPPRESSION_TAGS.some((kw) => t.toLowerCase().includes(kw)),
    )
    if (tagMatch) return `Tag: ${tagMatch}`
    return null
  }

  const toggleMemberSuppression = (poolId: string, member: Pool["members"][number]) => {
    const key = `${poolId}:${member.id}`
    const current = suppressions[key]
    const nextSuppressed = !(current?.suppressed)
    const next: Record<string, SuppressionRecord> = {
      ...suppressions,
      [key]: {
        suppressed: nextSuppressed,
        reason: nextSuppressed ? "Opted out / suppressed (local)" : "",
        updatedAt: new Date().toISOString(),
      },
    }
    setSuppressions(next)
    saveJsonMap(SUPPRESSION_STORAGE_KEY, next)
    setToast(
      nextSuppressed
        ? `Marked ${member.candidate?.user?.fullName || "candidate"} as suppressed (local consent check).`
        : `Restored ${member.candidate?.user?.fullName || "candidate"} to reachable.`,
    )
  }

  const getJoinedTimestamp = (poolId: string, member: Pool["members"][number]): { iso: string | null; isLocal: boolean } => {
    if (member.createdAt) return { iso: member.createdAt, isLocal: false }
    const recorded = joinedDates[`${poolId}:${member.id}`]
    return { iso: recorded ?? null, isLocal: Boolean(recorded) }
  }

  const openDeferModal = (poolId: string, member: Pool["members"][number]) => {
    const existing = deferrals[`${poolId}:${member.id}`]
    setDeferTarget({
      poolId,
      memberId: member.id,
      name: member.candidate?.user?.fullName || "Candidate",
    })
    setDeferJobTitle(existing?.jobTitle ?? "")
    setDeferReason(existing?.reason ?? "")
  }

  const handleSaveDeferral = (e: React.FormEvent) => {
    e.preventDefault()
    if (!deferTarget || !deferJobTitle.trim() || !deferReason.trim()) return
    const key = `${deferTarget.poolId}:${deferTarget.memberId}`
    const next = {
      ...deferrals,
      [key]: {
        jobTitle: deferJobTitle.trim(),
        reason: deferReason.trim(),
        recordedAt: new Date().toISOString(),
      },
    }
    setDeferrals(next)
    saveDeferrals(next)
    setToast(`Saved job-specific deferral reason for ${deferTarget.name} (stored locally in this browser).`)
    setDeferTarget(null)
  }

  const activePool = useMemo(
    () => pools.find((p) => p.id === selectedPoolId) ?? null,
    [pools, selectedPoolId],
  )

  const normalizedCampaign = campaignTag.trim().toLowerCase()
  const memberHasCampaign = (member: Pool["members"][number]) => {
    if (!normalizedCampaign) return false
    const tagHit = (member.tags || []).some((t) => t.toLowerCase().includes(normalizedCampaign))
    const noteHit = (member.note || "").toLowerCase().includes(normalizedCampaign)
    return tagHit || noteHit
  }

  const bulkSummary = useMemo(() => {
    if (!activePool) return { selected: [] as Pool["members"], alreadyContacted: [] as Pool["members"], ready: [] as Pool["members"] }
    const selected = activePool.members.filter((m) => selectedMemberIds[m.id])
    const alreadyContacted = selected.filter(memberHasCampaign)
    const ready = selected.filter((m) => !memberHasCampaign(m))
    return { selected, alreadyContacted, ready }
  }, [activePool, selectedMemberIds, normalizedCampaign])

  const headers: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {}

  const loadPools = async (isCancelled?: () => boolean) => {
    if (!isCancelled?.()) {
      setLoading(true)
      setLoadError("")
    }
    try {
      const res = await fetch("/api/talent-pools", {
        credentials: "include",
        headers,
        signal: AbortSignal.timeout(20000),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || `Failed to load talent pools (HTTP ${res.status})`)
      if (isCancelled?.()) return
      const loadedPools = Array.isArray(data.pools) ? (data.pools as Pool[]) : []
      setPools(loadedPools)

      // MC-027: Capture first-seen join dates without ever overwriting existing entries
      setJoinedDates((prev) => {
        let changed = false
        const next = { ...prev }
        const now = new Date().toISOString()
        for (const p of loadedPools) {
          for (const m of p.members || []) {
            if (m.createdAt) continue
            const k = `${p.id}:${m.id}`
            if (!next[k]) {
              next[k] = now
              changed = true
            }
          }
        }
        if (changed) saveJsonMap(JOINED_DATES_STORAGE_KEY, next)
        return changed ? next : prev
      })

      // MC-030: Track last membership count change per pool
      setMembershipChanges((prev) => {
        let changed = false
        const next = { ...prev }
        const now = new Date().toISOString()
        for (const p of loadedPools) {
          const count = (p.members || []).length
          const existing = next[p.id]
          if (!existing) {
            next[p.id] = {
              lastCount: count,
              lastChangedAt: p.updatedAt ?? null,
            }
            changed = true
          } else if (existing.lastCount !== count) {
            next[p.id] = { lastCount: count, lastChangedAt: now }
            changed = true
          }
        }
        if (changed) saveJsonMap(MEMBERSHIP_CHANGE_STORAGE_KEY, next)
        return changed ? next : prev
      })
    } catch (err) {
      if (isCancelled?.()) return
      setLoadError(err instanceof Error ? err.message : "Could not load talent pools.")
    } finally {
      if (!isCancelled?.()) setLoading(false)
    }
  }

  useEffect(() => {
    let cancelled = false
    void loadPools(() => cancelled)
    return () => {
      cancelled = true
    }
  }, [token])

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!name.trim() || creating) return
    setCreating(true)
    try {
      const res = await fetch("/api/talent-pools", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify({ name: name.trim(), description: description.trim() }),
        signal: AbortSignal.timeout(20000),
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) {
        setToast(body.error || "Could not create talent pool.")
        return
      }
      setName("")
      setDescription("")
      setToast("Talent pool created.")
      void loadPools()
    } catch {
      setToast("Network error while creating talent pool.")
    } finally {
      setCreating(false)
    }
  }

  return (
    <div className="space-y-6 max-w-6xl mx-auto px-4 py-2">
      <div className="border-b border-gray-200/80 pb-4">
        <h1 className="text-2xl font-extrabold tracking-tight text-gray-900">Talent Pools</h1>
        <p className="text-xs text-gray-500 mt-1">
          Organize silver-medalists and passive candidates into persistent, searchable pools.
        </p>
      </div>
      {loadError && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-800" role="alert">
          {loadError}
        </div>
      )}

      {toast && (
        <div className="rounded-xl bg-sky-50 border border-sky-200 px-4 py-2.5 text-xs font-medium text-sky-900 flex justify-between">
          <span>{toast}</span>
          <button type="button" onClick={() => setToast("")} className="font-bold cursor-pointer">×</button>
        </div>
      )}

      <Card className="p-5">
        <form onSubmit={handleCreate} className="grid grid-cols-1 md:grid-cols-3 gap-3 items-end">
          <label className="text-xs font-bold text-gray-700">
            Pool Name
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Senior React Silver Medalists" required />
          </label>
          <label className="text-xs font-bold text-gray-700">
            Description
            <Input value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Optional criteria or target quarter" />
          </label>
          <Button type="submit" disabled={creating}>
            <FolderPlus size={14} /> {creating ? "Creating..." : "Create Pool"}
          </Button>
        </form>
      </Card>

      {/* MC-026: Overdue Pool Review Queue (deduplicated per pool & owner) */}
      {overdueByOwner.length > 0 && (
        <Card className="p-4 border-amber-300 bg-amber-50/70 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-xs font-bold text-amber-950 uppercase tracking-wider">
              Overdue Pool Reviews (MC-026 · Local)
            </h2>
            <Badge tone="amber">
              {overdueByOwner.reduce((sum, [, items]) => sum + items.length, 0)} overdue pool(s)
            </Badge>
          </div>
          <div className="grid gap-2 md:grid-cols-2">
            {overdueByOwner.map(([owner, items]) => (
              <div key={owner} className="rounded-lg border border-amber-200 bg-white p-2.5 text-xs space-y-1">
                <strong className="text-gray-900">Owner: {owner}</strong>
                <ul className="space-y-0.5 text-gray-700">
                  {items.map(({ pool, gov }) => (
                    <li key={pool.id} className="flex items-center justify-between gap-2">
                      <span>{pool.name}</span>
                      <span className="text-[11px] font-mono text-amber-800">Due {gov.reviewDate}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </Card>
      )}

      {loading ? (
        <Card className="p-8 text-center text-sm text-gray-500">Loading talent pools...</Card>
      ) : pools.length === 0 ? (
        <EmptyState
          icon={<Users size={28} />}
          title="No talent pools yet"
          description="Create a pool above to organize promising candidates for future roles."
        />
      ) : (
        <div className="space-y-4">
          {(() => {
            const emptyPools = pools.filter((p) => p.members.length === 0)
            const visiblePools = poolViewFilter === "empty" ? emptyPools : pools
            return (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      variant={poolViewFilter === "all" ? "primary" : "secondary"}
                      className="h-8 text-xs"
                      onClick={() => setPoolViewFilter("all")}
                    >
                      All Pools ({pools.length})
                    </Button>
                    <Button
                      type="button"
                      variant={poolViewFilter === "empty" ? "primary" : "secondary"}
                      className="h-8 text-xs"
                      onClick={() => setPoolViewFilter("empty")}
                    >
                      Empty Pools ({emptyPools.length})
                    </Button>
                  </div>
                  {poolViewFilter === "empty" && (
                    <span className="text-[11px] text-gray-500">
                      Showing pools with 0 members and their last recorded membership change.
                    </span>
                  )}
                </div>

                {visiblePools.length === 0 ? (
                  <Card className="p-6 text-center text-xs text-gray-500">
                    No empty pools found. Every pool currently has at least one member.
                  </Card>
                ) : (
                  <div className="grid gap-4 md:grid-cols-2">
                    {visiblePools.map((pool) => {
                      const isSelected = selectedPoolId === pool.id
                      const suppressedCount = pool.members.filter((m) =>
                        Boolean(getSuppressionReason(pool.id, m)),
                      ).length
                      const reachableCount = Math.max(0, pool.members.length - suppressedCount)
                      const lastChange = membershipChanges[pool.id]?.lastChangedAt || pool.updatedAt || null
                      return (
                        <Card
                          key={pool.id}
                          className={`p-5 space-y-3 transition ${isSelected ? "ring-2 ring-sky-500 border-sky-300" : ""}`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <h3 className="text-base font-bold text-gray-900">{pool.name}</h3>
                            <div className="flex items-center gap-1.5">
                              <Badge tone="blue">{pool.members.length} members</Badge>
                              {pool.members.length > 0 && (
                                <Badge tone={suppressedCount > 0 ? "amber" : "green"}>
                                  {reachableCount} reachable
                                </Badge>
                              )}
                            </div>
                          </div>
                          {pool.description && <p className="text-xs text-gray-600">{pool.description}</p>}
                          {pool.members.length > 0 && suppressedCount > 0 && (
                            <p className="text-[11px] text-amber-800">
                              {reachableCount} of {pool.members.length} contactable after consent &amp; channel checks ({suppressedCount} suppressed/missing channel).
                            </p>
                          )}
                          {pool.members.length === 0 && (
                            <p className="text-[11px] text-gray-500">
                              Last membership change:{" "}
                              <strong>
                                {lastChange
                                  ? new Date(lastChange).toLocaleDateString("en-IN", {
                                      day: "2-digit",
                                      month: "short",
                                      year: "numeric",
                                    })
                                  : "No membership change recorded yet"}
                              </strong>
                            </p>
                          )}
                          <div className="flex items-center justify-between pt-1">
                            <Button
                              variant="secondary"
                              className="h-8 text-xs"
                              onClick={() => {
                                const existing = governanceMap[pool.id]
                                setGovTarget(pool)
                                setGovOwner(existing?.owner ?? "")
                                setGovReviewDate(existing?.reviewDate ?? "")
                              }}
                            >
                              {governanceMap[pool.id]?.reviewDate ? `Review: ${governanceMap[pool.id].reviewDate}` : "Set Review"}
                            </Button>
                            <Button
                              variant="secondary"
                              className="h-8 text-xs"
                              onClick={() => {
                                setSelectedPoolId(isSelected ? null : pool.id)
                                setSelectedMemberIds({})
                              }}
                            >
                              {isSelected ? "Hide Members" : "Review Members & Bulk Check"}
                            </Button>
                          </div>
                        </Card>
                      )
                    })}
                  </div>
                )}
              </>
            )
          })()}

          {activePool && (
            <Card className="p-5 space-y-4">
              {(() => {
                const effectiveMembers = getEffectiveMembers(activePool)
                const suppressedCount = effectiveMembers.filter((m) =>
                  Boolean(getSuppressionReason(activePool.id, m)),
                ).length
                const reachableCount = Math.max(0, effectiveMembers.length - suppressedCount)
                const sortedMembers = [...effectiveMembers]
                if (memberSort !== "default") {
                  sortedMembers.sort((a, b) => {
                    const ta = getJoinedTimestamp(activePool.id, a).iso
                    const tb = getJoinedTimestamp(activePool.id, b).iso
                    const na = ta ? Date.parse(ta) : 0
                    const nb = tb ? Date.parse(tb) : 0
                    const diff = memberSort === "joined_desc" ? nb - na : na - nb
                    return diff !== 0 ? diff : a.id.localeCompare(b.id)
                  })
                }
                const selectedForMoveCount = effectiveMembers.filter((m) => selectedMemberIds[m.id]).length
                return (
                  <>
                    <div className="flex flex-col md:flex-row md:items-end justify-between gap-3 border-b border-gray-100 pb-3">
                      <div>
                        <h2 className="text-sm font-bold text-gray-900">{activePool.name} — Members</h2>
                        <p className="text-xs text-gray-500 mt-0.5">
                          Check selected members against existing tags and notes before starting a bulk campaign action.
                        </p>
                        {activePool.members.length > 0 && (
                          <div className="flex flex-wrap items-center gap-2 mt-2 text-[11px]">
                            <Badge tone="green">{reachableCount} reachable</Badge>
                            <Badge tone={suppressedCount > 0 ? "amber" : "neutral"}>
                              {suppressedCount} suppressed / unreachable
                            </Badge>
                            <span className="text-gray-400">
                              Manual suppression flags are stored locally in this browser.
                            </span>
                          </div>
                        )}
                      </div>
                      <div className="flex flex-wrap items-end gap-2">
                        <label className="text-xs font-semibold text-gray-700">
                          Sort Members
                          <select
                            value={memberSort}
                            onChange={(e) => setMemberSort(e.target.value as MemberSort)}
                            className="input mt-1 h-9 text-xs"
                          >
                            <option value="default">Default order</option>
                            <option value="joined_desc">Joined pool (newest first)</option>
                            <option value="joined_asc">Joined pool (oldest first)</option>
                          </select>
                        </label>
                        <label className="text-xs font-semibold text-gray-700">
                          Campaign Name / Tag
                          <Input
                            value={campaignTag}
                            onChange={(e) => setCampaignTag(e.target.value)}
                            placeholder="e.g. q4-react-outreach"
                            className="mt-1 h-9 text-xs w-48"
                          />
                        </label>
                        <Button
                          variant="secondary"
                          className="h-9 text-xs"
                          disabled={activePool.members.length === 0}
                          onClick={() => {
                            const next: Record<string, boolean> = {}
                            const allChecked = activePool.members.every((m) => selectedMemberIds[m.id])
                            if (!allChecked) {
                              for (const m of activePool.members) next[m.id] = true
                            }
                            setSelectedMemberIds(next)
                          }}
                        >
                          {activePool.members.length > 0 && activePool.members.every((m) => selectedMemberIds[m.id])
                            ? "Clear Selection"
                            : "Select All"}
                        </Button>
                        <Button
                          className="h-9 text-xs"
                          disabled={bulkSummary.selected.length === 0}
                          onClick={() => setConfirmBulkOpen(true)}
                        >
                          Review Bulk Action ({bulkSummary.selected.length})
                        </Button>
                        {pools.length > 1 && (
                          <div className="flex items-center gap-1.5">
                            <select
                              aria-label="Destination pool for move"
                              value={moveTargetPoolId}
                              onChange={(e) => setMoveTargetPoolId(e.target.value)}
                              className="input h-9 text-xs"
                            >
                              <option value="">Move to pool...</option>
                              {pools
                                .filter((p) => p.id !== activePool.id)
                                .map((p) => (
                                  <option key={p.id} value={p.id}>
                                    {p.name}
                                  </option>
                                ))}
                            </select>
                            <Button
                              type="button"
                              variant="secondary"
                              className="h-9 text-xs"
                              disabled={!moveTargetPoolId || selectedForMoveCount === 0}
                              onClick={handleMoveSelectedMembers}
                            >
                              Move ({selectedForMoveCount})
                            </Button>
                          </div>
                        )}
                      </div>
                    </div>

                    {activePool.members.length === 0 ? (
                      <p className="text-xs text-gray-500">
                        No members in this pool yet.
                        {(() => {
                          const lastChange = membershipChanges[activePool.id]?.lastChangedAt || activePool.updatedAt
                          return lastChange
                            ? ` Last membership change: ${new Date(lastChange).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })}.`
                            : ""
                        })()}
                      </p>
                    ) : (
                      <div className="divide-y divide-gray-100">
                        {sortedMembers.map((member) => {
                          const matched = memberHasCampaign(member)
                          const deferral = deferrals[`${activePool.id}:${member.id}`]
                          const suppressionReason = getSuppressionReason(activePool.id, member)
                          const manualSuppressed = Boolean(suppressions[`${activePool.id}:${member.id}`]?.suppressed)
                          const joined = getJoinedTimestamp(activePool.id, member)
                          return (
                            <div
                              key={member.id}
                              className="py-3 flex flex-col sm:flex-row sm:items-start justify-between gap-3"
                            >
                              <label className="flex items-start gap-2.5 cursor-pointer flex-1">
                                <input
                                  type="checkbox"
                                  className="mt-1"
                                  checked={Boolean(selectedMemberIds[member.id])}
                                  onChange={(e) =>
                                    setSelectedMemberIds((prev) => ({
                                      ...prev,
                                      [member.id]: e.target.checked,
                                    }))
                                  }
                                />
                                <div>
                                  <div className="flex flex-wrap items-center gap-2">
                                    <strong className="text-sm text-gray-900">
                                      {member.candidate?.user?.fullName || "Candidate"}
                                    </strong>
                                    {suppressionReason ? (
                                      <Badge tone="amber">Suppressed: {suppressionReason}</Badge>
                                    ) : (
                                      <Badge tone="green">Reachable</Badge>
                                    )}
                                    {joined.iso && (
                                      <span className="text-[10px] text-gray-400">
                                        {member.moveInfo ? "Originally sourced " : "Joined "}
                                        {new Date(joined.iso).toLocaleDateString("en-IN", {
                                          day: "2-digit",
                                          month: "short",
                                          year: "numeric",
                                        })}
                                        {joined.isLocal ? " (local)" : ""}
                                      </span>
                                    )}
                                    {member.moveInfo && (
                                      <Badge tone="blue">
                                        Moved from {member.moveInfo.sourcePoolName} (local)
                                      </Badge>
                                    )}
                                    {matched && (
                                      <Badge tone="amber">
                                        <AlertTriangle size={11} className="inline mr-1" />
                                        Already tagged for &ldquo;{campaignTag.trim()}&rdquo;
                                      </Badge>
                                    )}
                                  </div>
                                  <p className="text-xs text-gray-500">
                                    {member.candidate?.headline || member.candidate?.user?.email || ""}
                                    {member.candidate?.city ? ` · ${member.candidate.city}` : ""}
                                  </p>
                                  {deferral && (
                                    <div className="mt-1.5 rounded-lg border border-sky-200 bg-sky-50 px-2.5 py-1.5 text-[11px] text-sky-900">
                                      <span className="font-semibold">Deferred from {deferral.jobTitle}:</span>{" "}
                                      {deferral.reason}{" "}
                                      <span className="text-sky-700/80">
                                        · {new Date(deferral.recordedAt).toLocaleDateString()} (local note)
                                      </span>
                                    </div>
                                  )}
                                  {member.tags?.length > 0 && (
                                    <div className="flex flex-wrap gap-1 mt-1">
                                      {member.tags.map((tag) => (
                                        <Badge key={tag} tone="neutral">{tag}</Badge>
                                      ))}
                                    </div>
                                  )}
                                  {member.note && (
                                    <p className="text-[11px] text-gray-500 mt-1">Note: {member.note}</p>
                                  )}
                                </div>
                              </label>
                              <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                                <Button
                                  type="button"
                                  variant="secondary"
                                  className="h-8 text-xs"
                                  onClick={() => {
                                    setAttrTarget({
                                      poolId: activePool.id,
                                      poolName: activePool.name,
                                      candidateId: member.candidate.id,
                                      candidateName: member.candidate?.user?.fullName || "Candidate",
                                    })
                                    setAttrAppRef("")
                                    setAttrPoolId(activePool.id)
                                  }}
                                >
                                  Attribute App
                                </Button>
                                <Button
                                  type="button"
                                  variant="secondary"
                                  className="h-8 text-xs"
                                  onClick={() => toggleMemberSuppression(activePool.id, member)}
                                >
                                  {manualSuppressed ? "Restore Reachable" : "Suppress Contact"}
                                </Button>
                                <Button
                                  type="button"
                                  variant="secondary"
                                  className="h-8 text-xs"
                                  onClick={() => openDeferModal(activePool.id, member)}
                                >
                                  {deferral ? "Edit Deferral Reason" : "Deferral Reason"}
                                </Button>
                              </div>
                            </div>
                          )
                        })}
                      </div>
                    )}
                  </>
                )
              })()}
            </Card>
          )}

          {/* MC-025: Pool Overlap Report */}
          {pools.length >= 2 && (
            <Card className="p-5 space-y-3">
              <div className="border-b border-gray-100 pb-2">
                <h2 className="text-sm font-bold text-gray-900">Pool Overlap Report (MC-025 · Local Preview)</h2>
                <p className="text-xs text-gray-500">
                  Compare two pools before combining them to verify exact unique profiles and shared memberships.
                </p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="text-xs font-semibold text-gray-700">
                  Pool A
                  <select
                    value={overlapPoolA}
                    onChange={(e) => {
                      setOverlapPoolA(e.target.value)
                      setOverlapConfirmed("")
                    }}
                    className="input mt-1 w-full h-9 text-xs"
                  >
                    <option value="">Select first pool...</option>
                    {pools.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({getEffectiveMembers(p).length})
                      </option>
                    ))}
                  </select>
                </label>
                <label className="text-xs font-semibold text-gray-700">
                  Pool B
                  <select
                    value={overlapPoolB}
                    onChange={(e) => {
                      setOverlapPoolB(e.target.value)
                      setOverlapConfirmed("")
                    }}
                    className="input mt-1 w-full h-9 text-xs"
                  >
                    <option value="">Select second pool...</option>
                    {pools.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({getEffectiveMembers(p).length})
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              {overlapStats && (
                <div className="rounded-xl border border-gray-200 bg-gray-50 p-3 space-y-2 text-xs">
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    <div>
                      <span className="text-gray-500 block">Only in {overlapStats.poolAName}</span>
                      <strong className="text-base text-gray-900">{overlapStats.onlyACount}</strong>
                    </div>
                    <div>
                      <span className="text-gray-500 block">Shared Memberships</span>
                      <strong className="text-base text-amber-700">{overlapStats.sharedCount}</strong>
                    </div>
                    <div>
                      <span className="text-gray-500 block">Only in {overlapStats.poolBName}</span>
                      <strong className="text-base text-gray-900">{overlapStats.onlyBCount}</strong>
                    </div>
                    <div>
                      <span className="text-gray-500 block">Combined Unique Profiles</span>
                      <strong className="text-base text-emerald-700">{overlapStats.uniqueCount}</strong>
                    </div>
                  </div>
                  <div className="flex items-center justify-between gap-2 pt-1">
                    <span className="text-[11px] text-gray-500">
                      {overlapConfirmed || "Preview counts match the deduplicated merge total."}
                    </span>
                    <Button
                      type="button"
                      variant="secondary"
                      className="h-8 text-xs"
                      onClick={() =>
                        setOverlapConfirmed(
                          `Verified combine plan: ${overlapStats.uniqueCount} unique profiles (${overlapStats.sharedCount} shared).`,
                        )
                      }
                    >
                      Confirm Merge Count
                    </Button>
                  </div>
                </div>
              )}
            </Card>
          )}

          {/* MC-028: Dynamic Pool Rules with Include / Exclude Overrides */}
          <Card className="p-5 space-y-3">
            <div className="border-b border-gray-100 pb-2">
              <h2 className="text-sm font-bold text-gray-900">Dynamic Pools &amp; Overrides (MC-028 · Local)</h2>
              <p className="text-xs text-gray-500">
                Build a dynamic pool from loaded candidates with keyword matching. Manual exclusions survive every refresh.
              </p>
            </div>
            <form onSubmit={handleAddDynamicRule} className="grid grid-cols-1 sm:grid-cols-3 gap-2 items-end">
              <label className="text-xs font-semibold text-gray-700">
                Dynamic Pool Name
                <Input
                  value={dynRuleName}
                  onChange={(e) => setDynRuleName(e.target.value)}
                  placeholder="e.g. Bengaluru Frontend"
                  className="mt-1 h-9 text-xs"
                  required
                />
              </label>
              <label className="text-xs font-semibold text-gray-700">
                Saved Search Keywords
                <Input
                  value={dynRuleQuery}
                  onChange={(e) => setDynRuleQuery(e.target.value)}
                  placeholder="e.g. React, Bengaluru"
                  className="mt-1 h-9 text-xs"
                />
              </label>
              <Button type="submit" className="h-9 text-xs" disabled={!dynRuleName.trim()}>
                Save Dynamic Rule
              </Button>
            </form>
            {dynamicRules.length > 0 && (
              <div className="space-y-3">
                {dynamicRules.map((rule) => {
                  const q = rule.query.trim().toLowerCase()
                  const matched = allCandidatesCatalog.filter((c) => {
                    if (rule.excludeIds.includes(c.id)) return false
                    if (rule.includeIds.includes(c.id)) return true
                    if (!q) return true
                    const hay = `${c.user?.fullName || ""} ${c.headline || ""} ${c.city || ""}`.toLowerCase()
                    return hay.includes(q)
                  })
                  const excludedCandidates = allCandidatesCatalog.filter((c) =>
                    rule.excludeIds.includes(c.id),
                  )
                  return (
                    <div key={rule.id} className="rounded-xl border border-gray-200 bg-gray-50 p-3 space-y-2 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <strong className="text-gray-900">{rule.name}</strong>
                          <span className="text-gray-500">
                            {" "}
                            · Query: &ldquo;{rule.query || "all loaded candidates"}&rdquo; ·{" "}
                            {matched.length} active, {rule.excludeIds.length} excluded
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <Button
                            type="button"
                            variant="secondary"
                            className="h-7 text-[11px] px-2"
                            onClick={() => refreshDynamicRule(rule.id)}
                          >
                            Refresh Rule
                          </Button>
                          <Button
                            type="button"
                            variant="secondary"
                            className="h-7 text-[11px] px-2"
                            onClick={() => saveDynamicRules(dynamicRules.filter((r) => r.id !== rule.id))}
                          >
                            Delete
                          </Button>
                        </div>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {matched.map((c) => (
                          <span
                            key={c.id}
                            className="inline-flex items-center gap-1 rounded-full bg-white border border-gray-200 px-2 py-0.5 text-[11px]"
                          >
                            {c.user?.fullName || "Candidate"}
                            <button
                              type="button"
                              className="text-rose-600 font-bold cursor-pointer"
                              title="Exclude from dynamic pool"
                              onClick={() => toggleDynamicOverride(rule.id, c.id, "exclude")}
                            >
                              ×
                            </button>
                          </span>
                        ))}
                        {excludedCandidates.map((c) => (
                          <span
                            key={`ex-${c.id}`}
                            className="inline-flex items-center gap-1 rounded-full bg-rose-50 border border-rose-200 px-2 py-0.5 text-[11px] text-rose-800 line-through"
                          >
                            {c.user?.fullName || "Candidate"}
                            <button
                              type="button"
                              className="text-emerald-700 font-bold no-underline cursor-pointer"
                              title="Restore candidate"
                              onClick={() => toggleDynamicOverride(rule.id, c.id, "exclude")}
                            >
                              +
                            </button>
                          </span>
                        ))}
                      </div>
                      <span className="block text-[10px] text-gray-400">
                        Last refreshed: {new Date(rule.lastRefreshedAt).toLocaleString("en-IN")}
                      </span>
                    </div>
                  )
                })}
              </div>
            )}
          </Card>

          {/* MC-029: Single-Source Pool Attribution Report */}
          {attributions.length > 0 && (
            <Card className="p-5 space-y-3">
              <div className="border-b border-gray-100 pb-2 flex items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-bold text-gray-900">Application Pool Attribution (MC-029 · Local)</h2>
                  <p className="text-xs text-gray-500">
                    Each application contributes to exactly one attributed pool source.
                  </p>
                </div>
                <Badge tone="blue">{attributions.length} attributed app(s)</Badge>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                {Array.from(
                  attributions.reduce((map, a) => {
                    map.set(a.poolName, (map.get(a.poolName) || 0) + 1)
                    return map
                  }, new Map<string, number>()),
                ).map(([poolName, count]) => (
                  <div key={poolName} className="rounded-lg border border-gray-200 bg-gray-50 p-2.5">
                    <span className="text-gray-600 block truncate">{poolName}</span>
                    <strong className="text-base text-gray-900">{count}</strong>
                  </div>
                ))}
              </div>
              <div className="divide-y divide-gray-100 text-xs">
                {attributions.map((a) => (
                  <div key={a.applicationRef} className="py-1.5 flex flex-wrap items-center justify-between gap-2">
                    <span>
                      <strong>{a.applicationRef}</strong> · {a.candidateName}
                    </span>
                    <Badge tone="green">Source: {a.poolName}</Badge>
                  </div>
                ))}
              </div>
            </Card>
          )}
        </div>
      )}

      <Modal
        open={confirmBulkOpen}
        onClose={() => setConfirmBulkOpen(false)}
        title="Confirm Bulk Pool Action"
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirmBulkOpen(false)}>
              Cancel
            </Button>
            <Button
              onClick={() => {
                setConfirmBulkOpen(false)
                setToast(
                  bulkSummary.alreadyContacted.length > 0
                    ? `Checked ${bulkSummary.selected.length} member(s): ${bulkSummary.alreadyContacted.length} previously matched "${campaignTag.trim()}" and ${bulkSummary.ready.length} with no prior match.`
                    : `Confirmed selection of ${bulkSummary.ready.length} member(s).`,
                )
              }}
            >
              Acknowledge Selection
            </Button>
          </>
        }
      >
        <div className="space-y-4 text-xs text-gray-700">
          <p>
            Checking <strong>{bulkSummary.selected.length}</strong> selected member(s) from{" "}
            <strong>{activePool?.name}</strong>
            {campaignTag.trim() ? (
              <> against campaign tag/note <strong>&ldquo;{campaignTag.trim()}&rdquo;</strong>.</>
            ) : (
              <> (enter a campaign tag to flag previously contacted members).</>
            )}
          </p>

          {bulkSummary.alreadyContacted.length > 0 && (
            <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 space-y-2" role="alert">
              <div className="flex items-center gap-1.5 font-bold text-amber-900">
                <AlertTriangle size={14} />
                Already contacted / tagged ({bulkSummary.alreadyContacted.length})
              </div>
              <ul className="space-y-1 text-amber-900">
                {bulkSummary.alreadyContacted.map((m) => (
                  <li key={m.id} className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold">{m.candidate?.user?.fullName || "Candidate"}</span>
                    <span className="text-[11px] text-amber-800">
                      {[...(m.tags || []), m.note].filter(Boolean).join(" · ")}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="rounded-xl border border-gray-200 bg-gray-50 p-3 space-y-1.5">
            <div className="font-bold text-gray-900">
              No prior match in tags/notes ({bulkSummary.ready.length})
            </div>
            {bulkSummary.ready.length === 0 ? (
              <p className="text-gray-500">All selected members matched the entered campaign.</p>
            ) : (
              <ul className="space-y-1 text-gray-700">
                {bulkSummary.ready.map((m) => (
                  <li key={m.id}>{m.candidate?.user?.fullName || "Candidate"}</li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </Modal>

      <Modal
        open={Boolean(deferTarget)}
        onClose={() => setDeferTarget(null)}
        title={`Job-Specific Deferral Reason · ${deferTarget?.name || ""}`}
        footer={
          <>
            <Button variant="secondary" onClick={() => setDeferTarget(null)}>
              Cancel
            </Button>
            <Button
              type="submit"
              form="deferral-reason-form"
              disabled={!deferJobTitle.trim() || !deferReason.trim()}
            >
              Save Deferral Reason
            </Button>
          </>
        }
      >
        <form id="deferral-reason-form" onSubmit={handleSaveDeferral} className="space-y-3 text-xs text-gray-700">
          <p className="text-gray-500">
            Record which role this candidate was deferred from and why, so later reviewers have context. Saved locally in this browser until backend pool metadata supports deferral fields.
          </p>
          <label className="block font-semibold text-gray-800">
            Deferred From Job
            <Input
              value={deferJobTitle}
              onChange={(e) => setDeferJobTitle(e.target.value)}
              placeholder="e.g. Senior React Engineer"
              className="mt-1"
              required
            />
          </label>
          <label className="block font-semibold text-gray-800">
            Reason for Deferral
            <textarea
              className="input mt-1 w-full min-h-[84px] py-2 text-xs"
              value={deferReason}
              onChange={(e) => setDeferReason(e.target.value)}
              placeholder="e.g. Strong technical fit; role paused due to Q3 budget freeze"
              required
            />
          </label>
        </form>
      </Modal>
      <Modal
        open={Boolean(govTarget)}
        onClose={() => setGovTarget(null)}
        title={`Pool Review Schedule · ${govTarget?.name || ""}`}
        footer={
          <>
            <Button variant="secondary" onClick={() => setGovTarget(null)}>
              Cancel
            </Button>
            <Button type="submit" form="pool-governance-form">
              Save Schedule
            </Button>
          </>
        }
      >
        <form id="pool-governance-form" onSubmit={handleSaveGovernance} className="space-y-3 text-xs text-gray-700">
          <p className="text-gray-500">
            Assign a review date and named owner responsible for confirming relevance (stored locally in this browser).
          </p>
          <label className="block font-semibold text-gray-800">
            Owner Name
            <Input
              value={govOwner}
              onChange={(e) => setGovOwner(e.target.value)}
              placeholder="e.g. Priya Sharma"
              className="mt-1"
              required
            />
          </label>
          <label className="block font-semibold text-gray-800">
            Next Review Date
            <Input
              type="date"
              value={govReviewDate}
              onChange={(e) => setGovReviewDate(e.target.value)}
              className="mt-1"
              required
            />
          </label>
        </form>
      </Modal>

      <Modal
        open={Boolean(attrTarget)}
        onClose={() => setAttrTarget(null)}
        title={`Attribute Application · ${attrTarget?.candidateName || ""}`}
        footer={
          <>
            <Button variant="secondary" onClick={() => setAttrTarget(null)}>
              Cancel
            </Button>
            <Button type="submit" form="pool-attribution-form" disabled={!attrAppRef.trim() || !attrPoolId}>
              Save Attribution
            </Button>
          </>
        }
      >
        <form id="pool-attribution-form" onSubmit={handleSaveAttribution} className="space-y-3 text-xs text-gray-700">
          <p className="text-gray-500">
            Choose the single pool that led to this application. Re-saving the same application ID replaces the prior source so totals are never double-counted (local).
          </p>
          <label className="block font-semibold text-gray-800">
            Application ID / Reference
            <Input
              value={attrAppRef}
              onChange={(e) => setAttrAppRef(e.target.value)}
              placeholder="e.g. APP-2041"
              className="mt-1"
              required
            />
          </label>
          <label className="block font-semibold text-gray-800">
            Attributed Pool Source
            <select
              value={attrPoolId}
              onChange={(e) => setAttrPoolId(e.target.value)}
              className="input mt-1 w-full h-9 text-xs"
              required
            >
              {pools.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
        </form>
      </Modal>
    </div>
  )
}
