import crypto from "node:crypto";
import prisma from "../lib/prisma";
import { notifyOrgRoles } from "./notificationService";

export const DEFAULT_MAX_AUTOMATION_DEPTH = 5;

export interface AutomationTriggerFields {
  event: string;
  trigger: string;
  condition: string;
  matchedKeywords: string[];
  targetId: string;
}

export interface NormalizedAutomationRule {
  id: string;
  name: string;
  trigger: string;
  condition: string;
  action: string;
  active: boolean;
  revision?: string;
}

export interface MatchedAutomationRule extends NormalizedAutomationRule {
  matchedKeywords: string[];
  ruleRevision: string;
}

export interface AutomationRunResultItem {
  ruleId: string;
  ruleName: string;
  ruleRevision: string;
  trigger: string;
  condition: string;
  action: string;
  matchedKeywords: string[];
  triggerFields: AutomationTriggerFields;
  status: "EXECUTED" | "SKIPPED" | "FAILED" | "UNSUPPORTED_ACTION";
  detail: string;
  dryRun: boolean;
}

export interface RunAutomationInput {
  organizationId: string;
  event: string;
  targetId?: string;
  summary: string;
  dryRun?: boolean;
  depth?: number;
  maxDepth?: number;
  visitedRuleIds?: Iterable<string>;
  chainTrace?: string[];
}

export interface RunAutomationOutput {
  event: string;
  dryRun: boolean;
  matchedCount: number;
  matches: AutomationRunResultItem[];
  haltedByCycle?: boolean;
  haltedByDepth?: boolean;
  chainTrace: string[];
}

export const ALLOWED_AUTOMATION_TRIGGERS = new Set<string>([
  "application.status_changed",
  "application.created",
  "offer.created",
  "offer.accepted",
  "offer.declined",
  "interview.scheduled",
  "interview.completed",
  "interview.cancelled",
  "assessment.submitted",
  "document.uploaded",
  "onboarding.task_completed",
]);

const TRIGGER_ALIASES: Record<string, string> = {
  application_status_changed: "application.status_changed",
  "application status changed": "application.status_changed",
  "stage changed": "application.status_changed",
  offer_accepted: "offer.accepted",
  "offer accepted": "offer.accepted",
  offer_declined: "offer.declined",
  "offer declined": "offer.declined",
  interview_scheduled: "interview.scheduled",
  "interview scheduled": "interview.scheduled",
  interview_completed: "interview.completed",
  "interview completed": "interview.completed",
  interview_cancelled: "interview.cancelled",
  "interview cancelled": "interview.cancelled",
  application_created: "application.created",
  offer_created: "offer.created",
  assessment_submitted: "assessment.submitted",
  document_uploaded: "document.uploaded",
  onboarding_task_completed: "onboarding.task_completed",
};

export type SupportedAutomationAction =
  | "notify_recruiter"
  | "notify_hiring_manager"
  | "notify_admins"
  | "audit_log"
  | "whatsapp_send";

export const ALLOWED_AUTOMATION_ACTIONS: SupportedAutomationAction[] = [
  "notify_recruiter",
  "notify_hiring_manager",
  "notify_admins",
  "audit_log",
  "whatsapp_send",
];

function normalizeTrigger(raw: string): string {
  const lower = raw.trim().toLowerCase();
  if (!lower) return "";
  return TRIGGER_ALIASES[lower] ?? lower;
}

