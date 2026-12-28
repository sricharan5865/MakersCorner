export type DpdpConsentChannel =
  | "allowAiMatching"
  | "allowWhatsAppOutreach"
  | "allowEmailOutreach"
  | "allowRecruiterDirectView"
  | "allowSalaryBenchmarking"
  | "allowTalentPoolRediscovery";

export interface CandidatePrivacyPrefs {
  visibilityMode?: string;
  blockedCompanies?: string[];
  allowTalentPoolRediscovery?: boolean;
  consentedAt?: string | null;
  dpdpConsents?: {
    allowAiMatching?: boolean;
    allowWhatsAppOutreach?: boolean;
    allowEmailOutreach?: boolean;
    allowRecruiterDirectView?: boolean;
    allowSalaryBenchmarking?: boolean;
    allowTalentPoolRediscovery?: boolean;
    consentedAt?: string | null;
  };
}

export interface StrictDpdpConsentResult {
  allowed: boolean;
  reason?: string;
  consentedAt?: string | null;
}

export function evaluateStrictDpdpConsent(
  privacyJson: unknown,
  channel: DpdpConsentChannel,
  strictDpdp = false,
): StrictDpdpConsentResult {
  const prefs =
    privacyJson && typeof privacyJson === "object"
      ? (privacyJson as CandidatePrivacyPrefs)
      : null;

  const rawConsentedAt = prefs?.dpdpConsents?.consentedAt ?? prefs?.consentedAt;
  const consentedAt =
    typeof rawConsentedAt === "string" && rawConsentedAt.trim().length > 0
      ? rawConsentedAt.trim()
      : null;

  const topLevelTalentPool =
    channel === "allowTalentPoolRediscovery" ? prefs?.allowTalentPoolRediscovery : undefined;
  const nestedFlag = prefs?.dpdpConsents?.[channel];

  // Explicit opt-out on either top-level or nested field always blocks.
  if (topLevelTalentPool === false || nestedFlag === false) {
    return {
      allowed: false,
      reason: `Candidate opted out of ${channel}`,
      consentedAt,
    };
  }

  if (strictDpdp) {
    if (!consentedAt) {
      return {
        allowed: false,
        reason: `DPDP strict mode requires explicit consentedAt timestamp for ${channel}`,
        consentedAt: null,
      };
    }
    const explicitlyGranted = nestedFlag === true || topLevelTalentPool === true;
    if (!explicitlyGranted) {
      return {
        allowed: false,
        reason: `DPDP strict mode requires explicit opt-in (true) for ${channel}`,
        consentedAt,
      };
    }
    return { allowed: true, consentedAt };
  }

  return { allowed: true, consentedAt };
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
    if (!norm) return false;
    // Require exact/word-boundary match so e.g. "Meta" does not block "Metadata"
    // and "Tech" does not block "iSpatial Techno".
    if (norm.length <= 2) {
      return normalizedOrg === norm;
    }
    const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const entryMatchesOrg = new RegExp(`(?:^|[^a-z0-9])${esc(norm)}(?:$|[^a-z0-9])`).test(
      normalizedOrg,
    );
    const orgMatchesEntry =
      normalizedOrg.length >= 4 &&
      new RegExp(`(?:^|[^a-z0-9])${esc(normalizedOrg)}(?:$|[^a-z0-9])`).test(norm);
    return entryMatchesOrg || orgMatchesEntry;
  });
}

export function isCandidateDiscoverableToOrg(
  privacyJson: unknown,
  callerOrgName: string | null | undefined,
  opts: {
    requireDirectView?: boolean;
    requireAiMatching?: boolean;
    requireTalentPool?: boolean;
    strictDpdp?: boolean;
  } = {},
): boolean {
  const strictDpdp = opts.strictDpdp === true;
  if (!privacyJson || typeof privacyJson !== "object") {
    if (strictDpdp && (opts.requireDirectView || opts.requireAiMatching || opts.requireTalentPool)) {
      return false;
    }
    return true;
  }
  const prefs = privacyJson as CandidatePrivacyPrefs;

  const mode = typeof prefs.visibilityMode === "string" ? prefs.visibilityMode.trim().toLowerCase() : "";
  if (mode === "private" || mode === "hidden" || mode === "stealth") {
    return false;
  }

  if (isCandidateBlockedForOrg(privacyJson, callerOrgName)) {
    return false;
  }

  if (
    opts.requireDirectView &&
    !evaluateStrictDpdpConsent(privacyJson, "allowRecruiterDirectView", strictDpdp).allowed
  ) {
    return false;
  }

  if (
    opts.requireAiMatching &&
    !evaluateStrictDpdpConsent(privacyJson, "allowAiMatching", strictDpdp).allowed
  ) {
    return false;
  }

  if (
    opts.requireTalentPool &&
    !evaluateStrictDpdpConsent(privacyJson, "allowTalentPoolRediscovery", strictDpdp).allowed
  ) {
    return false;
  }

  return true;
}
