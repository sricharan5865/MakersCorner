import { FileBlob, SpreadsheetFile, Workbook } from "@oai/artifact-tool";
import fs from "node:fs/promises";
import path from "node:path";
import { candidate, employer, locations, deliveryEvidence } from "./portal-verification-evidence.mjs";

const [sourcePath, resultsPath, outputDir] = process.argv.slice(2);
if (!sourcePath || !resultsPath || !outputDir) {
  throw new Error("Provide source workbook, preview results JSON and output directory.");
}
const source = await SpreadsheetFile.importXlsx(await FileBlob.load(sourcePath));
const raw = source.worksheets.getItem("Sheet1").getRange("A2:D61").values;
const results = JSON.parse(await fs.readFile(resultsPath, "utf8"));
const passed = new Set(results.checks.filter(c => c.result === "Passed").map(c => c.name));
const testMap = {
  C1: "Candidate ATS CV download",
  C5: "Candidate job search and reset",
  C14: "Candidate application status display",
  C25: "Candidate salary calculator responds to inputs",
  C32: "Candidate skills passport public page loads",
  C34: "Candidate external application tracker",
  C43: "Candidate passport JSON export",
  E2: "Employer branded career page",
  E5: "Employer public application link",
  E10: "Employer candidate search",
  E17: "Employer pipeline view and search",
  E52: "Employer onboarding route",
};
// These checks cover the main basic feature. The others establish only a
// portion of a broader requirement and remain Partial.
const completionEligible = new Set(["C1", "C5", "C32", "C34", "C43", "E5", "E10"]);
const book = Workbook.create({ defaultFont: "Arial" });
const summary = book.worksheets.add("Summary");
const groups = [
  { name: "Candidates", prefix: "C", data: candidate, sourceColumn: 2 },
  { name: "Employers", prefix: "E", data: employer, sourceColumn: 3 },
];
const counts = {};
for (const group of groups) {
  const records = group.data.split("\n").map(line => line.split("|"));
  if (records.length !== 60 || raw.length !== 60) throw new Error("Expected 60 records per group.");
  const rows = records.map(([rank, level, location, evidence, next], index) => {
    if (+rank !== index + 1 || raw[index][0] !== +rank || !evidence || !next) {
      throw new Error("Rank mismatch at " + group.name + " " + rank);
    }
    const id = group.prefix + rank;
    const test = testMap[id];
    const pass = test && passed.has(test);
    const delivery = deliveryEvidence[id];
    const status = delivery ? "Partial" : pass && completionEligible.has(id) ? "Completed" : level === "P" ? "Partial" : "Not verified";
    const failed = test && results.checks.find(c => c.name === test && c.result === "Failed");
    const check = pass && results.checks.find(c => c.name === test && c.result === "Passed");
    const observation = delivery ? delivery[1] : check ? evidence + " " + check.detail : failed ? evidence + " Preview check failed." : evidence;
    const action = delivery ? delivery[2] : status === "Completed" ? "Basic preview check passed. Repeat after relevant changes." : next;
    return [+rank, raw[index][1], raw[index][group.sourceColumn], status,
      observation, delivery ? delivery[0] : locations[location] || "No specific location established", action];
  });
  counts[group.name] = rows.reduce((acc, row) => (acc[row[3]] = (acc[row[3]] || 0) + 1, acc), {});
  const sheet = book.worksheets.add(group.name);
  sheet.getRange("A1:G1").values = [["Rank", "Priority", "Feature", "Status", "Evidence", "Source location", "Next check"]];
  sheet.getRange("A2:G61").values = rows;
  sheet.getRange("A1:G61").format.font = { name: "Arial", size: 10 };
  sheet.getRange("A1:G1").format = { fill: "#203B59", font: { name: "Arial", bold: true, color: "#FFFFFF" } };
  for (const [col, width] of [["A",9],["B",12],["C",37],["D",17],["E",55],["F",42],["G",59]]) {
    sheet.getRange(col + ":" + col).format.columnWidth = width;
  }
  sheet.getRange("C2:G61").format.wrapText = true;
  sheet.getRange("A2:G61").format.rowHeight = 66;
  sheet.getRange("D2:D61").dataValidation = { rule: { type: "list", values: ["Completed", "Partial", "Not verified"] } };
  sheet.getRange("D2:D61").conditionalFormats.addCustom('=D2="Completed"', { fill: "#DCFCE7", font: { color: "#166534" } });
  sheet.getRange("D2:D61").conditionalFormats.addCustom('=D2="Partial"', { fill: "#FEF3C7", font: { color: "#854D0E" } });
  sheet.freezePanes.freezeRows(1);
}
summary.getRange("A1:F1").merge();
summary.getRange("A1").values = [["Candidate and employer verification"]];
summary.getRange("A1:F1").format = { fill: "#203B59", font: { name: "Arial", size: 16, bold: true, color: "#FFFFFF" } };
summary.getRange("A3:F3").values = [["Group", "Completed", "Partial", "Not verified", "Total", "Completed %"]];
summary.getRange("A4:A5").values = [["Candidates"], ["Employers"]];
for (const [row, name] of [[4,"Candidates"],[5,"Employers"]]) {
  summary.getRange("B"+row+":F"+row).formulas = [[
    '=COUNTIF('+name+'!D2:D61,"Completed")',
    '=COUNTIF('+name+'!D2:D61,"Partial")',
    '=COUNTIF('+name+'!D2:D61,"Not verified")',
    '=SUM(B'+row+':D'+row+')',
    '=B'+row+'/E'+row,
  ]];
}
summary.getRange("A3:F3").format = { fill: "#DCE6F1", font: { bold: true, color: "#203B59" } };
summary.getRange("F4:F5").setNumberFormat("0.0%");
summary.getRange("A7").values = [["How to read this report"]];
summary.getRange("A7").format.font = { bold: true, size: 12 };
const notes = [
  "Completed means the named basic preview check passed. It does not establish every edge case or production integration.",
  "Partial means related implementation was located and the full acceptance check remains open.",
  "Not verified means this review did not establish the requested deliverable. It does not prove absence.",
  "Checks include preview screens, unit tests and a rolled-back database test. Full two-account journeys remain open.",
  "External providers and native apps require separate evidence.",
  "Status cells are editable. Counts and percentages update from the two detail sheets.",
  "Earlier progress figures used a different baseline. These counts reflect this review's basic checks.",
  "Source: TalentNetwork_Priority_Tasks (1).xlsx, Sheet1, columns C and D. Original file unchanged.",
  "Reviewed 20 December 2026. Completion percentages count Completed only.",
];
notes.forEach((note, index) => {
  const r = 8 + index;
  summary.getRange("A"+r+":F"+r).merge();
  summary.getRange("A"+r).values = [[note]];
});
summary.getRange("A18").values = [["Verification checks"]];
summary.getRange("A18").format.font = { bold: true, size: 12 };
results.checks.forEach((check, index) => {
  const row = 19 + index;
  summary.getRange("A"+row+":B"+row).values = [[check.name, check.result]];
  summary.getRange("C"+row+":F"+row).merge();
  summary.getRange("C"+row).values = [[check.detail || ""]];
  summary.getRange("C"+row+":F"+row).format.wrapText = true;
  summary.getRange("A"+row+":F"+row).format.rowHeight = 32;
});
for (const [col,width] of [["A",46],["B",18],["C",18],["D",18],["E",15],["F",18]]) {
  summary.getRange(col+":"+col).format.columnWidth = width;
}
summary.showGridLines = false;
book.recalculate();
await fs.mkdir(outputDir, { recursive: true });
const output = await SpreadsheetFile.exportXlsx(book);
const savedPath = path.join(outputDir, "Candidate_Employer_Verification.xlsx");
await output.save(savedPath);
const reopened = await SpreadsheetFile.importXlsx(await FileBlob.load(savedPath));
for (const group of groups) {
  const rows = reopened.worksheets.getItem(group.name).getRange("A2:G61").values;
  if (rows.length !== 60 || rows.some((row, i) => row[0] !== i + 1 || !row[2] || !row[3] || !row[4] || !row[6])) {
    throw new Error("Saved rows failed validation for " + group.name);
  }
  const actual = rows.filter(row => row[3] === "Completed").length;
  if (actual !== (counts[group.name].Completed || 0)) throw new Error("Saved completion count differs.");
}
const savedSummary = reopened.worksheets.getItem("Summary");
if (!savedSummary.getRange("B4:F5").formulas.flat().every(value => typeof value === "string" && value.startsWith("="))) {
  throw new Error("Summary formulas did not survive export.");
}
if (process.env.AUDIT_PREVIEW_PATH) {
  const preview = await reopened.render({ sheetName: "Summary", range: "A1:F28", scale: 1, format: "png" });
  await fs.writeFile(process.env.AUDIT_PREVIEW_PATH, new Uint8Array(await preview.arrayBuffer()));
}
if (process.env.AUDIT_DETAIL_PREVIEW_DIR) {
  for (const group of groups) {
    const preview = await reopened.render({ sheetName: group.name, range: "A1:G6", scale: 1, format: "png" });
    await fs.writeFile(path.join(process.env.AUDIT_DETAIL_PREVIEW_DIR, group.name + ".png"), new Uint8Array(await preview.arrayBuffer()));
  }
}
console.log(JSON.stringify(counts));
console.log((await book.inspect({kind:"region",sheetId:"Summary",range:"A3:F5",maxChars:2500})).ndjson);
