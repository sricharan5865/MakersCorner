import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react"
import {
  clearToken,
  getToken,
  LEGACY_TOKEN_STORAGE_KEY,
  setToken as setMemoryToken,
} from "../lib/authToken"
import { fetchWithTimeout } from "../lib/apiClient"

export interface AuthUser {
  id: string
  email: string
  fullName: string
  role: string
  organizationId?: string | null
  organizationName?: string | null
}

export interface RegisterPayload {
  email: string
  password: string
  fullName: string
  portal: "candidate" | "employer"
  organizationName?: string
  partnerCode?: string
  phone?: string
  workStatus?: "experienced" | "fresher"
  city?: string
  headline?: string
  noticePeriod?: string
  skills?: string[]
}

export interface RegisterResult {
  user: AuthUser
  pendingApproval?: boolean
  message?: string
}

export interface LoginOptions {
  mfaCode?: string
  recoveryCode?: string
}

export interface LoginResult {
  ok: boolean
  user?: AuthUser
  error?: string
  mfaRequired?: boolean
  mfaSetupRequired?: boolean
}

interface AuthContextValue {
  user: AuthUser | null
  token: string | null
  isAuthenticated: boolean
  isLoading: boolean
  authError: string | null
  clearAuthError: () => void
  login: (email: string, password: string, options?: LoginOptions) => Promise<LoginResult>
  requestLoginOtp: (email: string) => Promise<string>
  loginWithOtp: (email: string, code: string) => Promise<AuthUser>
  loginWithGoogle: (idToken: string) => Promise<AuthUser>
  register: (payload: RegisterPayload) => Promise<RegisterResult>
  changePassword: (currentPassword: string, newPassword: string) => Promise<void>
  logout: () => void
  refreshMe: () => Promise<AuthUser | null>
}

const USER_STORAGE_KEY = "tn-auth-user"
const AUTH_HINT_TTL_MS = 24 * 60 * 60 * 1000

interface StoredAuthHint {
  role: string
  organizationId: string | null
  expiresAt: number
}

export function getDashboardPathForRole(role?: string | null): string {
  if (role === "SUPER_ADMIN") return "/admin"
  if (role === "CANDIDATE") return "/candidate"
  return "/employer"
}

function clearUserScopedCache() {
  try {
    const prefixes = [
      "tn-app-state-v1-",
      "tn-interview-calendar-v1-",
      "tn-profile-ext-",
      "tn-career-journal-",
      "tn-followed-companies-",
      "tn-ext-apps-v1-",
      "tn-pending-employer-email",
      "mc_apply_draft_",
      "mc_register_draft",
    ]
    for (const key of Object.keys(localStorage)) {
      if (prefixes.some((p) => key.startsWith(p))) {
        localStorage.removeItem(key)
      }
    }
  } catch {
    // Ignore storage errors
  }
}

function clearAuthStorage() {
  clearToken()
  try {
    localStorage.removeItem(USER_STORAGE_KEY)
  } catch {
    // Ignore storage errors
  }
}

function writeAuthHint(user: AuthUser) {
  try {
    const hint: StoredAuthHint = {
      role: user.role,
      organizationId: user.organizationId ?? null,
      expiresAt: Date.now() + AUTH_HINT_TTL_MS,
    }
    localStorage.setItem(USER_STORAGE_KEY, JSON.stringify(hint))
  } catch {
    // Ignore storage quota / private mode errors
  }
}

