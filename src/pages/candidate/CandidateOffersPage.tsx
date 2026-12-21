import { useEffect, useState } from "react"
import { CheckCircle2 } from "lucide-react"
import { Badge, Button, Card } from "../../components/ui"
import { useAuth } from "../../context/AuthContext"
import { apiClient } from "../../lib/apiClient"

interface CandidateOfferRecord {
  id: string
  roleTitle: string
  compensation: string
  joiningDate: string
  status: string
  organization?: { name: string } | null
}

export function CandidateOffersPage() {
  const { user, token } = useAuth()
  const [offers, setOffers] = useState<CandidateOfferRecord[]>([])
  const [page, setPage] = useState(1)
  const [total, setTotal] = useState(0)
  const pageSize = 50
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")
  const [toast, setToast] = useState("")

  useEffect(() => {
    if (!user) {
      setLoading(false)
      return
    }
    let active = true
    const controller = new AbortController()
    setLoading(true)
    setError("")
    void apiClient<{ offers?: CandidateOfferRecord[]; total?: number }>(
      `/api/offers?page=${page}&limit=${pageSize}`,
      {
        method: "GET",
        signal: controller.signal,
      },
    )
      .then((res) => {
        if (!active || res.aborted) return
        if (!res.ok) {
          setError(res.error || `HTTP ${res.status}`)
          return
        }
        if (Array.isArray(res.data?.offers)) setOffers(res.data.offers)
        if (typeof res.data?.total === "number") setTotal(res.data.total)
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
      controller.abort()
    }
  }, [user, token, page])

  const respondToOffer = async (id: string, status: "Accepted" | "Declined") => {
    if (!user) return
    const prevItem = offers.find((o) => o.id === id)
    if (!prevItem) return
    const prevStatus = prevItem.status
    setOffers((list) => list.map((o) => (o.id === id ? { ...o, status } : o)))
    const res = await apiClient(`/api/offers/${encodeURIComponent(id)}/status`, {
      method: "PATCH",
      body: { status },
    })
    if (!res.ok) {
      // Roll back only the affected offer so concurrent edits to other offers stay intact (F22).
      setOffers((list) =>
        list.map((o) => (o.id === id ? { ...o, status: prevStatus } : o)),
      )
      setError(res.error || "Unable to update offer status")
      return
    }
    setToast(`Offer marked as ${status}.`)
  }

  return (
    <div className="space-y-6 max-w-5xl mx-auto px-2 sm:px-4 py-2">
      <div className="border-b border-gray-200/80 pb-4">
        <span className="eyebrow">Candidate Offers</span>
        <h1 className="text-2xl font-extrabold tracking-tight mt-1">My Job Offers</h1>
        <p className="text-sm text-gray-600 mt-1">
          Review compensation, joining dates, and respond to released offers.
        </p>
      </div>

      {error && (
        <div className="p-3 rounded-xl border border-rose-200 bg-rose-50 text-rose-800 text-xs">
          {error}
        </div>
      )}

      {loading ? (
        <Card className="p-6 text-sm text-gray-500">Loading offers...</Card>
      ) : offers.length === 0 ? (
        <Card className="p-8 text-center text-sm text-gray-500">
          No offers have been issued to your profile yet.
        </Card>
      ) : (
        <div className="space-y-3">
          {offers.map((offer) => (
            <Card
              key={offer.id}
              className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
            >
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <h3 className="text-base font-bold text-gray-900">{offer.roleTitle}</h3>
                  <Badge
                    tone={
                      offer.status === "Accepted"
                        ? "green"
                        : offer.status === "Declined" || offer.status === "Revoked"
                          ? "red"
                          : offer.status === "Offer Released"
                            ? "blue"
                            : "amber"
                    }
                  >
                    {offer.status}
                  </Badge>
                </div>
                <p className="text-xs text-gray-600 mt-1">
                  {offer.organization?.name || "Organization"} · Compensation:{" "}
                  <strong>{offer.compensation}</strong> · Joining:{" "}
                  <strong>{offer.joiningDate}</strong>
                </p>
              </div>
              {offer.status === "Offer Released" && (
                <div className="flex items-center gap-2">
                  <Button
                    variant="secondary"
                    onClick={() => void respondToOffer(offer.id, "Declined")}
                  >
                    Decline
                  </Button>
                  <Button onClick={() => void respondToOffer(offer.id, "Accepted")}>
                    Accept Offer
                  </Button>
                </div>
              )}
            </Card>
          ))}
        </div>
      )}

      {total > pageSize && (
        <div className="flex items-center justify-between pt-2 text-xs text-[var(--muted)]">
          <span>
            Page {page} of {Math.max(1, Math.ceil(total / pageSize))} ({total} total offers)
          </span>
          <div className="flex items-center gap-2">
            <Button
              variant="secondary"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
            >
              Previous
            </Button>
            <Button
              variant="secondary"
              disabled={page * pageSize >= total}
              onClick={() => setPage((p) => p + 1)}
            >
              Next
            </Button>
          </div>
        </div>
      )}

      {toast && (
        <div className="toast" role="status" aria-live="polite">
          <CheckCircle2 /> {toast}
          <Button variant="ghost" aria-label="Dismiss notification" onClick={() => setToast("")}>
            ×
          </Button>
        </div>
      )}
    </div>
  )
}
