import fs from "node:fs";
import path from "node:path";
import bcrypt from "bcryptjs";
import { PrismaClient } from "@prisma/client";
import { generateAtsCvDocxBuffer } from "../src/services/atsCvDocxGenerator";

const prisma = new PrismaClient();
const uploadsDir = path.resolve(process.cwd(), "uploads");
fs.mkdirSync(uploadsDir, { recursive: true });

interface SeedCandidate {
  email: string;
  fullName: string;
  headline: string;
  city: string;
  phone: string;
  noticePeriod: string;
  noticePeriodDays: number;
  currentCtc: string;
  expectedCtc: string;
  expectedCtcLakhs: number;
  experienceYears: number;
  skills: string[];
  summary: string;
  experience: Array<{ company: string; role: string; period: string; impact: string }>;
  certifications: string[];
  atsScore: number;
  resumeTitle: string;
  targetRole: string;
}

const candidates: SeedCandidate[] = [
  {
    email: "arjun.reddy.java@email.com",
    fullName: "Arjun Reddy",
    headline: "Java Developer · Spring Boot & Microservices",
    city: "Bengaluru",
    phone: "+91 98450 11223",
    noticePeriod: "15 days",
    noticePeriodDays: 15,
    currentCtc: "14 LPA",
    expectedCtc: "18 LPA",
    expectedCtcLakhs: 18,
    experienceYears: 3.5,
    skills: ["Java", "Spring Boot", "SQL", "REST API", "Microservices", "PostgreSQL", "Docker", "JUnit"],
    summary: "Backend Java Developer with 3.5 years building high-throughput Spring Boot REST APIs, SQL schemas, and event-driven microservices.",
    experience: [
      { company: "Infosys Finacle", role: "Java Developer", period: "2023–Present", impact: "Reduced Spring Boot API p95 latency by 38% across payment settlement services." },
      { company: "Wipro Digital", role: "Associate Software Engineer", period: "2022–2023", impact: "Built automated JUnit integration tests covering 86% of core SQL workflows." },
    ],
    certifications: ["Oracle Certified Java SE 17 Developer"],
    atsScore: 91,
    resumeTitle: "Arjun Reddy - Java Developer CV",
    targetRole: "Java Developer",
  },
  {
    email: "kavya.nair.javaintern@email.com",
    fullName: "Kavya Nair",
    headline: "Java Intern · Spring Boot & Core Java Fresher",
    city: "Hyderabad",
    phone: "+91 98480 22334",
    noticePeriod: "Immediate",
    noticePeriodDays: 0,
    currentCtc: "0 LPA",
    expectedCtc: "6 LPA",
    expectedCtcLakhs: 6,
    experienceYears: 0.5,
    skills: ["Java", "Spring Boot", "SQL", "REST API", "Git", "HTML", "CSS"],
    summary: "Final-year CS graduate and Java intern with hands-on project experience building Spring Boot CRUD APIs and PostgreSQL backends.",
    experience: [
      { company: "Zoho Campus Lab", role: "Java Developer Intern", period: "2026–Present", impact: "Built student placement REST API with Spring Boot, JPA, and SQL." },
    ],
    certifications: ["NPTEL Programming in Java"],
    atsScore: 78,
    resumeTitle: "Kavya Nair - Java Intern Resume",
    targetRole: "Java Developer",
  },
  {
    email: "rohan.mehta.qa@email.com",
    fullName: "Rohan Mehta",
    headline: "Senior QA & Test Automation Engineer",
    city: "Pune",
    phone: "+91 98230 33445",
    noticePeriod: "30 days",
    noticePeriodDays: 30,
    currentCtc: "16 LPA",
    expectedCtc: "22 LPA",
    expectedCtcLakhs: 22,
    experienceYears: 5,
    skills: ["Test Automation", "Playwright", "Selenium", "API Testing", "Java", "SQL", "Postman", "CI/CD"],
    summary: "QA and test engineering specialist focused on end-to-end automated test suites, regression testing, and API contract validation. Strong test strategy across web and microservices.",
    experience: [
      { company: "Freshworks", role: "Senior Test Automation Engineer", period: "2022–Present", impact: "Cut release test cycle from 3 days to 40 minutes using Playwright and parallel CI test runners." },
      { company: "Persistent Systems", role: "QA Engineer", period: "2020–2022", impact: "Authored 450+ automated API and UI test cases for enterprise SaaS." },
    ],
    certifications: ["ISTQB Certified Tester Foundation Level"],
    atsScore: 88,
    resumeTitle: "Rohan Mehta - QA Test Automation CV",
    targetRole: "QA Automation Engineer",
  },
  {
    email: "ananya.iyer.fullstack@email.com",
    fullName: "Ananya Iyer",
    headline: "Senior Full-Stack Engineer · React & Node.js",
    city: "Bengaluru",
    phone: "+91 98800 44556",
    noticePeriod: "30 days",
    noticePeriodDays: 30,
    currentCtc: "24 LPA",
    expectedCtc: "32 LPA",
    expectedCtcLakhs: 32,
    experienceYears: 6,
    skills: ["React", "TypeScript", "Node.js", "PostgreSQL", "Tailwind CSS", "GraphQL", "Docker", "AWS"],
    summary: "Full-stack engineer shipping accessible React + TypeScript frontends and resilient Node.js/PostgreSQL APIs for high-growth SaaS products.",
    experience: [
      { company: "Razorpay", role: "Senior Software Engineer", period: "2022–Present", impact: "Led merchant onboarding portal rebuild increasing activation by 22%." },
      { company: "Swiggy", role: "Software Engineer", period: "2019–2022", impact: "Built real-time order dashboard serving 40k+ restaurant partners." },
    ],
    certifications: ["AWS Certified Developer Associate"],
    atsScore: 93,
    resumeTitle: "Ananya Iyer - Senior Full-Stack CV",
    targetRole: "Senior Full-Stack Engineer",
  },
  {
    email: "meera.krishnan.design@email.com",
    fullName: "Meera Krishnan",
    headline: "Senior Product Designer · Design Systems & Fintech UX",
    city: "Mumbai",
    phone: "+91 98200 55667",
    noticePeriod: "15 days",
    noticePeriodDays: 15,
    currentCtc: "22 LPA",
    expectedCtc: "28 LPA",
    expectedCtcLakhs: 28,
    experienceYears: 5.5,
    skills: ["Figma", "Design Systems", "User Research", "Prototyping", "Accessibility", "UX Writing"],
    summary: "Product designer focused on scalable design token systems, WCAG-compliant fintech flows, and research-driven experimentation.",
    experience: [
      { company: "CRED", role: "Senior Product Designer", period: "2022–Present", impact: "Unified 3 product surfaces under a single Figma variable design system." },
    ],
    certifications: ["NN/g UX Certification"],
    atsScore: 89,
    resumeTitle: "Meera Krishnan - Product Designer CV",
    targetRole: "Senior Product Designer",
  },
  {
    email: "vikram.joshi.devops@email.com",
    fullName: "Vikram Joshi",
    headline: "Cloud & DevOps Engineer · Kubernetes & Terraform",
    city: "Bengaluru",
    phone: "+91 98451 66778",
    noticePeriod: "30 days",
    noticePeriodDays: 30,
    currentCtc: "20 LPA",
    expectedCtc: "26 LPA",
    expectedCtcLakhs: 26,
    experienceYears: 4.5,
    skills: ["Docker", "Kubernetes", "Terraform", "AWS", "CI/CD", "Linux", "Prometheus", "GitHub Actions"],
    summary: "Platform engineer automating multi-region AWS deployments, zero-downtime Kubernetes rollouts, and observability pipelines.",
    experience: [
      { company: "PhonePe", role: "DevOps Engineer", period: "2022–Present", impact: "Improved deployment frequency 4x while reducing rollback incidents by 60%." },
    ],
    certifications: ["CKA — Certified Kubernetes Administrator"],
    atsScore: 87,
    resumeTitle: "Vikram Joshi - DevOps Engineer CV",
    targetRole: "DevOps Engineer",
  },
  {
    email: "divya.rao.data@email.com",
    fullName: "Divya Rao",
    headline: "Data Engineer · Python, Spark & SQL",
    city: "Hyderabad",
    phone: "+91 98490 77889",
    noticePeriod: "30 days",
    noticePeriodDays: 30,
    currentCtc: "18 LPA",
    expectedCtc: "24 LPA",
    expectedCtcLakhs: 24,
    experienceYears: 4,
    skills: ["Python", "SQL", "PostgreSQL", "Apache Spark", "Airflow", "dbt", "Snowflake", "ETL"],
    summary: "Data engineer designing reliable ETL pipelines, warehouse modeling, and automated data quality test checks for analytics teams.",
    experience: [
      { company: "Flipkart", role: "Data Engineer II", period: "2022–Present", impact: "Processed 1.5TB daily clickstream events with 99.9% SLA reliability." },
    ],
    certifications: ["Databricks Certified Data Engineer Associate"],
    atsScore: 86,
    resumeTitle: "Divya Rao - Data Engineer CV",
    targetRole: "Data Engineer",
  },
  {
    email: "karthik.verma.fe@email.com",
    fullName: "Karthik Verma",
    headline: "Frontend Engineer · React, TypeScript & Tailwind CSS",
    city: "Remote",
    phone: "+91 98110 88990",
    noticePeriod: "Immediate",
    noticePeriodDays: 0,
    currentCtc: "15 LPA",
    expectedCtc: "20 LPA",
    expectedCtcLakhs: 20,
    experienceYears: 3.5,
    skills: ["React", "TypeScript", "Tailwind CSS", "Next.js", "Jest", "Vite", "HTML", "CSS"],
    summary: "UI-focused frontend engineer crafting fast, responsive React applications with strong automated component test coverage.",
    experience: [
      { company: "Meesho", role: "Frontend Engineer", period: "2022–Present", impact: "Improved Core Web Vitals LCP by 41% across seller web dashboard." },
    ],
    certifications: [],
    atsScore: 85,
    resumeTitle: "Karthik Verma - Frontend Engineer CV",
    targetRole: "Frontend Engineer",
  },
  {
    email: "sneha.patel.be@email.com",
    fullName: "Sneha Patel",
    headline: "Backend Engineer · Node.js, PostgreSQL & Redis",
    city: "Ahmedabad",
    phone: "+91 98250 99001",
    noticePeriod: "15 days",
    noticePeriodDays: 15,
    currentCtc: "17 LPA",
    expectedCtc: "23 LPA",
    expectedCtcLakhs: 23,
    experienceYears: 4,
    skills: ["Node.js", "TypeScript", "PostgreSQL", "Redis", "REST API", "Prisma", "Docker"],
    summary: "Backend systems engineer focused on transactional integrity, idempotent job queues, and clean REST API contracts.",
    experience: [
      { company: "Postman", role: "Backend Engineer", period: "2022–Present", impact: "Scaled webhook delivery worker to 12k events/sec with dead-letter recovery." },
    ],
    certifications: [],
    atsScore: 84,
    resumeTitle: "Sneha Patel - Backend Engineer CV",
    targetRole: "Backend Engineer",
  },
  {
    email: "rahul.singh.mobile@email.com",
    fullName: "Rahul Singh",
    headline: "Mobile App Developer · React Native & TypeScript",
    city: "Delhi NCR",
    phone: "+91 98100 10112",
    noticePeriod: "30 days",
    noticePeriodDays: 30,
    currentCtc: "16 LPA",
    expectedCtc: "21 LPA",
    expectedCtcLakhs: 21,
    experienceYears: 4,
    skills: ["React Native", "TypeScript", "React", "REST API", "Firebase", "Android", "iOS"],
    summary: "Cross-platform mobile developer delivering smooth 60fps iOS & Android apps with offline caching and push notification workflows.",
    experience: [
      { company: "Zomato", role: "SDE-2 Mobile", period: "2022–Present", impact: "Reduced mobile app crash rate from 1.4% to 0.28% across 2M+ monthly users." },
    ],
    certifications: [],
    atsScore: 82,
    resumeTitle: "Rahul Singh - React Native CV",
    targetRole: "Mobile Developer",
  },
];

