import test from "node:test"
import assert from "node:assert/strict"
import {
  salaryLabel,
  annualAmount,
  quotePeriod,
  parseQuotedAmount,
  statedPeriods,
} from "../lib/jobCompensation"
import {
  applicationFieldError,
  applicationEmail,
} from "../lib/publicApplication"

test("salary periods normalize once and never infer a frequency from rupee magnitudes", () => {
  assert.equal(annualAmount(25000, { payPeriod: "monthly" }), 300000)
  assert.equal(annualAmount(300000, { payPeriod: "annual" }), 300000)
  assert.equal(annualAmount(150, { payPeriod: "hourly" }), 312000)
  assert.equal(annualAmount(1200, { payPeriod: "daily" }), 312000)
  assert.equal(annualAmount(40000, { salaryDisplay: "40k/mo" }), 480000)
  assert.equal(annualAmount(1200000, { salaryDisplay: "₹12L–₹18L" }), null)
  assert.equal(annualAmount(80000, { salaryDisplay: "$80,000 per year" }), null)
  assert.equal(
    quotePeriod({ salaryDisplay: "12 LPA", payPeriod: "monthly" }),
    null,
  )
  assert.deepEqual(statedPeriods("12LPA–18LPA"), ["annual"])
  assert.equal(
    salaryLabel({ salaryMin: 25000, salaryMax: 30000, payPeriod: "monthly" }),
    "₹25,000 – ₹30,000 per month",
  )
  assert.equal(
    salaryLabel({ salaryDisplay: "12LPA–18LPA", payPeriod: "annual" }),
    "12LPA–18LPA",
  )
  assert.match(
    salaryLabel({ salaryDisplay: "₹12L–₹18L" }),
    /period not specified/,
  )
  assert.equal(parseQuotedAmount("25k", "monthly"), 25000)
  assert.equal(parseQuotedAmount("150", "hourly"), 150)
  assert.equal(parseQuotedAmount("3.5L", "annual"), 350000)
  assert.ok(Number.isNaN(parseQuotedAmount("25k/mo", "annual")))
  assert.ok(Number.isNaN(parseQuotedAmount("4-5", "annual")))
})

test("guest application checks required and typed answers, including zero, before any write", () => {
  const spec = JSON.stringify([
    { label: "Start date", type: "date", required: true },
    { label: "Years", type: "number", required: true },
    { label: "Mode", type: "select", options: ["Hybrid"], required: true },
    { label: "Consent", type: "checkbox", required: true },
  ])
  const answers = {
    Start_date: "2028-02-29",
    Years: 0,
    Mode: "Hybrid",
    Consent: true,
  }
  assert.equal(applicationFieldError(spec, answers), null)
  for (const bad of [
    { Years: " " },
    { Years: [] },
    { Years: false },
    { Years: "NaN" },
    { Mode: "remote" },
    { Start_date: "2026-02-29" },
    { Consent: "true" },
    { Consent: false },
  ]) {
    assert.ok(applicationFieldError(spec, { ...answers, ...bad }))
  }
  assert.ok(applicationEmail.test("guest+job@example.org"))
  assert.equal(applicationEmail.test("broken@"), false)
})
