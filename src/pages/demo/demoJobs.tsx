import { useEffect, useRef, useState, type ReactNode } from "react"
import { Link } from "react-router"
import { ArrowRight, Bookmark, Check, X } from "lucide-react"
import {
  readDemoSavedIds,
  writeDemoSavedIds,
  type SampleRole,
} from "./sampleRoles"
import styles from "./HomePreview.module.css"

export function useBookmarks() {
  const [saved, setSaved] = useState(readDemoSavedIds)
  function toggle(id: string) {
    const next = saved.includes(id)
      ? saved.filter((value) => value !== id)
      : [...saved, id]
    writeDemoSavedIds(next)
    setSaved(next)
  }
  return { saved, toggle }
}

export function CompanyMark({ role }: { role: SampleRole }) {
  const icons: Record<string, ReactNode> = {
    CL: (
      <>
        <path
          fill="#0f7063"
          d="M24 2H12a12 12 0 0 0 0 24h5v-6h-5a6 6 0 1 1 0-12h12z"
        />
        <path fill="#41b998" d="M11 11h15v6H11zm9 9h6v6h-6z" />
      </>
    ),
    iS: (
      <>
        <path
          fill="#2150a9"
          d="m14 1 13 7-13 7L1 8zm-13 17 13 7 13-7v4l-13 6-13-6z"
        />
        <path fill="#0aafcc" d="m1 12 13 7 13-7v3l-13 7-13-7z" />
      </>
    ),
    NL: (
      <path
        fill="#7840ba"
        d="m14 0 2.5 9L24 4l-5 8 9 2-9 2 5 8-7.5-5-2.5 9-2.5-9L4 24l5-8-9-2 9-2-5-8 7.5 5Z"
      />
    ),
    TG: (
      <g fill="none" stroke="#148052" strokeWidth="2">
        <circle cx="14" cy="14" r="12" />
        <ellipse cx="14" cy="14" rx="5" ry="12" />
        <path d="M3 10h22M3 18h22" />
      </g>
    ),
    HC: <path fill="#b94229" d="M1 22h26l-4 5H6zm2-2L15 1v19zm14 0V8l9 12Z" />,
    M: (
      <path
        fill="none"
        stroke="#203768"
        strokeWidth="4"
        strokeLinejoin="round"
        d="M3 25V3l11 13L25 3v22"
      />
    ),
  }
  return (
    <span className={styles.mark} aria-hidden="true">
      <svg viewBox="0 0 28 28">{icons[role.initials]}</svg>
    </span>
  )
}

export function PreviewDialog({
  title,
  onClose,
  children,
  closeLabel = "Close",
}: {
  title: string
  onClose: () => void
  children: ReactNode
  closeLabel?: string
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    const overflow = document.body.style.overflow
    document.body.style.overflow = "hidden"
    return () => {
      dialog.close()
      document.body.style.overflow = overflow
    }
  }, [])
  return (
    <dialog
      className={styles.dialog}
      ref={ref}
      aria-label={title}
      onCancel={onClose}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div>
        <button
          type="button"
          aria-label={closeLabel}
          onClick={onClose}
          className={styles.close}
        >
          <X size={19} />
        </button>
        {children}
      </div>
    </dialog>
  )
}

export function JobDetail({
  role,
  saved,
  toggle,
  onClose,
}: {
  role: SampleRole
  saved: boolean
  toggle: (id: string) => void
  onClose: () => void
}) {
  return (
    <PreviewDialog title={role.title} onClose={onClose}>
      <div className={styles.company}>
        <CompanyMark role={role} />
        {role.company}
      </div>
      <h2>{role.title}</h2>
      <p>
        {role.location}
        {role.location !== role.workMode && " · " + role.workMode} ·{" "}
        {role.experience} · {role.posted}
      </p>
      <strong>{role.salary} per year</strong>
      <h3>What you’ll work on</h3>
      <p>{role.summary}</p>
      <h3>Skills for this role</h3>
      <ul>
        {role.skills.map((skill) => (
          <li key={skill}>{skill}</li>
        ))}
      </ul>
      <div className={styles.modalActions}>
        <button
          type="button"
          aria-pressed={saved}
          onClick={() => toggle(role.id)}
        >
          {saved ? <Check size={16} /> : <Bookmark size={16} />}{" "}
          {saved ? "Saved" : "Save job"}
        </button>
        <Link to="/#jobs-section">
          Browse live jobs <ArrowRight size={16} />
        </Link>
      </div>
    </PreviewDialog>
  )
}
