import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react"
import { Link, useSearchParams } from "react-router"
import { Copy, Download, RotateCw } from "lucide-react"
import { Button, Card, Input, Select } from "../components/ui"
import { useAuth } from "../context/AuthContext"
import { apiClient } from "../lib/apiClient"

type Kind = "Agency" | "Campus" | "Partner"
type Group = {
  id: string
  name: string
  segment: string
  code: string
  active: boolean
  _count: { members: number; openings: number; leads: number }
}
type Program = {
  id: string
  kind: Kind
  status: string
  organization: { name: string }
  description: string
  groups: Group[]
  termsVersion: string
  acceptedAt: string
  reviewNote: string
  candidateReward: number | null
  employerReward: number | null
  payoutReference: string | null
}
type GroupInfo = {
  id: string
  name: string
  segment: string
  program: { kind: Kind; organization: { name: string } }
}
type Enrollment = {
  id: string
  group: GroupInfo
  availability: string
  status: string
  confirmedAt: string
}
type Opening = {
  id: string
  title: string
  company: string
  location: string
  skills: string[]
  minimumMatch: number
  open: boolean
}
type Fit = {
  jobId: string
  match: number | null
  gaps: string[]
  eligible: boolean
  stage: string | null
  offer: string | null
  joining: string | null
  interview: string | null
}
type Member = Omit<Enrollment, "group"> & {
  name: string
  headline: string
  skills: string[]
  matches: Fit[]
  consentAt: string
}
type Detail = GroupInfo & { people: Member[]; openings: Opening[] }
type Lead = {
  id: string
  groupId: string
  audience: string
  rewardPaise: number
  createdAt: string
  status: string
  paidAt?: string
  paymentRef?: string
  decision: string
  group: {
    name: string
    program: { organization: { name: string }; payoutReference?: string }
  }
  user?: { email: string; organization?: { name: string; status: string } }
}
type Ticket = {
  id: string
  category: string
  status: string
  subject: string
  conversionId?: string
  owner?: { email: string }
  replies: { body: string; fromAdmin: boolean; createdAt: string }[]
}
type Change = (url: string, body: object, method?: string) => Promise<boolean>
type Actions = { change: Change; revision: number; pending: boolean }
const tone = "text-xs text-[var(--muted)] leading-relaxed"
const flow = "flex flex-wrap items-end gap-3"
const row = "border-t border-[var(--border)] py-3 space-y-2"
const area =
  "w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] p-3 text-sm"
const names = {
  Agency: "Staffing agency",
  Campus: "College or institute",
  Partner: "Referral partner",
}
const groups = { Agency: "client", Campus: "cohort", Partner: "campaign" }
const money = (n: number | null) =>
  n == null
    ? "Unset"
    : (n / 100).toLocaleString("en-IN", { style: "currency", currency: "INR" })
const date = (v: string) =>
  new Date(v).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  })
const site = (p: string) =>
  new URL(import.meta.env.BASE_URL + p, window.location.origin).href
