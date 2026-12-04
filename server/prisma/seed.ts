import { PrismaClient } from "@prisma/client"
import bcrypt from "bcryptjs"

const prisma = new PrismaClient()

/**
 * Development seed.
 *
 * Everything here must be internally consistent: seat counts are derived from
 * real users (not hand-written), dates are relative to today, and the seeded
 * application points at the resume row that was actually created.
 */

const SEED_PASSWORD = "Demo@1234"

function atLocalTime(daysFromNow: number, hour: number, minute: number): Date {
  const d = new Date()
  d.setDate(d.getDate() + daysFromNow)
  d.setHours(hour, minute, 0, 0)
  return d
}

function ymd(date: Date): string {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, "0")
  const day = String(date.getDate()).padStart(2, "0")
  return `${y}-${m}-${day}`
}

async function syncSeats(organizationId: string): Promise<void> {
  const activeUsers = await prisma.user.count({
    where: { organizationId, isActive: true },
  })
  await prisma.organization.update({
    where: { id: organizationId },
    data: { seatsUsed: activeUsers },
  })
}

async function main() {
  if (process.env.NODE_ENV === "production" && process.env.ALLOW_PROD_SEED !== "1") {
    throw new Error(
      "Refusing to seed demo data in production. Set ALLOW_PROD_SEED=1 if this is intentional.",
    )
  }

  const passwordHash = await bcrypt.hash(SEED_PASSWORD, 10)

  const nexora = await prisma.organization.upsert({
    where: { id: "org-nexora" },
    update: {},
    create: {
      id: "org-nexora",
      name: "Nexora Labs",
      industry: "Enterprise SaaS",
      plan: "SCALE",
      seatsTotal: 50,
      region: "ap-south-1",
      status: "ACTIVE",
    },
  })

  const candidateUser = await prisma.user.upsert({
    where: { email: "priya.sharma@email.com" },
    update: {},
    create: {
      email: "priya.sharma@email.com",
      passwordHash,
      fullName: "Priya Sharma",
      role: "CANDIDATE",
    },
  })

  const employerUser = await prisma.user.upsert({
    where: { email: "neha.kapoor@nexoralabs.io" },
    update: {},
    create: {
      email: "neha.kapoor@nexoralabs.io",
      passwordHash,
      fullName: "Neha Kapoor",
      role: "RECRUITER",
      organizationId: nexora.id,
    },
  })

  await prisma.user.upsert({
    where: { email: "aditi.rao@talentnetwork.ai" },
    update: {},
    create: {
      email: "aditi.rao@talentnetwork.ai",
      passwordHash,
      fullName: "Aditi Rao",
      role: "SUPER_ADMIN",
    },
  })

  // Fast Login accounts matching PublicHomePage.tsx
  const ispatialOrg = await prisma.organization.upsert({
    where: { id: "org-ispatial" },
    update: {},
    create: {
      id: "org-ispatial",
      name: "Ispatial Techno",
      industry: "AI & Enterprise Software",
      plan: "ENTERPRISE",
      seatsTotal: 100,
      region: "ap-south-1",
      status: "ACTIVE",
    },
  })

  const sriCharanUser = await prisma.user.upsert({
    where: { email: "sri.charan@email.com" },
    update: {},
    create: {
      email: "sri.charan@email.com",
      passwordHash,
      fullName: "Sri Charan",
      role: "CANDIDATE",
    },
  })

  await prisma.candidateProfile.upsert({
    where: { userId: sriCharanUser.id },
    update: {},
    create: {
      userId: sriCharanUser.id,
      headline: "Full-Stack AI Engineer · React, Node.js & Cloud",
      city: "Hyderabad",
      noticePeriod: "15 days",
      currentCtc: "18L",
      expectedCtc: "26L",
      summary: "Full-stack engineer building AI-powered recruitment and developer platforms.",
      skills: ["TypeScript", "React", "Node.js", "PostgreSQL", "Docker", "Azure"],
    },
  })

  await prisma.user.upsert({
    where: { email: "enterprise@ispatialtech.com" },
    update: {},
    create: {
      email: "enterprise@ispatialtech.com",
      passwordHash,
      fullName: "Ispatial Techno",
      role: "COMPANY_ADMIN",
      organizationId: ispatialOrg.id,
    },
  })

  await prisma.user.upsert({
    where: { email: "ist@talentnetwork.ai" },
    update: {},
    create: {
      email: "ist@talentnetwork.ai",
      passwordHash,
      fullName: "IST Admin",
      role: "SUPER_ADMIN",
    },
  })

  await syncSeats(ispatialOrg.id)
  await syncSeats(nexora.id)

  const priyaProfile = await prisma.candidateProfile.upsert({
    where: { userId: candidateUser.id },
    update: {},
    create: {
      userId: candidateUser.id,
      headline: "Senior Product Designer · Design Systems & Fintech UX",
      city: "Bengaluru",
      noticePeriod: "30 days",
      currentCtc: "24L",
      expectedCtc: "32L",
      summary:
        "Senior Product Designer with 7+ years of experience leading cross-functional token architecture and merchant onboarding flows.",
      skills: ["Figma Variables", "Design Systems", "User Research", "Prototyping", "Style Dictionary"],
      experienceJson: [
        {
          company: "Razorpay",
          role: "Lead Product Designer",
          period: "2022 – Present",
          impact: "Drove a 24% merchant onboarding activation lift.",
        },
      ],
      certifications: ["Google UX Design Professional Certificate"],
    },
  })

  const resume = await prisma.resumeVersion.upsert({
    where: { id: "resume-seed-1" },
    update: { candidateId: priyaProfile.id },
    create: {
      id: "resume-seed-1",
      candidateId: priyaProfile.id,
      title: "Fintech & Design Systems Lead (Primary)",
      fileName: "Priya_Sharma_Product_Design_Lead.pdf",
      fileUrl: "",
      targetRole: "Senior / Staff Product Designer",
      isDefault: true,
      primarySkills: ["Figma Variables", "Design Tokens", "User Research"],
      extractedText: "",
    },
  })

  const job = await prisma.job.upsert({
    where: { id: "job-seed-1" },
    update: {},
    create: {
      id: "job-seed-1",
      organizationId: nexora.id,
      title: "Senior Product Designer",
      department: "Product & Design",
      location: "Bengaluru",
      workMode: "Hybrid",
      salaryMin: 2800000,
      salaryMax: 3600000,
      salaryDisplay: "₹28L–₹36L",
      type: "HOT",
      status: "ACTIVE",
      openings: 2,
      description: "Shape end-to-end enterprise platform experiences and scale our design system.",
      skills: ["Figma", "Design Systems", "User Research"],
      screeningQuestions: ["Share a design system you scaled across squads."],
      autoShortlistThreshold: 50,
    },
  })

  // The application now references the resume created above instead of a
  // hardcoded id that the client refused to send (#39).
  const application = await prisma.application.upsert({
    where: { jobId_candidateId: { jobId: job.id, candidateId: priyaProfile.id } },
    update: { resumeId: resume.id },
    create: {
      jobId: job.id,
      candidateId: priyaProfile.id,
      resumeId: resume.id,
      stage: "Interview",
      matchScore: 94,
      coverNote:
        "Excited to bring design token governance and fintech UX experience to Nexora Labs.",
    },
  })

  const interviewDate = atLocalTime(2, 10, 0)
  const availability = await prisma.interviewerAvailability.upsert({
    where: { id: "avail-seed-1" },
    update: { date: ymd(interviewDate) },
    create: {
      id: "avail-seed-1",
      interviewerId: employerUser.id,
      interviewerName: "Neha Kapoor",
      organizationId: nexora.id,
      roleTitle: "Senior Product Designer",
      roundType: "Portfolio Review",
      date: ymd(interviewDate),
      windowStart: "10:00",
      windowEnd: "13:00",
      slotDurationMins: 45,
      format: "Google Meet Video Call",
    },
  })

  const slotPairs = [
    ["slot-seed-1", "10:00", "10:45", "BOOKED"],
    ["slot-seed-2", "10:45", "11:30", "AVAILABLE"],
    ["slot-seed-3", "11:30", "12:15", "AVAILABLE"],
    ["slot-seed-4", "12:15", "13:00", "AVAILABLE"],
  ] as const

  for (const [id, startTime, endTime, status] of slotPairs) {
    await prisma.timeSlot.upsert({
      where: { id },
      update: { endTime, status },
      create: {
        id,
        availabilityId: availability.id,
        startTime,
        endTime,
        status,
        bookedByCandidateId: status === "BOOKED" ? priyaProfile.id : null,
        bookedByCandidateName: status === "BOOKED" ? "Priya Sharma" : null,
      },
    })
  }

  await prisma.interview.upsert({
    where: { id: "int-seed-1" },
    update: { scheduledAt: interviewDate, candidateId: priyaProfile.id },
    create: {
      id: "int-seed-1",
      organizationId: nexora.id,
      applicationId: application.id,
      candidateId: priyaProfile.id,
      slotId: "slot-seed-1",
      title: "Portfolio Review & Systems Deep-Dive",
      candidateName: "Priya Sharma",
      company: "Nexora Labs",
      role: "Senior Product Designer",
      roundType: "Portfolio Review",
      scheduledAt: interviewDate,
      durationMins: 45,
      format: "Google Meet Video Call",
      // No fabricated meeting URL: leave it empty until a real one is created.
      meetingLink: "",
      panelMembers: ["Neha Kapoor"],
      status: "SCHEDULED",
    },
  })

  console.log("Seed completed successfully.")
  console.log(`Candidate login: priya.sharma@email.com / ${SEED_PASSWORD}`)
  console.log(`Recruiter login: neha.kapoor@nexoralabs.io / ${SEED_PASSWORD}`)
  console.log(`Admin login: aditi.rao@talentnetwork.ai / ${SEED_PASSWORD}`)
}

main()
  .catch((e) => {
    console.error(e)
    process.exit(1)
  })
  .finally(async () => {
    await prisma.$disconnect()
  })
