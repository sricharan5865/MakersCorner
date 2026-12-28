/**
 * Standardized API error codes, user-facing messages, and retry hints (IMP-115).
 */

export interface ErrorCodeMeta {
  code: string;
  httpStatus: number;
  message: string;
  retryable: boolean;
}

export const ERROR_CODES: Record<string, ErrorCodeMeta> = {
  AUTH_REQUIRED: {
    code: "AUTH_REQUIRED",
    httpStatus: 401,
    message: "Please sign in to continue.",
    retryable: false,
  },
  MFA_REQUIRED: {
    code: "MFA_REQUIRED",
    httpStatus: 401,
    message: "Enter your authenticator or recovery code to complete sign-in.",
    retryable: false,
  },
  MFA_SETUP_REQUIRED: {
    code: "MFA_SETUP_REQUIRED",
    httpStatus: 403,
    message: "Your organization requires two-factor authentication. Enable it in Settings.",
    retryable: false,
  },
  FORBIDDEN: {
    code: "FORBIDDEN",
    httpStatus: 403,
    message: "You do not have permission to perform this action.",
    retryable: false,
  },
  NOT_FOUND: {
    code: "NOT_FOUND",
    httpStatus: 404,
    message: "The requested resource could not be found.",
    retryable: false,
  },
  VALIDATION_ERROR: {
    code: "VALIDATION_ERROR",
    httpStatus: 400,
    message: "Some fields are invalid. Review your input and try again.",
    retryable: false,
  },
  RATE_LIMITED: {
    code: "RATE_LIMITED",
    httpStatus: 429,
    message: "Too many requests. Please wait a moment and try again.",
    retryable: true,
  },
  AI_BUDGET_EXCEEDED: {
    code: "AI_BUDGET_EXCEEDED",
    httpStatus: 503,
    message: "Monthly AI spend cap reached. Contact your administrator to raise the limit.",
    retryable: false,
  },
  AGENT_PAUSED: {
    code: "AGENT_PAUSED",
    httpStatus: 503,
    message: "This AI agent is currently paused by an administrator.",
    retryable: true,
  },
  CONFLICT: {
    code: "CONFLICT",
    httpStatus: 409,
    message: "The record was modified by another request. Refresh and try again.",
    retryable: true,
  },
  SERVICE_UNAVAILABLE: {
    code: "SERVICE_UNAVAILABLE",
    httpStatus: 503,
    message: "A required service is temporarily unavailable. Please try again shortly.",
    retryable: true,
  },
  INTERNAL_ERROR: {
    code: "INTERNAL_ERROR",
    httpStatus: 500,
    message: "An unexpected error occurred. Please try again or contact support.",
    retryable: true,
  },
};

export function formatErrorEnvelope(code: keyof typeof ERROR_CODES | string, customMessage?: string) {
  const meta = ERROR_CODES[code] ?? ERROR_CODES.INTERNAL_ERROR;
  return {
    error: customMessage || meta.message,
    code: meta.code,
    retryable: meta.retryable,
  };
}
