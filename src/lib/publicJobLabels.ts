export const experienceLevels = [
  "0-1 Years (Entry level)",
  "1-3 Years (Junior)",
  "3-5 Years (Senior)",
  "5-8 Years (Lead / Staff)",
  "8-12 Years (Principal / Director)",
  "12+ Years (VP / CXO)",
]
function range(text: string) {
  const nums = text.match(/\d+(?:\.\d+)?/g)?.map(Number)
  if (!nums)
    return /\b(freshers?|entry[ -]level|no experience|graduates?|internship)\b/i.test(
      text,
    )
      ? [0, 0]
      : null
  const divisor = /\bmonths?\b/i.test(text) ? 12 : 1
  const start = nums[0] / divisor
  if (/up to|less than/i.test(text)) return [0, start]
  return [
    start,
    nums.length >= 2
      ? nums[1] / divisor
      : /\+|at least|minimum/i.test(text)
        ? Infinity
        : start,
  ]
}
export function matchesExperience(text: string, filter: string) {
  const selected = range(filter)
  if (!selected) return true
  const job = range(text)
  return !!job && job[1] >= selected[0] && job[0] <= selected[1]
}
export function applicantLabel(count?: number) {
  return typeof count === "number"
    ? count + (count === 1 ? " applicant" : " applicants")
    : "Applicant count unavailable"
}
