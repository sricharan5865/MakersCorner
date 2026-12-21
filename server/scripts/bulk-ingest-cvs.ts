import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import dotenv from "dotenv";

dotenv.config({ path: path.resolve(__dirname, "../.env") });

import bcrypt from "bcryptjs";
import type { Prisma } from "@prisma/client";
import prisma from "../src/lib/prisma";
import { extractTextFromFile } from "../src/services/resumeParser";
import { deterministicHashEmbedding } from "../src/services/intelligenceEngine";

// ---------------------------------------------------------------------------
// Configuration & CLI parsing
// ---------------------------------------------------------------------------

const PROTECTED_EMAILS = new Set([
  "sri.charan@email.com",
  "enterprise@ispatialtech.com",
  "ist@talentnetwork.ai",
  "aditi.rao@talentnetwork.ai",
]);

const CV_EXTENSIONS = new Set([".pdf", ".docx", ".doc", ".dot"]);
const UPLOADS_DIR = path.resolve(__dirname, "../uploads");

interface CliArgs {
  dir: string;
  archiveName: string;
  dryRun: boolean;
  skipChunks: boolean;
  limit: number | null;
  orgId: string | null;
}

function parseArgs(argv: string[]): CliArgs {
  let dir = "";
  let archiveName = "Zip Cvs 1.zip";
  let dryRun = false;
  let skipChunks = false;
  let limit: number | null = null;
  let orgId: string | null = null;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--dir" && argv[i + 1]) {
      dir = path.resolve(argv[++i]);
    } else if (arg === "--archive-name" && argv[i + 1]) {
      archiveName = argv[++i];
    } else if (arg === "--dry-run") {
      dryRun = true;
    } else if (arg === "--skip-chunks") {
      skipChunks = true;
    } else if (arg === "--limit" && argv[i + 1]) {
      const n = Number.parseInt(argv[++i], 10);
      if (Number.isFinite(n) && n > 0) limit = n;
    } else if (arg === "--org-id" && argv[i + 1]) {
      orgId = argv[++i].trim() || null;
    }
  }

  if (!dir) {
    console.error("Usage: tsx scripts/bulk-ingest-cvs.ts --dir <extracted_folder> [--archive-name <name>] [--dry-run] [--skip-chunks] [--limit <n>] [--org-id <id>]");
    process.exit(1);
  }

  return { dir, archiveName, dryRun, skipChunks, limit, orgId };
}

// ---------------------------------------------------------------------------
// Text extraction (PDF / DOCX via resumeParser + legacy OLE2 .doc/.dot fallback)
// ---------------------------------------------------------------------------

function sanitizePgText(raw: string): string {
  return raw
    .replace(/\u0000/g, "")
    .replace(/[\u0001-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, " ")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .replace(/\u00A0/g, " ")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\n{4,}/g, "\n\n\n")
    .trim();
}

