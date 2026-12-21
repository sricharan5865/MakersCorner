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

interface AuthContextValue {
  user: AuthUser | null
  token: string | null
  isAuthenticated: boolean
  isLoading: boolean
  authError: string | null
  clearAuthError: () => void
  login: (email: string, password: string) => Promise<AuthUser>
  requestLoginOtp: (email: string) => Promise<string>
  loginWithOtp: (email: string, code: string) => Promise<AuthUser>
  register: (payload: RegisterPayload) => Promise<RegisterResult>
  changePassword: (currentPassword: string, newPassword: string) => Promise<void>
  logout: () => void
  refreshMe: () => Promise<AuthUser | null>
}

const USER_STORAGE_KEY = "tn-auth-user"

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

function readStoredUser(): AuthUser | null {
  try {
    const raw = localStorage.getItem(USER_STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as AuthUser
    if (!parsed?.id || parsed.id.startsWith("demo-")) return null
    return parsed
  } catch {
    return null
  }
}

const AuthContext = createContext<AuthContextValue | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [token, setToken] = useState<string | null>(() => getToken())
  const [user, setUser] = useState<AuthUser | null>(() => readStoredUser())
  const [isLoading, setIsLoading] = useState(true)
  const [authError, setAuthError] = useState<string | null>(null)
  const currentUserIdRef = useRef<string | null>(user?.id ?? null)
  const userRef = useRef<AuthUser | null>(user)
  userRef.current = user
  const tokenRef = useRef<string | null>(token)
  tokenRef.current = token

  const clearAuthError = useCallback(() => setAuthError(null), [])

  // Scrub any legacy localStorage JWT left from earlier builds.
  useEffect(() => {
    try {
      if (localStorage.getItem(LEGACY_TOKEN_STORAGE_KEY)) {
        localStorage.removeItem(LEGACY_TOKEN_STORAGE_KEY)
      }
      if (!readStoredUser()) {
        localStorage.removeItem(USER_STORAGE_KEY)
      }
    } catch {
      // Ignore storage errors
    }
  }, [])

  const persistSession = useCallback((nextToken: string, nextUser: AuthUser) => {
    if (currentUserIdRef.current && currentUserIdRef.current !== nextUser.id) {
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
    currentUserIdRef.current = nextUser.id
    setMemoryToken(nextToken)
    setToken(nextToken)
    setUser(nextUser)
    setAuthError(null)
    try {
      localStorage.removeItem(LEGACY_TOKEN_STORAGE_KEY)
      localStorage.setItem(USER_STORAGE_KEY, JSON.stringify(nextUser))
      sessionStorage.removeItem(`tn-profile-nudge-${nextUser.id}`)
    } catch {
      // Ignore storage quota / private mode errors
    }
  }, [])

  const clearSessionState = useCallback((errorMessage: string | null = null) => {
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
    const activeToken = tokenRef.current ?? getToken()
    // Always hit the server so the httpOnly session cookie is cleared and the
    // token is revoked even when the in-memory token was empty.
    try {
      await fetch("/api/auth/logout", {
        method: "POST",
        credentials: "include",
        headers: activeToken ? { Authorization: `Bearer ${activeToken}` } : undefined,
        keepalive: true,
      })
    } catch {
      // Offline or server unreachable: still sign out locally.
    }
    clearSessionState(null)
  }, [clearSessionState])

  const refreshMe = useCallback(async (): Promise<AuthUser | null> => {
    const activeToken = tokenRef.current ?? getToken()
    try {
      const res = await fetch("/api/auth/me", {
        credentials: "include",
        headers: activeToken ? { Authorization: `Bearer ${activeToken}` } : undefined,
      })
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
        try {
          window.localStorage.setItem(USER_STORAGE_KEY, JSON.stringify(data.user))
        } catch {
          // ignore storage quota errors
        }
        setUser(data.user)
        return data.user
      }
      clearSessionState("Invalid session response from server.")
      return null
    } catch {
      setAuthError("Unable to reach authentication server right now.")
      return userRef.current
    }
  }, [persistSession, clearSessionState])

  useEffect(() => {
    setIsLoading(true)
    void refreshMe().finally(() => setIsLoading(false))
  }, [refreshMe])

  // Cross-tab synchronization via non-sensitive user marker (#30)
  useEffect(() => {
    const handleStorage = (event: StorageEvent) => {
      if (event.key === USER_STORAGE_KEY) {
        const nextUser = readStoredUser()
        if (!nextUser) {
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
    async (email: string, password: string): Promise<AuthUser> => {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.trim(), password }),
      })
      const raw = await res.text()
      let data: {
        token?: string
        user?: AuthUser
        error?: string
      } = {}
      try {
        data = raw ? (JSON.parse(raw) as typeof data) : {}
      } catch {
        throw new Error(
          res.status >= 500
            ? "Authentication server is unavailable. Please make sure the backend API is running."
            : "Unexpected server response while signing in.",
        )
      }
      if (!res.ok || !data.token || !data.user) {
        throw new Error(data.error || "Unable to sign in")
      }
      persistSession(data.token, data.user)
      return data.user
    },
    [persistSession],
  )

  const register = useCallback(
    async (payload: RegisterPayload): Promise<RegisterResult> => {
      const res = await fetch("/api/auth/register", {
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
      persistSession(data.token, data.user)
      return { user: data.user }
    },
    [persistSession],
  )

  const changePassword = useCallback(
    async (currentPassword: string, newPassword: string): Promise<void> => {
      const activeToken = tokenRef.current ?? getToken()
      if (!activeToken && !userRef.current) throw new Error("Not authenticated")
      const res = await fetch("/api/auth/change-password", {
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
    [token, user, persistSession, refreshMe],
  )

  const requestLoginOtp = useCallback(async (email: string): Promise<string> => {
    const res = await fetch("/api/auth/otp/request", {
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
      const res = await fetch("/api/auth/otp/verify", {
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
      persistSession(data.token, data.user)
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
