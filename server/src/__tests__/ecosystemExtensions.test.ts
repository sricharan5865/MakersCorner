import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { Request, Response } from "express";
import {
  asObj,
  getActorScope,
  getScope,
  hashAuditDigest,
  makeId,
  safeCsvCell,
  wrapHandler,
} from "../lib/ecosystemStore";
import { handleRouteError } from "../lib/routeHelpers";
import { UnsafeUrlError } from "../lib/urlSafety";
import type { AuthUserPayload } from "../middleware/auth";

describe("ecosystemStore helpers", () => {
  it("scopes authenticated org users by organizationId", () => {
    const user = {
      id: "user-123",
      email: "owner@acme.com",
      role: "COMPANY_ADMIN",
      organizationId: "org-456",
      fullName: "Owner",
    } as AuthUserPayload;
    const scope = getScope(user);
    assert.equal(scope.orgId, "org-456");
    assert.equal(scope.actorId, "user-123");
    assert.deepEqual(scope.scopeWhere, { organizationId: "org-456" });
  });

  it("isolates users without an organization to actorId and null orgId", () => {
    const user = {
      id: "cand-789",
      email: "cand@example.com",
      role: "CANDIDATE",
      organizationId: null,
      fullName: "Cand",
    } as unknown as AuthUserPayload;
    const scope = getScope(user);
    assert.equal(scope.orgId, null);
    assert.deepEqual(scope.scopeWhere, { actorId: "cand-789", organizationId: null });
  });

  it("neutralizes demo-* identifiers", () => {
    const user = {
      id: "demo-user-1",
      email: "demo@example.com",
      role: "RECRUITER",
      organizationId: "demo-org-1",
      fullName: "Demo",
    } as AuthUserPayload;
    const scope = getScope(user);
    assert.equal(scope.orgId, null);
    assert.equal(scope.actorId, null);
    assert.deepEqual(scope.scopeWhere, { actorId: "__none__", organizationId: null });
  });

  it("prevents CSV formula injection and escapes quotes", () => {
    assert.equal(safeCsvCell('=CMD|" /C calc"!A0'), '"\'=CMD|"" /C calc""!A0"');
    assert.equal(safeCsvCell("+1+1"), '"\'+1+1"');
    assert.equal(safeCsvCell("-5"), '"\'-5"');
    assert.equal(safeCsvCell("@SUM(A1)"), '"\'@SUM(A1)"');
    assert.equal(safeCsvCell('Acme "North"'), '"Acme ""North"""');
    assert.equal(safeCsvCell(null), '""');
  });

  it("produces deterministic tamper-sensitive SHA-256 digests", () => {
    const d1 = hashAuditDigest({ id: "apr_1", status: "APPROVED" });
    const d2 = hashAuditDigest({ id: "apr_1", status: "APPROVED" });
    const d3 = hashAuditDigest({ id: "apr_1", status: "REJECTED" });
    assert.equal(d1, d2);
    assert.notEqual(d1, d3);
    assert.equal(d1.length, 64);
  });

  it("guards asObj against arrays, null, and primitives", () => {
    assert.deepEqual(asObj(null), {});
    assert.deepEqual(asObj(["a", "b"]), {});
    assert.deepEqual(asObj("text"), {});
    assert.deepEqual(asObj({ ok: true }), { ok: true });
  });

  it("generates unique prefixed IDs", () => {
    const id1 = makeId("apr");
    const id2 = makeId("apr");
    assert.ok(id1.startsWith("apr_"));
    assert.ok(id2.startsWith("apr_"));
    assert.notEqual(id1, id2);
  });

  it("isolates personal records with getActorScope even when users share an org", () => {
    const userA = {
      id: "user-a",
      email: "a@acme.com",
      role: "RECRUITER",
      organizationId: "shared-org",
      fullName: "User A",
    } as AuthUserPayload;
    const userB = {
      id: "user-b",
      email: "b@acme.com",
      role: "RECRUITER",
      organizationId: "shared-org",
      fullName: "User B",
    } as AuthUserPayload;
    const scopeA = getActorScope(userA);
    const scopeB = getActorScope(userB);
    assert.equal(scopeA.orgId, null);
    assert.equal(scopeB.orgId, null);
    assert.deepEqual(scopeA.scopeWhere, { actorId: "user-a", organizationId: null });
    assert.deepEqual(scopeB.scopeWhere, { actorId: "user-b", organizationId: null });
    assert.notDeepEqual(scopeA.scopeWhere, scopeB.scopeWhere);
  });

  it("maps UnsafeUrlError to HTTP 400 in wrapHandler instead of 500", async () => {
    let statusCode = 0;
    let payload: unknown = null;
    const req = {
      user: {
        id: "user-1",
        email: "owner@acme.com",
        role: "COMPANY_ADMIN",
        organizationId: "org-1",
        fullName: "Owner",
      },
    } as unknown as Request;
    const res = {
      status(code: number) {
        statusCode = code;
        return this;
      },
      json(body: unknown) {
        payload = body;
        return this;
      },
    } as unknown as Response;

    const handler = wrapHandler(async () => {
      throw new UnsafeUrlError("vacancy feed URL must not target a private network");
    }, "create vacancy feed");

    await handler(req, res, () => {});
    assert.equal(statusCode, 400);
    assert.deepEqual(payload, { error: "vacancy feed URL must not target a private network" });
  });

  it("maps UnsafeUrlError to HTTP 400 globally in handleRouteError", () => {
    let statusCode = 0;
    let payload: unknown = null;
    const res = {
      status(code: number) {
        statusCode = code;
        return this;
      },
      json(body: unknown) {
        payload = body;
        return this;
      },
    } as unknown as Response;

    handleRouteError(
      res,
      new UnsafeUrlError("aggregation feed URL must not target a private network"),
      "admin job aggregation",
    );

    assert.equal(statusCode, 400);
    assert.deepEqual(payload, { error: "aggregation feed URL must not target a private network" });
  });
});
