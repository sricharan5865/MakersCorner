import test from "node:test";
import assert from "node:assert/strict";
import { ENGINE_VERSION, scoreCandidateForJob } from "../services/intelligenceEngine";

const SENIOR_FULLSTACK_JOB = {
  id: "bench-job-1",
  title: "Senior Full-Stack Engineer",
  department: "Engineering",
  location: "Hyderabad",
  workMode: "Hybrid",
  experienceRange: "4-7 years",
  salaryMin: 1800000,
  salaryMax: 2800000,
  skills: ["React", "TypeScript", "Node.js", "PostgreSQL", "Docker"],
  description: "Build scalable React, TypeScript, and Node.js services backed by PostgreSQL and Docker.",
};

test("AI matching engine exposes version and ranks strong candidate above weak candidate", () => {
  assert.ok(ENGINE_VERSION.length > 0);

  const strong = scoreCandidateForJob(
    {
      id: "bench-cand-strong",
      headline: "Senior Full-Stack Engineer with 5 years experience",
      city: "Hyderabad",
      skills: ["ReactJS", "TS", "NodeJS", "Postgres", "Docker", "AWS"],
      expectedCtc: "22 LPA",
      experienceYears: 5,
      summary: "Delivered React, TypeScript, Node.js, and PostgreSQL production systems.",
    },
    SENIOR_FULLSTACK_JOB,
  );

  const weak = scoreCandidateForJob(
    {
      id: "bench-cand-weak",
      headline: "Accountant",
      city: "Jaipur",
      skills: ["Tally", "GST", "Excel"],
      expectedCtc: "6 LPA",
      experienceYears: 1,
      summary: "Bookkeeping and statutory filing specialist.",
    },
    SENIOR_FULLSTACK_JOB,
  );

  assert.equal(strong.engineVersion, ENGINE_VERSION);
  assert.equal(weak.engineVersion, ENGINE_VERSION);
  assert.ok(
    strong.score > weak.score + 25,
    `Expected strong (${strong.score}) to clearly outrank weak (${weak.score})`,
  );
  assert.ok(strong.matchedSkills.length >= 4);
  assert.ok(weak.missingSkills.length >= 4);
});

test("AI matching normalizes synonyms deterministically", () => {
  const result = scoreCandidateForJob(
    {
      id: "bench-cand-syn",
      headline: "Full Stack Developer",
      city: "Hyderabad",
      skills: ["react.js", "typescript", "node js", "psql", "docker"],
      experienceYears: 4,
    },
    SENIOR_FULLSTACK_JOB,
  );

  assert.equal(result.matchedSkills.length, 5);
  assert.equal(result.missingSkills.length, 0);
});

test("AI matching is deterministic for identical inputs", () => {
  const candidate = {
    id: "bench-cand-det",
    headline: "Software Engineer",
    city: "Bengaluru",
    skills: ["React", "TypeScript", "Node.js"],
    experienceYears: 4,
    expectedCtc: "20 LPA",
  };

  const first = scoreCandidateForJob(candidate, SENIOR_FULLSTACK_JOB);
  const second = scoreCandidateForJob(candidate, SENIOR_FULLSTACK_JOB);

  assert.equal(first.score, second.score);
  assert.deepEqual(first.matchedSkills, second.matchedSkills);
  assert.deepEqual(first.missingSkills, second.missingSkills);
});

test("AI matching incorporates structured interview feedback scores", () => {
  const candidate = {
    id: "bench-cand-fb",
    headline: "Senior Engineer",
    city: "Hyderabad",
    skills: ["React", "TypeScript", "Node.js"],
    experienceYears: 5,
  };

  const withoutFb = scoreCandidateForJob(candidate, SENIOR_FULLSTACK_JOB, null, []);
  const withStrongFb = scoreCandidateForJob(candidate, SENIOR_FULLSTACK_JOB, null, [
    {
      technicalScore: 5,
      problemSolvingScore: 5,
      communicationScore: 4,
      cultureScore: 5,
      recommendation: "Strong Hire",
    },
  ]);

  assert.equal(withoutFb.factors.interviewScore, null);
  assert.ok(typeof withStrongFb.factors.interviewScore === "number");
  assert.ok(withStrongFb.factors.interviewScore >= 90);
  assert.ok(withStrongFb.score >= withoutFb.score - 5);
  assert.ok(withStrongFb.score <= 100);
});