function extractLegacyBinaryText(buf: Buffer): string {
  // Collect printable UTF-16LE and ASCII runs from OLE2 .doc / .dot files
  const asciiMatches = buf
    .toString("latin1")
    .match(/[A-Za-z0-9@._+\-/,:;()'"\s]{12,}/g) ?? [];

  const utf16Chunks: string[] = [];
  let cur: string[] = [];
  for (let i = 0; i + 1 < buf.length; i += 2) {
    const code = buf.readUInt16LE(i);
    if (
      (code >= 0x20 && code <= 0x7e) ||
      code === 0x09 ||
      code === 0x0a ||
      code === 0x0d
    ) {
      cur.push(String.fromCharCode(code));
    } else {
      if (cur.length >= 10) utf16Chunks.push(cur.join(""));
      cur = [];
    }
  }
  if (cur.length >= 10) utf16Chunks.push(cur.join(""));

  const noiseRe =
    /(Microsoft Office Word|Normal\.dot|Times New Roman|Calibri|Arial|Root Entry|WordDocument|SummaryInformation|DocumentSummaryInformation|CompObj|ObjInfo|1Table|0Table|http:\/\/schemas|urn:schemas|W\x00o\x00r\x00d)/i;

  const isUseful = (s: string): boolean => {
    const t = s.trim();
    if (t.length < 10) return false;
    if (noiseRe.test(t)) return false;
    const letters = (t.match(/[A-Za-z]/g) ?? []).length;
    return letters / t.length > 0.45;
  };

  const candidates = [...utf16Chunks, ...asciiMatches].filter(isUseful);
  const seen = new Set<string>();
  const kept: string[] = [];
  for (const c of candidates) {
    const norm = c.replace(/\s+/g, " ").trim();
    if (norm.length < 10 || seen.has(norm)) continue;
    seen.add(norm);
    kept.push(norm);
  }
  return sanitizePgText(kept.join("\n"));
}

async function extractCvText(filePath: string, originalName: string): Promise<{ text: string; parser: string }> {
  const ext = path.extname(originalName).toLowerCase();

  // First use the platform's canonical resumeParser (.pdf via pdf-parse v2, .docx/.doc via mammoth)
  let raw = "";
  if (ext === ".pdf" || ext === ".docx" || ext === ".doc") {
    try {
      raw = await extractTextFromFile(filePath, originalName);
    } catch {
      raw = "";
    }
  }

  const cleaned = sanitizePgText(raw);
  if (cleaned.length >= 40) {
    return {
      text: cleaned,
      parser: ext === ".pdf" ? "pdf-parse" : "mammoth",
    };
  }

  // Fallback for legacy OLE2 .doc / .dot files
  if (ext === ".doc" || ext === ".dot") {
    try {
      const buf = await fs.promises.readFile(filePath);
      const legacy = extractLegacyBinaryText(buf);
      if (legacy.length >= 40) {
        return { text: legacy, parser: "ole2-text-fallback" };
      }
    } catch {
      // ignore
    }
  }

  return { text: cleaned, parser: ext === ".pdf" ? "pdf-empty-needs-ocr" : "empty" };
}

// ---------------------------------------------------------------------------
// Structured CV field extractors (deterministic, zero hallucination)
// ---------------------------------------------------------------------------

const SKILL_DICTIONARY: string[] = [
  // Software & Web
  "React", "React.js", "Next.js", "Angular", "Vue.js", "TypeScript", "JavaScript",
  "Node.js", "Express", "NestJS", "HTML", "CSS", "Tailwind CSS", "Bootstrap",
  "Redux", "Webpack", "Vite", "jQuery", "GraphQL", "REST API", "Microservices",
  "Java", "Spring Boot", "Spring MVC", "Hibernate", "JPA", "Maven", "Gradle", "JUnit",
  "Python", "Django", "Flask", "FastAPI",
  "PHP", "Laravel", "CodeIgniter", "WordPress",
  "C#", ".NET", "ASP.NET", ".NET Core", "Entity Framework", "WPF", "Blazor",
  "C++", "Go", "Golang", "Rust", "Ruby", "Rails", "Scala", "Perl", "Shell Scripting",
  "Flutter", "React Native", "Android", "iOS", "Kotlin", "Swift", "Xamarin", "Ionic",
  // Data / AI / ML
  "Machine Learning", "Deep Learning", "NLP", "LLM", "RAG", "Generative AI", "LangChain",
  "Computer Vision", "PyTorch", "TensorFlow", "Keras", "Scikit-learn", "Pandas", "NumPy",
  "OpenCV", "Data Science", "Data Analysis", "Statistics", "Power BI", "Tableau",
  "Apache Spark", "PySpark", "Hadoop", "Kafka", "Airflow", "dbt", "Snowflake", "Databricks", "ETL",
  // Databases
  "PostgreSQL", "PostGIS", "MySQL", "Oracle", "Oracle DBA", "PL/SQL", "SQL Server", "MSSQL",
  "MongoDB", "Redis", "Cassandra", "DynamoDB", "Elasticsearch", "OpenSearch", "Qdrant",
  "SQL", "SQLite", "Firebase", "Database Administration", "DBA", "GeoServer", "ArcSDE",
  // Cloud / DevOps / Security / QA
  "AWS", "Azure", "GCP", "Google Cloud", "Docker", "Kubernetes", "Terraform", "Ansible",
  "Jenkins", "GitHub Actions", "GitLab CI", "CI/CD", "DevOps", "Linux", "Ubuntu", "Nginx",
  "Git", "Prometheus", "Grafana", "ELK", "Helm", "Serverless", "Lambda",
  "Selenium", "Playwright", "Cypress", "Appium", "Postman", "JMeter", "Cucumber", "TestNG",
  "API Testing", "Test Automation", "Manual Testing", "QA", "Performance Testing",
  "Cybersecurity", "SIEM", "VAPT", "ISO 27001", "OWASP",
  // GIS / Geospatial / Remote Sensing / Photogrammetry / CAD
  "GIS", "Geospatial", "Remote Sensing", "Photogrammetry", "LiDAR", "Cartography",
  "Spatial Analysis", "ArcGIS", "ArcGIS Pro", "ArcGIS Enterprise", "ArcGIS Server",
  "ArcGIS Online", "ArcObjects", "ArcMap", "ArcPy", "ArcGIS Maps SDK", "Web AppBuilder",
  "Experience Builder", "Survey123", "Field Maps", "ModelBuilder", "Esri",
  "QGIS", "ERDAS Imagine", "ENVI", "Global Mapper", "Google Earth Engine", "FME",
  "Leaflet", "OpenLayers", "Mapbox", "Cesium", "GDAL", "OGR", "WMS", "WFS", "OGC",
  "Surveying", "GNSS", "DGPS", "GPS", "Total Station", "UAV", "Drone", "Orthophoto",
  "DEM", "DTM", "DSM", "Land Cover", "Hydrology", "Topology", "Geodatabase",
  "AutoCAD", "Civil 3D", "MicroStation", "Revit", "BIM", "CAD", "3D Modeling",
  "SketchUp", "SolidWorks", "Bentley", "Trimble", "Hexagon", "Agisoft", "Pix4D",
  "TerraSolid", "LP360", "GeoMedia", "SuperMap", "CityGML", "Indoor GIS", "Utility Network",
  // Enterprise / PM / IT / Finance / HR
  "SAP", "Salesforce", "ServiceNow", "SharePoint", "Power Automate", "Power Apps",
  "PowerShell", "Active Directory", "VMware", "Windows Server", "Networking", "CCNA",
  "LAN", "WAN", "DNS", "DHCP", "IT Support", "ITIL", "Incident Management",
  "Project Management", "Program Management", "PMP", "PRINCE2", "Agile", "Scrum", "Kanban",
  "JIRA", "Confluence", "MS Project", "Stakeholder Management", "Service Delivery",
  "Business Analysis", "Requirements Gathering", "UAT", "Figma", "UI/UX", "Design Systems",
  "Prototyping", "User Research", "Accessibility", "Excel", "MS Office", "Tally",
  "Accounting", "Financial Analysis", "Auditing", "GST", "Taxation", "Budgeting",
  "Accounts Payable", "Accounts Receivable", "IFRS", "SAP FICO",
  "Digital Marketing", "SEO", "Content Writing", "Recruitment", "Talent Acquisition",
  "HR Operations", "Procurement", "Supply Chain", "Sales", "CRM", "Electrical Engineering",
];

const SKILL_REGEXES = SKILL_DICTIONARY.map((skill) => ({
  skill,
  re: new RegExp(
    `(^|[^a-z0-9+#.])${skill
      .toLowerCase()
      .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![a-z0-9+#])`,
    "i",
  ),
}));

function extractSkills(text: string): string[] {
  if (!text) return [];
  const found: string[] = [];
  const seen = new Set<string>();
  for (const { skill, re } of SKILL_REGEXES) {
    if (re.test(text)) {
      const key = skill.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        found.push(skill);
      }
    }
  }
  return found.slice(0, 35);
}

const CITY_PATTERNS: Array<{ canonical: string; re: RegExp }> = [
  { canonical: "Abu Dhabi", re: /\babu\s+dhabi\b/i },
  { canonical: "Dubai", re: /\bdubai\b/i },
  { canonical: "Sharjah", re: /\bsharjah\b/i },
  { canonical: "Ajman", re: /\bajman\b/i },
  { canonical: "Al Ain", re: /\bal\s+ain\b/i },
  { canonical: "Ras Al Khaimah", re: /\bras\s+al\s+khaimah\b/i },
  { canonical: "Riyadh", re: /\briyadh\b/i },
  { canonical: "Jeddah", re: /\bjeddah\b/i },
  { canonical: "Dammam", re: /\bdammam\b/i },
  { canonical: "Doha", re: /\bdoha\b/i },
  { canonical: "Kuwait City", re: /\bkuwait\b/i },
  { canonical: "Muscat", re: /\bmuscat\b/i },
  { canonical: "Manama", re: /\bmanama|bahrain\b/i },
  { canonical: "Bengaluru", re: /\b(?:bengaluru|bangalore)\b/i },
  { canonical: "Hyderabad", re: /\bhyderabad\b/i },
  { canonical: "Mumbai", re: /\b(?:mumbai|bombay|navi\s+mumbai|thane)\b/i },
  { canonical: "Pune", re: /\bpune\b/i },
  { canonical: "Chennai", re: /\b(?:chennai|madras)\b/i },
  { canonical: "Kolkata", re: /\b(?:kolkata|calcutta|bidhannagar|howrah)\b/i },
  { canonical: "Gurugram", re: /\b(?:gurugram|gurgaon)\b/i },
  { canonical: "Noida", re: /\bnoida\b/i },
  { canonical: "Delhi NCR", re: /\b(?:new\s+delhi|delhi\s*ncr|faridabad|ghaziabad)\b/i },
  { canonical: "Delhi", re: /\bdelhi\b/i },
  { canonical: "Ahmedabad", re: /\bahmedabad\b/i },
  { canonical: "Jaipur", re: /\bjaipur\b/i },
  { canonical: "Kochi", re: /\b(?:kochi|cochin|ernakulam)\b/i },
  { canonical: "Thiruvananthapuram", re: /\b(?:thiruvananthapuram|trivandrum)\b/i },
  { canonical: "Coimbatore", re: /\bcoimbatore\b/i },
  { canonical: "Nagpur", re: /\bnagpur\b/i },
  { canonical: "Indore", re: /\bindore\b/i },
  { canonical: "Surat", re: /\bsurat\b/i },
  { canonical: "Vadodara", re: /\b(?:vadodara|baroda)\b/i },
  { canonical: "Lucknow", re: /\blucknow\b/i },
  { canonical: "Chandigarh", re: /\bchandigarh\b/i },
  { canonical: "Jamshedpur", re: /\bjamshedpur\b/i },
  { canonical: "Bhubaneswar", re: /\bbhubaneswar\b/i },
  { canonical: "Visakhapatnam", re: /\b(?:visakhapatnam|vizag)\b/i },
  { canonical: "Vijayawada", re: /\bvijayawada\b/i },
  { canonical: "Guwahati", re: /\bguwahati\b/i },
  { canonical: "Patna", re: /\bpatna\b/i },
  { canonical: "Bhopal", re: /\bbhopal\b/i },
  { canonical: "Ranchi", re: /\branchi\b/i },
  { canonical: "Dehradun", re: /\bdehradun\b/i },
  { canonical: "Varanasi", re: /\bvaranasi\b/i },
  { canonical: "Mysuru", re: /\b(?:mysuru|mysore)\b/i },
  { canonical: "Nashik", re: /\bnashik\b/i },
  { canonical: "Mangaluru", re: /\b(?:mangaluru|mangalore)\b/i },
  { canonical: "Cairo", re: /\bcairo\b/i },
  { canonical: "Alexandria", re: /\balexandria\b/i },
  { canonical: "Amman", re: /\bamman\b/i },
  { canonical: "Beirut", re: /\bbeirut\b/i },
  { canonical: "London", re: /\blondon\b/i },
  { canonical: "Singapore", re: /\bsingapore\b/i },
  { canonical: "Toronto", re: /\btoronto\b/i },
  { canonical: "Manila", re: /\bmanila\b/i },
];

function extractCity(text: string): string {
  // Prefer header/contact area first (top 1200 chars), then full doc
  const head = text.slice(0, 1200);
  for (const { canonical, re } of CITY_PATTERNS) {
    if (re.test(head)) return canonical;
  }
  const rest = text.slice(1200, 4000);
  for (const { canonical, re } of CITY_PATTERNS) {
    if (re.test(rest)) return canonical;
  }
  return "";
}

const BAD_EMAIL_DOMAINS = new Set([
  "example.com",
  "domain.com",
  "email.com",
  "test.com",
  "sample.com",
  "sentry.io",
  "ispatialtech.com",
  "ispatial.com",
]);

function extractEmail(text: string): string | null {
  // Repair occasional PDF line-break/space artifacts around '@' like "foo @ gmail.com" or "foo@gmail.\ncom"
  const normalized = text.replace(/([a-zA-Z0-9._%+-])\s*@\s*([a-zA-Z0-9.-]+)/g, "$1@$2");
  const re = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,12}/g;
  const matches = normalized.match(re) ?? [];
  for (const raw of matches) {
    const clean = raw.toLowerCase().replace(/^[._+-]+/, "").replace(/[.,;:]+$/, "");
    const parts = clean.split("@");
    if (parts.length !== 2) continue;
    const [local, domain] = parts;
    if (!local || !domain || domain.length < 4) continue;
    if (/\.(png|jpg|jpeg|gif|svg|pdf|docx?|webp)$/i.test(domain)) continue;
    if (BAD_EMAIL_DOMAINS.has(domain)) continue;
    if (PROTECTED_EMAILS.has(clean)) continue;
    if (local.includes("noreply") || local.includes("no-reply")) continue;
    if (/^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,12}$/.test(clean) && clean.length <= 200) {
      return clean;
    }
  }
  return null;
}

