import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { ERROR_CODES, formatErrorEnvelope } from "../lib/errorCodes";

describe("errorCodes (IMP-115)", () => {
  it("formats known codes with retry hints and falls back safely for unknown codes", () => {
    const rate = formatErrorEnvelope("RATE_LIMITED");
    assert.equal(rate.code, "RATE_LIMITED");
    assert.equal(rate.retryable, true);
    assert.ok(rate.error.length > 0);

    const budget = formatErrorEnvelope("AI_BUDGET_EXCEEDED");
    assert.equal(budget.retryable, false);
    assert.equal(ERROR_CODES.AGENT_PAUSED.httpStatus, 503);

    const unknown = formatErrorEnvelope("SOME_UNKNOWN_CODE", "Custom detail");
    assert.equal(unknown.code, "INTERNAL_ERROR");
    assert.equal(unknown.error, "Custom detail");
  });
});
