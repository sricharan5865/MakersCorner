import { useEffect, useState } from "react"
import { Bot, FilePlus, WandSparkles } from "lucide-react"
import { CandidateCvBuilderPage } from "./CandidateCvBuilderPage"
import { ApplicationStudioPage } from "./CandidateFeaturePages"
import { CandidateAssistantPage } from "./CandidateAssistantPage"

export function CandidateCareerHubPage({
  initialTab = "cv-builder",
}: {
  initialTab?: "cv-builder" | "studio" | "assistant"
}) {
  const [tab, setTab] = useState<"cv-builder" | "studio" | "assistant">(initialTab)

  useEffect(() => {
    setTab(initialTab)
  }, [initialTab])

  return (
    <div className="space-y-4">
      <div className="print:hidden max-w-7xl mx-auto px-2 sm:px-4 pt-1">
        <div className="inline-flex flex-wrap items-center gap-1.5 rounded-xl bg-gray-100 p-1 border border-gray-200">
          <button
            type="button"
            onClick={() => setTab("cv-builder")}
            className={`px-3.5 py-2 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 transition cursor-pointer ${
              tab === "cv-builder"
                ? "bg-white text-[#0369A1] shadow-xs"
                : "text-gray-600 hover:text-gray-900"
            }`}
          >
            <FilePlus size={14} /> ATS CV Builder
          </button>
          <button
            type="button"
            onClick={() => setTab("studio")}
            className={`px-3.5 py-2 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 transition cursor-pointer ${
              tab === "studio"
                ? "bg-white text-[#0369A1] shadow-xs"
                : "text-gray-600 hover:text-gray-900"
            }`}
          >
            <WandSparkles size={14} /> Application Studio
          </button>
          <button
            type="button"
            onClick={() => setTab("assistant")}
            className={`px-3.5 py-2 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 transition cursor-pointer ${
              tab === "assistant"
                ? "bg-white text-[#0369A1] shadow-xs"
                : "text-gray-600 hover:text-gray-900"
            }`}
          >
            <Bot size={14} /> AI Career Assistant
          </button>
        </div>
      </div>

      {tab === "cv-builder" && <CandidateCvBuilderPage />}
      {tab === "studio" && <ApplicationStudioPage />}
      {tab === "assistant" && <CandidateAssistantPage />}
    </div>
  )
}
