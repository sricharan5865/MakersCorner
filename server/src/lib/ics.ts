function escapeIcsText(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/\r\n|\r|\n/g, "\\n")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,");
}

function formatIcsUtc(date: Date): string {
  return date.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
}

export interface InterviewIcsParams {
  uid: string;
  title: string;
  description: string;
  location: string;
  start: Date;
  durationMins: number;
  organizerName?: string;
  sequence?: number;
}

export function generateInterviewIcs(params: InterviewIcsParams): string {
  const start = params.start;
  const safeDurationMins =
    Number.isFinite(params.durationMins) && params.durationMins > 0
      ? params.durationMins
      : 45;
  const end = new Date(start.getTime() + Math.max(15, safeDurationMins) * 60_000);
  const now = new Date();
  const safeSequence =
    typeof params.sequence === "number" &&
    Number.isInteger(params.sequence) &&
    params.sequence >= 0
      ? params.sequence
      : 0;
  const organizerCn = params.organizerName?.trim()
    ? params.organizerName.trim().replace(/"/g, "'")
    : "";
  const formattedOrganizerCn =
    organizerCn && /[,;:\s]/.test(organizerCn) ? `"${organizerCn}"` : organizerCn;
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//MakersCorner//Interview Scheduler//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "BEGIN:VEVENT",
    `UID:${escapeIcsText(params.uid)}@makerscorner.ai`,
    `SEQUENCE:${safeSequence}`,
    `DTSTAMP:${formatIcsUtc(now)}`,
    `DTSTART:${formatIcsUtc(start)}`,
    `DTEND:${formatIcsUtc(end)}`,
    `SUMMARY:${escapeIcsText(params.title)}`,
    `DESCRIPTION:${escapeIcsText(params.description)}`,
    `LOCATION:${escapeIcsText(params.location)}`,
    ...(formattedOrganizerCn
      ? [`ORGANIZER;CN=${formattedOrganizerCn}:MAILTO:noreply@makerscorner.ai`]
      : []),
    "STATUS:CONFIRMED",
    "BEGIN:VALARM",
    "TRIGGER:-PT60M",
    "ACTION:DISPLAY",
    `DESCRIPTION:${escapeIcsText(`Reminder: ${params.title} starts in 1 hour`)}`,
    "END:VALARM",
    "END:VEVENT",
    "END:VCALENDAR",
  ];
  return lines.join("\r\n") + "\r\n";
}