function exportRows(filename: string, records: (string | number | null)[][]) {
  const csv = records
    .map((r) =>
      r.map((v) => {
        const raw = String(v ?? "")
        return (
          '"' +
          (/^\s*[=+@-]/.test(raw) ? "'" : "") +
          raw.replace(/"/g, '""') +
          '"'
        )
      }).join(","),
    )
    .join("\r\n")
  const url = URL.createObjectURL(
    new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8" }),
  )
  const a = document.createElement("a")
  a.href = url
  a.download = filename + ".csv"
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 2000)
}
function useData<T>(
  url: string | null,
  revision: number,
): { data?: T; error?: string } {
  const [state, set] = useState<{ data?: T; url: string; error?: string }>()
  useEffect(() => {
    if (!url) {
      set(undefined)
      return
    }
    const controller = new AbortController()
    void apiClient<T>("/api/network" + url, { signal: controller.signal }).then(
      (result) => {
        if (!controller.signal.aborted)
          set({
            url,
            data: result.data ?? undefined,
            error: result.error ?? undefined,
          })
      },
    )
    return () => controller.abort()
  }, [url, revision])
  return state && state.url === url ? state : {}
}
function Load({ error }: { error?: string }) {
  return (
    <p role="status" className={error ? "text-[var(--red)]" : tone}>
      {error || "Loading…"}
    </p>
  )
}
function Panel({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Card className="min-w-0 space-y-4 p-4 sm:p-6">
      <h2 className="text-base font-bold">{title}</h2>
      {children}
    </Card>
  )
}
function Form({
  children,
  submit,
  disabled = false,
}: {
  children: ReactNode
  submit: (data: FormData) => Promise<boolean>
  disabled?: boolean
}) {
  const onSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const f = e.currentTarget
    if (await submit(new FormData(f))) f.reset()
  }
  return (
    <form onSubmit={onSubmit}>
      <fieldset disabled={disabled} className="min-w-0 space-y-3">
        {children}
      </fieldset>
    </form>
  )
}
const val = (f: FormData, k: string) => String(f.get(k) ?? "").trim()
function Share({ label, url }: { label: string; url: string }) {
  const [copied, set] = useState("")
  return (
    <label className="block text-xs font-semibold">
      {label}
      <span className="mt-1 flex min-w-0 items-center gap-2">
        <Input
          readOnly
          value={url}
          className="min-w-0 flex-1"
          onFocus={(e) => e.target.select()}
        />
        <Button
          variant="secondary"
          onClick={() => {
            if (!navigator.clipboard) {
              set("Select text to copy")
              return
            }
            void navigator.clipboard
              .writeText(url)
              .then(() => set("Copied"))
              .catch(() => set("Select text to copy"))
          }}
        >
          <Copy size={14} />
          {copied || "Copy"}
        </Button>
      </span>
    </label>
  )
}
function ProgramSignup({
  programs,
  actions,
}: {
  programs: Program[]
  actions: Actions
}) {
  const available = (Object.keys(names) as Kind[]).filter(
    (k) => !programs.some((p) => p.kind === k),
  )
  if (!available.length) return null
  return (
    <Panel title="Register a program">
      <p className={tone}>
        Use your organization account. Agency and campus workspaces have no
        setup fee. A platform administrator reviews each request.
      </p>
      <Form
        disabled={actions.pending}
        submit={(f) =>
          actions.change("/programs", {
            kind: val(f, "kind"),
            description: val(f, "purpose"),
            accepted: true,
          })
        }
      >
        <label className="block">
          Program type
          <Select name="kind">
            {available.map((k) => (
              <option key={k} value={k}>
                {names[k]}
              </option>
            ))}
          </Select>
        </label>
        <textarea
          required
          name="purpose"
          minLength={12}
          maxLength={600}
          className={area}
          placeholder="Describe your organization, website and intended use."
          aria-label="Organization and verification information"
        />
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" required className="mt-1" />I represent this
          organization, will use shared details only for the stated purpose and
          will respect withdrawal of consent. Referral rewards require
          independent review. Terms v1.
        </label>
        <Button type="submit">Request approval</Button>
      </Form>
    </Panel>
  )
}
function Approvals({
  programs,
  actions,
}: {
  programs: Program[]
  actions: Actions
}) {
  return (
    <Panel title="Program approvals">
      {!programs.length && <p>No applications yet.</p>}
      {programs.map((p) => (
        <details key={p.id} className={row}>
          <summary className="cursor-pointer font-semibold">
            {p.organization.name} · {names[p.kind]} · {p.status}
          </summary>
          <p>{p.description}</p>
          <p className={tone}>
            {p.termsVersion} accepted {date(p.acceptedAt)}. {p.reviewNote}
          </p>
          <Form
            disabled={actions.pending}
            submit={(f) =>
              actions.change("/programs/" + p.id + "/review", {
                decision: val(f, "decision"),
                note: val(f, "note"),
                ...(p.kind === "Partner"
                  ? {
                      candidateReward: Math.round(
                        Number(val(f, "candidate")) * 100,
                      ),
                      employerReward: Math.round(
                        Number(val(f, "employer")) * 100,
                      ),
                    }
                  : {}),
              })
            }
          >
            {p.kind === "Partner" && (
              <div className={flow}>
                <label>
                  Candidate reward (INR)
                  <Input
                    required
                    name="candidate"
                    type="number"
                    min={0}
                    max={1000000}
                    step="0.01"
                    defaultValue={
                      p.candidateReward == null
                        ? undefined
                        : p.candidateReward / 100
                    }
                  />
                </label>
                <label>
                  Employer reward (INR)
                  <Input
                    required
                    name="employer"
                    type="number"
                    min={0}
                    max={1000000}
                    step="0.01"
                    defaultValue={
                      p.employerReward == null
                        ? undefined
                        : p.employerReward / 100
                    }
                  />
                </label>
                <p className={tone}>
                  Rates apply to future signups only. Recorded referrals keep
                  their original amount.
                </p>
              </div>
            )}
            <Input
              name="note"
              required
              minLength={3}
              maxLength={500}
              placeholder="Verification result and reason"
              aria-label="Decision note"
            />
            <div className={flow}>
              <label>
                Decision
                <Select name="decision" required defaultValue="">
                  <option disabled value="">
                    Choose…
                  </option>
                  <option value="Active">Approve</option>
                  <option>Rejected</option>
                  <option>Suspended</option>
                </Select>
              </label>
              <Button type="submit">Record decision</Button>
            </div>
          </Form>
        </details>
      ))}
    </Panel>
  )
}