function extractPhone(text: string): string {
  const head = text.slice(0, 2200);
  const patterns = [
    // Explicit labeled phone/mobile
    /(?:mobile|phone|contact|tel|mob|ph|whatsapp|cell)\s*(?:no\.?|number|#)?\s*[:\-]?\s*(\+?\d[\d\s\-().]{7,18}\d)/i,
    // International +91 / +971 / +966 / etc.
    /(\+(?:91|971|966|965|974|968|973|20|962|44|1|65|63)[\s\-]?\d[\d\s\-]{6,13}\d)/,
    // Standalone 10-digit Indian mobile starting 6-9
    /\b([6-9]\d{4}[\s\-]?\d{5})\b/,
  ];
  for (const re of patterns) {
    const m = head.match(re);
    if (m?.[1]) {
      const val = m[1].replace(/\s+/g, " ").trim();
      const digits = val.replace(/\D/g, "");
      if (digits.length >= 8 && digits.length <= 15) {
        return val.slice(0, 28);
      }
    }
  }
  return "";
}

function toTitleCase(input: string): string {
  return input
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => (w.length <= 2 && /^[a-z]\.?$/.test(w) ? w.toUpperCase() : w[0].toUpperCase() + w.slice(1)))
    .join(" ");
}

function nameFromFileName(fileName: string): string {
  let s = path.basename(fileName, path.extname(fileName));
  s = s.replace(/^\d+[\.\-_\s]+/, ""); // leading index "1. ", "22. "
  s = s.replace(/^F\d+[\-_]/i, ""); // "F61_"
  s = s.replace(/^IST[\s_\-]*CV[\s_\-]*/i, "");
  s = s.replace(/^CV[\s_\-]+/i, "");
  s = s.replace(/\s*\(\d+\)\s*/g, " ");
  s = s.replace(/\b(?:cv|resume|ist\s*format|ist|format|updated|latest|final|new|modified|copy|pdf|docx|google\s*docs|linkedin|20\d{2}|\d+st|\d+nd|\d+rd|\d+th)\b/gi, " ");
  s = s.replace(/[_\-]+/g, " ");
  s = s.replace(/\s{2,}/g, " ").trim();
  // Strip trailing single digit copy indicators like " 1", " 2"
  s = s.replace(/\s+\d+$/, "").trim();
  if (s.length < 2) return "Imported Candidate";
  return s === s.toUpperCase() ? toTitleCase(s) : s.slice(0, 100);
}

