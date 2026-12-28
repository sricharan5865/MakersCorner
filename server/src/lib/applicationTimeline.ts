/**
 * Deterministic application stage timeline builder (IMP5-061).
 * Uses only real ApplicationStatusHistory rows and current stage — never fabricates timestamps.
 */

export interface StatusHistoryInput {
  fromStage: string | null;
  toStage: string;
  note?: string;
  createdAt: Date | string;
}

export interface TimelineEntry {
  stage: string;
  fromStage: string | null;
  occurredAt: string;
  note: string;
  expectedUpdateHint: string;
}

const STAGE_UPDATE_HINTS: Record<string, string> = {
  Applied: "Typical initial review takes 3–5 business days.",
  "Under review": "The hiring team is reviewing your profile.",
  Shortlisted: "Expect interview scheduling or a screening update soon.",
  Assessment: "Complete the assigned assessment before the due date.",
  Interview: "Interview feedback is typically shared within 2–4 business days.",
  "Offer Released": "Review offer details and respond before the offer expiry date.",
  Hired: "Onboarding steps will be shared by the hiring team.",
  Joined: "Welcome aboard.",
  Rejected: "This application is closed.",
  Withdrawn: "You withdrew this application.",
};

export function buildApplicationTimeline(
  currentStage: string,
  history: StatusHistoryInput[],
  fallbackCreatedAt: Date | string
): {
  currentStage: string;
  expectedUpdateHint: string;
  events: TimelineEntry[];
} {
  const sorted = [...history].sort((a, b) => {
    const ta = new Date(a.createdAt).getTime();
    const tb = new Date(b.createdAt).getTime();
    return ta - tb;
  });

  const events: TimelineEntry[] = sorted.map((h) => ({
    stage: h.toStage,
    fromStage: h.fromStage,
    occurredAt: new Date(h.createdAt).toISOString(),
    note: h.note ?? "",
    expectedUpdateHint: STAGE_UPDATE_HINTS[h.toStage] ?? "Check back for updates from the hiring team.",
  }));

  if (events.length === 0) {
    events.push({
      stage: currentStage,
      fromStage: null,
      occurredAt: new Date(fallbackCreatedAt).toISOString(),
      note: "",
      expectedUpdateHint: STAGE_UPDATE_HINTS[currentStage] ?? "Check back for updates from the hiring team.",
    });
  }

  return {
    currentStage,
    expectedUpdateHint: STAGE_UPDATE_HINTS[currentStage] ?? "Check back for updates from the hiring team.",
    events,
  };
}