function Publish({ groupId, actions }: { groupId: string; actions: Actions }) {
  const [query, set] = useState("")
  const jobs = useData<{
    id: string
    title: string
    location: string
    organization: { name: string }
  }[]>(
    "/jobs?groupId=" + groupId + "&search=" + encodeURIComponent(query),
    actions.revision,
  )
  return (
    <details className={row}>
      <summary className="cursor-pointer font-semibold">
        Share open jobs with this group
      </summary>
      <Form
        submit={async (f) => {
          set(val(f, "query"))
          return false
        }}
      >
        <div className={flow}>
          <Input
            className="min-w-32 flex-1"
            placeholder="Search job titles"
            aria-label="Search available jobs"
            name="query"
          />
          <Button type="submit" variant="secondary">
            Find jobs
          </Button>
        </div>
      </Form>
      <Form
        disabled={actions.pending}
        submit={(f) =>
          actions.change("/groups/" + groupId + "/jobs", {
            jobIds: f.getAll("job"),
            minimumMatch: Number(val(f, "minimum")),
          })
        }
      >
        {!jobs.data ? (
          <Load error={jobs.error} />
        ) : !jobs.data.length ? (
          <p>No other open jobs found.</p>
        ) : (
          <div className="max-h-44 space-y-2 overflow-auto">
            {jobs.data.map((j) => (
              <label key={j.id} className="flex gap-2">
                <input type="checkbox" name="job" value={j.id} />
                {j.title} · {j.organization.name} · {j.location}
              </label>
            ))}
          </div>
        )}
        <div className={flow}>
          <label>
            Suggested minimum skill match (%)
            <Input
              name="minimum"
              type="number"
              min={0}
              max={100}
              defaultValue={0}
              required
            />
          </label>
          <Button type="submit" disabled={!jobs.data?.length}>
            Share selected jobs
          </Button>
        </div>
        <p className={tone}>
          This threshold guides the coordinator’s review. It does not prevent
          someone from applying.
        </p>
      </Form>
    </details>
  )
}
function GroupBoard({
  groupId,
  mine,
  actions,
}: {
  groupId: string
  mine: boolean
  actions: Actions
}) {
  const { data, error } = useData<Detail>(
    "/groups/" + groupId,
    actions.revision,
  )
  const [query, setQuery] = useState("")
  const [role, setRole] = useState("")
  const [selected, setSelected] = useState<string[]>([])
  const [stage, setStage] = useState("")
  if (!data) return <Load error={error} />
  const members = data.people.filter((m) => m.status === "Approved")
  const applications = members.flatMap((m) => m.matches.filter((x) => x.stage))
  const placed = members.filter((m) =>
    m.matches.some((x) => ["Hired", "Joined"].includes(x.stage ?? "")),
  ).length
  const jobs = new Map(data.openings.map((j) => [j.id, j]))
  const rows = members.flatMap((m) =>
    m.matches.map((match) => ({ m, match, j: jobs.get(match.jobId)! })),
  )
  const dates = rows
    .filter((x) => x.match.interview)
    .sort((a, b) =>
      String(a.match.interview).localeCompare(String(b.match.interview)),
    )
  const filtered = data.people.filter(
    (m) =>
      [m.name, m.headline, ...m.skills]
        .join(" ")
        .toLowerCase()
        .includes(query.trim().toLowerCase()) &&
      (!(role || stage) ||
        m.matches.some(
          (x) =>
            (!role || x.jobId === role) &&
            (!stage || (x.stage || "Not applied") === stage),
        )),
  )
  const visible = selected.filter((sel) => filtered.some((m) => m.id === sel))
  const statuses = Array.from(
    new Set(rows.map(({ match }) => match.stage || "Not applied")),
  )
  const process = async (decision: string) => {
    if (
      decision === "Remove" &&
      !window.confirm(
        "Remove the selected memberships? Applications will stay on file.",
      )
    )
      return
    if (
      await actions.change("/groups/" + groupId + "/members", {
        members: visible,
        decision,
      })
    )
      setSelected([])
  }
  const download = () =>
    exportRows("placement-outcomes", [
      [
        "Group",
        "Segment",
        "Name",
        "Opening",
        "Employer",
        "Match %",
        "Stage",
        "Interview",
        "Offer",
        "Joining",
      ],
      ...rows.map(({ m, j, match: x }) => [
        data.name,
        data.segment,
        m.name,
        j.title,
        j.company,
        x.match,
        x.stage,
        x.interview,
        x.offer,
        x.joining,
      ]),
    ])
  return (
    <div className="space-y-4">
      {!mine && (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            {[
              ["Members", members.length],
              ["Open jobs", data.openings.filter((j) => j.open).length],
              ["Applications", applications.length],
              ["Hired or joined", placed],
            ].map(([k, n]) => (
              <div key={k} className="border-l-2 border-[var(--primary)] pl-3">
                <div className={tone}>{k}</div>
                <b className="text-xl tabular-nums">{n}</b>
              </div>
            ))}
          </div>
          <p className={tone}>
            {members.length
              ? Math.round((100 * placed) / members.length) +
                "% of approved members hired or joined. "
              : ""}
            {statuses
              .map(
                (s) =>
                  s +
                  " " +
                  rows.filter((x) => (x.match.stage || "Not applied") === s)
                    .length,
              )
              .join(" · ")}
          </p>
          <Publish groupId={data.id} actions={actions} />
          {data.openings.map((j) => (
            <div
              key={j.id}
              className="flex flex-wrap items-center justify-between gap-2"
            >
              <span>
                {j.title} · {j.company} · {j.open ? "Open" : "Closed"}
              </span>
              <Button
                variant="ghost"
                onClick={() => {
                  if (
                    confirm(
                      "Remove this opening from the group and its reports?",
                    )
                  )
                    void actions.change(
                      "/groups/" + groupId + "/jobs/" + j.id,
                      {},
                      "DELETE",
                    )
                }}
              >
                Stop sharing
              </Button>
            </div>
          ))}
          <details className={row}>
            <summary className="cursor-pointer font-semibold">
              Upcoming interviews ({dates.length})
            </summary>
            {dates.map(({ m, match, j }) => (
              <p key={m.id + j.id}>
                {date(match.interview!)} · {m.name} · {j.title}
              </p>
            ))}
          </details>
          <div className={flow}>
            <Input
              className="min-w-36 flex-1"
              type="search"
              aria-label="Find members"
              placeholder="Name, title or skill"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <Select
              className="max-w-48"
              aria-label="Filter by opening"
              value={role}
              onChange={(e) => setRole(e.target.value)}
            >
              <option value="">All openings</option>
              {data.openings.map((j) => (
                <option value={j.id} key={j.id}>
                  {j.title} · {j.company}
                </option>
              ))}
            </Select>
            <Select
              className="max-w-44"
              aria-label="Application stage"
              value={stage}
              onChange={(e) => setStage(e.target.value)}
            >
              <option value="">All stages</option>
              {statuses.map((s) => (
                <option key={s}>{s}</option>
              ))}
            </Select>
            <Button
              disabled={!rows.length}
              variant="secondary"
              onClick={download}
            >
              <Download size={14} />
              Export group
            </Button>
          </div>
          {visible.length > 0 && (
            <div className={flow}>
              <Button
                disabled={actions.pending}
                onClick={() => void process("Approve")}
              >
                Approve requests ({visible.length})
              </Button>
              <Button
                disabled={actions.pending}
                variant="secondary"
                onClick={() => void process("Remove")}
              >
                Remove selected
              </Button>
            </div>
          )}
          {!filtered.length && (
            <p className={tone}>
              No members to show. Share the invitation link to collect requests.
            </p>
          )}
        </>
      )}
      {filtered.map((m) => (
        <div key={m.id} className={row}>
          {!mine && (
            <>
              <label className="flex flex-wrap gap-2 font-semibold">
                <input
                  type="checkbox"
                  checked={selected.includes(m.id)}
                  onChange={(e) =>
                    setSelected(
                      e.target.checked
                        ? [...selected, m.id]
                        : selected.filter((s) => s !== m.id),
                    )
                  }
                />
                {m.name} ·{" "}
                {m.status === "Requested"
                  ? "Awaiting approval"
                  : m.headline || "Member"}
              </label>
              <p className={tone}>
                Opted in {date(m.consentAt)} · {m.availability} · Confirmed{" "}
                {date(m.confirmedAt)}
              </p>
              {!!m.skills.length && <p>{m.skills.join(", ")}</p>}
            </>
          )}
          {mine && !m.matches.length && (
            <p className={tone}>
              The coordinator has not shared any vacancies yet.
            </p>
          )}
          {m.matches
            .filter(
              (x) =>
                (!role || x.jobId === role) &&
                (!stage || stage === (x.stage || "Not applied")),
            )
            .map((x) => {
              const job = jobs.get(x.jobId)!
              return (
                <div
                  key={job.id}
                  className="space-y-1 rounded-lg bg-[var(--surface-2)] p-3"
                >
                  <div className="flex flex-wrap justify-between gap-2">
                    <strong>
                      {job.title} · {job.company}
                    </strong>
                    <span>
                      {x.stage || (job.open ? "Not applied" : "Closed")}
                    </span>
                  </div>
                  <p className={tone}>
                    {job.location} ·{" "}
                    {x.match === null
                      ? "No listed skills"
                      : x.match + "% skills matched"}{" "}
                    ·{" "}
                    {x.eligible ? "Meets group threshold" : "Review skill gaps"}
                    {x.gaps.length ? " · Gaps: " + x.gaps.join(", ") : ""}
                  </p>
                  {x.interview && <p>Interview · {date(x.interview)}</p>}
                  {x.offer && (
                    <p>
                      Offer · {x.offer} {x.joining && " · Joining " + x.joining}
                    </p>
                  )}
                  {mine && job.open && !x.stage && (
                    <Link
                      className="font-semibold text-[var(--primary)] underline"
                      to={"/candidate/jobs?jobId=" + job.id}
                    >
                      Review and apply
                    </Link>
                  )}
                  {!mine && job.open && (
                    <Link
                      className="text-[var(--primary)] underline"
                      to={"/jobs/" + job.id}
                    >
                      Public job page
                    </Link>
                  )}
                </div>
              )
            })}
        </div>
      ))}
    </div>
  )
}

