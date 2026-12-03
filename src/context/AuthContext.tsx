import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react"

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
  register: (payload: RegisterPayload) => Promise<RegisterResult>
  changePassword: (currentPassword: string, newPassword: string) => Promise<void>
  logout: () => void
  refreshMe: () => Promise<AuthUser | null>
}

const TOKEN_STORAGE_KEY = "tn-auth-token"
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
  try {
    localStorage.removeItem(TOKEN_STORAGE_KEY)
    localStorage.removeItem(USER_STORAGE_KEY)
  } catch {
    // Ignore storage errors
  }
}

function parseTokenPayload(token: string): { sub?: string; exp?: number } | null {
  try {
    const parts = token.split(".")
    if (parts.length !== 3) return null
    const base64 = parts[1].replace(/-/g, "+").replace(/_/g, "/")
    const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4)
    return JSON.parse(atob(padded)) as {
      sub?: string
      exp?: number
    }
  } catch {
    return null
  }
}

// These readers are called from useState initializers. They used to mutate
// localStorage (clearAuthStorage) mid-render, which React treats as a side
// effect during render (#99). They now only report validity; cleanup happens
// in a mount effect below.
function readStoredToken(): string | null {
  try {
    const stored = localStorage.getItem(TOKEN_STORAGE_KEY)
    if (!stored || stored.startsWith("demo-local-")) return null
    const payload = parseTokenPayload(stored)
    if (!payload) return null
    if (typeof payload.exp === "number" && payload.exp * 1000 <= Date.now()) {
      return null
    }
    return stored
  } catch {
    return null
  }
}

function readStoredUser(expectedToken?: string | null): AuthUser | null {
  try {
    const token = expectedToken ?? readStoredToken()
    if (!token) return null
    const raw = localStorage.getItem(USER_STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as AuthUser
    if (!parsed?.id || parsed.id.startsWith("demo-")) return null
    const tokenPayload = parseTokenPayload(token)
    if (tokenPayload?.sub && tokenPayload.sub !== parsed.id) {
      // Token and cached user belong to different accounts (#28)
      return null
    }
    return parsed
  } catch {
    return null
  }
}

const AuthContext = createContext<AuthContextValue | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const initialToken = readStoredToken()
  const [token, setToken] = useState<string | null>(initialToken)
  const [user, setUser] = useState<AuthUser | null>(() => readStoredUser(initialToken))
  const [isLoading, setIsLoading] = useState(() => Boolean(initialToken))
  const [authError, setAuthError] = useState<string | null>(null)
  const currentUserIdRef = useRef<string | null>(user?.id ?? null)
  const userRef = useRef<AuthUser | null>(user)
  userRef.current = user

  const clearAuthError = useCallback(() => setAuthError(null), [])

  // One-time cleanup of credentials that failed validation above.
  useEffect(() => {
    try {
      const stored = localStorage.getItem(TOKEN_STORAGE_KEY)
      if (!stored) {
        localStorage.removeItem(USER_STORAGE_KEY)
        return
      }
      if (!readStoredToken() || !readStoredUser()) {
        clearAuthStorage()
      }
    } catch {
      // Ignore storage errors
    }
  }, [])

  const persistSession = useCallback((nextToken: string, nextUser: AuthUser) => {
    if (currentUserIdRef.current && currentUserIdRef.current !== nextUser.id) {
      clearUserScopedCache()
    }
    currentUserIdRef.current = nextUser.id
    setToken(nextToken)
    setUser(nextUser)
    setAuthError(null)
    try {
      localStorage.setItem(TOKEN_STORAGE_KEY, nextToken)
      localStorage.setItem(USER_STORAGE_KEY, JSON.stringify(nextUser))
    } catch {
      // Ignore storage quota / private mode errors
    }
  }, [])

  const clearSessionState = useCallback((errorMessage: string | null = null) => {
    currentUserIdRef.current = null
    setToken(null)
    setUser(null)
    setAuthError(errorMessage)
    clearUserScopedCache()
    clearAuthStorage()
  }, [])

  const logout = useCallback(() => {
    const activeToken = token
    clearSessionState(null)
    if (activeToken) {
      void fetch("/api/auth/logout", {
        method: "POST",
        headers: { Authorization: `Bearer ${activeToken}` },
      }).catch(() => undefined)
    }
  }, [token, clearSessionState])

  const refreshMe = useCallback(async (): Promise<AuthUser | null> => {
    if (!token) return null
    try {
      const res = await fetch("/api/auth/me", {
        headers: { Authorization: `Bearer ${token}` },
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
      const data = (await res.json()) as { user?: AuthUser }
      if (data.user) {
        persistSession(token, data.user)
        return data.user
      }
      clearSessionState("Invalid session response from server.")
      return null
    } catch {
      setAuthError("Unable to reach authentication server right now.")
      return userRef.current
    }
  }, [token, persistSession, clearSessionState])

  useEffect(() => {
    if (token) {
      setIsLoading(true)
      void refreshMe().finally(() => setIsLoading(false))
    } else {
      setIsLoading(false)
    }
  }, [token, refreshMe])

  // Cross-tab synchronization (#30)
  useEffect(() => {
    const handleStorage = (event: StorageEvent) => {
      if (event.key === TOKEN_STORAGE_KEY || event.key === USER_STORAGE_KEY) {
        const nextToken = readStoredToken()
        const nextUser = readStoredUser(nextToken)
        if (!nextToken || !nextUser) {
          currentUserIdRef.current = null
          setToken(null)
          setUser(null)
        } else {
          currentUserIdRef.current = nextUser.id
          setToken(nextToken)
          setUser(nextUser)
          setAuthError(null)
        }
      }
    }
    window.addEventListener("storage", handleStorage)
    return () => window.removeEventListener("storage", handleStorage)
  }, [])

  const login = useCallback(
    async (email: string, password: string): Promise<AuthUser> => {
      const res = await fetch("/api/auth/login", {
        method: "POST",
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
      if (!token) throw new Error("Not authenticated")
      const res = await fetch("/api/auth/change-password", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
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

  return (
    <AuthContext.Provider
      value={{
        user,
        token,
        isAuthenticated: Boolean(token && user),
        isLoading,
        authError,
        clearAuthError,
        login,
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