const NON_NAME_LINE_RE =
  /^(?:curriculum\s*vitae|resume|cv|bio[\s\-]?data|profile|personal\s*(?:details|info|information)?|contact|summary|professional|career|objective|target\s*role|designation|position|experience|work|employment|education|academic|skills|technical|key|core|software|tools|languages?|date\s*of\s*birth|dob|nationality|gender|marital|father|mother|declaration|references?|strengths?|hobbies|interests?|certifications?|achievements?|projects?|qualifications?|awards?|publications?|training|internship|about|address|email|phone|mobile|tel|linkedin|github|portfolio|page\s+\d+|confidential|ispatial|ist\s+format|name|gmail|outlook|hotmail|yahoo)/i;

function cleanPersonName(raw: string): string {
  return raw
    .replace(/\s+/g, " ")
    .replace(/\|.*$/, "")
    .replace(/\s+\b(?:cv|resume|ist\s*format|updated|latest|final)\b$/i, "")
    .replace(/^[\-•·:.\s]+|[\-•·:.\s]+$/g, "")
    .trim();
}

function extractName(text: string, fileName: string): string {
  const head = text.slice(0, 1200);
  // 1) Explicit "NAME: ..." label (inline or next line)
  const labelInline = head.match(/(?:^|\n)\s*(?:full\s*)?name\s*[:\-]\s*([^\n]{2,80})/i);
  if (labelInline?.[1]) {
    const val = cleanPersonName(labelInline[1]);
    if (val.length >= 2 && val.length <= 70 && !/@|\d{4,}|http/i.test(val) && !NON_NAME_LINE_RE.test(val)) {
      return val === val.toUpperCase() ? toTitleCase(val) : val;
    }
  }
  const labelNext = head.match(/(?:^|\n)\s*(?:full\s*)?name\s*\n+\s*([^\n]{2,80})/i);
  if (labelNext?.[1]) {
    const val = cleanPersonName(labelNext[1]);
    if (val.length >= 2 && val.length <= 70 && !/@|\d{4,}|http/i.test(val) && !NON_NAME_LINE_RE.test(val)) {
      return val === val.toUpperCase() ? toTitleCase(val) : val;
    }
  }

  // 2) First clean line matching a person name
  const lines = head.split("\n").map((l) => l.trim()).filter(Boolean).slice(0, 10);
  for (const rawLine of lines) {
    const line = cleanPersonName(rawLine);
    if (line.length < 3 || line.length > 55) continue;
    if (NON_NAME_LINE_RE.test(line) || DEGREE_ONLY_HEADLINE_RE.test(line)) continue;
    if (/@|http|www\.|\d{3,}|[:;,/\\|•·📍📱✉🔗]/i.test(line)) continue;
    const words = line.split(/\s+/);
    if (words.length < 1 || words.length > 5) continue;
    if (/^[A-Za-z][A-Za-z.\-'\s]{1,52}$/.test(line)) {
      // Skip lines that look purely like job titles
      if (/\b(?:developer|engineer|manager|analyst|specialist|architect|consultant|designer|administrator|coordinator|director|officer|intern|student|accountant|support|lead|scientist|known|details|profile|summary|info)\b/i.test(line)) {
        continue;
      }
      return line === line.toUpperCase() ? toTitleCase(line) : line;
    }
  }

  return nameFromFileName(fileName);
}

const ROLE_WORD_RE =
  /\b(?:developer|engineer|architect|manager|lead|specialist|analyst|consultant|designer|scientist|administrator|dba|coordinator|officer|executive|intern|trainee|surveyor|photogrammetry|technician|operator|director|head\s+of|sme|accountant|auditor|recruiter|support|tester|qa|sdet|devops|programmer|full[\s\-]?stack|front[\s\-]?end|back[\s\-]?end|gis|geospatial|remote\s*sensing|lidar|cad|bim|scrum\s*master)\b/i;

const PROSE_HEADLINE_RE =
  /^(?:detail[\s\-]?oriented|results?[\s\-]?oriented|dynamic|experienced|highly|motivated|dedicated|passionate|seeking|looking|to\s+obtain|to\s+work|to\s+secure|i\s+am|a\s+highly|an?\s+experienced|strong\s+|proficient|self[\s\-]?motivated|hard[\s\-]?working|enthusiastic|eager|ambitious|skilled\s+in|having\s+\d)/i;

const SKILL_LIST_PREFIX_RE = /^(?:gis|skills?|tools?|software|languages?|technologies|platforms?|frameworks?|databases?|hardware|programming)\s*[:\-]/i;

const DEGREE_ONLY_HEADLINE_RE = /^(?:m\.?\s*sc|b\.?\s*sc|m\.?\s*tech|b\.?\s*tech|b\.?\s*e|m\.?\s*e|mca|bca|mba|bba|b\.?\s*com|m\.?\s*com|ph\.?\s*d)\b/i;

function extractHeadline(text: string, fileName: string): string {
  const head = text.slice(0, 1400);
  const labeled = head.match(
    /(?:^|\n)\s*(?:target\s*role|designation|position(?:\s+applied)?|current\s*(?:role|designation)|title|job\s*title|role)\s*(?:[:\-]|\n+)\s*([^\n]{3,110})/i,
  );
  if (labeled?.[1]) {
    const val = labeled[1].replace(/\s+/g, " ").trim();
    if (
      val.length >= 4 &&
      val.length <= 120 &&
      val.includes(" ") &&
      !/@|\b(?:years?|yrs?)\b/i.test(val) &&
      !PROSE_HEADLINE_RE.test(val) &&
      !SKILL_LIST_PREFIX_RE.test(val) &&
      !DEGREE_ONLY_HEADLINE_RE.test(val)
    ) {
      return val;
    }
  }

  const lines = head.split("\n").map((l) => l.trim()).filter(Boolean).slice(0, 12);
  for (const line of lines) {
    if (line.length < 4 || line.length > 75) continue;
    if (/@|http|www\.|\d{5,}|^(?:objective|summary|profile|skills|experience|education|career|professional)/i.test(line)) continue;
    if (PROSE_HEADLINE_RE.test(line) || SKILL_LIST_PREFIX_RE.test(line) || DEGREE_ONLY_HEADLINE_RE.test(line)) continue;
    if (/\b(?:with\s+a\s+strong|background\s+in|hands[\s\-]?on\s+experience|years?\s+of)\b/i.test(line)) continue;
    if (ROLE_WORD_RE.test(line) && !/[.!?]$/.test(line) && !/,\s*[A-Z]{2,}\s*,/.test(line)) {
      return line.replace(/^[•·\-–—|]+\s*/, "").slice(0, 120);
    }
  }

  // Soft hint from filename only if explicit role keyword is present
  const base = path.basename(fileName, path.extname(fileName)).replace(/[_\-]+/g, " ");
  const roleHint = base.match(
    /(Senior\s+Java\s+Developer|Java\s+Developer|AI\s+Engineer|Full[\s\-]?Stack(?:\s+Developer|\s+Engineer)?|PHP\s+Developer|GIS\s+(?:Delivery\s+Leader|Delivery\s+Manager|Specialist|Developer|Analyst|Engineer|Expert)|Photogrammetry(?:\s+Specialist)?|DBA|Tech\s+Ops\s+Lead|Project\s+Manager|Delivery\s+Manager|Accountant)/i,
  );
  return roleHint?.[1] ? roleHint[1].trim() : "";
}

function extractExperienceYears(text: string): number | null {
  const head = text.slice(0, 4000);
  const patterns = [
    /(?:total\s*)?(?:years?\s*of\s*experience|overall\s*exp(?:erience)?|experience)\s*(?:[:\-]|\n+)\s*(?:over\s*|around\s*|approx\.?\s*)?(\d{1,2}(?:\.\d+)?)\s*\+?\s*(?:years?|yrs?)?/i,
    /\b(?:with|having|over|around|more\s+than)\s+(\d{1,2}(?:\.\d+)?)\s*\+?\s*(?:years?|yrs?)(?:\s+of)?\s+(?:hands[\s\-]?on\s+|rich\s+|proven\s+|total\s+|relevant\s+)?(?:experience|exp)\b/i,
    /\b(\d{1,2}(?:\.\d+)?)\s*\+?\s*(?:years?|yrs?)\s+(?:of\s+)?(?:experience|exp)\b/i,
  ];
  for (const re of patterns) {
    const m = head.match(re);
    if (m?.[1]) {
      const n = Number.parseFloat(m[1]);
      if (Number.isFinite(n) && n >= 0 && n <= 45) return Math.round(n * 10) / 10;
    }
  }
  return null;
}

function extractNoticePeriod(text: string): string {
  const m = text.match(/notice\s*period\s*[:\-]?\s*([^\n,;]{2,40})/i);
  if (!m?.[1]) return "";
  const val = m[1].trim().toLowerCase();
  if (/immediate|available\s+now|0\s*days|joining\s+immediately/.test(val)) return "Immediate";
  const days = val.match(/(\d{1,3})\s*days?/);
  if (days) return `${days[1]} days`;
  const months = val.match(/(\d)\s*months?/);
  if (months) return months[1] === "1" ? "30 days" : months[1] === "2" ? "60 days" : `${Number(months[1]) * 30} days`;
  return m[1].trim().slice(0, 40);
}

function extractCtc(text: string, label: "current" | "expected"): { display: string; lakhs: number | null } {
  const re =
    label === "current"
      ? /(?:current\s*(?:ctc|salary|package)|present\s*(?:ctc|salary))\s*[:\-]?\s*([^\n,;]{2,35})/i
      : /(?:expected\s*(?:ctc|salary|package))\s*[:\-]?\s*([^\n,;]{2,35})/i;
  const m = text.match(re);
  if (!m?.[1]) return { display: "", lakhs: null };
  const raw = m[1].trim().slice(0, 35);
  if (!/\d/.test(raw)) return { display: "", lakhs: null };
  const lpa = raw.match(/(\d{1,3}(?:\.\d+)?)\s*(?:lpa|lac|lakh)/i);
  const lakhs = lpa ? Number.parseFloat(lpa[1]) : null;
  return {
    display: raw,
    lakhs: lakhs && Number.isFinite(lakhs) && lakhs > 0 && lakhs < 500 ? lakhs : null,
  };
}

function extractSummary(text: string): string {
  const m = text.match(
    /(?:^|\n)\s*(?:professional\s+summary|career\s+summary|executive\s+summary|profile\s+summary|career\s+objective|objective|summary|about\s+me)\s*[:\-]?\s*\n+([\s\S]{30,1800}?)(?=\n\s*(?:technical\s+skills|key\s+skills|core\s+competencies|skills|work\s+experience|professional\s+experience|employment|experience|academic\s+qualification|education|projects|certifications|tools|languages|personal)\b)/i,
  );
  if (!m?.[1]) return "";
  return m[1].replace(/\s+/g, " ").trim().slice(0, 1500);
}

const CERT_PATTERNS: Array<{ name: string; re: RegExp }> = [
  { name: "PMP", re: /\bPMP\b|Project\s+Management\s+Professional/i },
  { name: "PRINCE2", re: /\bPRINCE\s*2\b/i },
  { name: "AWS Certified", re: /\bAWS\s+Certified[^\n,;]{0,45}/i },
  { name: "Microsoft Azure Certified", re: /\b(?:AZ-\d{3}|Azure\s+(?:Administrator|Developer|Solutions\s+Architect|Fundamentals))\b/i },
  { name: "Google Cloud Certified", re: /\bGoogle\s+Cloud\s+Certified[^\n,;]{0,35}/i },
  { name: "CKA", re: /\bCKA\b|Certified\s+Kubernetes\s+Administrator/i },
  { name: "ISTQB", re: /\bISTQB\b/i },
  { name: "ITIL", re: /\bITIL(?:\s*v?\d)?\b/i },
  { name: "CCNA", re: /\bCCNA\b/i },
  { name: "CCNP", re: /\bCCNP\b/i },
  { name: "Esri Technical Certification", re: /\bEsri\s+(?:Technical\s+)?Certif\w*/i },
  { name: "Oracle Certified", re: /\bOracle\s+Certified[^\n,;]{0,35}|\bOCP\b|\bOCA\b/i },
  { name: "Certified Scrum Master (CSM)", re: /\b(?:CSM|Certified\s+Scrum\s*Master)\b/i },
  { name: "TOGAF", re: /\bTOGAF\b/i },
  { name: "CISSP", re: /\bCISSP\b/i },
  { name: "Six Sigma", re: /\bSix\s+Sigma(?:\s+(?:Green|Black|Yellow)\s+Belt)?/i },
];

function extractCertifications(text: string): string[] {
  const certs: string[] = [];
  const seen = new Set<string>();
  for (const { name, re } of CERT_PATTERNS) {
    if (re.test(text) && !seen.has(name.toLowerCase())) {
      seen.add(name.toLowerCase());
      certs.push(name);
    }
  }
  return certs.slice(0, 12);
}

const DEGREE_RE =
  /\b(Ph\.?\s*D\.?|M\.?\s*Tech|M\.?\s*Sc\.?|M\.?\s*E\.?|MCA|MBA|M\.?\s*Com|B\.?\s*Tech|B\.?\s*Sc\.?|B\.?\s*E\.?|BCA|BBA|B\.?\s*Com|Bachelor(?:'s)?|Master(?:'s)?|Post\s*Graduate\s*Diploma|Diploma\s+in)\b/i;

function extractEducation(text: string): Array<{ degree: string; institution: string; year: string }> {
  const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
  const out: Array<{ degree: string; institution: string; year: string }> = [];
  const seen = new Set<string>();

  for (const line of lines) {
    if (line.length > 200) continue;
    const m = line.match(DEGREE_RE);
    if (!m?.[1]) continue;
    const degree = m[1].replace(/\s+/g, " ").trim();
    const key = degree.toLowerCase().replace(/\./g, "");
    if (seen.has(key)) continue;
    seen.add(key);
    const yearMatch = line.match(/\b(19\d{2}|20\d{2})(?:\s*[-–—to]+\s*(19\d{2}|20\d{2}|Present))?\b/i);
    out.push({
      degree,
      institution: line.slice(0, 140),
      year: yearMatch?.[0] ?? "",
    });
    if (out.length >= 4) break;
  }
  return out;
}

function formatFileSize(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

// ---------------------------------------------------------------------------
// File discovery & SHA-256 deduplication
// ---------------------------------------------------------------------------

function walkFiles(root: string): string[] {
  const results: string[] = [];
  const stack = [root];
  while (stack.length > 0) {
    const cur = stack.pop()!;
    for (const entry of fs.readdirSync(cur, { withFileTypes: true })) {
      const full = path.join(cur, entry.name);
      if (entry.isDirectory()) {
        stack.push(full);
      } else if (entry.isFile()) {
        results.push(full);
      }
    }
  }
  return results.sort();
}

interface DiscoveredFile {
  fullPath: string;
  fileName: string;
  ext: string;
  sizeBytes: number;
  sha256: string;
}

async function discoverUniqueCvs(root: string): Promise<{
  unique: DiscoveredFile[];
  duplicates: number;
  skippedNonCv: Array<{ fileName: string; ext: string }>;
}> {
  const all = walkFiles(root);
  const byHash = new Map<string, DiscoveredFile>();
  const skippedNonCv: Array<{ fileName: string; ext: string }> = [];
  let duplicates = 0;

  for (const fullPath of all) {
    const fileName = path.basename(fullPath);
    const ext = path.extname(fileName).toLowerCase();
    if (!CV_EXTENSIONS.has(ext)) {
      skippedNonCv.push({ fileName, ext: ext || "(none)" });
      continue;
    }
    const stat = await fs.promises.stat(fullPath);
    if (stat.size === 0) continue;
    const buf = await fs.promises.readFile(fullPath);
    const sha256 = crypto.createHash("sha256").update(buf).digest("hex");

    const existing = byHash.get(sha256);
    if (existing) {
      duplicates += 1;
      // Prefer shorter, cleaner filename (no " 1", "(1)", "Copy")
      if (fileName.length < existing.fileName.length && !/\(\d+\)|\bcopy\b/i.test(fileName)) {
        byHash.set(sha256, { fullPath, fileName, ext, sizeBytes: stat.size, sha256 });
      }
      continue;
    }

    byHash.set(sha256, { fullPath, fileName, ext, sizeBytes: stat.size, sha256 });
  }

  return { unique: Array.from(byHash.values()), duplicates, skippedNonCv };
}

// ---------------------------------------------------------------------------
// Resume chunk builder (matches ragSearch.ts format)
// ---------------------------------------------------------------------------

async function createResumeChunks(params: {
  candidateId: string;
  resumeId: string;
  text: string;
  headline: string;
  skills: string[];
}): Promise<number> {
  const clean = params.text.trim();
  if (!clean && !params.headline && params.skills.length === 0) return 0;

  const chunks: Array<{ section: string; text: string }> = [];
  if (params.headline || params.skills.length > 0) {
    chunks.push({
      section: "profile_summary",
      text: `${params.headline} Skills: ${params.skills.join(", ")}`.trim(),
    });
  }
  const chunkSize = 900;
  for (let i = 0; i < Math.min(clean.length, 9000); i += chunkSize) {
    const slice = clean.slice(i, i + chunkSize).trim();
    if (slice) {
      chunks.push({
        section: `resume_part_${Math.floor(i / chunkSize) + 1}`,
        text: slice,
      });
    }
  }

  await prisma.resumeChunk.deleteMany({
    where: { candidateId: params.candidateId, resumeId: params.resumeId },
  });

  if (chunks.length === 0) return 0;

  await prisma.resumeChunk.createMany({
    data: chunks.map((ch) => ({
      candidateId: params.candidateId,
      resumeId: params.resumeId,
      section: ch.section,
      text: ch.text,
      embedding: deterministicHashEmbedding(ch.text),
      metadata: { skills: params.skills, source: "bulk-zip-import" },
    })),
  });

  return chunks.length;
}

// ---------------------------------------------------------------------------
// Main ingestion pipeline
// ---------------------------------------------------------------------------

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const startMs = Date.now();

  console.log(`[bulk-ingest] Scanning ${args.dir} ...`);
  const { unique, duplicates, skippedNonCv } = await discoverUniqueCvs(args.dir);
  const items = args.limit ? unique.slice(0, args.limit) : unique;

  console.log(
    `[bulk-ingest] Discovered ${unique.length} unique CV files (${duplicates} exact SHA-256 duplicates skipped, ${skippedNonCv.length} non-CV files skipped). Processing ${items.length}.`,
  );

  // Resolve default orgId for IngestionLog visibility if not passed
  let targetOrgId = args.orgId;
  if (!args.dryRun && !targetOrgId) {
    const org = await prisma.organization.findFirst({
      where: { status: "ACTIVE" },
      orderBy: { createdAt: "asc" },
      select: { id: true, name: true },
    });
    targetOrgId = org?.id ?? null;
    if (org) console.log(`[bulk-ingest] Tagging IngestionLog rows with org: ${org.name} (${org.id})`);
  }

  // Load already-imported content hashes so re-runs are strictly idempotent
  const existingHashes = new Set<string>();
  if (!args.dryRun) {
    fs.mkdirSync(UPLOADS_DIR, { recursive: true });
    const existingProfiles = await prisma.candidateProfile.findMany({
      select: { parsedMetaJson: true },
    });
    for (const p of existingProfiles) {
      const meta = p.parsedMetaJson as Record<string, unknown> | null;
      if (meta && typeof meta.contentHash === "string") {
        existingHashes.add(meta.contentHash);
      }
      if (meta && Array.isArray(meta.contentHashes)) {
        for (const h of meta.contentHashes) {
          if (typeof h === "string") existingHashes.add(h);
        }
      }
    }
    console.log(`[bulk-ingest] Found ${existingHashes.size} previously imported content hashes.`);
  }

  // Single strong random password hash for unactivated imported accounts
  // (candidates claim accounts via email OTP or forgot-password).
  const sharedPasswordHash = args.dryRun
    ? ""
    : await bcrypt.hash(crypto.randomBytes(24).toString("hex"), 10);

  const stats = {
    createdCandidates: 0,
    attachedVersions: 0,
    skippedAlreadyImported: 0,
    skippedPrivileged: 0,
    needsOcr: 0,
    failed: 0,
    chunksCreated: 0,
    extractedEmail: 0,
    syntheticEmail: 0,
    withPhone: 0,
    withCity: 0,
    withHeadline: 0,
    withSkills: 0,
    withExpYears: 0,
  };

  const sampleDryRun: Array<Record<string, unknown>> = [];

  for (let i = 0; i < items.length; i += 1) {
    const file = items[i];
    if ((i + 1) % 50 === 0 || i === 0 || i === items.length - 1) {
      console.log(`[bulk-ingest] [${i + 1}/${items.length}] ${file.fileName}`);
    }

    try {
      if (!args.dryRun && existingHashes.has(file.sha256)) {
        stats.skippedAlreadyImported += 1;
        continue;
      }

      const { text, parser } = await extractCvText(file.fullPath, file.fileName);
      const isEmptyText = text.length < 40;
      if (isEmptyText) stats.needsOcr += 1;

      const extractedEmail = extractEmail(text);
      const emailSource = extractedEmail ? "extracted" : "synthetic";
      const email = extractedEmail ?? `imported.${file.sha256.slice(0, 12)}@cv-import.local`;
      if (extractedEmail) stats.extractedEmail += 1;
      else stats.syntheticEmail += 1;

      const fullName = extractName(text, file.fileName).slice(0, 120);
      const phone = extractPhone(text);
      const city = extractCity(text);
      const headline = extractHeadline(text, file.fileName);
      const skills = extractSkills(text);
      const experienceYears = extractExperienceYears(text);
      const noticePeriod = extractNoticePeriod(text);
      const currentCtc = extractCtc(text, "current");
      const expectedCtc = extractCtc(text, "expected");
      const summary = extractSummary(text);
      const certifications = extractCertifications(text);
      const education = extractEducation(text);
      const workStatus =
        experienceYears === 0
          ? "Fresher"
          : experienceYears !== null && experienceYears > 0
            ? "Experienced"
            : /\bfresher\b/i.test(text)
              ? "Fresher"
              : "";

      if (phone) stats.withPhone += 1;
      if (city) stats.withCity += 1;
      if (headline) stats.withHeadline += 1;
      if (skills.length > 0) stats.withSkills += 1;
      if (experienceYears !== null) stats.withExpYears += 1;

      if (args.dryRun) {
        if (sampleDryRun.length < 10) {
          sampleDryRun.push({
            fileName: file.fileName,
            parser,
            textLen: text.length,
            fullName,
            email,
            emailSource,
            phone,
            city,
            headline,
            experienceYears,
            noticePeriod,
            skillsCount: skills.length,
            skillsSample: skills.slice(0, 8),
            certifications,
            educationCount: education.length,
          });
        }
        continue;
      }

      // Copy actual file into server/uploads/<uuid><ext> so CV downloads work
      const safeExt = file.ext === ".dot" ? ".doc" : file.ext;
      const storedFileName = `${crypto.randomUUID()}${safeExt}`;
      const destPath = path.join(UPLOADS_DIR, storedFileName);
      await fs.promises.copyFile(file.fullPath, destPath);

      const existingUser = await prisma.user.findUnique({
        where: { email },
        include: { candidateProfile: { include: { resumes: true } } },
      });

      if (existingUser && existingUser.role !== "CANDIDATE") {
        await fs.promises.unlink(destPath).catch(() => undefined);
        stats.skippedPrivileged += 1;
        await prisma.ingestionLog.create({
          data: {
            organizationId: targetOrgId,
            source: "BULK_ZIP",
            fileName: file.fileName.slice(0, 180),
            status: "SKIPPED",
            message: `Skipped: email ${email} belongs to non-candidate role ${existingUser.role}`,
          },
        });
        continue;
      }

      if (existingUser && PROTECTED_EMAILS.has(email)) {
        await fs.promises.unlink(destPath).catch(() => undefined);
        stats.skippedPrivileged += 1;
        continue;
      }

      const trimmedText = text.slice(0, 20_000);
      const resumeTitle = `${fullName} — ${headline || "CV"}`.slice(0, 120);

      if (existingUser?.candidateProfile) {
        // Attach as an additional ResumeVersion under existing CandidateProfile (up to 5 versions)
        const existingProfile = existingUser.candidateProfile;
        const prevMeta = (existingProfile.parsedMetaJson as Record<string, unknown> | null) ?? {};
        const prevHashes = Array.isArray(prevMeta.contentHashes)
          ? prevMeta.contentHashes.filter((h): h is string => typeof h === "string")
          : [];
        const nextHashes = Array.from(new Set([...prevHashes, file.sha256]));

        const canAddVersion = existingProfile.resumes.length < 5;
        let attachedResumeId: string | null = null;

        if (canAddVersion) {
          const addedResume = await prisma.resumeVersion.create({
            data: {
              candidateId: existingProfile.id,
              title: resumeTitle,
              fileName: file.fileName.slice(0, 180),
              fileUrl: `/uploads/${storedFileName}`,
              fileSize: formatFileSize(file.sizeBytes),
              targetRole: headline.slice(0, 160),
              atsScore: null,
              isDefault: existingProfile.resumes.length === 0,
              primarySkills: skills,
              extractedText: trimmedText,
            },
          });
          attachedResumeId = addedResume.id;
          stats.attachedVersions += 1;
        } else {
          await fs.promises.unlink(destPath).catch(() => undefined);
        }

        // Enrich missing fields on existing profile without overwriting non-empty values
        const mergedSkills = Array.from(new Set([...existingProfile.skills, ...skills])).slice(0, 40);
        const mergedCerts = Array.from(new Set([...existingProfile.certifications, ...certifications])).slice(0, 15);
        await prisma.candidateProfile.update({
          where: { id: existingProfile.id },
          data: {
            headline: existingProfile.headline || headline,
            phone: existingProfile.phone || phone,
            city: existingProfile.city || city,
            noticePeriod: existingProfile.noticePeriod || noticePeriod,
            currentCtc: existingProfile.currentCtc || currentCtc.display,
            expectedCtc: existingProfile.expectedCtc || expectedCtc.display,
            expectedCtcLakhs: existingProfile.expectedCtcLakhs ?? expectedCtc.lakhs,
            experienceYears: existingProfile.experienceYears ?? experienceYears,
            summary: existingProfile.summary || summary,
            workStatus: existingProfile.workStatus || workStatus,
            skills: mergedSkills,
            certifications: mergedCerts,
            resumeText: existingProfile.resumeText || trimmedText,
            parsedMetaJson: {
              ...prevMeta,
              contentHashes: nextHashes,
              education: Array.isArray(prevMeta.education) && prevMeta.education.length > 0
                ? prevMeta.education
                : education,
            } as Prisma.InputJsonValue,
          },
        });

        if (!args.skipChunks && attachedResumeId && trimmedText) {
          stats.chunksCreated += await createResumeChunks({
            candidateId: existingProfile.id,
            resumeId: attachedResumeId,
            text: trimmedText,
            headline: existingProfile.headline || headline,
            skills: mergedSkills,
          });
        }

        await prisma.ingestionLog.create({
          data: {
            organizationId: targetOrgId,
            source: "BULK_ZIP",
            fileName: file.fileName.slice(0, 180),
            candidateId: existingProfile.id,
            status: "DUPLICATE",
            message: canAddVersion
              ? `Matched existing candidate (${email}); attached as additional CV version.`
              : `Matched existing candidate (${email}); max 5 CV versions reached, enriched missing fields.`,
          },
        });

        existingHashes.add(file.sha256);
        continue;
      }

      // Create new User + CandidateProfile + ResumeVersion + ResumeChunk + IngestionLog atomically
      const created = await prisma.$transaction(async (tx) => {
        const user =
          existingUser ??
          (await tx.user.create({
            data: {
              email,
              passwordHash: sharedPasswordHash,
              fullName,
              role: "CANDIDATE",
              isActive: true,
              organizationId: null,
            },
          }));

        const profile = await tx.candidateProfile.create({
          data: {
            userId: user.id,
            headline,
            phone,
            workStatus,
            city,
            noticePeriod,
            currentCtc: currentCtc.display,
            expectedCtc: expectedCtc.display,
            expectedCtcLakhs: expectedCtc.lakhs,
            experienceYears,
            summary,
            skills,
            experienceJson: [],
            certifications,
            resumeText: trimmedText,
            parsedMetaJson: {
              source: "bulk-zip-import",
              archive: args.archiveName,
              originalFileName: file.fileName,
              contentHash: file.sha256,
              contentHashes: [file.sha256],
              emailSource,
              parser,
              needsOcr: isEmptyText,
              education,
              importedAt: new Date().toISOString(),
            } as Prisma.InputJsonValue,
            privacyJson: {
              visibilityMode: "PUBLIC",
              blockedCompanies: [],
              dpdpConsents: {
                allowRecruiterDirectView: true,
                allowAiMatching: true,
                allowWhatsAppOutreach: false,
                allowSalaryBenchmarking: true,
              },
            } as Prisma.InputJsonValue,
          },
        });

        const resume = await tx.resumeVersion.create({
          data: {
            candidateId: profile.id,
            title: resumeTitle,
            fileName: file.fileName.slice(0, 180),
            fileUrl: `/uploads/${storedFileName}`,
            fileSize: formatFileSize(file.sizeBytes),
            targetRole: headline.slice(0, 160),
            atsScore: null,
            isDefault: true,
            primarySkills: skills,
            extractedText: trimmedText,
          },
        });

        await tx.ingestionLog.create({
          data: {
            organizationId: targetOrgId,
            source: "BULK_ZIP",
            fileName: file.fileName.slice(0, 180),
            candidateId: profile.id,
            status: "PROCESSED",
            message: isEmptyText
              ? `Imported ${fullName} (scanned/empty text — file stored for download, needs OCR).`
              : `Imported ${fullName}${headline ? ` — ${headline}` : ""} (${skills.length} skills, parser: ${parser}).`,
          },
        });

        return { profile, resume };
      });

      if (!args.skipChunks && (trimmedText || headline || skills.length > 0)) {
        stats.chunksCreated += await createResumeChunks({
          candidateId: created.profile.id,
          resumeId: created.resume.id,
          text: trimmedText,
          headline,
          skills,
        });
      }

      stats.createdCandidates += 1;
      existingHashes.add(file.sha256);
    } catch (err) {
      stats.failed += 1;
      const msg = err instanceof Error ? err.message : String(err);
      console.error(`[bulk-ingest] FAILED ${file.fileName}: ${msg}`);
      if (!args.dryRun) {
        await prisma.ingestionLog
          .create({
            data: {
              organizationId: targetOrgId,
              source: "BULK_ZIP",
              fileName: file.fileName.slice(0, 180),
              status: "FAILED",
              message: msg.slice(0, 500),
            },
          })
          .catch(() => undefined);
      }
    }
  }

  const elapsedSec = ((Date.now() - startMs) / 1000).toFixed(1);
  console.log("\n=== BULK CV INGEST SUMMARY ===");
  console.log(
    JSON.stringify(
      {
        mode: args.dryRun ? "DRY_RUN" : "LIVE",
        elapsedSec: Number(elapsedSec),
        archive: args.archiveName,
        totalUniqueCvs: unique.length,
        processed: items.length,
        exactDuplicatesSkipped: duplicates,
        nonCvFilesSkipped: skippedNonCv.map((x) => `${x.fileName}`),
        stats,
        ...(args.dryRun ? { sampleDryRun } : {}),
      },
      null,
      2,
    ),
  );

  if (!args.dryRun) {
    const [u, c, r, rc, il] = await Promise.all([
      prisma.user.count(),
      prisma.candidateProfile.count(),
      prisma.resumeVersion.count(),
      prisma.resumeChunk.count(),
      prisma.ingestionLog.count(),
    ]);
    console.log("DB TOTALS:", {
      users: u,
      candidateProfiles: c,
      resumeVersions: r,
      resumeChunks: rc,
      ingestionLogs: il,
    });
  }
}

main()
  .catch((err) => {
    console.error("[bulk-ingest] Fatal:", err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