function Memberships({ actions }: { actions: Actions }) {
  const [params, setParams] = useSearchParams()
  const raw = params.get("invite") || ""
  const code = /^[\da-f-]{36}$/i.test(raw) ? raw : ""
  const { data, error } = useData<Enrollment[]>("/mine", actions.revision)
  const preview = useData<GroupInfo>(
    code ? "/join/" + code : null,
    actions.revision,
  )
  const [invalid, setInvalid] = useState(false)
  return (
    <>
      <Panel title="Join a placement group">
        <p className={tone}>
          Enter the code or paste the invitation link supplied by your placement
          office or agency.
        </p>
        <Form
          submit={async (f) => {
            const v = val(f, "code")
            let target = v
            try {
              target = new URL(v).searchParams.get("invite") || ""
            } catch {
              /* raw code */
            }
            const valid = /^[\da-f-]{36}$/i.test(target)
            setInvalid(!valid)
            if (valid) setParams({ invite: target })
            return valid
          }}
        >
          <div className={flow}>
            <Input
              name="code"
              className="min-w-32 flex-1"
              required
              placeholder="Invitation code or URL"
              aria-label="Invitation code"
            />
            <Button type="submit" variant="secondary">
              Check invitation
            </Button>
          </div>
        </Form>
        {invalid && <p role="alert">Enter a valid invitation code.</p>}
        {code &&
          (preview.data ? (
            <Form
              disabled={actions.pending}
              submit={async (f) => {
                const ok = await actions.change("/join", {
                  code,
                  availability: val(f, "availability"),
                  consent: true,
                })
                if (ok) setParams({})
                return ok
              }}
            >
              <strong>
                {preview.data.program.organization.name} · {preview.data.name} ·{" "}
                {preview.data.segment}
              </strong>
              <Input
                required
                name="availability"
                minLength={2}
                maxLength={90}
                aria-label="Availability"
                placeholder="Available from…"
              />
              <label className="flex items-start gap-2">
                <input required type="checkbox" className="mt-1" />I allow this
                organization to see my name and availability. Once approved, it
                can see my profile headline, skills and application stages,
                interview times, offer status and joining dates for its shared
                jobs, including previous applications. Leaving removes this
                access. Exported reports cannot be recalled.
              </label>
              <Button type="submit">Request membership</Button>
            </Form>
          ) : (
            <Load error={preview.error} />
          ))}
        <div className={flow}>
          {[
            ["CV builder", "cv-builder"],
            ["My profile", "profile"],
            ["Interview practice", "toolkit"],
            ["Assessments", "assessments"],
            ["Interviews", "interviews"],
          ].map(([name, path]) => (
            <Link
              key={path}
              className="text-[var(--primary)] underline"
              to={"/candidate/" + path}
            >
              {name}
            </Link>
          ))}
        </div>
      </Panel>
      {!data ? (
        <Load error={error} />
      ) : (
        data.map((m) => (
          <Panel
            key={m.id}
            title={m.group.program.organization.name + " · " + m.group.name}
          >
            <p className={tone}>
              {m.status} · Availability confirmed {date(m.confirmedAt)}
            </p>
            <Form
              disabled={actions.pending}
              submit={(f) =>
                actions.change(
                  "/mine/" + m.id,
                  { availability: val(f, "availability") },
                  "PUT",
                )
              }
            >
              <div className={flow}>
                <Input
                  required
                  name="availability"
                  aria-label="Current availability"
                  minLength={2}
                  maxLength={90}
                  defaultValue={m.availability}
                  className="min-w-36 flex-1"
                />
                <Button type="submit" variant="secondary">
                  Confirm availability
                </Button>
                <Button
                  variant="ghost"
                  onClick={() => {
                    if (
                      confirm(
                        "Remove your enrollment and stop sharing with this group?",
                      )
                    )
                      void actions.change("/mine/" + m.id, {}, "DELETE")
                  }}
                >
                  Leave and stop sharing
                </Button>
              </div>
            </Form>
            {m.status === "Approved" && (
              <GroupBoard groupId={m.group.id} mine actions={actions} />
            )}
          </Panel>
        ))
      )}
    </>
  )
}
function Commissions({
  actions,
  admin,
  group,
}: {
  actions: Actions
  admin: boolean
  group?: Group
}) {
  const { data, error } = useData<Lead[]>("/conversions", actions.revision)
  const [status, set] = useState("")
  if (!data) return <Load error={error} />
  const leads = data.filter((l) => !group || l.groupId === group.id)
  const shown = leads.filter((l) => !status || l.status === status)
  const total = (v: string) =>
    leads.filter((l) => v === l.status).reduce((a, l) => a + l.rewardPaise, 0)
  return (
    <Panel
      title={admin ? "Partner reviews and receipts" : "Campaign statement"}
    >
      <p>
        {leads.length} {leads.length===1?"signup":"signups"} ·{" "}
        {
          leads.filter((l) => l.status === "Approved" || l.status === "Paid")
            .length
        }{" "}
        qualified · {money(total("Approved"))} due · {money(total("Paid"))} paid
      </p>
      <div className={flow}>
        <Select
          aria-label="Filter referrals"
          className="max-w-52"
          value={status}
          onChange={(e) => set(e.target.value)}
        >
          <option value="">All referrals</option>
          {["Submitted", "Approved", "Rejected", "Paid"].map((s) => (
            <option key={s}>{s}</option>
          ))}
        </Select>
        <Button
          variant="secondary"
          disabled={!shown.length}
          onClick={() =>
            exportRows("commissions", [
              [
                "Reference",
                "Campaign",
                "Type",
                "Signup",
                "Status",
                "Amount INR",
                "Payment receipt",
                "Paid",
              ],
              ...shown.map((l) => [
                l.id,
                l.group.name,
                l.audience,
                l.createdAt,
                l.status,
                l.rewardPaise / 100,
                l.paymentRef || "",
                l.paidAt || "",
              ]),
            ])
          }
        >
          <Download size={14} />
          Download statement
        </Button>
      </div>
      <p className={tone}>
        Latest 1,000 registrations across campaigns. Paid amounts require a
        receipt from your payment provider. No funds are sent here.
      </p>
      {shown.map((l) => (
        <details key={l.id} className={row}>
          <summary className="cursor-pointer font-medium">
            {l.group.program.organization.name} · {l.group.name} · {l.audience}{" "}
            · {money(l.rewardPaise)} · {l.status}
          </summary>
          <p className={tone}>
            {date(l.createdAt)} · {l.id}
          </p>
          {l.user && (
            <p>
              {l.user.email} {l.user.organization?.name}{" "}
              {l.user.organization?.status}
            </p>
          )}
          <p>{l.decision}</p>
          {l.paymentRef && (
            <p>
              Receipt {l.paymentRef} · {date(l.paidAt!)}
            </p>
          )}
          {admin && ["Submitted", "Approved"].includes(l.status) && (
            <Form
              disabled={actions.pending}
              submit={(f) =>
                actions.change("/conversions/" + l.id, {
                  action: val(f, "action"),
                  reason: val(f, "reason"),
                  reference: val(f, "reference"),
                })
              }
            >
              {l.status === "Approved" ? (
                <>
                  <p>
                    Destination reference ·{" "}
                    {l.group.program.payoutReference ||
                      "Awaiting partner setup"}
                  </p>
                  <input type="hidden" name="action" value="Paid" />
                  <Input
                    name="reference"
                    required
                    aria-label="Payment receipt"
                    placeholder="External payment receipt ID"
                  />
                </>
              ) : (
                <Select
                  name="action"
                  aria-label="Commission decision"
                  defaultValue=""
                  required
                >
                  <option value="" disabled>
                    Choose decision
                  </option>
                  <option>Approve</option>
                  <option>Reject</option>
                </Select>
              )}
              <Input
                required
                minLength={3}
                name="reason"
                aria-label="Review evidence"
                placeholder="Evidence checked and reason"
              />
              <Button type="submit">
                {l.status === "Approved"
                  ? "Record payment receipt"
                  : "Confirm review"}
              </Button>
            </Form>
          )}
          {!admin && (
            <Form
              disabled={actions.pending}
              submit={(f) =>
                actions.change("/cases", {
                  category: "Dispute",
                  subject: "Referral dispute " + l.id,
                  body: val(f, "body"),
                  conversionId: l.id,
                })
              }
            >
              <Input
                name="body"
                required
                minLength={3}
                placeholder="Explain a problem with this referral"
                aria-label="Dispute reason"
              />
              <Button variant="secondary" type="submit">
                Open dispute
              </Button>
            </Form>
          )}
        </details>
      ))}
    </Panel>
  )
}

