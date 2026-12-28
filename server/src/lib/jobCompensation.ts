// Pure helpers shared by the API and browser. Stored bounds are rupees per quoted period.
export type PayPeriod = "annual" | "monthly" | "hourly" | "daily"
type Quote = {
  salaryDisplay?: string | null
  salaryMin?: number | null
  salaryMax?: number | null
  payPeriod?: PayPeriod | null
}
const units: Record<PayPeriod, string> = {
  annual: "year",
  monthly: "month",
  daily: "day",
  hourly: "hour",
}
const periods: Record<PayPeriod, RegExp> = {
  annual: /lpa\b|\bannual(?:ly)?\b|(?:\/\s*|\bper\s+)(?:yr|year)\b|\bp\.a\b/i,
  monthly: /\bmonthly\b|(?:\/\s*|\bper\s+)(?:mo|month)\b|\bp\.m\b/i,
  daily: /\bdaily\b|(?:\/\s*|\bper\s+)day\b/i,
  hourly: /\bhourly\b|(?:\/\s*|\bper\s+)(?:hr|hour)\b/i,
}
export function statedPeriods(text: string) {
  return (Object.keys(periods) as PayPeriod[]).filter((p) =>
    periods[p].test(text),
  )
}
export function quotePeriod(quote: Quote) {
  const labels = statedPeriods(quote.salaryDisplay ?? "")
  if (
    labels.length > 1 ||
    (labels.length && quote.payPeriod && labels[0] !== quote.payPeriod)
  )
    return null
  return quote.payPeriod ?? labels[0] ?? null
}
export function annualAmount(amount: number | null | undefined, quote: Quote) {
  const period = quotePeriod(quote)
  if (
    !period ||
    !amount ||
    !Number.isFinite(amount) ||
    amount < 0 ||
    /[$€£]|\b(?:usd|eur|gbp)\b/i.test(quote.salaryDisplay ?? "")
  )
    return null
  // Consistent with the candidate comparison assumptions of 40 hours and 5 days a week.
  return amount * { annual: 1, monthly: 12, hourly: 2080, daily: 260 }[period]
}
export function salaryLabel(quote: Quote) {
  const text = quote.salaryDisplay?.trim()
  const { salaryMin: min, salaryMax: max } = quote
  const rupees = (n: number) => "₹" + n.toLocaleString("en-IN")
  const value =
    text ||
    (min && max
      ? min === max
        ? rupees(min)
        : rupees(min) + " – " + rupees(max)
      : min
        ? "From " + rupees(min)
        : max
          ? "Up to " + rupees(max)
          : "Not disclosed")
  if (!/\d/.test(value)) return value
  const period = quotePeriod(quote)
  if (!period) return value + " · Pay period not specified"
  return statedPeriods(value).length ? value : value + " per " + units[period]
}
export function parseQuotedAmount(value: string, period: PayPeriod | "") {
  const raw = value
    .trim()
    .replace(/[₹,\s]/g, "")
    .toLowerCase()
  const match = raw.match(
    /^(\d+(?:\.\d+)?)((?:lpa|lakh[s]?|lac[s]?|l|k|cr|crore[s]?)?)(?:\/(?:year|yr|month|mo|hour|hr|day))?$/,
  )
  if (!match || statedPeriods(value).some((p) => p !== period)) return NaN
  const amount = Number(match[1]),
    suffix = match[2]
  const factor = suffix.startsWith("l")
    ? 100000
    : suffix.startsWith("cr")
      ? 10000000
      : suffix === "k"
        ? 1000
        : period === "annual" && amount < 200
          ? 100000
          : 1
  const result = Math.round(amount * factor)
  return result > 0 && result <= 2147483647 ? result : NaN
}
