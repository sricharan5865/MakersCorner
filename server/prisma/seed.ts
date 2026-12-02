import { PrismaClient } from "@prisma/client"
import bcrypt from "bcryptjs"

const prisma = new PrismaClient()

async function main() {
  const passwordHash = await bcrypt.hash("Demo@1234", 10)

  // 1. Seed Organizations
  const nexora = await prisma.organization.upsert({
    where: { id: "org-nexora" },
    update: {},
    create: {
      id: "org-nexora",
      name: "Nexora Labs",
      industry: "Enterprise SaaS",
      plan: "SCALE",
      seatsTotal: 50,
      seatsUsed: 42,
      creditsCap: 10000,
      creditsUsed: 2580,
      region: "ap-south-1",
      status: "ACTIVE",
    },
  })

  await prisma.organization.upsert({
    where: { id: "org-tata" },
    update: {},
    create: {
      id: "org-tata",
      name: "Tata Group Global",
      industry: "Conglomerate",
      plan: "ENTERPRISE",
      seatsTotal: 500,
      seatsUsed: 480,
      creditsCap: 100000,
      creditsUsed: 84200,
      region: "ap-south-1",
      status: "ACTIVE",
    },
  })

  await prisma.organization.upsert({
    where: { id: "org-zentrix" },
    update: {},
    create: {
      id: "org-zentrix",
      name: "Zentrix Labs",
      industry: "Developer Tools",
      plan: "SCALE",
      seatsTotal: 75,
      seatsUsed: 64,
      creditsCap: 15000,
      creditsUsed: 6100,
      region: "ap-southeast-1",
      status: "ACTIVE",
    },
  })

  // 2. Seed Demo Users (Candidate, Employer, Platform Admin)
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

  const adminUser = await prisma.user.upsert({
    where: { email: "aditi.rao@talentnetwork.ai" },
    update: {},
    create: {
      email: "aditi.rao@talentnetwork.ai",
      passwordHash,
      fullName: "Aditi Rao",
      role: "SUPER_ADMIN",
    },
  })

  // 3. Seed Candidate Profile & Resume Versions
  const priyaProfile = await prisma.candidateProfile.upsert({
    where: { userId: candidateUser.id },
    update: {},
    create: {
      userId: candidateUser.id,
      headline: "Senior Product Designer · Design Systems & Fintech UX",
      city: "Bengaluru",
      noticePeriod: "30 days",
      currentCtc: "₹24L PA",
      expectedCtc: "₹32L PA",
      summary:
        "Senior Product Designer with 7+ years of experience leading cross-functional token architecture and merchant onboarding flows.",
      skills: ["Figma Variables", "Design Systems", "User Research", "Prototyping", "Style Dictionary"],
      experienceJson: [
        {
          company: "Razorpay",
          role: "Lead Product Designer",
          period: "2022 – Present",
          impact: "Drove 24% merchant onboarding activation lift.",
        },
      ],
      certifications: ["Google UX Design Professional Certificate"],
    },
  })

  await prisma.resumeVersion.upsert({
    where: { id: "cv-ver-1" },
    update: {},
    create: {
      id: "cv-ver-1",
      candidateId: priyaProfile.id,
      title: "Fintech & Design Systems Lead (Primary)",
      fileName: "Priya_Sharma_Product_Design_Lead_2026.pdf",
      targetRole: "Senior / Staff Product Designer",
      atsScore: 96,
      isDefault: true,
      primarySkills: ["Figma Variables", "Design Tokens", "User Research"],
    },
  })

  // 4. Seed Jobs
  const job1 = await prisma.job.upsert({
    where: { id: "job-1" },
    update: {},
    create: {
      id: "job-1",
      organizationId: nexora.id,
      title: "Senior Product Designer",
      department: "Product & Design",
      location: "Bengaluru · Hybrid",
      workMode: "Hybrid",
      salaryMin: 2800000,
      salaryMax: 3600000,
      salaryDisplay: "₹28L–₹36L",
      type: "HOT",
      status: "ACTIVE",
      description: "Shape end-to-end enterprise platform experiences and scale our design system.",
      skills: ["Figma", "Design Systems", "User Research"],
      screeningQuestions: ["Share a design system you scaled across squads."],
      autoShortlistThreshold: 82,
    },
  })

  await prisma.job.upsert({
    where: { id: "job-2" },
    update: {},
    create: {
      id: "job-2",
      organizationId: nexora.id,
      title: "Staff Backend Engineer",
      department: "Engineering",
      location: "Hyderabad · Hybrid",
      workMode: "Hybrid",
      salaryMin: 3400000,
      salaryMax: 4400000,
      salaryDisplay: "₹34L–₹44L",
      type: "SMB",
      status: "ACTIVE",
      description: "Architect distributed high-concurrency backend services.",
      skills: ["Go", "PostgreSQL", "Kafka", "Kubernetes"],
      screeningQuestions: ["Describe a high-QPS bottleneck you resolved."],
      autoShortlistThreshold: 80,
    },
  })

  // 5. Seed Application
  const app1 = await prisma.application.upsert({
    where: { jobId_candidateId: { jobId: job1.id, candidateId: priyaProfile.id } },
    update: {},
    create: {
      jobId: job1.id,
      candidateId: priyaProfile.id,
      resumeId: "cv-ver-1",
      stage: "Interview",
      matchScore: 94,
      coverNote: "Excited to bring design token governance and fintech UX experience to Nexora Labs.",
    },
  })

  // 6. Seed Interviewer Availability Window & Pre-Sliced Slots (4 slots of 45 mins)
  const avail = await prisma.interviewerAvailability.upsert({
    where: { id: "avail-1" },
    update: {},
    create: {
      id: "avail-1",
      interviewerId: employerUser.id,
      interviewerName: "Neha Kapoor",
      organizationId: nexora.id,
      roleTitle: "Senior Product Designer",
      roundType: "Portfolio Review",
      date: "2026-11-28",
      windowStart: "10:00",
      windowEnd: "13:00",
      slotDurationMins: 45,
      format: "Google Meet Video Call",
    },
  })

  const slotPairs = [
    ["slot-1", "10:00", "10:45", "BOOKED"],
    ["slot-2", "10:45", "11:30", "AVAILABLE"],
    ["slot-3", "11:30", "12:15", "AVAILABLE"],
    ["slot-4", "12:15", "13:00", "AVAILABLE"],
  ] as const

  for (const [id, startTime, endTime, status] of slotPairs) {
    await prisma.timeSlot.upsert({
      where: { id },
      update: {},
      create: {
        id,
        availabilityId: avail.id,
        startTime,
        endTime,
        status,
        bookedByCandidateId: status === "BOOKED" ? priyaProfile.id : null,
        bookedByCandidateName: status === "BOOKED" ? "Priya Sharma" : null,
      },
    })
  }

  // 7. Seed Interview & Audit Log
  await prisma.interview.upsert({
    where: { id: "int-seed-1" },
    update: {},
    create: {
      id: "int-seed-1",
      applicationId: app1.id,
      slotId: "slot-1",
      title: "Portfolio Review & Systems Deep-Dive",
      candidateName: "Priya Sharma",
      company: "Nexora Labs",
      role: "Senior Product Designer",
      roundType: "Portfolio Review",
      scheduledAt: new Date("2026-11-28T10:00:00+05:30"),
      durationMins: 45,
      format: "Google Meet Video Call",
      meetingLink: "https://meet.google.com/tn-nxr-demo",
      panelMembers: ["Neha Kapoor", "Vikram Singh"],
      status: "SCHEDULED",
    },
  })

  await prisma.auditLog.create({
    data: {
      actorId: adminUser.id,
      action: "SEED_INITIALIZED",
      targetType: "System",
      targetId: "talent_network",
      metadata: { seededAt: new Date().toISOString() },
    },
  })

  console.log("Seed completed successfully.")
}

main()
  .catch((e) => {
    console.error(e)
    process.exit(1)
  })
  .finally(async () => {
    await prisma.$disconnect()
  })
