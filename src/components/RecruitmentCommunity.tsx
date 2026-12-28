import { useEffect, useRef, useState, type FormEvent } from "react"
import { Button, Card, Input, Modal } from "./ui"
import { getToken } from "../lib/authToken"

type Author = { id: string; fullName: string }
type Reply = { id: string; body: string; author: Author; createdAt: string }
type Post = { id: string; title: string; body: string; author: Author; createdAt: string; replies: Reply[] }

async function communityRequest<T>(path = "", method = "GET", body?: object, signal?: AbortSignal): Promise<T> {
  const token = getToken()
  const res = await fetch(`/api/community${path}`, {
    method, credentials: "include", signal,
    headers: { ...(body ? { "Content-Type": "application/json" } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  })
  const data = (await res.json().catch(() => ({}))) as T & { error?: string }
  if (!res.ok) throw new Error(data.error || `Community request failed (HTTP ${res.status}).`)
  return data
}

export function RecruitmentCommunity({ audience }: { audience: "candidate" | "employer" }) {
  const [posts, setPosts] = useState<Post[]>([])
  const [viewer, setViewer] = useState("")
  const [title, setTitle] = useState("")
  const [body, setBody] = useState("")
  const [draftReplies, setDraftReplies] = useState<Record<string, string>>({})
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const [confirmDeletePostId, setConfirmDeletePostId] = useState<string | null>(null)
  const mountedRef = useRef(true)

  async function refresh(signal?: AbortSignal) {
    const data = await communityRequest<{ posts: Post[]; viewerId: string }>("", "GET", undefined, signal)
    if (!mountedRef.current || signal?.aborted) return
    setPosts(data.posts); setViewer(data.viewerId); setLoaded(true); setError("")
  }
  useEffect(() => {
    mountedRef.current = true
    const controller = new AbortController()
    void refresh(controller.signal).catch((err: unknown) => {
      if (!mountedRef.current || controller.signal.aborted) return
      setError(err instanceof Error ? err.message : "Unable to load community.")
    })
    return () => {
      mountedRef.current = false
      controller.abort()
    }
  }, [])

  async function mutate(path: string, method: string, payload?: object, after?: () => void) {
    setBusy(true); setError("")
    try {
      await communityRequest(path, method, payload)
      after?.()
      await refresh()
    } catch (err) { setError(err instanceof Error ? err.message : "Unable to update community.") }
    finally { setBusy(false) }
  }
  function create(event: FormEvent) {
    event.preventDefault()
    void mutate("", "POST", { title, body }, () => { setTitle(""); setBody("") })
  }
  return <div className="space-y-4">
    <Card className="p-5 space-y-3">
      <h2 className="text-lg font-semibold">{audience === "candidate" ? "Candidate community" : "Team community"}</h2>
      <p className="text-sm text-[var(--muted)]">{audience === "candidate" ? "Posts are shared with signed-in candidates." : "Posts are shared with your organization’s recruitment team."}</p>
      <form onSubmit={create} className="space-y-2">
        <Input placeholder="Discussion title" required maxLength={160} value={title} onChange={(e) => setTitle(e.target.value)} />
        <textarea aria-label="Start a discussion" className="textarea block w-full" placeholder="Start a discussion" required maxLength={4000} value={body} onChange={(e) => setBody(e.target.value)} />
        <Button type="submit" disabled={busy || !loaded}>Post discussion</Button>
      </form>
    </Card>
    {error && (
      <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-[var(--red)]">
        <span>{error}</span>
        {!loaded && (
          <Button type="button" variant="secondary" onClick={() => void refresh().catch((err: unknown) => {
            if (mountedRef.current) setError(err instanceof Error ? err.message : "Unable to load community.")
          })}>
            Retry
          </Button>
        )}
      </div>
    )}
    {loaded && !posts.length && <p className="text-sm text-[var(--muted)]">No discussions yet.</p>}
    {posts.map((post) => <Card key={post.id} className="p-5 space-y-3">
      <h3 className="font-semibold">{post.title}</h3>
      <p className="text-xs text-[var(--muted)]">{post.author.fullName} · {new Date(post.createdAt).toLocaleDateString()}</p>
      <p className="whitespace-pre-wrap text-sm">{post.body}</p>
      {post.author.id === viewer && <Button variant="ghost" disabled={busy} onClick={() => setConfirmDeletePostId(post.id)}>Remove discussion</Button>}
      {post.replies.map((reply) => <div key={reply.id} className="border-l-2 border-[var(--border-strong)] pl-3 text-sm">
        <strong>{reply.author.fullName}</strong><p className="whitespace-pre-wrap">{reply.body}</p>
        {reply.author.id === viewer && <Button variant="ghost" disabled={busy} onClick={() => void mutate(`/replies/${reply.id}`, "DELETE")}>Remove reply</Button>}
      </div>)}
      <form className="flex flex-wrap gap-2" onSubmit={(event) => {
        event.preventDefault()
        void mutate(`/${post.id}/replies`, "POST", { body: draftReplies[post.id] || "" }, () =>
          setDraftReplies((prev) => ({ ...prev, [post.id]: "" })))
      }}>
        <Input placeholder="Write a reply" required maxLength={2000} value={draftReplies[post.id] || ""}
          onChange={(e) => setDraftReplies((prev) => ({ ...prev, [post.id]: e.target.value }))} />
        <Button type="submit" disabled={busy || !draftReplies[post.id]?.trim()}>Reply</Button>
      </form>
    </Card>)}
    <Modal
      open={Boolean(confirmDeletePostId)}
      onClose={() => setConfirmDeletePostId(null)}
      title="Remove discussion"
      footer={
        <>
          <Button variant="secondary" onClick={() => setConfirmDeletePostId(null)}>
            Cancel
          </Button>
          <Button
            variant="danger"
            disabled={busy}
            onClick={() => {
              const targetId = confirmDeletePostId
              setConfirmDeletePostId(null)
              if (targetId) void mutate(`/${targetId}`, "DELETE")
            }}
          >
            Remove
          </Button>
        </>
      }
    >
      <p className="text-sm text-[var(--muted)]">Remove this discussion and its replies? This action cannot be undone.</p>
    </Modal>
  </div>
}
