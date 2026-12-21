export interface CandidatePrivacyPrefs {
  visibilityMode?: string;
  blockedCompanies?: string[];
  dpdpConsents?: {
    allowAiMatching?: boolean;
    allowWhatsAppOutreach?: boolean;
    allowRecruiterDirectView?: boolean;
    allowSalaryBenchmarking?: boolean;
  };
}

export function isCandidateBlockedForOrg(
  privacyJson: unknown,
  callerOrgName: string | null | undefined,
): boolean {
  if (!privacyJson || typeof privacyJson !== "object" || !callerOrgName) return false;
  const prefs = privacyJson as CandidatePrivacyPrefs;
  if (!Array.isArray(prefs.blockedCompanies) || prefs.blockedCompanies.length === 0) return false;
  const normalizedOrg = callerOrgName.trim().toLowerCase();
  if (!normalizedOrg) return false;
  return prefs.blockedCompanies.some((entry) => {
    if (typeof entry !== "string") return false;
    const norm = entry.trim().toLowerCase();
    return norm.length > 0 && (normalizedOrg.includes(norm) || norm.includes(normalizedOrg));
  });
}

export function isCandidateDiscoverableToOrg(
  privacyJson: unknown,
  callerOrgName: string | null | undefined,
  opts: { requireDirectView?: boolean; requireAiMatching?: boolean } = {},
): boolean {
  if (!privacyJson || typeof privacyJson !== "object") return true;
  const prefs = privacyJson as CandidatePrivacyPrefs;

  const mode = typeof prefs.visibilityMode === "string" ? prefs.visibilityMode.trim().toLowerCase() : "";
  if (mode === "private" || mode === "hidden" || mode === "stealth") {
    return false;
  }

  if (isCandidateBlockedForOrg(privacyJson, callerOrgName)) {
    return false;
  }

  if (opts.requireDirectView && prefs.dpdpConsents?.allowRecruiterDirectView === false) {
    return false;
  }

  if (opts.requireAiMatching && prefs.dpdpConsents?.allowAiMatching === false) {
    return false;
  }

  return true;
}
