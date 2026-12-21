import { RecruitmentCommunity } from "../components/RecruitmentCommunity"

export function EmployerCommunityPage() {
  return <div className="mx-auto max-w-5xl space-y-5 px-4 py-2">
    <div className="page-header"><div><span className="eyebrow">Recruitment team</span>
      <h1>Community</h1><p>Discuss hiring work with your organization’s team.</p></div></div>
    <RecruitmentCommunity audience="employer" />
  </div>
}
