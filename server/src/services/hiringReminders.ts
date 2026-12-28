import { Prisma } from "@prisma/client"
import prisma from "../lib/prisma"
import { notificationChanges } from "./notificationChanges"

// Each due event has a stable Notification primary key across restarts and workers.
// Re-read status and user preferences in the same statement as the insert.
export async function collectHiringReminders(
  db: Pick<Prisma.TransactionClient, "$queryRaw">,
  now = new Date(),
  scope?: string,
) {
  const clock = now.toISOString().slice(0, -1)
  const tomorrow = new Date(now.valueOf() + 86400000).toISOString().slice(0, 10)
  return db.$queryRaw<Array<{ userId: string; category: string }>>`
    WITH active AS (
      SELECT i.*, c."userId" as participant
      FROM "Interview" i
      JOIN "Organization" org ON org.id = i."organizationId" AND org.status IN ('ACTIVE','TRIAL')
      LEFT JOIN "Application" a ON a.id = i."applicationId"
      LEFT JOIN "CandidateProfile" c ON c.id=COALESCE(i."candidateId",a."candidateId")
      WHERE i.status IN ('SCHEDULED','COMPLETED')
        AND i."scheduledAt" BETWEEN ${clock}::timestamp - interval '7 days' AND ${clock}::timestamp + interval '1 hour'
        AND (a.id IS NULL OR a.stage NOT IN ('Rejected','Withdrawn','Joined'))
        ${scope ? Prisma.sql`AND i."organizationId" = ${scope}` : Prisma.empty}
    ), due AS (
      SELECT 'interview-'||i.id||'-'||i."scheduledAt" AS event, i.participant AS who, i."organizationId" AS org,
        'INTERVIEW' AS category, 'Upcoming interview · '||i.company AS title,
        i."roundType"||' · '||i.role||' · '||to_char(i."scheduledAt",'DD Mon YYYY HH24:MI')||' UTC' AS detail,
        '/candidate/interviews' AS destination
      FROM active i WHERE i.status='SCHEDULED' AND i."scheduledAt" > ${clock}::timestamp
      UNION ALL
      SELECT 'feedback-'||i.id||'-'||i."scheduledAt"||'-'||notice.kind, reviewer.id, i."organizationId",
        'INTERVIEW', notice.title, i."roundType"||' · '||i.role||' · '||i."candidateName", '/employer/interviews'
      FROM active i
      CROSS JOIN LATERAL (
        SELECT CASE WHEN i."scheduledAt"+make_interval(mins=>i."durationMins")+interval '24 hours' <= ${clock}::timestamp
          THEN 'overdue' ELSE 'initial' END AS kind,
          CASE WHEN i."scheduledAt"+make_interval(mins=>i."durationMins")+interval '24 hours' <= ${clock}::timestamp
          THEN 'Interview feedback overdue' ELSE 'Please submit interview feedback' END AS title
      ) notice
      CROSS JOIN LATERAL unnest(i."panelMembers") AS seat(label)
      CROSS JOIN LATERAL (
        SELECT min(u.id) AS id FROM "User" u
        WHERE u."organizationId"=i."organizationId" AND u."isActive"
          AND u.role IN ('INTERVIEWER','RECRUITER','HIRING_MANAGER','COMPANY_ADMIN')
          AND lower(trim(seat.label)) IN (lower(trim(u.email)),lower(trim(u."fullName")))
        HAVING count(*)=1
      ) reviewer
      WHERE (i.status='COMPLETED' OR i."scheduledAt"+make_interval(mins=>i."durationMins") <= ${clock}::timestamp)
        AND NOT EXISTS(SELECT 1 FROM "InterviewFeedback" f WHERE f."interviewId"=i.id AND f."reviewerId"=reviewer.id)
      UNION ALL
      SELECT 'joining-'||o.id||'-'||o."joiningDate", c."userId", o."organizationId",
        'OFFER', 'Joining tomorrow · '||org.name, o."roleTitle"||' · '||o."joiningDate"||' · Check your onboarding tasks.', '/candidate/onboarding'
      FROM "Offer" o
      JOIN "Organization" org ON org.id=o."organizationId" AND org.status IN ('ACTIVE','TRIAL')
      LEFT JOIN "Application" a ON a.id=o."applicationId"
      JOIN "CandidateProfile" c ON c.id=COALESCE(o."candidateId",a."candidateId")
      WHERE o.status='Accepted' AND o."joiningDate"=${tomorrow}
        AND (a.id IS NULL OR a.stage NOT IN ('Joined','Rejected','Withdrawn'))
        ${scope ? Prisma.sql`AND o."organizationId"=${scope}` : Prisma.empty}
    )
    INSERT INTO "Notification"(id,"userId","organizationId",category,title,detail,"to","createdAt")
    SELECT 'reminder-'||d.event||'-'||u.id,u.id,d.org,d.category,left(d.title,180),left(d.detail,500),d.destination,${clock}::timestamp
    FROM due d JOIN "User" u ON u.id=d.who AND u."isActive"
    LEFT JOIN "NotificationPreference" p ON p."userId"=u.id
    WHERE COALESCE(p."inAppEnabled",true)
    ON CONFLICT (id) DO NOTHING RETURNING "userId",category
  `
}

export function startHiringReminders() {
  let running = false
  const run = async () => {
    if (running) return
    running = true
    try {
      const inserted = await collectHiringReminders(prisma)
      for (const { userId, category } of inserted)
        notificationChanges.emit(userId, category)
    } catch (err) {
      console.warn(
        "[hiring-reminders] run failed",
        err instanceof Error ? err.name : "unknown",
      )
    } finally {
      running = false
    }
  }
  const interval = setInterval(() => void run(), 5 * 60 * 1000)
  interval.unref()
  return () => clearInterval(interval)
}
