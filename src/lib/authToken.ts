/**
 * Centralized in-memory auth token store.
 * Keeps the JWT out of localStorage so XSS cannot exfiltrate it;
 * across page reloads the session is restored via the httpOnly cookie
 * on GET /api/auth/me.
 */
let currentToken: string | null = null

export const LEGACY_TOKEN_STORAGE_KEY = "tn-auth-token"

export function getToken(): string | null {
  if (!currentToken || currentToken.startsWith("demo-local-")) return null
  return currentToken
}

export function setToken(token: string | null): void {
  if (!token || token.startsWith("demo-local-")) {
    currentToken = null
    return
  }
  currentToken = token
}

export function clearToken(): void {
  currentToken = null
  try {
    localStorage.removeItem(LEGACY_TOKEN_STORAGE_KEY)
  } catch {
    // Ignore storage errors
  }
}