async function run() {
  if (
    process.env.NODE_ENV === "production" &&
    process.env.ALLOW_PROD_SEED !== "true"
  ) {
    throw new Error(
      "Refusing to run seed-10-candidates in production without ALLOW_PROD_SEED=true",
    );
  }
  const passwordHash = await bcrypt.hash("Candidate@2026!", 10);
  let createdCount = 0;

  for (const c of candidates) {
    const resumeText = [
      `${c.fullName} — ${c.headline}`,
      `Location: ${c.city} | Notice: ${c.noticePeriod} | Expected CTC: ${c.expectedCtc}`,
      `Email: ${c.email} | Phone: ${c.phone}`,
      "",
      "SUMMARY",
      c.summary,
      "",
      "SKILLS",
      c.skills.join(", "),
      "",
      "EXPERIENCE",
      ...c.experience.map((e) => `- ${e.role} at ${e.company} (${e.period}): ${e.impact}`),
      "",
      c.certifications.length ? `CERTIFICATIONS\n${c.certifications.join(", ")}` : "",
    ].filter(Boolean).join("\n");

    const fileName = `${c.fullName.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-resume.docx`;
    const filePath = path.join(uploadsDir, fileName);
    const docxBuffer = await generateAtsCvDocxBuffer({
      fullName: c.fullName,
      headline: c.headline,
      email: c.email,
      phone: c.phone,
      city: c.city,
      summary: c.summary,
      skills: c.skills,
      experience: c.experience,
      certifications: c.certifications,
      education: [],
      projects: [],
      targetRole: c.targetRole,
    });
    fs.writeFileSync(filePath, docxBuffer);
    const sizeKb = Math.max(1, Math.round(docxBuffer.byteLength / 1024));

    const user = await prisma.user.upsert({
      where: { email: c.email },
      update: { fullName: c.fullName, isActive: true },
      create: {
        email: c.email,
        fullName: c.fullName,
        passwordHash,
        role: "CANDIDATE",
        isActive: true,
      },
    });

    const profile = await prisma.candidateProfile.upsert({
      where: { userId: user.id },
      update: {
        headline: c.headline,
        phone: c.phone,
        city: c.city,
        noticePeriod: c.noticePeriod,
        noticePeriodDays: c.noticePeriodDays,
        currentCtc: c.currentCtc,
        expectedCtc: c.expectedCtc,
        expectedCtcLakhs: c.expectedCtcLakhs,
        experienceYears: c.experienceYears,
        summary: c.summary,
        skills: c.skills,
        experienceJson: c.experience,
        certifications: c.certifications,
        resumeText,
        privacyJson: {
          visibilityMode: "active",
          allowRecruiterDirectView: true,
          allowAiMatching: true,
          allowTalentPoolRediscovery: true,
        },
      },
      create: {
        userId: user.id,
        headline: c.headline,
        phone: c.phone,
        city: c.city,
        noticePeriod: c.noticePeriod,
        noticePeriodDays: c.noticePeriodDays,
        currentCtc: c.currentCtc,
        expectedCtc: c.expectedCtc,
        expectedCtcLakhs: c.expectedCtcLakhs,
        experienceYears: c.experienceYears,
        summary: c.summary,
        skills: c.skills,
        experienceJson: c.experience,
        certifications: c.certifications,
        resumeText,
        privacyJson: {
          visibilityMode: "active",
          allowRecruiterDirectView: true,
          allowAiMatching: true,
          allowTalentPoolRediscovery: true,
        },
      },
    });

    const existingResume = await prisma.resumeVersion.findFirst({
      where: { candidateId: profile.id, fileName },
      select: { id: true },
    });
    if (!existingResume) {
      await prisma.resumeVersion.create({
        data: {
          candidateId: profile.id,
          title: c.resumeTitle,
          fileName,
          fileUrl: `/uploads/${fileName}`,
          fileSize: `${sizeKb} KB`,
          targetRole: c.targetRole,
          atsScore: c.atsScore,
          isDefault: true,
          primarySkills: c.skills,
          extractedText: resumeText,
        },
      });
    }

    createdCount += 1;
    console.log(`Seeded ${c.fullName} (${c.targetRole}) + ${fileName}`);
  }

  const totalCandidates = await prisma.candidateProfile.count();
  const totalResumes = await prisma.resumeVersion.count();
  console.log(`DONE: upserted ${createdCount} candidates. DB totals -> CandidateProfile: ${totalCandidates}, ResumeVersion: ${totalResumes}`);
}

run()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