export function resolveAutomationAction(rawAction: string): SupportedAutomationAction | null {
  const norm = rawAction.trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (!norm) return null;
  if (norm === "notify_recruiter" || norm === "notify_recruiters") {
    return "notify_recruiter";
  }
  if (norm === "notify_hiring_manager" || norm === "notify_hiring_managers") {
    return "notify_hiring_manager";
  }
  if (
    norm === "notify_admins" ||
    norm === "notify_admin" ||
    norm === "notify_company_admin"
  ) {
    return "notify_admins";
  }
  if (norm === "audit_log" || norm === "log_audit" || norm === "record_audit_log") {
    return "audit_log";
  }
  if (
    norm === "whatsapp_send" ||
    norm === "send_whatsapp" ||
    norm === "whatsapp" ||
    norm === "send_whatsapp_message"
  ) {
    return "whatsapp_send";
  }
  return null;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function conditionMatchesSummary(condition: string, summary: string): boolean {
  const cond = condition.trim().toLowerCase();
  if (!cond) return true;
  const text = summary.toLowerCase();
  const pattern = new RegExp(`(^|[^a-z0-9])${escapeRegExp(cond)}(?![a-z0-9])`, "i");
  return pattern.test(text);
}

function asTrimmedString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

export function computeRuleRevision(rule: NormalizedAutomationRule): string {
  const payload = JSON.stringify({
    id: rule.id,
    name: rule.name,
    trigger: normalizeTrigger(rule.trigger),
    condition: rule.condition.trim(),
    action: rule.action.trim(),
    active: rule.active,
    revision: rule.revision ?? null,
  });
  return crypto.createHash("sha256").update(payload).digest("hex").slice(0, 12);
}

function buildRunDetailWithSnapshot(
  base: string,
  ruleRevision: string,
  triggerFields: AutomationTriggerFields,
): string {
  const snapshot = ` [rev=${ruleRevision} fields=${JSON.stringify({
    trigger: triggerFields.trigger,
    condition: triggerFields.condition,
    matchedKeywords: triggerFields.matchedKeywords,
    targetId: triggerFields.targetId,
  })}]`;
  if (snapshot.length >= 500) return snapshot.slice(0, 500);
  return `${base.slice(0, 500 - snapshot.length)}${snapshot}`;
}

export function evaluateAutomationChainGuard(params: {
  ruleId: string;
  depth?: number;
  maxDepth?: number;
  visitedRuleIds?: Iterable<string>;
  chainTrace?: string[];
}): {
  allowed: boolean;
  reason: "cycle" | "max_depth" | null;
  trace: string[];
} {
  const depth = Math.max(0, params.depth ?? 0);
  const maxDepth = Math.max(1, params.maxDepth ?? DEFAULT_MAX_AUTOMATION_DEPTH);
  const visited = new Set<string>(params.visitedRuleIds ?? []);
  const trace = params.chainTrace ? [...params.chainTrace] : Array.from(visited);

  if (depth >= maxDepth) {
    return { allowed: false, reason: "max_depth", trace: [...trace, params.ruleId] };
  }
  if (visited.has(params.ruleId)) {
    return { allowed: false, reason: "cycle", trace: [...trace, params.ruleId] };
  }
  return { allowed: true, reason: null, trace: [...trace, params.ruleId] };
}

export function normalizeAutomationRules(raw: unknown): NormalizedAutomationRule[] {
  if (!Array.isArray(raw)) return [];

  const normalized: NormalizedAutomationRule[] = [];
  for (let i = 0; i < raw.length; i += 1) {
    const entry = raw[i];
    if (!entry || typeof entry !== "object") continue;
    const obj = entry as Record<string, unknown>;

    const name = asTrimmedString(obj.name);
    if (!name) continue;

    const id = asTrimmedString(obj.id) || `rule-${i + 1}`;
    const trigger = asTrimmedString(obj.trigger) || asTrimmedString(obj.triggerEvent);
    const condition = asTrimmedString(obj.condition);
    const action = asTrimmedString(obj.action);
    const revision =
      typeof obj.revision === "string" || typeof obj.revision === "number"
        ? String(obj.revision).trim()
        : typeof obj.version === "string" || typeof obj.version === "number"
          ? String(obj.version).trim()
          : undefined;

    let active = true;
    if (typeof obj.active === "boolean") {
      active = obj.active;
    } else if (typeof obj.status === "string") {
      const normalizedStatus = obj.status.trim().toLowerCase();
      active = normalizedStatus !== "paused" && normalizedStatus !== "inactive" && normalizedStatus !== "disabled";
    }

    normalized.push({ id, name, trigger, condition, action, active, ...(revision ? { revision } : {}) });
  }

  return normalized;
}

/**
 * Pure matcher for unit tests and runtime evaluation.
 * Requires an explicit normalized trigger match against the event name
 * (via allow-listed triggers/aliases) instead of loose keyword substrings (S-017).
 */
export function matchAutomationRules(
  rules: unknown,
  event: string,
  summary: string,
): MatchedAutomationRule[] {
  const normalized = normalizeAutomationRules(rules);
  const canonicalEvent = normalizeTrigger(event);
  if (!canonicalEvent || !ALLOWED_AUTOMATION_TRIGGERS.has(canonicalEvent)) {
    return [];
  }

  const matches: MatchedAutomationRule[] = [];
  for (const rule of normalized) {
    if (!rule.active) continue;

    const canonicalRuleTrigger = normalizeTrigger(rule.trigger);
    if (!canonicalRuleTrigger || canonicalRuleTrigger !== canonicalEvent) {
      continue;
    }

    if (!conditionMatchesSummary(rule.condition, summary)) {
      continue;
    }

    const matchedKeywords = [canonicalRuleTrigger];
    if (rule.condition.trim()) {
      matchedKeywords.push(rule.condition.trim().toLowerCase());
    }
    matches.push({
      ...rule,
      matchedKeywords,
      ruleRevision: computeRuleRevision(rule),
    });
  }

  return matches;
}

export async function runAutomationRulesForEvent(
  input: RunAutomationInput,
): Promise<RunAutomationOutput> {
  const { organizationId, event, targetId = "", summary, dryRun = false } = input;
  const depth = Math.max(0, input.depth ?? 0);
  const maxDepth = Math.max(1, input.maxDepth ?? DEFAULT_MAX_AUTOMATION_DEPTH);
  const visited = new Set<string>(input.visitedRuleIds ?? []);
  const chainTrace = input.chainTrace ? [...input.chainTrace] : Array.from(visited);

  if (depth >= maxDepth) {
    return {
      event,
      dryRun,
      matchedCount: 0,
      matches: [],
      haltedByDepth: true,
      chainTrace,
    };
  }

  const org = await prisma.organization.findUnique({
    where: { id: organizationId },
    select: { automationRulesJson: true },
  });

  const matched = matchAutomationRules(org?.automationRulesJson, event, summary);
  const results: AutomationRunResultItem[] = [];
  let haltedByCycle = false;

  for (const rule of matched) {
    const actionLabel = rule.action || "(empty)";
    const keywordDetail = `Trigger: ${rule.matchedKeywords.join(", ")}`;
    const resolvedAction = resolveAutomationAction(rule.action);
    const triggerFields: AutomationTriggerFields = {
      event,
      trigger: normalizeTrigger(rule.trigger),
      condition: rule.condition,
      matchedKeywords: rule.matchedKeywords,
      targetId,
    };

    const guard = evaluateAutomationChainGuard({
      ruleId: rule.id,
      depth,
      maxDepth,
      visitedRuleIds: visited,
      chainTrace,
    });
    if (!guard.allowed) {
      haltedByCycle = guard.reason === "cycle" || haltedByCycle;
      const detail = buildRunDetailWithSnapshot(
        `Halted circular automation chain (${guard.trace.join(" -> ")}) — rule "${rule.id}" already executed.`,
        rule.ruleRevision,
        triggerFields,
      );
      await prisma.automationRun
        .create({
          data: {
            organizationId,
            ruleId: rule.id,
            ruleName: rule.name,
            event,
            targetId,
            action: actionLabel,
            status: "SKIPPED",
            detail,
            dryRun,
          },
        })
        .catch((err) => {
          console.warn("[automationRunner] Failed to record cycle-halt row:", err instanceof Error ? err.message : err);
        });
      results.push({
        ruleId: rule.id,
        ruleName: rule.name,
        ruleRevision: rule.ruleRevision,
        trigger: rule.trigger,
        condition: rule.condition,
        action: actionLabel,
        matchedKeywords: rule.matchedKeywords,
        triggerFields,
        status: "SKIPPED",
        detail,
        dryRun,
      });
      continue;
    }

    visited.add(rule.id);
    chainTrace.push(rule.id);

    if (dryRun) {
      const baseDetail = resolvedAction
        ? `Dry run preview (${keywordDetail}; action=${resolvedAction}) — no action executed.`
        : `Dry run preview (${keywordDetail}) — unsupported action "${actionLabel}". Allowed: ${ALLOWED_AUTOMATION_ACTIONS.join(", ")}.`;
      const detail = buildRunDetailWithSnapshot(baseDetail, rule.ruleRevision, triggerFields);
      const status: AutomationRunResultItem["status"] = resolvedAction
        ? "SKIPPED"
        : "UNSUPPORTED_ACTION";
      await prisma.automationRun
        .create({
          data: {
            organizationId,
            ruleId: rule.id,
            ruleName: rule.name,
            event,
            targetId,
            action: actionLabel,
            status,
            detail,
            dryRun: true,
          },
        })
        .catch((err) => {
          console.warn("[automationRunner] Failed to record dry-run row:", err instanceof Error ? err.message : err);
        });

      results.push({
        ruleId: rule.id,
        ruleName: rule.name,
        ruleRevision: rule.ruleRevision,
        trigger: rule.trigger,
        condition: rule.condition,
        action: actionLabel,
        matchedKeywords: rule.matchedKeywords,
        triggerFields,
        status,
        detail,
        dryRun: true,
      });
      continue;
    }

    let status: AutomationRunResultItem["status"] = "EXECUTED";
    let baseDetail = `${keywordDetail}. ${summary}`;

    if (!resolvedAction) {
      status = "UNSUPPORTED_ACTION";
      baseDetail = `Unsupported automation action "${actionLabel}" (${keywordDetail}). Allowed actions: ${ALLOWED_AUTOMATION_ACTIONS.join(", ")}.`;
    } else {
      try {
        if (resolvedAction === "notify_recruiter") {
          await notifyOrgRoles(
            organizationId,
            ["RECRUITER"],
            {
              category: "AUTOMATION",
              title: `Automation: ${rule.name}`,
              detail: `${actionLabel} — ${summary}`.slice(0, 500),
              to: "/employer/settings",
            },
            { throwOnError: true },
          );
          baseDetail = `Executed notify_recruiter (${keywordDetail}). ${summary}`;
        } else if (resolvedAction === "notify_hiring_manager") {
          await notifyOrgRoles(
            organizationId,
            ["HIRING_MANAGER"],
            {
              category: "AUTOMATION",
              title: `Automation: ${rule.name}`,
              detail: `${actionLabel} — ${summary}`.slice(0, 500),
              to: "/employer/settings",
            },
            { throwOnError: true },
          );
          baseDetail = `Executed notify_hiring_manager (${keywordDetail}). ${summary}`;
        } else if (resolvedAction === "notify_admins") {
          await notifyOrgRoles(
            organizationId,
            ["COMPANY_ADMIN"],
            {
              category: "AUTOMATION",
              title: `Automation: ${rule.name}`,
              detail: `${actionLabel} — ${summary}`.slice(0, 500),
              to: "/employer/settings",
            },
            { throwOnError: true },
          );
          baseDetail = `Executed notify_admins (${keywordDetail}). ${summary}`;
        } else if (resolvedAction === "audit_log") {
          await prisma.auditLog.create({
            data: {
              organizationId,
              action: "AUTOMATION_RULE_EXECUTED",
              targetType: "AutomationRule",
              targetId: rule.id,
              metadata: {
                ruleName: rule.name,
                ruleRevision: rule.ruleRevision,
                event,
                targetId,
                triggerFields: { ...triggerFields },
                summary: summary.slice(0, 500),
              },
            },
          });
          baseDetail = `Executed audit_log (${keywordDetail}). ${summary}`;
        } else if (resolvedAction === "whatsapp_send") {
          const optedOut = /\b(opt[- ]?out|opted[- ]?out|unsubscribe|stop)\b/i.test(summary);
          if (optedOut) {
            status = "SKIPPED";
            baseDetail = `Skipped whatsapp_send (${keywordDetail}): recipient opt-out detected in event context.`;
          } else {
            let providerConfigured = false;
            let configMode = "UNCONFIGURED";
            try {
              const waConfig = await prisma.whatsAppConfig.findUnique({
                where: { organizationId },
                select: { mode: true, phoneNumberId: true, accessToken: true },
              });
              configMode = waConfig?.mode ?? "UNCONFIGURED";
              providerConfigured = Boolean(
                waConfig &&
                  waConfig.mode === "CLOUD_API" &&
                  waConfig.phoneNumberId?.trim() &&
                  waConfig.accessToken?.trim(),
              );
            } catch {
              providerConfigured = false;
            }

            const idempotencyKey = `automation.whatsapp:${organizationId}:${rule.id}:${targetId || "none"}:${Date.now()}:${crypto.randomUUID().slice(0, 8)}`;
            try {
              await prisma.domainEventOutbox.create({
                data: {
                  event: "automation.whatsapp_send",
                  idempotencyKey,
                  payload: {
                    organizationId,
                    ruleId: rule.id,
                    ruleName: rule.name,
                    event,
                    targetId,
                    summary: summary.slice(0, 500),
                    providerConfigured,
                    mode: configMode,
                    consentChecked: true,
                  },
                  status: providerConfigured ? "PENDING" : "SKIPPED",
                  attempts: 0,
                  nextAttemptAt: new Date(),
                  lastError: providerConfigured
                    ? null
                    : "WhatsApp Cloud API credentials not configured; receipt stored safely without live dispatch.",
                },
              });
            } catch (outboxErr) {
              console.warn(
                "[automationRunner] Failed to record WhatsApp outbox receipt:",
                outboxErr instanceof Error ? outboxErr.message : outboxErr,
              );
            }

            if (providerConfigured) {
              status = "EXECUTED";
              baseDetail = `Queued whatsapp_send outbox event (${keywordDetail}; key=${idempotencyKey}).`;
            } else {
              status = "SKIPPED";
              baseDetail = `WhatsApp provider not configured (mode=${configMode}); recorded safe outbox receipt (${keywordDetail}; key=${idempotencyKey}) without crashing.`;
            }
          }
        }
      } catch (err) {
        status = "FAILED";
        const msg = err instanceof Error ? err.message : String(err);
        baseDetail = `Action ${resolvedAction} failed (${keywordDetail}): ${msg}`;
        console.warn("[automationRunner] action failed:", msg);
      }
    }

    const detail = buildRunDetailWithSnapshot(baseDetail, rule.ruleRevision, triggerFields);

    await prisma.automationRun
      .create({
        data: {
          organizationId,
          ruleId: rule.id,
          ruleName: rule.name,
          event,
          targetId,
          action: actionLabel,
          status,
          detail,
          dryRun: false,
        },
      })
      .catch((err) => {
        console.warn("[automationRunner] Failed to record AutomationRun:", err instanceof Error ? err.message : err);
      });

    results.push({
      ruleId: rule.id,
      ruleName: rule.name,
      ruleRevision: rule.ruleRevision,
      trigger: rule.trigger,
      condition: rule.condition,
      action: actionLabel,
      matchedKeywords: rule.matchedKeywords,
      triggerFields,
      status,
      detail,
      dryRun: false,
    });
  }

  return {
    event,
    dryRun,
    matchedCount: results.length,
    matches: results,
    ...(haltedByCycle ? { haltedByCycle: true } : {}),
    chainTrace,
  };
}
