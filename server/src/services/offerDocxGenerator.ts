import fs from "fs";
import path from "path";
import PizZip from "pizzip";
import Docxtemplater from "docxtemplater";

function numberToWords(num: number): string {
  if (!num || !Number.isFinite(num) || num <= 0) return "Zero";
  const a = [
    "", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten",
    "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen",
  ];
  const b = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];

  const inWords = (n: number): string => {
    if (n < 20) return a[n];
    if (n < 100) return b[Math.floor(n / 10)] + (n % 10 !== 0 ? " " + a[n % 10] : "");
    if (n < 1000) return a[Math.floor(n / 100)] + " Hundred" + (n % 100 !== 0 ? " " + inWords(n % 100) : "");
    if (n < 100000) return inWords(Math.floor(n / 1000)) + " Thousand" + (n % 1000 !== 0 ? " " + inWords(n % 1000) : "");
    if (n < 10000000) return inWords(Math.floor(n / 100000)) + " Lakh" + (n % 100000 !== 0 ? " " + inWords(n % 100000) : "");
    return inWords(Math.floor(n / 10000000)) + " Crore" + (n % 10000000 !== 0 ? " " + inWords(n % 10000000) : "");
  };

  const result = inWords(Math.floor(num));
  return result ? `${result} Only` : "";
}

function formatIndianCurrency(amount: number): string {
  if (!amount && amount !== 0) return "0";
  return Math.round(Number(amount)).toLocaleString("en-IN");
}

export function parseCompensationAmount(raw: string): number {
  const input = String(raw || "").trim();
  if (!input) return 0;
  // Pair the first numeric value with its immediately following unit so ranges like "18L - 1.2 Cr"
  // do not inherit the later unit and mis-scale 18L as 18 Crore. Only inherit a trailing unit when
  // the first number itself has no unit (e.g. "18 - 22 LPA").
  const cleaned = input.replace(/,/g, "");
  const match = cleaned.match(/(\d+(?:\.\d+)?)\s*(cr|crore|crores|lpa|lakh|lakhs|lac|lacs|l|k)?\b/i);
  if (!match) return 0;
  const num = Number.parseFloat(match[1]);
  if (!Number.isFinite(num) || num <= 0) return 0;
  let unit = (match[2] || "").toLowerCase();
  if (!unit) {
    const trailingRange = cleaned.match(/^\D*\d+(?:\.\d+)?\s*(?:-|–|—|to)\s*\d+(?:\.\d+)?\s*(cr|crore|crores|lpa|lakh|lakhs|lac|lacs|l|k)\b/i);
    if (trailingRange) unit = trailingRange[1].toLowerCase();
  }
  if (unit === "cr" || unit === "crore" || unit === "crores") {
    const annual = Math.round(num * 10_000_000);
    return isMonthlyUnit(cleaned) ? annual * 12 : annual;
  }
  if (unit === "lpa" || unit === "lakh" || unit === "lakhs" || unit === "lac" || unit === "lacs" || (unit === "l" && num < 500)) {
    const base = Math.round(num * 100_000);
    return unit !== "lpa" && isMonthlyUnit(cleaned) ? base * 12 : base;
  }
  if (unit === "k" && num < 10_000) {
    const base = Math.round(num * 1_000);
    return isMonthlyUnit(cleaned) ? base * 12 : base;
  }
  const base = Math.round(num);
  return isMonthlyUnit(cleaned) ? base * 12 : base;
}

function isMonthlyUnit(cleaned: string): boolean {
  return /(?:\bper\s+month\b|\bmonthly\b|\/\s*mo(?:nth)?\b|\bp\.?\s*m\.?\b)/i.test(cleaned);
}

export async function generateOfferLetterBuffer(offer: {
  candidateName: string;
  roleTitle: string;
  compensation: string;
  joiningDate: string;
  organizationName?: string;
}): Promise<Buffer> {
  const templatePath = path.resolve(__dirname, "../../templates/template_offer_letter.docx");
  if (!fs.existsSync(templatePath)) {
    throw new Error(`Offer letter docx template not found at ${templatePath}`);
  }

  const content = await fs.promises.readFile(templatePath, "binary");
  const zip = new PizZip(content);
  const doc = new Docxtemplater(zip, {
    paragraphLoop: true,
    linebreaks: true,
    nullGetter: () => "",
  });

  const ctcNum = parseCompensationAmount(offer.compensation);
  const monthlyGross = Math.round(ctcNum / 12);
  const basic = Math.round(monthlyGross * 0.5);
  const hra = Math.round(monthlyGross * 0.25);
  const specialAllowance = Math.max(0, monthlyGross - basic - hra);

  doc.render({
    CANDIDATE_NAME: offer.candidateName,
    DESIGNATION: offer.roleTitle,
    COMPANY_NAME: offer.organizationName || "MakersCorner",
    JOINING_DATE: offer.joiningDate || "TBD",
    ANNUAL_CTC: formatIndianCurrency(ctcNum),
    ANNUAL_CTC_WORDS: numberToWords(ctcNum),
    MONTHLY_GROSS: formatIndianCurrency(monthlyGross),
    BASIC_SALARY: formatIndianCurrency(basic),
    HRA: formatIndianCurrency(hra),
    SPECIAL_ALLOWANCE: formatIndianCurrency(specialAllowance),
    OFFER_DATE: new Date().toLocaleDateString("en-IN", {
      day: "2-digit",
      month: "short",
      year: "numeric",
    }),
  });

  return doc.getZip().generate({ type: "nodebuffer", compression: "DEFLATE" });
}
