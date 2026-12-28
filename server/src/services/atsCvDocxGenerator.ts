import PizZip from "pizzip";

export interface AtsCvExperienceItem {
  role: string;
  company: string;
  location?: string;
  period: string;
  bullets: string[];
}

export interface AtsCvEducationItem {
  degree: string;
  institution: string;
  year: string;
  score?: string;
}

export interface AtsCvProjectItem {
  name: string;
  description: string;
  link?: string;
}

export type AtsCvTemplateId = "canva-navy" | "ats-classic" | "modern-cerulean" | "campus-fresher";

export interface AtsCvPayload {
  templateId?: AtsCvTemplateId;
  title?: string;
  targetRole?: string;
  fullName: string;
  headline?: string;
  email: string;
  phone?: string;
  location?: string;
  linkedin?: string;
  portfolio?: string;
  summary: string;
  skills: string[];
  softSkills?: string[];
  languages?: string[];
  experience: AtsCvExperienceItem[];
  internships?: AtsCvExperienceItem[];
  education: AtsCvEducationItem[];
  projects?: AtsCvProjectItem[];
  certifications?: string[];
  setAsDefault?: boolean;
}

function escapeXml(value: string): string {
  return value
    // Strip characters illegal in XML 1.0 (control chars except tab/LF/CR)
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function pHeading(text: string, accentHex = "0369A1"): string {
  return `<w:p><w:pPr><w:spacing w:before="200" w:after="60"/><w:pBdr><w:bottom w:val="single" w:sz="6" w:space="2" w:color="${accentHex}"/></w:pBdr></w:pPr><w:r><w:rPr><w:b/><w:sz w:val="22"/><w:color w:val="0F172A"/></w:rPr><w:t>${escapeXml(text)}</w:t></w:r></w:p>`;
}

function pText(
  text: string,
  opts: { bold?: boolean; italic?: boolean; size?: number; color?: string; after?: number; indent?: number } = {},
): string {
  const size = opts.size ?? 21; // half-points (21 = 10.5pt)
  const color = opts.color ?? "1E293B";
  const after = opts.after ?? 60;
  const indentXml = opts.indent ? `<w:ind w:left="${opts.indent}"/>` : "";
  const bXml = opts.bold ? "<w:b/>" : "";
  const iXml = opts.italic ? "<w:i/>" : "";
  return `<w:p><w:pPr><w:spacing w:before="0" w:after="${after}"/>${indentXml}</w:pPr><w:r><w:rPr>${bXml}${iXml}<w:sz w:val="${size}"/><w:color w:val="${color}"/></w:rPr><w:t xml:space="preserve">${escapeXml(text)}</w:t></w:r></w:p>`;
}

export function computeAtsCvScore(cv: AtsCvPayload): number {
  let score = 20; // Base for clean single-column ATS structure
  if (cv.fullName.trim() && cv.email.trim()) score += 15;
  if (cv.phone?.trim() && cv.location?.trim()) score += 5;
  if (cv.summary.trim().length >= 60) score += 15;
  else if (cv.summary.trim().length >= 20) score += 8;

  const skillCount = (cv.skills ?? []).filter((s) => s?.trim()).length;
  if (skillCount >= 6) score += 15;
  else if (skillCount >= 3) score += 10;
  else if (skillCount >= 1) score += 5;

  const validExp = (cv.experience ?? []).filter((e) => e?.role?.trim() && e?.company?.trim());
  if (validExp.length >= 2) score += 15;
  else if (validExp.length === 1) score += 10;

  const hasBullets = validExp.some((e) => (e.bullets ?? []).some((b) => b?.trim().length >= 15));
  if (hasBullets) score += 5;

  const validEdu = (cv.education ?? []).filter((e) => e?.degree?.trim() && e?.institution?.trim());
  if (validEdu.length >= 1) score += 10;

  return Math.min(100, score);
}

export function buildAtsCvPlainText(cv: AtsCvPayload): string {
  const lines: string[] = [];
  lines.push(cv.fullName.trim());
  if (cv.headline?.trim()) lines.push(cv.headline.trim());
  const contact = [cv.email, cv.phone, cv.location, cv.linkedin, cv.portfolio]
    .map((v) => v?.trim())
    .filter(Boolean)
    .join(" | ");
  if (contact) lines.push(contact);
  lines.push("");

  if (cv.summary.trim()) {
    lines.push("PROFESSIONAL SUMMARY");
    lines.push(cv.summary.trim());
    lines.push("");
  }

  const skills = (cv.skills ?? []).map((s) => s.trim()).filter(Boolean);
  if (skills.length > 0) {
    lines.push("HARD SKILLS");
    lines.push(skills.join(", "));
    lines.push("");
  }

  const softSkills = (cv.softSkills ?? []).map((s) => s.trim()).filter(Boolean);
  if (softSkills.length > 0) {
    lines.push("SOFT SKILLS");
    lines.push(softSkills.join(", "));
    lines.push("");
  }

  const langs = (cv.languages ?? []).map((s) => s.trim()).filter(Boolean);
  if (langs.length > 0) {
    lines.push("LANGUAGES");
    lines.push(langs.join(", "));
    lines.push("");
  }

  const exps = (cv.experience ?? []).filter((e) => e?.role?.trim() || e?.company?.trim());
  if (exps.length > 0) {
    lines.push("WORK EXPERIENCE");
    for (const exp of exps) {
      const header = [exp.role?.trim(), exp.company?.trim(), exp.location?.trim(), exp.period?.trim()]
        .filter(Boolean)
        .join(" — ");
      lines.push(header);
      for (const b of exp.bullets ?? []) {
        if (b?.trim()) lines.push(`• ${b.trim()}`);
      }
      lines.push("");
    }
  }

  const internships = (cv.internships ?? []).filter((e) => e?.role?.trim() || e?.company?.trim());
  if (internships.length > 0) {
    lines.push("INTERNSHIPS");
    for (const intern of internships) {
      const header = [intern.role?.trim(), intern.company?.trim(), intern.location?.trim(), intern.period?.trim()]
        .filter(Boolean)
        .join(" — ");
      lines.push(header);
      for (const b of intern.bullets ?? []) {
        if (b?.trim()) lines.push(`• ${b.trim()}`);
      }
      lines.push("");
    }
  }

  const edus = (cv.education ?? []).filter((e) => e?.degree?.trim() || e?.institution?.trim());
  if (edus.length > 0) {
    lines.push("EDUCATION");
    for (const edu of edus) {
      const line = [edu.degree.trim(), edu.institution.trim(), edu.year.trim(), edu.score?.trim()]
        .filter(Boolean)
        .join(" — ");
      lines.push(line);
    }
    lines.push("");
  }

  const projects = (cv.projects ?? []).filter((p) => p.name.trim());
  if (projects.length > 0) {
    lines.push("PROJECTS");
    for (const proj of projects) {
      lines.push(`${proj.name.trim()}${proj.link?.trim() ? ` (${proj.link.trim()})` : ""}`);
      if (proj.description.trim()) lines.push(`• ${proj.description.trim()}`);
    }
    lines.push("");
  }

  const certs = (cv.certifications ?? []).map((c) => c.trim()).filter(Boolean);
  if (certs.length > 0) {
    lines.push("CERTIFICATIONS");
    for (const c of certs) lines.push(`• ${c}`);
  }

  return lines.join("\n").trim();
}

export function generateAtsCvDocxBuffer(cv: AtsCvPayload): Buffer {
  const accentHex = cv.templateId === "canva-navy" ? "123652" : cv.templateId === "campus-fresher" ? "059669" : "0369A1";
  const bodyParts: string[] = [];

  // Header
  bodyParts.push(pText(cv.fullName.trim(), { bold: true, size: 34, color: "0F172A", after: 40 }));
  if (cv.headline?.trim()) {
    bodyParts.push(pText(cv.headline.trim(), { bold: true, size: 22, color: accentHex, after: 40 }));
  }
  const contactLine = [cv.email, cv.phone, cv.location, cv.linkedin, cv.portfolio]
    .map((v) => v?.trim())
    .filter(Boolean)
    .join("  |  ");
  if (contactLine) {
    bodyParts.push(pText(contactLine, { size: 19, color: "475569", after: 120 }));
  }

  // Summary
  if (cv.summary.trim()) {
    bodyParts.push(pHeading(cv.templateId === "canva-navy" ? "CAREER OBJECTIVE" : "PROFESSIONAL SUMMARY", accentHex));
    bodyParts.push(pText(cv.summary.trim(), { size: 20, after: 80 }));
  }

  // Skills
  const skills = (cv.skills ?? []).map((s) => s.trim()).filter(Boolean);
  if (skills.length > 0) {
    bodyParts.push(pHeading("HARD SKILLS", accentHex));
    bodyParts.push(pText(skills.join(", "), { size: 20, after: 60 }));
  }
  const softSkills = (cv.softSkills ?? []).map((s) => s.trim()).filter(Boolean);
  if (softSkills.length > 0) {
    bodyParts.push(pHeading("SOFT SKILLS", accentHex));
    bodyParts.push(pText(softSkills.join(", "), { size: 20, after: 60 }));
  }
  const langs = (cv.languages ?? []).map((s) => s.trim()).filter(Boolean);
  if (langs.length > 0) {
    bodyParts.push(pHeading("LANGUAGES", accentHex));
    bodyParts.push(pText(langs.join("  •  "), { size: 20, after: 60 }));
  }

  // Experience
  const exps = (cv.experience ?? []).filter((e) => e?.role?.trim() || e?.company?.trim());
  if (exps.length > 0) {
    bodyParts.push(pHeading("WORK EXPERIENCE", accentHex));
    for (const exp of exps) {
      const titleLine = [exp.role?.trim(), exp.company?.trim()].filter(Boolean).join(" — ");
      const metaLine = [exp.location?.trim(), exp.period?.trim()].filter(Boolean).join(" | ");
      bodyParts.push(pText(titleLine, { bold: true, size: 21, color: "0F172A", after: 20 }));
      if (metaLine) {
        bodyParts.push(pText(metaLine, { italic: true, size: 19, color: "475569", after: 40 }));
      }
      for (const b of exp.bullets ?? []) {
        if (b?.trim()) {
          bodyParts.push(pText(`•  ${b.trim()}`, { size: 20, after: 40, indent: 240 }));
        }
      }
    }
  }

  // Internships
  const internships = (cv.internships ?? []).filter((e) => e?.role?.trim() || e?.company?.trim());
  if (internships.length > 0) {
    bodyParts.push(pHeading("INTERNSHIPS", accentHex));
    for (const intern of internships) {
      const titleLine = [intern.role?.trim(), intern.company?.trim()].filter(Boolean).join(" — ");
      const metaLine = [intern.location?.trim(), intern.period?.trim()].filter(Boolean).join(" | ");
      bodyParts.push(pText(titleLine, { bold: true, size: 21, color: "0F172A", after: 20 }));
      if (metaLine) {
        bodyParts.push(pText(metaLine, { italic: true, size: 19, color: "475569", after: 40 }));
      }
      for (const b of intern.bullets ?? []) {
        if (b?.trim()) {
          bodyParts.push(pText(`•  ${b.trim()}`, { size: 20, after: 40, indent: 240 }));
        }
      }
    }
  }

  // Education
  const edus = (cv.education ?? []).filter((e) => e?.degree?.trim() || e?.institution?.trim());
  if (edus.length > 0) {
    bodyParts.push(pHeading("EDUCATION", accentHex));
    for (const edu of edus) {
      const deg = [edu.degree.trim(), edu.institution.trim()].filter(Boolean).join(" — ");
      const tail = [edu.year.trim(), edu.score?.trim()].filter(Boolean).join(" | ");
      bodyParts.push(pText(deg, { bold: true, size: 20, color: "0F172A", after: 20 }));
      if (tail) {
        bodyParts.push(pText(tail, { size: 19, color: "475569", after: 60 }));
      }
    }
  }

  // Projects
  const projects = (cv.projects ?? []).filter((p) => p.name.trim());
  if (projects.length > 0) {
    bodyParts.push(pHeading("PROJECTS", accentHex));
    for (const proj of projects) {
      const title = `${proj.name.trim()}${proj.link?.trim() ? ` — ${proj.link.trim()}` : ""}`;
      bodyParts.push(pText(title, { bold: true, size: 20, color: "0F172A", after: 20 }));
      if (proj.description.trim()) {
        bodyParts.push(pText(`•  ${proj.description.trim()}`, { size: 20, after: 50, indent: 240 }));
      }
    }
  }

  // Certifications
  const certs = (cv.certifications ?? []).map((c) => c.trim()).filter(Boolean);
  if (certs.length > 0) {
    bodyParts.push(pHeading("CERTIFICATIONS", accentHex));
    for (const cert of certs) {
      bodyParts.push(pText(`•  ${cert}`, { size: 20, after: 40, indent: 240 }));
    }
  }

  return packResume(bodyParts);
}

export function generateReviewedDocx(text: string): Buffer {
  const lines = text.trim().split(/\r?\n/);
  return packResume(lines.map((line,index) => {
    if (index === 0) return pText(line, { bold:true, size:28, color:"0F172A", after:120 });
    return /^[A-Z][A-Z &/]{2,48}$/.test(line.trim()) ? pHeading(line.trim()) : pText(line);
  }));
}

function packResume(bodyParts: string[]): Buffer {
  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    ${bodyParts.join("\n    ")}
    <w:sectPr>
      <w:pgSz w:w="12240" w:h="15840"/>
      <w:pgMar w:top="1080" w:right="1080" w:bottom="1080" w:left="1080"/>
    </w:sectPr>
  </w:body>
</w:document>`;

  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`;

  const relsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;

  const zip = new PizZip();
  zip.file("[Content_Types].xml", contentTypesXml);
  zip.file("_rels/.rels", relsXml);
  zip.file("word/document.xml", documentXml);

  return zip.generate({ type: "nodebuffer", compression: "DEFLATE" });
}