function Support({ admin, actions }: { admin: boolean; actions: Actions }) {
  const { data, error } = useData<Ticket[]>("/cases", actions.revision)
  return (
    <Panel title={admin ? "Support and escalations" : "Help and disputes"}>
      {!admin && (
        <Form
          disabled={actions.pending}
          submit={(f) =>
            actions.change("/cases", {
              category: val(f, "category"),
              subject: val(f, "subject"),
              body: val(f, "body"),
            })
          }
        >
          <div className={flow}>
            <Select
              className="max-w-44"
              name="category"
              aria-label="Request type"
            >
              <option>Support</option>
              <option>Incident</option>
            </Select>
            <Input
              name="subject"
              className="min-w-36 flex-1"
              minLength={3}
              maxLength={160}
              required
              placeholder="Subject"
              aria-label="Subject"
            />
          </div>
          <textarea
            className={area}
            name="body"
            required
            minLength={3}
            maxLength={1200}
            aria-label="Describe the issue"
            placeholder="What happened? Leave out passwords, payment details and sensitive information."
          />
          <Button type="submit">Submit request</Button>
        </Form>
      )}
      {!data ? (
        <Load error={error} />
      ) : !data.length ? (
        <p className={tone}>No cases yet.</p>
      ) : (
        [...data]
          .sort(
            (a, b) =>
              Number(b.status === "Escalated") -
              Number(a.status === "Escalated"),
          )
          .map((ticket) => (
            <details key={ticket.id} className={row}>
              <summary className="cursor-pointer break-words font-medium">
                {ticket.status} · {ticket.subject}
              </summary>
              <p className={tone}>
                {ticket.owner?.email} {ticket.category} {ticket.conversionId}
              </p>
              {ticket.replies.map((reply, i) => (
                <div key={i} className="rounded-lg bg-[var(--surface-2)] p-3">
                  <p className={tone}>
                    {reply.fromAdmin ? "Support team" : "Member"} ·{" "}
                    {date(reply.createdAt)}
                  </p>
                  <p className="whitespace-pre-wrap break-words">
                    {reply.body}
                  </p>
                </div>
              ))}
              <Form
                disabled={actions.pending}
                submit={(f) =>
                  actions.change("/cases/" + ticket.id, {
                    body: val(f, "body"),
                    ...(admin ? { status: val(f, "status") } : {}),
                  })
                }
              >
                <textarea
                  name="body"
                  required
                  minLength={3}
                  maxLength={1200}
                  placeholder="Write a reply"
                  aria-label="Reply"
                  className={area}
                />
                <div className={flow}>
                  {admin && (
                    <Select
                      aria-label="Case status"
                      name="status"
                      defaultValue={ticket.status}
                      className="max-w-48"
                    >
                      <option>Open</option>
                      <option>Escalated</option>
                      <option>Resolved</option>
                    </Select>
                  )}
                  <Button type="submit">Post reply</Button>
                </div>
              </Form>
            </details>
          ))
      )}
    </Panel>
  )
}
function ProgramView({ p, actions }: { p: Program; actions: Actions }) {
  const [active, setActive] = useState("")
  const g = p.groups.find((x) => x.id === active) ?? p.groups[0]
  const isPartner = p.kind === "Partner"
  return (
    <>
      <Panel title={names[p.kind] + " · " + p.status}>
        <p>
          {p.reviewNote ||
            "A platform administrator will check your organization details."}
        </p>
        {p.status === "Active" && (
          <>
            {isPartner && (
              <>
                <p>
                  Approved signup rewards · Candidate {money(p.candidateReward)}{" "}
                  · Employer {money(p.employerReward)}
                </p>
                <Form
                  disabled={actions.pending}
                  submit={(f) =>
                    actions.change(
                      "/programs/" + p.id + "/payout",
                      { reference: val(f, "destination") },
                      "PUT",
                    )
                  }
                >
                  <div className={flow}>
                    <label>
                      Payment provider alias
                      <Input
                        name="destination"
                        minLength={4}
                        maxLength={90}
                        required
                        defaultValue={p.payoutReference || ""}
                      />
                    </label>
                    <Button variant="secondary" type="submit">
                      Save reference
                    </Button>
                  </div>
                  <p className={tone}>
                    Use a provider-issued alias. Never enter card or bank
                    account numbers.
                  </p>
                </Form>
              </>
            )}
            <Form
              disabled={actions.pending}
              submit={async (f) => {
                const ok = await actions.change(
                  "/programs/" + p.id + "/groups",
                  { name: val(f, "name"), segment: val(f, "segment") },
                )
                if (ok) setActive("")
                return ok
              }}
            >
              <div className={flow}>
                <label>
                  New {groups[p.kind]}
                  <Input
                    name="name"
                    required
                    minLength={2}
                    maxLength={100}
                    placeholder="Name"
                  />
                </label>
                <label>
                  {p.kind === "Campus"
                    ? "Department and graduation year"
                    : isPartner
                      ? "Channel"
                      : "Specialty or sector"}
                  <Input name="segment" maxLength={120} required />
                </label>
                <Button type="submit">Add {groups[p.kind]}</Button>
              </div>
            </Form>
            {!!p.groups.length && (
              <label className="block">
                Choose a {groups[p.kind]}
                <Select
                  value={g.id}
                  onChange={(e) => setActive(e.target.value)}
                >
                  {p.groups.map((group) => (
                    <option key={group.id} value={group.id}>
                      {group.name} · {group.segment} ·{" "}
                      {isPartner
                        ? group._count.leads + (group._count.leads === 1 ? " signup" : " signups")
                        : group._count.members + (group._count.members === 1 ? " member" : " members")}
                    </option>
                  ))}
                </Select>
              </label>
            )}
          </>
        )}
      </Panel>
      {g && p.status === "Active" && (
        <Panel title={g.name + " · " + g.segment} key={g.id}>
          {isPartner ? (
            <>
              {["candidate", "employer"].map((audience) => {
                const url = site(audience + "/register?partner=" + g.code)
                return (
                  <div key={audience}>
                    <Share
                      label={"Referral link for " + audience + " signup"}
                      url={url}
                    />
                    <a
                      className="mt-2 inline-block text-[var(--primary)] underline"
                      download={audience + "-invitation.txt"}
                      href={
                        "data:text/plain;charset=utf-8," +
                        encodeURIComponent(
                          "Join MakersCorner through " +
                            p.organization.name +
                            ".\n" +
                            url +
                            "\nThe referring partner may receive a reward for qualified signups.",
                        )
                      }
                    >
                      Download invitation
                    </a>
                  </div>
                )
              })}
            </>
          ) : (
            <>
              <Share
                label="New member registration"
                url={site("candidate/register?invite=" + g.code)}
              />
              <Share
                label="Already signed in"
                url={site("candidate/network?invite=" + g.code)}
              />
              <p className={tone}>
                Members can also paste either link in Placement groups. Each
                person must consent before you can approve enrollment.
              </p>
            </>
          )}
          <Button
            variant="secondary"
            disabled={actions.pending}
            onClick={() => {
              if (
                confirm(
                  "Replace the invitation links? Previous links will stop working.",
                )
              )
                void actions.change("/groups/" + g.id + "/rotate", {})
            }}
          >
            Replace links
          </Button>
          {!isPartner && (
            <GroupBoard groupId={g.id} mine={false} actions={actions} />
          )}
        </Panel>
      )}
      {isPartner && g && p.status === "Active" && (
        <Commissions admin={false} actions={actions} group={g} />
      )}
    </>
  )
}