function readAuthHint(): StoredAuthHint | null {
  try {
    const raw = localStorage.getItem(USER_STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<StoredAuthHint> & Record<string, unknown>
    // Scrub legacy full-PII payloads or malformed entries.
    if (
      "id" in parsed ||
      "email" in parsed ||
      "fullName" in parsed ||
      typeof parsed?.role !== "string" ||
      typeof parsed?.expiresAt !== "number" ||
      parsed.expiresAt <= Date.now()
    ) {
      localStorage.removeItem(USER_STORAGE_KEY)
      return null
    }
    return {
      role: parsed.role,
      organizationId: typeof parsed.organizationId === "string" ? parsed.organizationId : null,
      expiresAt: parsed.expiresAt,
    }
  } catch {
    return null
  }
}

const AuthContext = createContext<AuthContextValue | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [token, setToken] = useState<string | null>(() => getToken())
  const [user, setUser] = useState<AuthUser | null>(null)
  const [isLoading, setIsLoading] = useState(true)
  const [authError, setAuthError] = useState<string | null>(null)
  const currentUserIdRef = useRef<string | null>(null)
  const userRef = useRef<AuthUser | null>(user)
  userRef.current = user
  const tokenRef = useRef<string | null>(token)
  tokenRef.current = token
  const sessionSeqRef = useRef(0)
  const refreshAbortRef = useRef<AbortController | null>(null)

  const clearAuthError = useCallback(() => setAuthError(null), [])

  // Scrub any legacy localStorage JWT left from earlier builds.
  useEffect(() => {
    try {
      if (localStorage.getItem(LEGACY_TOKEN_STORAGE_KEY)) {
        localStorage.removeItem(LEGACY_TOKEN_STORAGE_KEY)
      }
      if (!readAuthHint()) {
        localStorage.removeItem(USER_STORAGE_KEY)
      }
    } catch {
      // Ignore storage errors
    }
  }, [])

  const persistSession = useCallback((nextToken: string, nextUser: AuthUser, opts?: { resetNudge?: boolean }) => {
    const prevUserId = currentUserIdRef.current
    const userChanged = prevUserId !== nextUser.id
    if (prevUserId && userChanged) {
      clearUserScopedCache()
      try {
        for (let i = sessionStorage.length - 1; i >= 0; i -= 1) {
          const key = sessionStorage.key(i)
          if (key?.startsWith("tn-profile-nudge-")) {
            sessionStorage.removeItem(key)
          }
        }
      } catch {
        // ignore
      }
    }
    sessionSeqRef.current += 1
    currentUserIdRef.current = nextUser.id
    setMemoryToken(nextToken)
    setToken(nextToken)
    setUser(nextUser)
    setAuthError(null)
    try {
      localStorage.removeItem(LEGACY_TOKEN_STORAGE_KEY)
      writeAuthHint(nextUser)
      if (opts?.resetNudge || userChanged) {
        sessionStorage.removeItem(`tn-profile-nudge-${nextUser.id}`)
      }
    } catch {
      // Ignore storage quota / private mode errors
    }
  }, [])

  const clearSessionState = useCallback((errorMessage: string | null = null) => {
    sessionSeqRef.current += 1
    refreshAbortRef.current?.abort()
    refreshAbortRef.current = null
    currentUserIdRef.current = null
    setMemoryToken(null)
    setToken(null)
    setUser(null)
    setAuthError(errorMessage)
    clearUserScopedCache()
    try {
      for (let i = sessionStorage.length - 1; i >= 0; i -= 1) {
        const key = sessionStorage.key(i)
        if (key?.startsWith("tn-profile-nudge-")) {
          sessionStorage.removeItem(key)
        }
      }
    } catch {
      // ignore
    }
    clearAuthStorage()
  }, [])

  const logout = useCallback(async () => {
    sessionSeqRef.current += 1
    refreshAbortRef.current?.abort()
    refreshAbortRef.current = null
    const activeToken = tokenRef.current ?? getToken()
    // Always hit the server so the httpOnly session cookie is cleared and the
    // token is revoked even when the in-memory token was empty.
    try {
      await fetchWithTimeout("/api/auth/logout", {
        method: "POST",
        credentials: "include",
        headers: activeToken ? { Authorization: `Bearer ${activeToken}` } : undefined,
        keepalive: true,
      })
    } catch (err) {
      // Offline or server unreachable: still sign out locally.
      console.warn("Logout request failed; clearing local session:", err)
    }
    clearSessionState(null)
  }, [clearSessionState])

  const refreshMe = useCallback(async (): Promise<AuthUser | null> => {
    refreshAbortRef.current?.abort()
    const controller = new AbortController()
    refreshAbortRef.current = controller
    const seq = ++sessionSeqRef.current
    const activeToken = tokenRef.current ?? getToken()
    try {
      const res = await fetchWithTimeout("/api/auth/me", {
        credentials: "include",
        headers: activeToken ? { Authorization: `Bearer ${activeToken}` } : undefined,
        signal: controller.signal,
      })
      if (seq !== sessionSeqRef.current) return null
      if (res.status === 401) {
        clearSessionState(null)
        return null
      }
      if (res.status === 403) {
        let message = "Access denied for this account."
        try {
          const body = (await res.json()) as { error?: string }
          if (body?.error) message = body.error
        } catch {
          // ignore
        }
        if (seq !== sessionSeqRef.current) return null
        // A 403 (suspended org, transient policy denial) must not destroy the
        // local session and cached work on every refresh (#97).
        setAuthError(message)
        return userRef.current
      }
      if (res.status === 429 || res.status >= 500) {
        setAuthError("Server is temporarily unavailable; keeping cached session.")
        return userRef.current
      }
      if (!res.ok) {
        clearSessionState(`Session verification failed (HTTP ${res.status}). Please sign in again.`)
        return null
      }
      const data = (await res.json()) as { user?: AuthUser; token?: string }
      if (seq !== sessionSeqRef.current) return null
      const resolvedToken = data.token ?? activeToken
      if (data.user && resolvedToken) {
        persistSession(resolvedToken, data.user)
        return data.user
      }
      if (data.user) {
        const prevUserId = currentUserIdRef.current
        if (prevUserId && prevUserId !== data.user.id) {
          clearUserScopedCache()
        }
        currentUserIdRef.current = data.user.id
        userRef.current = data.user
        writeAuthHint(data.user)
        setUser(data.user)
        return data.user
      }
      clearSessionState("Invalid session response from server.")
      return null
    } catch (err) {
      if ((err instanceof DOMException || err instanceof Error) && err.name === "AbortError") {
        return null
      }
      if (seq !== sessionSeqRef.current) return null
      setAuthError("Unable to reach authentication server right now.")
      return userRef.current
    }
  }, [persistSession, clearSessionState])

  useEffect(() => {
    let cancelled = false
    setIsLoading(true)
    void refreshMe().finally(() => {
      if (!cancelled) setIsLoading(false)
    })
    return () => {
      cancelled = true
      refreshAbortRef.current?.abort()
    }
  }, [refreshMe])

  // Cross-tab synchronization via non-sensitive expiring auth hint (#30, F-002)
  useEffect(() => {
    const handleStorage = (event: StorageEvent) => {
      if (event.key === USER_STORAGE_KEY) {
        const nextHint = readAuthHint()
        if (!nextHint) {
          currentUserIdRef.current = null
          setMemoryToken(null)
          setToken(null)
          setUser(null)
        } else {
          void refreshMe()
        }
      }
    }
    window.addEventListener("storage", handleStorage)
    return () => window.removeEventListener("storage", handleStorage)
  }, [refreshMe])

  const login = useCallback(
    async (email: string, password: string, options?: LoginOptions): Promise<LoginResult> => {
      const payload: Record<string, string> = {
        email: email.trim(),
        password,
      }
      if (options?.mfaCode?.trim()) {
        payload.mfaCode = options.mfaCode.trim()
      }
      if (options?.recoveryCode?.trim()) {
        payload.recoveryCode = options.recoveryCode.trim()
      }
      try {
        const res = await fetchWithTimeout("/api/auth/login", {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        })
        const raw = await res.text()
        let data: {
          token?: string
          user?: AuthUser
          error?: string
          mfaRequired?: boolean
          mfaSetupRequired?: boolean
        } = {}
        try {
          data = raw ? (JSON.parse(raw) as typeof data) : {}
        } catch {
          return {
            ok: false,
            error:
              res.status >= 500
                ? "Authentication server is unavailable. Please make sure the backend API is running."
                : "Unexpected server response while signing in.",
          }
        }
        if (data.mfaRequired && !res.ok) {
          return {
            ok: false,
            mfaRequired: true,
            error: data.error || "MFA verification required",
          }
        }
        if (!res.ok || !data.token || !data.user) {
          return {
            ok: false,
            error: data.error || "Unable to sign in",
          }
        }
        persistSession(data.token, data.user, { resetNudge: true })
        return {
          ok: true,
          user: data.user,
          mfaSetupRequired: Boolean(data.mfaSetupRequired),
        }
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : "Unable to reach authentication server.",
        }
      }
    },
    [persistSession],
  )

  const register = useCallback(
    async (payload: RegisterPayload): Promise<RegisterResult> => {
      const res = await fetchWithTimeout("/api/auth/register", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...payload,
          email: payload.email.trim(),
        }),
      })
      const raw = await res.text()
      let data: {
        token?: string
        user?: AuthUser
        pendingApproval?: boolean
        message?: string
        error?: string
      } = {}
      try {
        data = raw ? (JSON.parse(raw) as typeof data) : {}
      } catch {
        throw new Error(
          res.status >= 500
            ? "Registration server is unavailable. Please make sure the backend API is running."
            : "Unexpected server response while creating account.",
        )
      }
      if (!res.ok || !data.user) {
        throw new Error(data.error || "Unable to create account")
      }
      if (data.pendingApproval) {
        return {
          user: data.user,
          pendingApproval: true,
          message:
            data.message ||
            "Our team will get back to you once an administrator approves your request.",
        }
      }
      if (!data.token) {
        throw new Error("Missing authentication token")
      }
      persistSession(data.token, data.user, { resetNudge: true })
      return { user: data.user }
    },
    [persistSession],
  )

  const changePassword = useCallback(
    async (currentPassword: string, newPassword: string): Promise<void> => {
      const activeToken = tokenRef.current ?? getToken()
      if (!activeToken && !userRef.current) throw new Error("Not authenticated")
      const res = await fetchWithTimeout("/api/auth/change-password", {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          ...(activeToken ? { Authorization: `Bearer ${activeToken}` } : {}),
        },
        body: JSON.stringify({ currentPassword, newPassword }),
      })
      const data = (await res.json().catch(() => ({}))) as {
        token?: string
        error?: string
      }
      if (!res.ok || !data.token) {
        throw new Error(data.error || "Unable to update password")
      }
      // `user` could be null here, which saved a token with no user (#98).
      const nextUser =
        userRef.current ?? (await refreshMe()) ?? null
      if (nextUser) {
        persistSession(data.token, nextUser)
      }
    },
    [persistSession, refreshMe],
  )

  const requestLoginOtp = useCallback(async (email: string): Promise<string> => {
    const res = await fetchWithTimeout("/api/auth/otp/request", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: email.trim() }),
    })
    const data = (await res.json().catch(() => ({}))) as { message?: string; error?: string }
    if (!res.ok) {
      throw new Error(data.error || "Unable to send login code")
    }
    return data.message || "If a candidate account exists for this email, a 6-digit login code has been sent."
  }, [])

  const loginWithOtp = useCallback(
    async (email: string, code: string): Promise<AuthUser> => {
      const res = await fetchWithTimeout("/api/auth/otp/verify", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.trim(), code: code.trim() }),
      })
      const data = (await res.json().catch(() => ({}))) as {
        token?: string
        user?: AuthUser
        error?: string
      }
      if (!res.ok || !data.token || !data.user) {
        throw new Error(data.error || "Invalid or expired login code")
      }
      persistSession(data.token, data.user, { resetNudge: true })
      return data.user
    },
    [persistSession],
  )

  const loginWithGoogle = useCallback(
    async (idToken: string): Promise<AuthUser> => {
      const res = await fetchWithTimeout("/api/auth/google", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ idToken }),
      })
      const data = (await res.json().catch(() => ({}))) as {
        token?: string
        user?: AuthUser
        error?: string
      }
      if (!res.ok || !data.token || !data.user) {
        throw new Error(data.error || "Google Sign-In failed")
      }
      persistSession(data.token, data.user, { resetNudge: true })
      return data.user
    },
    [persistSession],
  )

  return (
    <AuthContext.Provider
      value={{
        user,
        token,
        isAuthenticated: Boolean(user),
        isLoading,
        authError,
        clearAuthError,
        login,
        requestLoginOtp,
        loginWithOtp,
        loginWithGoogle,
        register,
        changePassword,
        logout,
        refreshMe,
      }}
    >
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth() {
  const ctx = useContext(AuthContext)
  if (!ctx) {
    throw new Error("useAuth must be used inside AuthProvider")
  }
  return ctx
}
