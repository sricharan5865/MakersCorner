import { useEffect, useState } from "react"
import { FolderPlus, Users } from "lucide-react"
import { Badge, Button, Card, EmptyState, Input } from "../components/ui"
import { useAuth } from "../context/AuthContext"

type Pool = {
  id: string
  name: string
  description: string
  members: Array<{
    id: string
    tags: string[]
    note: string
    candidate: { id: string; headline: string; city: string; user: { fullName: string; email: string } }
  }>
}

export function TalentPoolsPage() {
  const { token } = useAuth()
  const [pools, setPools] = useState<Pool[]>([])
  const [loading, setLoading] = useState(true)
  const [name, setName] = useState("")
  const [description, setDescription] = useState("")
  const [toast, setToast] = useState("")

  const headers: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {}

  const loadPools = async () => {
    setLoading(true)
    try {
      const res = await fetch("/api/talent-pools", { credentials: "include", headers })
      const data = await res.json().catch(() => ({}))
      setPools(Array.isArray(data.pools) ? data.pools : [])
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void loadPools()
  }, [token])

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!name.trim()) return
    const res = await fetch("/api/talent-pools", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify({ name: name.trim(), description: description.trim() }),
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
  }

  return (
    <div className="space-y-6 max-w-6xl mx-auto px-4 py-2">
      <div className="border-b border-gray-200/80 pb-4">
        <h1 className="text-2xl font-extrabold tracking-tight text-gray-900">Talent Pools</h1>
        <p className="text-xs text-gray-500 mt-1">
          Organize silver-medalists and passive candidates into persistent, searchable pools.
        </p>
      </div>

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
          <Button type="submit">
            <FolderPlus size={14} /> Create Pool
          </Button>
        </form>
      </Card>

      {loading ? (
        <Card className="p-8 text-center text-sm text-gray-500">Loading talent pools...</Card>
      ) : pools.length === 0 ? (
        <EmptyState
          icon={<Users size={28} />}
          title="No talent pools yet"
          description="Create a pool above to organize promising candidates for future roles."
        />
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {pools.map((pool) => (
            <Card key={pool.id} className="p-5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-base font-bold text-gray-900">{pool.name}</h3>
                <Badge tone="blue">{pool.members.length} members</Badge>
              </div>
              {pool.description && <p className="text-xs text-gray-600">{pool.description}</p>}
            </Card>
          ))}
        </div>
      )}
    </div>
  )
}
