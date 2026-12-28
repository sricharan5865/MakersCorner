import { useEffect, useMemo, useState } from "react"
import { useLocation, useNavigate } from "react-router"
import { ArrowRight, FileText, Sparkles, X } from "lucide-react"
import { useAuth } from "../context/AuthContext"
import { useAppState } from "../context/AppStateContext"
import { computeCandidateProfileCompletion, readStoredProfileExt } from "../lib/profileCompletion"
import { Button } from "./ui"

export function ProfileCompletionNudge() {
  const { user } = useAuth()
  const { candidateProfile, resumeVersions } = useAppState("resumes", "profile")
  const navigate = useNavigate()
  const location = useLocation()
  const [visible, setVisible] = useState(false)

  const userId = user?.id || ""
  const storageKey = userId ? `tn-profile-nudge-${userId}` : ""
  const profileLoaded = Boolean(candidateProfile.email || candidateProfile.fullName)

  const storedExt = useMemo(() => readStoredProfileExt(user?.id), [user?.id])

  const missingItems = useMemo(() => {
    const items: string[] = []
    if (!candidateProfile.fullName?.trim() || candidateProfile.fullName.trim() === "Candidate") items.push("Full name")
    if (!candidateProfile.city?.trim()) items.push("Location")
    if (!storedExt.gender) items.push("Gender")
    if (!storedExt.dob) items.push("Date of birth")
    if (!storedExt.preferredJobType) items.push("Preferred job type")
    if (!storedExt.preferredLocation) items.push("Preferred location")
    if (!Array.isArray(storedExt.education) || storedExt.education.length === 0) items.push("Education")
    if (candidateProfile.skills.length === 0) items.push("Skills")
    if (!Array.isArray(storedExt.languages) || storedExt.languages.length === 0) items.push("Languages")
    if (!Array.isArray(storedExt.internships) || storedExt.internships.length === 0) items.push("Internships")
    if (!Array.isArray(storedExt.projects) || storedExt.projects.length === 0) items.push("Projects")
    if (!candidateProfile.summary?.trim()) items.push("Summary")
    if (!Array.isArray(storedExt.competitiveExams) || storedExt.competitiveExams.length === 0) items.push("Competitive exams")
    if (candidateProfile.experience.length === 0) items.push("Experience")
    if (resumeVersions.length === 0) items.push("Resume")
    return items
  }, [candidateProfile, resumeVersions.length, storedExt])

  const { completionPct: readinessPct } = useMemo(
    () =>
      computeCandidateProfileCompletion({
        fullName: candidateProfile.fullName || user?.fullName || "",
        city: candidateProfile.city || "",
        skills: candidateProfile.skills || [],
        summary: candidateProfile.summary || "",
        experience: candidateProfile.experience || [],
        resumeCount: resumeVersions.length,
        ext: storedExt,
      }),
    [candidateProfile, user?.fullName, resumeVersions.length, storedExt],
  )

  useEffect(() => {
    if (!profileLoaded || !user || user.role !== "CANDIDATE" || !storageKey) {
      setVisible(false)
      return
    }
    if (missingItems.length === 0) {
      setVisible(false)
      return
    }
    if (
      location.pathname.startsWith("/candidate/profile") ||
      location.pathname.startsWith("/candidate/resume") ||
      location.pathname.startsWith("/candidate/cv-builder")
    ) {
      setVisible(false)
      return
    }
    try {
      if (sessionStorage.getItem(storageKey) === "1") {
        setVisible(false)
        return
      }
    } catch {
      // ignore storage errors
    }
    setVisible(true)
  }, [profileLoaded, user, storageKey, missingItems.length, location.pathname])

  const dismiss = () => {
    setVisible(false)
    if (storageKey) {
      try {
        sessionStorage.setItem(storageKey, "1")
      } catch {
        // ignore
      }
    }
  }

  if (!visible) return null

  return (
    <div
      role="region"
      aria-label="Profile completion reminder"
      className="mb-4 rounded-xl border border-[#0369A1]/25 bg-[#E0F2FE]/60 px-4 py-3 flex flex-col md:flex-row md:items-center justify-between gap-3"
    >
      <div className="flex-1 min-w-0 space-y-1.5">
        <div className="flex items-center gap-2.5 flex-wrap">
          <span className="text-xs font-bold text-[#0F172A]">
            Profile {readinessPct}% complete
          </span>
          <div className="h-1.5 w-28 rounded-full bg-white/80 overflow-hidden">
            <div
              className="h-full rounded-full bg-[#0369A1] transition-[width] duration-300"
              style={{ width: `${readinessPct}%` }}
            />
          </div>
          <span className="text-xs text-[#475569]">
            Missing: {missingItems.join(" · ")}
          </span>
        </div>
      </div>

      <div className="flex items-center gap-2 flex-wrap flex-shrink-0">
        <Button
          className="h-8 px-3 text-xs"
          onClick={() => navigate("/candidate/profile")}
        >
          Complete profile <ArrowRight size={13} />
        </Button>
        {resumeVersions.length === 0 && (
          <>
            <Button
              variant="secondary"
              className="h-8 px-3 text-xs"
              onClick={() => navigate("/candidate/cv-builder")}
            >
              <Sparkles size={13} /> Build ATS CV
            </Button>
            <Button
              variant="secondary"
              className="h-8 px-3 text-xs"
              onClick={() => navigate("/candidate/resume")}
            >
              <FileText size={13} /> Upload resume
            </Button>
          </>
        )}
        <button
          type="button"
          aria-label="Dismiss reminder"
          onClick={dismiss}
          className="w-7 h-7 rounded-lg text-[#475569] hover:text-[#0F172A] hover:bg-white/70 flex items-center justify-center cursor-pointer"
        >
          <X size={14} />
        </button>
      </div>
    </div>
  )
}
