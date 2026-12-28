/**
 * Offer term consistency checker (IMP3-054).
 * Verifies that key fields in offer letter text match the canonical Offer record.
 */

export interface OfferExpectedTerms {
  roleTitle: string;
  compensation: string;
  joiningDate?: string;
  location?: string;
}

export interface OfferConsistencyIssue {
  field: "roleTitle" | "compensation" | "joiningDate" | "location";
  expected: string;
  severity: "error" | "warning";
  message: string;
}

export interface OfferConsistencyReport {
  consistent: boolean;
  status: "clean" | "warning" | "error";
  checkedFields: number;
  issues: OfferConsistencyIssue[];
}

function normalize(value: string): string {
  return value.toLowerCase().replace(/\s+/g, " ").trim();
}

function extractNumericTokens(text: string): string[] {
  return (text.replace(/,/g, "").match(/\d+(?:\.\d+)?/g) ?? []).filter((t) => t.length > 0);
}

export function checkOfferConsistency(
  expected: OfferExpectedTerms,
  letterText: string
): OfferConsistencyReport {
  const haystack = normalize(letterText);
  const issues: OfferConsistencyIssue[] = [];
  let checkedFields = 0;

  if (expected.roleTitle?.trim()) {
    checkedFields += 1;
    const roleNorm = normalize(expected.roleTitle);
    if (!haystack.includes(roleNorm)) {
      issues.push({
        field: "roleTitle",
        expected: expected.roleTitle,
        severity: "error",
        message: `Role title "${expected.roleTitle}" was not found verbatim in the offer letter text.`,
      });
    }
  }

  if (expected.compensation?.trim()) {
    checkedFields += 1;
    const expectedNums = extractNumericTokens(expected.compensation);
    const letterNums = new Set(extractNumericTokens(letterText));
    const missing = expectedNums.filter((n) => !letterNums.has(n));
    if (expectedNums.length > 0 && missing.length === expectedNums.length) {
      issues.push({
        field: "compensation",
        expected: expected.compensation,
        severity: "error",
        message: `Compensation figure "${expected.compensation}" does not match any number found in the letter.`,
      });
    } else if (missing.length > 0) {
      issues.push({
        field: "compensation",
        expected: expected.compensation,
        severity: "warning",
        message: `Some compensation figures (${missing.join(", ")}) from "${expected.compensation}" were not found in the letter.`,
      });
    }
  }

  if (expected.joiningDate?.trim()) {
    checkedFields += 1;
    const dateNorm = normalize(expected.joiningDate);
    if (!haystack.includes(dateNorm)) {
      issues.push({
        field: "joiningDate",
        expected: expected.joiningDate,
        severity: "warning",
        message: `Joining date "${expected.joiningDate}" was not found verbatim in the letter text (verify format).`,
      });
    }
  }

  if (expected.location?.trim()) {
    checkedFields += 1;
    const locNorm = normalize(expected.location);
    if (!haystack.includes(locNorm)) {
      issues.push({
        field: "location",
        expected: expected.location,
        severity: "warning",
        message: `Work location "${expected.location}" was not found in the letter text.`,
      });
    }
  }

  const hasError = issues.some((i) => i.severity === "error");
  const status: OfferConsistencyReport["status"] = hasError
    ? "error"
    : issues.length > 0
      ? "warning"
      : "clean";
  return {
    consistent: issues.length === 0,
    status,
    checkedFields,
    issues,
  };
}
