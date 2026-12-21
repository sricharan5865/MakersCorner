import { useEffect, useState, type FormEvent } from "react"
import { Button, Card, Input } from "./ui"
import { getToken } from "../lib/authToken"

type Author = { id: string; fullName: string }
type Reply = { id: string; body: string; author: Author; createdAt: string }
type Post = { id: string; title: string; body: string; author: Author; createdAt: string; replies: Reply[] }

async function communityRequest<T>(path = "", method = "GET", body?: object): Promise<T> {
  const token = getToken()
  const res = await fetch(`/api/community${path}`, {
    method, credentials: "include",
    headers: { ...(body ? { "Content-Type": "application/json" } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  })
  const data = await res.json() as T & { error?: string }
  if (!res.ok) throw new Error(data.error || "Community request failed.")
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

  async function refresh() {
    const data = await communityRequest<{ posts: Post[]; viewerId: string }>()
    setPosts(data.posts); setViewer(data.viewerId); setLoaded(true)
  }
  useEffect(() => {
    void refresh().catch((err: unknown) => setError(err instanceof Error ? err.message : "Unable to load community."))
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
        <textarea className="textarea block w-full" placeholder="Start a discussion" required maxLength={4000} value={body} onChange={(e) => setBody(e.target.value)} />
        <Button type="submit" disabled={busy || !loaded}>Post discussion</Button>
      </form>
    </Card>
    {error && <p role="alert" className="text-sm text-[var(--red)]">{error}</p>}
    {loaded && !posts.length && <p className="text-sm text-[var(--muted)]">No discussions yet.</p>}
    {posts.map((post) => <Card key={post.id} className="p-5 space-y-3">
      <h3 className="font-semibold">{post.title}</h3>
      <p className="text-xs text-[var(--muted)]">{post.author.fullName} · {new Date(post.createdAt).toLocaleDateString()}</p>
      <p className="whitespace-pre-wrap text-sm">{post.body}</p>
      {post.author.id === viewer && <Button variant="ghost" disabled={busy} onClick={() => {
        if (window.confirm("Remove this discussion and its replies?")) void mutate(`/${post.id}`, "DELETE")
      }}>Remove discussion</Button>}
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
  </div>
}
