import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { detectFileType, isExecutableBuffer, validateUploadSignature } from "../lib/fileSignature";
import { buildApplicationTimeline } from "../lib/applicationTimeline";

describe("fileSignature (IMP5-376)", () => {
  it("detects PDF, DOCX/ZIP, PNG, JPEG and blocks executables", () => {
    assert.equal(detectFileType(Buffer.from("%PDF-1.7 sample")), "pdf");
    assert.equal(detectFileType(Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00])), "docx");
    assert.equal(detectFileType(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a])), "png");
    assert.equal(detectFileType(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00])), "jpeg");

    const exe = Buffer.from([0x4d, 0x5a, 0x90, 0x00, 0x03]);
    assert.equal(isExecutableBuffer(exe), true);
    const res = validateUploadSignature(exe, ["pdf", "docx"]);
    assert.equal(res.ok, false);

    const pngCheck = validateUploadSignature(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d]), ["pdf"]);
    assert.equal(pngCheck.ok, false);
    assert.equal(pngCheck.detected, "png");
  });
});

describe("applicationTimeline (IMP5-061)", () => {
  it("sorts status history chronologically and preserves real timestamps", () => {
    const timeline = buildApplicationTimeline(
      "Interview",
      [
        { fromStage: "Shortlisted", toStage: "Interview", createdAt: "2026-12-22T10:00:00.000Z" },
        { fromStage: "Applied", toStage: "Shortlisted", createdAt: "2026-12-20T10:00:00.000Z" },
      ],
      "2026-12-19T10:00:00.000Z"
    );
    assert.equal(timeline.currentStage, "Interview");
    assert.equal(timeline.events.length, 2);
    assert.equal(timeline.events[0].stage, "Shortlisted");
    assert.equal(timeline.events[1].stage, "Interview");
    assert.ok(timeline.expectedUpdateHint.length > 0);
  });

  it("falls back to creation timestamp when history is empty", () => {
    const timeline = buildApplicationTimeline("Applied", [], "2026-12-19T10:00:00.000Z");
    assert.equal(timeline.events.length, 1);
    assert.equal(timeline.events[0].occurredAt, "2026-12-19T10:00:00.000Z");
  });
});
