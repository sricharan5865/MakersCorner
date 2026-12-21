import { useEffect, useState, type FormEvent } from "react"
import { Button, Card, Input } from "./ui"
import { candidateWorkspaceRequest, type SavedSearch, type SearchSettings } from "../lib/candidateWorkspace"

export function CandidateSavedSearches({ settings, onApply }: {
  settings: SearchSettings
  onApply: (search: SearchSettings) => void
}) {
  const [searches, setSearches] = useState<SavedSearch[]>([])
  const [name, setName] = useState("")
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  const [loaded, setLoaded] = useState(false)
  useEffect(() => {
    let active = true
    void candidateWorkspaceRequest<{ searches: SavedSearch[] }>("saved-searches")
      .then((data) => { if (active) { setSearches(data.searches); setLoaded(true) } })
      .catch((err: unknown) => { if (active) { setError(err instanceof Error ? err.message : "Unable to load saved searches."); setLoaded(true) } })
    return () => { active = false }
  }, [])

  async function save(event: FormEvent) {
    event.preventDefault()
    if (!name.trim()) return
    setBusy(true); setError("")
    try {
      const { search } = await candidateWorkspaceRequest<{ search: SavedSearch }>("saved-searches", "POST", { ...settings, name: name.trim() })
      setSearches((prev) => [search, ...prev]); setName("")
    } catch (err) { setError(err instanceof Error ? err.message : "Unable to save search.") }
    finally { setBusy(false) }
  }
  async function remove(id: string) {
    setBusy(true); setError("")
    try {
      await candidateWorkspaceRequest(`saved-searches/${encodeURIComponent(id)}`, "DELETE")
      setSearches((prev) => prev.filter((item) => item.id !== id))
    } catch (err) { setError(err instanceof Error ? err.message : "Unable to remove search.") }
    finally { setBusy(false) }
  }

  return <Card className="p-4 space-y-3">
    <h2 className="font-semibold">Saved searches</h2>
    <p className="text-sm text-[var(--muted)]">Save and restore the keyword, location, filters and sort order.</p>
    <form onSubmit={save} className="flex flex-wrap gap-2">
      <Input aria-label="Saved search name" placeholder="Search name" value={name} maxLength={100} required onChange={(e) => setName(e.target.value)} />
      <Button type="submit" disabled={busy || !loaded}>Save current search</Button>
    </form>
    {error && <p role="alert" className="text-sm text-[var(--red)]">{error}</p>}
    {searches.map((item) => <div className="flex flex-wrap items-center gap-2" key={item.id}>
      <span className="text-sm font-medium">{item.name}</span>
      <Button variant="secondary" disabled={busy} onClick={() => onApply(item)}>Apply</Button>
      <Button variant="ghost" disabled={busy} onClick={() => void remove(item.id)}>Remove</Button>
    </div>)}
  </Card>
}
