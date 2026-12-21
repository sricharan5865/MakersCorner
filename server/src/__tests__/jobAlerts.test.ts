import test from "node:test";
import assert from "node:assert/strict";
import { matchesJobAlert } from "../services/jobAlerts";

const job = {
  title: "Senior C++ Engineer", department: "Platform", skills: ["Node.js", "React"],
  location: "Hyderabad", workMode: "On-site", organization: { name: "Example Company" },
};

test("job alerts match all keywords, location and normalized work mode", () => {
  assert.equal(matchesJobAlert({ keywords: "C++ engineer", location: "Hyderabad", workMode: "Onsite" }, job), true);
  assert.equal(matchesJobAlert({ keywords: "Node.js", location: "", workMode: null }, job), true);
  assert.equal(matchesJobAlert({ keywords: "Example Company", location: "", workMode: null }, job), true);
  assert.equal(matchesJobAlert({ keywords: "React", location: "Mumbai", workMode: null }, job), false);
  assert.equal(matchesJobAlert({ keywords: "React", location: "", workMode: "Remote" }, job), false);
  assert.equal(matchesJobAlert({ keywords: "", location: "", workMode: null }, job), false);
});
