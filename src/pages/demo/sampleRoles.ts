export interface SampleRole {
  id: string
  title: string
  company: string
  department: "Engineering" | "GIS & Spatial" | "Data & AI" | "Product"
  location: string
  workMode: "On-site" | "Hybrid" | "Remote"
  experience: string
  salary: string
  salaryMin: number
  posted: string
  summary: string
  skills: string[]
  accent: string
  initials: string
}

export const SAMPLE_ROLES: SampleRole[] = [
  {
    id: "clearledger-java",
    title: "Java Spring Boot Engineer",
    company: "ClearLedger Financial",
    department: "Engineering",
    location: "Pune",
    workMode: "On-site",
    experience: "3–6 yrs",
    salary: "₹15L – ₹22L",
    salaryMin: 15,
    posted: "1 day ago",
    summary:
      "Build the service that matches payments to bank statements. Your first project will help the finance team investigate transfers that don't balance.",
    skills: ["Java 21", "Spring Boot", "PostgreSQL", "Kafka"],
    accent: "#0f766e",
    initials: "CL",
  },
  {
    id: "ispatial-frontend",
    title: "Senior Frontend Engineer",
    company: "iSpatial Techno Solution",
    department: "Engineering",
    location: "Hyderabad",
    workMode: "Hybrid",
    experience: "4–7 yrs",
    salary: "₹18L – ₹26L",
    salaryMin: 18,
    posted: "2 days ago",
    summary:
      "Own our React + TypeScript map and workflow interface used daily by spatial analysts and enterprise planning teams across India.",
    skills: ["React", "TypeScript", "Tailwind CSS", "Vite"],
    accent: "#2544d8",
    initials: "iS",
  },
  {
    id: "northstar-ml",
    title: "Applied ML Engineer (Document AI)",
    company: "Northstar Labs",
    department: "Data & AI",
    location: "Remote",
    workMode: "Remote",
    experience: "3–5 yrs",
    salary: "₹22L – ₹32L",
    salaryMin: 22,
    posted: "3 days ago",
    summary:
      "Help a team read scanned documents more accurately. Start by finding out why the model misses names, dates and totals on handwritten forms.",
    skills: ["Python", "PyTorch", "OCR", "RAG"],
    accent: "#6d28d9",
    initials: "NL",
  },
  {
    id: "terragrid-gis",
    title: "Lead GIS & Remote Sensing Specialist",
    company: "TerraGrid Systems",
    department: "GIS & Spatial",
    location: "Bengaluru",
    workMode: "Hybrid",
    experience: "5–9 yrs",
    salary: "₹20L – ₹29L",
    salaryMin: 20,
    posted: "4 days ago",
    summary:
      "Lead satellite imagery processing and vector-tile publishing pipelines supporting urban infrastructure and climate monitoring programs.",
    skills: ["GIS", "QGIS", "PostGIS", "Python"],
    accent: "#15803d",
    initials: "TG",
  },
  {
    id: "harborline-design",
    title: "Senior Product Designer",
    company: "Harborline Cloud",
    department: "Product",
    location: "Bengaluru",
    workMode: "Hybrid",
    experience: "4–8 yrs",
    salary: "₹21L – ₹28L",
    salaryMin: 21,
    posted: "5 days ago",
    summary:
      "Sit in on hiring sessions, sketch a better way to compare applicants and test it with the people who'll use it.",
    skills: ["Figma", "Design Systems", "Prototyping", "User Research"],
    accent: "#0f3d32",
    initials: "HC",
  },
  {
    id: "meridian-analytics",
    title: "Analytics & Data Engineer",
    company: "Meridian Mobility",
    department: "Data & AI",
    location: "Chennai",
    workMode: "Remote",
    experience: "2–5 yrs",
    salary: "₹14L – ₹20L",
    salaryMin: 14,
    posted: "6 days ago",
    summary:
      "Turn vehicle telemetry into reports for city dispatch teams. Your first task will be finding gaps in the data before they distort journey times.",
    skills: ["SQL", "dbt", "BigQuery", "Airflow"],
    accent: "#203768",
    initials: "M",
  },
]

const STORAGE_KEY = "mc_demo_saved_roles_v1"

export function readDemoSavedIds(): string[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return SAMPLE_ROLES.filter(role => parsed.includes(role.id)).map(role => role.id)
  } catch {
    return []
  }
}

export function writeDemoSavedIds(ids: string[]): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(ids))
  } catch {
    // ignore storage quota errors
  }
}
