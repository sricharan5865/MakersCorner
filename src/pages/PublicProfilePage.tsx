import { useEffect, useState } from "react"
import { Link, useParams } from "react-router"
import { Badge, Card } from "../components/ui"
import { DetailPageSkeleton } from "../components/MotionPrimitives"

type PublicProfile = {
  fullName: string
  headline: string
  city: string
  noticePeriod: string
  summary: string
  skills: string[]
  certifications: string[]
  experience: unknown
  verifiedAssessments: Array<{ title: string; type: string; score: number | null }>
  updatedAt: string
}

function experienceLabel(value: unknown): string {
  if (!value || typeof value !== "object" || Array.isArray(value)) return ""
  const item = value as Record<string, unknown>
  return [item.role || item.title, item.company || item.organization, item.period]
    .filter((part): part is string => typeof part === "string" && part.trim().length > 0)
    .join(" · ")
}

export function PublicProfilePage() {
  const { candidateId } = useParams<{ candidateId: string }>()
  const [profile, setProfile] = useState<PublicProfile | null>(null)
  const [error, setError] = useState("")
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    const controller = new AbortController()
    setProfile(null)
    setError("")
    setLoading(true)
    if (!candidateId) {
      setError("Profile not found.")
      setLoading(false)
      return () => controller.abort()
    }
    void fetch(`/api/crms/public-profile/${encodeURIComponent(candidateId)}`, { signal: controller.signal })
      .then(async (res) => {
        const data = await res.json().catch(() => ({})) as { profile?: PublicProfile; error?: string }
        if (!res.ok || !data.profile) throw new Error(data.error || "Profile not found.")
        if (!controller.signal.aborted) setProfile(data.profile)
      })
      .catch((err: unknown) => {
        if (!controller.signal.aborted) setError(err instanceof Error ? err.message : "Unable to load profile.")
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [candidateId])

  const experience = Array.isArray(profile?.experience)
    ? profile.experience.map(experienceLabel).filter(Boolean)
    : []

  return (
    <main className="min-h-screen bg-[var(--canvas)] px-4 py-10 text-[var(--ink)]">
      <div className="mx-auto max-w-3xl space-y-5">
        <Link to="/" className="text-sm font-semibold text-[var(--primary)]">Home</Link>
        {loading && <DetailPageSkeleton twoColumn={false} />}
        {!loading && error && <div role="status"><Card className="p-6">{error}</Card></div>}
        {profile && <>
          <Card className="space-y-2 p-6">
            <p className="text-xs font-semibold uppercase text-[var(--muted)]">Skills passport</p>
            <h1 className="text-3xl font-bold">{profile.fullName}</h1>
            {profile.headline && <p className="text-lg text-[var(--muted)]">{profile.headline}</p>}
            <p className="text-sm text-[var(--muted)]">{[profile.city, profile.noticePeriod].filter(Boolean).join(" · ")}</p>
            {profile.summary && <p className="pt-3 text-[var(--muted)]">{profile.summary}</p>}
          </Card>
          {!!profile.skills?.length && <Card className="space-y-3 p-6">
            <h2 className="text-lg font-bold">Skills</h2>
            <div className="flex flex-wrap gap-2">{profile.skills.map((skill, i) => <Badge key={`${skill}-${i}`} tone="blue">{skill}</Badge>)}</div>
          </Card>}
          {!!profile.certifications?.length && <Card className="space-y-3 p-6">
            <h2 className="text-lg font-bold">Certifications</h2>
            <ul className="list-disc space-y-1 pl-5">{profile.certifications.map((item, i) => <li key={`${item}-${i}`}>{item}</li>)}</ul>
          </Card>}
          {!!experience.length && <Card className="space-y-3 p-6">
            <h2 className="text-lg font-bold">Experience</h2>
            <ul className="list-disc space-y-1 pl-5">{experience.map((item, i) => <li key={`${item}-${i}`}>{item}</li>)}</ul>
          </Card>}
          {!!profile.verifiedAssessments?.length && <Card className="space-y-3 p-6">
            <h2 className="text-lg font-bold">Shared assessment results</h2>
            <ul className="space-y-1">{profile.verifiedAssessments.map((item, i) => <li key={`${item.title}-${i}`}>{item.title}{item.score != null ? ` · ${item.score}%` : ""}</li>)}</ul>
          </Card>}
        </>}
      </div>
    </main>
  )
}