export default function NetworkPage() {
  const { user } = useAuth()
  return <UserNetwork key={user?.id} />
}
function UserNetwork() {
  const { user } = useAuth()
  const admin = user?.role === "SUPER_ADMIN",
    candidate = user?.role === "CANDIDATE",
    owner = user?.role === "COMPANY_ADMIN"
  const [revision, refresh] = useState(0)
  const [active, setActive] = useState("")
  const [pending, setPending] = useState(false),
    lock = useRef(false)
  const [notice, setNotice] = useState({ ok: true, text: "" })
  const { data, error } = useData<Program[]>(
    admin || owner ? "/programs" : null,
    revision,
  )
  const p = data?.find((x) => x.id === active) ?? data?.[0]
  const [tab, setTab] = useState(
    admin || candidate || owner ? "workspace" : "support",
  )
  const change: Change = async (url, body, method = "POST") => {
    if (lock.current) return false
    lock.current = true
    setPending(true)
    setNotice({ ok: true, text: "" })
    try {
      const result = await apiClient<unknown>("/api/network" + url, {
        method,
        body,
      })
      setNotice({
        ok: result.ok,
        text: result.ok
          ? "Saved."
          : result.error || "Could not save this change.",
      })
      if (result.ok) refresh((n) => n + 1)
      return result.ok
    } finally {
      lock.current = false
      setPending(false)
    }
  }
  const actions = { change, pending, revision }
  const sections = [
    ...(owner || admin || candidate
      ? [
          [
            "workspace",
            admin ? "Approvals" : candidate ? "My groups" : "My programs",
          ],
        ]
      : []),
    ...(admin ? [["rewards", "Partner referrals"]] : []),
    ["support", "Support"],
  ]
  return (
    <main className="mx-auto max-w-5xl space-y-5 p-3 text-sm text-[var(--ink)] sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold">
          {candidate ? "Placement groups" : "Programs and support"}
        </h1>
        <Button variant="secondary" onClick={() => refresh((x) => x + 1)}>
          <RotateCw size={14} />
          Refresh
        </Button>
      </div>
      <div className={flow}>
        {sections.map(([key, label]) => (
          <Button
            key={key}
            variant={tab === key ? "primary" : "secondary"}
            onClick={() => {
              setTab(key)
              setNotice({ ok: true, text: "" })
            }}
          >
            {label}
          </Button>
        ))}
      </div>
      {notice.text && (
        <div
          role="status"
          className={
            "sticky top-2 z-10 rounded-md border bg-[var(--surface)] p-3 " +
            (notice.ok ? "text-[var(--green)]" : "text-[var(--red)]")
          }
        >
          {notice.text}
        </div>
      )}
      {tab === "support" ? (
        <Support admin={admin} actions={actions} />
      ) : tab === "rewards" && admin ? (
        <Commissions actions={actions} admin />
      ) : candidate ? (
        <Memberships actions={actions} />
      ) : !data ? (
        <Load error={error} />
      ) : admin ? (
        <Approvals programs={data} actions={actions} />
      ) : (
        owner && (
          <>
            {!!data.length && (
              <div className={flow}>
                {data.map((pr) => (
                  <Button
                    key={pr.id}
                    variant={pr.id === p?.id ? "primary" : "secondary"}
                    onClick={() => setActive(pr.id)}
                  >
                    {names[pr.kind]}
                  </Button>
                ))}
              </div>
            )}
            {p && <ProgramView key={p.id} p={p} actions={actions} />}
            <ProgramSignup programs={data} actions={actions} />
          </>
        )
      )}
    </main>
  )
}
