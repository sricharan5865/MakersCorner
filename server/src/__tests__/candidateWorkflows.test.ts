import test from "node:test";
import assert from "node:assert/strict";
import {
  checkInRequestInput, checkInResponseInput, checkInResponseMatches,
  externalApplicationInput, savedSearchInput,
} from "../lib/candidateWorkflowInputs";
import { prepareScreeningAnswers } from "../lib/screeningAnswers";
import { calculateHiringPlan, hiringPlanInput } from "../lib/hiringPlan";
import { careerPlanInput } from "../lib/careerPlan";

test("saved searches retain all supported filters and sort", () => {
  const result = savedSearchInput.parse({
    name: " Remote roles ", query: "React", location: "India",
    filters: ["Remote", "20+ LPA", "Remote"], sort: "salary",
  });
  assert.deepEqual(result.filters, ["Remote", "20+ LPA"]);
  assert.equal(result.name, "Remote roles");
  assert.equal(result.sort, "salary");
  assert.equal(savedSearchInput.safeParse({ name: "Test", filters: ["Unknown"] }).success, false);
});

test("external applications validate stage, URL and date format", () => {
  const app = { company: "Example", role: "Engineer", appliedAt: "2026-12-20", url: "https://example.com/job" };
  assert.equal(externalApplicationInput.parse(app).stage, "Applied");
  assert.equal(externalApplicationInput.safeParse({ ...app, url: "file:///tmp/job" }).success, false);
  assert.equal(externalApplicationInput.safeParse({ ...app, stage: "Unknown" }).success, false);
});

test("check-in answers must cover precisely the requested fields", () => {
  const request = checkInRequestInput.parse({ requestedFields: ["interest", "noticePeriodDays"] });
  const answer = checkInResponseInput.parse({ interest: "Interested", noticePeriodDays: 0 });
  assert.equal(checkInResponseMatches(request.requestedFields, answer), true);
  assert.equal(checkInResponseMatches(request.requestedFields, { interest: "Interested" }), false);
  assert.equal(checkInResponseMatches(request.requestedFields, { ...answer, expectedCtc: "INR 12 LPA" }), false);
  assert.equal(checkInResponseInput.safeParse({ noticePeriodDays: -1 }).success, false);
});

test("screening snapshots preserve question and answer order", () => {
  assert.deepEqual(prepareScreeningAnswers([" Why? ", "", "When?"], [" Fit ", "Today"]), {
    ok: true, answers: [{ question: "Why?", answer: "Fit" }, { question: "When?", answer: "Today" }],
  });
  assert.equal(prepareScreeningAnswers(["Why?"], [" "]).ok, false);
  assert.equal(prepareScreeningAnswers(["Why?"], []).ok, false);
  assert.deepEqual(prepareScreeningAnswers([], undefined), { ok: true, answers: [] });
});

test("hiring plans expose capacity and cost assumptions", () => {
  const plan = hiringPlanInput.parse({
    targetHires: 3, targetDate: "2026-12-27", weeklyCapacity: 12, interviewToHire: 25,
    sourcingCost: 1000, assessmentCost: 500, agencyCost: 0, otherCost: 500,
  });
  const result = calculateHiringPlan(plan, 2, new Date("2026-12-20T12:00:00Z"));
  assert.equal(result.requiredInterviews, 12);
  assert.equal(result.availableInterviews, 12);
  assert.equal(result.feasible, true);
  assert.equal(result.costPerHire, 1000);
  assert.equal(calculateHiringPlan(plan, 0, new Date("2026-12-28T12:00:00Z")).feasible, false);
  assert.equal(calculateHiringPlan(plan, 0).costPerHire, null);
});

test("career plans require distinct milestones", () => {
  const milestone = { id: "one", title: "Practice", done: false, dueDate: "" };
  assert.equal(careerPlanInput.safeParse({ targetRole: "Engineer", milestones: [milestone] }).success, true);
  assert.equal(careerPlanInput.safeParse({ targetRole: "Engineer", milestones: [milestone, milestone] }).success, false);
});
