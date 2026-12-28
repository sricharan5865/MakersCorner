import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react"
import { NavLink, useLocation, useNavigate } from "react-router"
import {
  ArrowRight,
  Bell,
  BriefcaseBusiness,
  CheckCheck,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Compass,
  CornerDownLeft,
  Home,
  Layers,
  LayoutTemplate,
  LogIn,
  LogOut,
  Menu,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  Sparkles,
  Sun,
  UserCheck,
  WandSparkles,
  X,
} from "lucide-react"
import {
  Avatar,
  Badge,
  Button,
  Input,
} from "../ui"
import { adminNav, candidateNav, employerNav } from "./nav"
import { useAuth } from "../../context/AuthContext"

export type NavItem = {
  label: string
  icon: ReactNode
  to: string
  group?: string
  badge?: string
  badgeTone?: "neutral" | "blue" | "green" | "amber" | "purple" | "red"
  description?: string
}

type NavLayout = "topnav" | "dock" | "sidebar"

const LAYOUT_KEY = "tn-nav-layout"
const SIDEBAR_COLLAPSED_KEY = "tn-sidebar-collapsed"
const readCollapsed = (): boolean => {
  if (typeof localStorage === "undefined") return false
  try {
    return localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === "1"
  } catch {
    return false
  }
}
const readLayout = (): NavLayout => {
  if (typeof localStorage === "undefined") return "topnav"
  try {
    const stored = localStorage.getItem(LAYOUT_KEY)
    return stored === "dock" || stored === "sidebar" || stored === "topnav"
      ? stored
      : "topnav"
  } catch {
    return "topnav"
  }
}

type ShellNotification = {
  id: string
  title: string
  detail: string
  time: string
  to: string
  createdAt?: string
  isPersisted?: boolean
}

type QuickSuggestion = {
  id: string
  title: string
  subtitle: string
  type: "job" | "candidate"
  href: string
}

const nextStepGuide: Record<
  string,
  { label: string; to: string; hint: string }
> = {
  "/candidate": {
    hint: "Ready to explore roles matched to your verified skills?",
    label: "Explore Matched Jobs",
    to: "/candidate/jobs",
  },
  "/candidate/jobs": {
    hint: "Want to boost your match score before applying?",
    label: "Open Application Studio",
    to: "/candidate/application-studio",
  },
  "/candidate/application-studio": {
    hint: "Track all your submitted applications in real time.",
    label: "View My Applications",
    to: "/candidate/applications",
  },
  "/candidate/radar": {
    hint: "See how top employers score on culture and pay transparency.",
    label: "Inspect Company Intelligence",
    to: "/candidate/companies",
  },
  "/employer": {
    hint: "Review top candidates with explainable match evidence.",
    label: "Review AI Talent Matches",
    to: "/employer/matching",
  },
  "/employer/jobs": {
    hint: "Move shortlisted applicants through stages.",
    label: "Open Kanban Pipeline",
    to: "/employer/pipeline",
  },
  "/employer/matching": {
    hint: "Coordinate panels and scorecards for top matches.",
    label: "Open Interview Calendar",
    to: "/employer/interviews",
  },
  "/employer/candidates": {
    hint: "Reach out over consented WhatsApp or email.",
    label: "Open Communication Center",
    to: "/employer/communication",
  },
  "/admin": {
    hint: "Inspect autonomous agent runs and human-in-the-loop policies.",
    label: "Govern AI Agents",
    to: "/admin/agents",
  },
}

const signatureTourSteps = [
  {
    step: 1,
    title: "Candidate Home Bento",
    company: "Apple HIG",
    to: "/candidate",
  },
  {
    step: 2,
    title: "Job Marketplace & Compare",
    company: "Airbnb + Stripe",
    to: "/candidate/jobs",
  },
  {
    step: 3,
    title: "Application Studio",
    company: "Apple Guided Flow",
    to: "/candidate/application-studio",
  },
  {
    step: 4,
    title: "Explainable AI Matching",
    company: "Stripe Trust UI",
    to: "/employer/matching",
  },
  {
    step: 5,
    title: "Kanban Hiring Pipeline",
    company: "Linear Speed",
    to: "/employer/pipeline",
  },
  ...(import.meta.env.DEV
    ? [
        {
          step: 6,
          title: "Top-Company UX Analysis",
          company: "Full Audit",
          to: "/candidate/ux-analysis",
        },
      ]
    : []),
]

const THEME_KEY = "tn-theme"
const readInitialDark = (): boolean => {
  try {
    const saved = localStorage.getItem(THEME_KEY)
    if (saved === "dark") return true
    if (saved === "light") return false
  } catch { /* ignore */ }
  return typeof document !== "undefined"
    ? document.documentElement.getAttribute("data-theme") === "dark"
    : false
}

const FETCH_TIMEOUT_MS = 15_000

async function fetchWithTimeout(
  url: string,
  init: RequestInit = {},
  timeoutMs = FETCH_TIMEOUT_MS,
): Promise<Response> {
  const controller = new AbortController()
  const externalSignal = init.signal
  const onExternalAbort = () => controller.abort()
  if (externalSignal?.aborted) {
    controller.abort()
  } else {
    externalSignal?.addEventListener("abort", onExternalAbort, { once: true })
  }
  const timeoutId = window.setTimeout(() => controller.abort(), timeoutMs)
  try {
    return await fetch(url, { ...init, signal: controller.signal })
  } finally {
    window.clearTimeout(timeoutId)
    externalSignal?.removeEventListener("abort", onExternalAbort)
  }
}

export function AppShell({
  portal,
  nav,
  children,
}: {
  portal: "Employer" | "Candidate" | "Platform Admin"
  nav: NavItem[]
  children: ReactNode
}) {
  const [mobileOpen, setMobileOpen] = useState(false)
  const [switchOpen, setSwitchOpen] = useState(false)
  const [collapsed, setCollapsed] = useState<boolean>(readCollapsed)
  const [commandOpen, setCommandOpen] = useState(false)
  const [commandQuery, setCommandQuery] = useState("")
  const [quickSuggestions, setQuickSuggestions] = useState<QuickSuggestion[]>([])
  const [selectedIndex, setSelectedIndex] = useState(0)
  const [notifOpen, setNotifOpen] = useState(false)
  const { user, token, logout } = useAuth()
  const [notifItems, setNotifItems] = useState<ShellNotification[]>([])
  const [feedRevision, setFeedRevision] = useState(0)
  useEffect(() => {
    const refresh = () => setFeedRevision(value => value + 1)
    window.addEventListener("portal-data-changed", refresh)
    return () => window.removeEventListener("portal-data-changed", refresh)
  }, [])
  const [notifLoading, setNotifLoading] = useState(false)
  const readNotifKey = `tn-notif-read-${user?.id || "anon"}`
  const readReadIdsForKey = (key: string): string[] => {
    try {
      const raw = localStorage.getItem(key)
      const parsed = raw ? JSON.parse(raw) : []
      return Array.isArray(parsed) ? parsed : []
    } catch {
      return []
    }
  }
  const [readIdsState, setReadIdsState] = useState<{ key: string; ids: string[] }>(() => ({
    key: readNotifKey,
    ids: readReadIdsForKey(readNotifKey),
  }))
  const readIds = readIdsState.key === readNotifKey ? readIdsState.ids : readReadIdsForKey(readNotifKey)
  const setReadIds = useCallback(
    (updater: string[] | ((prev: string[]) => string[])) => {
      setReadIdsState((prev) => {
        const base = prev.key === readNotifKey ? prev.ids : readReadIdsForKey(readNotifKey)
        const next = typeof updater === "function" ? updater(base) : updater
        try {
          localStorage.setItem(readNotifKey, JSON.stringify(next))
        } catch { /* ignore */ }
        return { key: readNotifKey, ids: next }
      })
    },
    [readNotifKey],
  )
  const [tourMinimized, setTourMinimized] = useState(true)
  const [layout] = useState<NavLayout>(readLayout)
  const [layoutOpen, setLayoutOpen] = useState(false)
  const [openGroup, setOpenGroup] = useState<string | null>(null)
  const [dark, setDark] = useState<boolean>(readInitialDark)
  const switchRef = useRef<HTMLDivElement | null>(null)
  const layoutRef = useRef<HTMLDivElement | null>(null)
  const notifRef = useRef<HTMLDivElement | null>(null)

  const location = useLocation()
  const navigate = useNavigate()
  const displayName = user?.fullName || "Authenticated User"
  const displayRole = user?.role || portal
  const workspaceLabel = user?.organizationName || (portal === "Platform Admin" ? "MakersCorner HQ" : displayName)
  const workspaceInitials = workspaceLabel
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() || "")
    .join("") || "TN"
  const handleSignOut = () => {
    logout()
    navigate("/")
  }
  const isAdmin = portal === "Platform Admin"
  const portalSlug =
    portal === "Employer"
      ? "employer"
      : portal === "Candidate"
        ? "candidate"
        : "admin"

  useEffect(() => {
    setReadIdsState({ key: readNotifKey, ids: readReadIdsForKey(readNotifKey) })
  }, [readNotifKey])

  useEffect(() => {
    if (!user || (token && token.startsWith("demo-local-"))) {
      setNotifItems([])
      return
    }
    let active = true
    const controller = new AbortController()
    setNotifLoading(true)
    void (async () => {
      try {
        const res = await fetchWithTimeout("/api/notifications", {
          credentials: "include",
          signal: controller.signal,
          headers: token ? { Authorization: `Bearer ${token}` } : {},
        })
        if (!res.ok) return
        const data = (await res.json()) as { notifications?: ShellNotification[] }
        if (active && Array.isArray(data.notifications)) {
          setNotifItems(data.notifications)
        }
      } catch (err) {
        if (!controller.signal.aborted) {
          console.warn("Failed to refresh notifications:", err)
        }
      } finally {
        if (active) setNotifLoading(false)
      }
    })()
    return () => {
      active = false
      controller.abort()
    }
  }, [user, token, location.pathname, feedRevision])

  useEffect(() => {
    if (dark) {
      document.documentElement.setAttribute("data-theme", "dark")
    } else {
      document.documentElement.removeAttribute("data-theme")
    }
    try {
      localStorage.setItem(THEME_KEY, dark ? "dark" : "light")
    } catch { /* ignore */ }
  }, [dark])

  useEffect(() => {
    if (commandOpen) {
      setCommandQuery("")
      setSelectedIndex(0)
    } else {
      setQuickSuggestions([])
    }
  }, [commandOpen])

  useEffect(() => {
    if (!commandOpen || !user || (token && token.startsWith("demo-local-"))) {
      setQuickSuggestions([])
      return
    }
    const controller = new AbortController()
    const trimmed = commandQuery.trim()
    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const params = new URLSearchParams({ limit: "8" })
          if (trimmed) params.set("q", trimmed)
          const res = await fetchWithTimeout(
            `/api/search-ops/quick-suggest?${params.toString()}`,
            {
              credentials: "include",
              signal: controller.signal,
              headers: token ? { Authorization: `Bearer ${token}` } : {},
            },
          )
          if (!res.ok) return
          const data = (await res.json()) as { suggestions?: QuickSuggestion[] }
          if (!controller.signal.aborted && Array.isArray(data.suggestions)) {
            setQuickSuggestions(data.suggestions)
          }
        } catch (err) {
          if (!controller.signal.aborted) {
            console.warn("Failed to load command palette suggestions:", err)
          }
        }
      })()
    }, trimmed ? 180 : 0)
    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [commandOpen, commandQuery, user, token])

  useEffect(() => {
    if (!switchOpen && !layoutOpen && !notifOpen) return
    const onMouseDown = (event: MouseEvent) => {
      const target = event.target as Node
      if (switchOpen && switchRef.current && !switchRef.current.contains(target)) {
        setSwitchOpen(false)
      }
      if (layoutOpen && layoutRef.current && !layoutRef.current.contains(target)) {
        setLayoutOpen(false)
      }
      if (notifOpen && notifRef.current && !notifRef.current.contains(target)) {
        setNotifOpen(false)
      }
    }
    document.addEventListener("mousedown", onMouseDown)
    return () => document.removeEventListener("mousedown", onMouseDown)
  }, [switchOpen, layoutOpen, notifOpen])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault()
        setCommandOpen((open) => !open)
      } else if (event.key === "Escape") {
        setCommandOpen(false)
        setNotifOpen(false)
        setSwitchOpen(false)
        setLayoutOpen(false)
        setOpenGroup(null)
      }
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [])

  const switchPortal = (next: string) => {
    setSwitchOpen(false)
    navigate(
      next === "Employer"
        ? "/employer"
        : next === "Candidate"
          ? "/candidate"
          : next === "Enterprise"
            ? "/enterprise"
            : "/admin",
    )
  }

  const groupedNav = useMemo(() => {
    const groups: { name: string; items: NavItem[] }[] = []
    for (const item of nav) {
      const groupName = item.group || "Navigation"
      const existing = groups.find((g) => g.name === groupName)
      if (existing) {
        existing.items.push(item)
      } else {
        groups.push({ name: groupName, items: [item] })
      }
    }
    return groups
  }, [nav])

  const currentNavItem = useMemo(() => {
    return (
      nav.find((item) => item.to === location.pathname) ||
      nav.find(
        (item) =>
          item.to !== `/${portalSlug}` &&
          location.pathname.startsWith(item.to),
      ) ||
      nav[0]
    )
  }, [nav, location.pathname, portalSlug])

  const isSuperAdmin = user?.role === "SUPER_ADMIN"
  const isCandidateRole = user?.role === "CANDIDATE"
  const isEmployerRole = !isCandidateRole && Boolean(user?.role)
  const allowedPortals = useMemo(
    () =>
      isSuperAdmin
        ? ["Candidate", "Employer", "Enterprise", "Platform Admin"]
        : isCandidateRole
          ? ["Candidate"]
          : ["Employer", "Enterprise"],
    [isSuperAdmin, isCandidateRole],
  )

  const commandItems = useMemo(() => {
    const q = commandQuery.trim().toLowerCase()
    const isCandidate = isCandidateRole
    const isEmployer = isEmployerRole

    const allScreens = [
      ...(isCandidate || isSuperAdmin ? candidateNav : []).map((item) => ({
        id: `nav-${item.to}`,
        title: item.label,
        subtitle: item.description || `Candidate · ${item.group || "Page"}`,
        category: "Candidate Portal",
        badge: item.badge || "Candidate",
        to: item.to,
      })),
      ...(isEmployer || isSuperAdmin ? employerNav : []).map((item) => ({
        id: `nav-${item.to}`,
        title: item.label,
        subtitle: item.description || `Employer · ${item.group || "Page"}`,
        category: "Employer Workspace",
        badge: item.badge || "Employer",
        to: item.to,
      })),
      ...(isSuperAdmin ? adminNav : []).map((item) => ({
        id: `nav-${item.to}`,
        title: item.label,
        subtitle: item.description || `Admin · ${item.group || "Page"}`,
        category: "Platform Admin",
        badge: item.badge || "Admin",
        to: item.to,
      })),
      {
        id: "act-home-public",
        title: "Public Home Page",
        subtitle: "Explore jobs, market compensation & public directory",
        category: "Navigation",
        badge: "Public",
        to: "/",
      },
      {
        id: "act-signout",
        title: "Sign Out",
        subtitle: "End current session and return to Public Home",
        category: "Account",
        badge: "Action",
        to: "/",
      },
    ]
    const remoteItems = quickSuggestions.map((item) => ({
      id: `${item.type}-${item.id}`,
      title: item.title,
      subtitle: item.subtitle,
      category: item.type === "candidate" ? "Candidates" : "Open Roles",
      badge: item.type === "candidate" ? "Candidate" : "Job",
      to: item.href,
    }))
    if (!q) return [...allScreens.slice(0, 8), ...remoteItems].slice(0, 12)
    const matchedLocal = allScreens.filter((item) =>
      `${item.title} ${item.subtitle} ${item.category}`.toLowerCase().includes(q),
    )
    return [...matchedLocal, ...remoteItems].slice(0, 14)
  }, [commandQuery, quickSuggestions, isCandidateRole, isEmployerRole, isSuperAdmin])

  const notifications = notifItems
  const unreadCount = notifications.filter(
    (n) => !readIds.includes(n.id),
  ).length
  const nextStep =
    nextStepGuide[location.pathname] ||
    (import.meta.env.DEV
      ? {
          hint: "See how Apple, Linear, Stripe & Airbnb UX principles power this workspace.",
          label: "Open UX Design Lens",
          to: `/${portalSlug}/ux-analysis`,
        }
      : {
          hint: "Return to your workspace overview for active items and next steps.",
          label: "Open Dashboard",
          to: `/${portalSlug}`,
        })

  const mobilePrimaryNav = nav.slice(0, 4)
  const currentGroup =
    groupedNav.find((g) =>
      g.items.some((item) => item.to === currentNavItem?.to),
    ) || groupedNav[0]

  useEffect(() => {
    try {
      localStorage.setItem(LAYOUT_KEY, layout)
    } catch { /* ignore */ }
  }, [layout])

  useEffect(() => {
    try {
      localStorage.setItem(SIDEBAR_COLLAPSED_KEY, collapsed ? "1" : "0")
    } catch { /* ignore */ }
  }, [collapsed])

  useEffect(() => {
    setOpenGroup(null)
    setLayoutOpen(false)
  }, [location.pathname])

  const rawTourIdx = signatureTourSteps.findIndex((s) => s.to === location.pathname)
  const currentTourIdx = rawTourIdx >= 0 ? rawTourIdx : 0
  const activeTourStep = rawTourIdx >= 0 ? signatureTourSteps[rawTourIdx] : null
  const prevTour =
    signatureTourSteps[
      rawTourIdx >= 0
        ? (rawTourIdx - 1 + signatureTourSteps.length) % signatureTourSteps.length
        : signatureTourSteps.length - 1
    ]
  const nextTour =
    signatureTourSteps[
      rawTourIdx >= 0 ? (rawTourIdx + 1) % signatureTourSteps.length : 0
    ]

  return (
    <div
      className={`app-frame layout-${layout} ${
        collapsed && layout === "sidebar" ? "sidebar-collapsed" : ""
      }`}
    >
      {mobileOpen && (
        <div
          className="mobile-sidebar-backdrop"
          role="button"
          tabIndex={0}
          aria-label="Close navigation menu"
          onClick={() => setMobileOpen(false)}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault()
              setMobileOpen(false)
            }
          }}
        />
      )}
      <aside className={`sidebar ${mobileOpen ? "sidebar-open" : ""}`}>
        <div className="brand">
          <button
            type="button"
            className="brand-mark"
            onClick={() => navigate(`/${portalSlug}`)}
            title="Go to Home"
            aria-label="Go to Home"
          >
            <img
              src={`${import.meta.env.BASE_URL}makerscorner-logo.png`}
              alt="MakersCorner"
              loading="lazy"
              decoding="async"
            />
          </button>
          <div className="brand-title-wrap">
            <span>MakersCorner</span>
            <small>Intelligence OS</small>
          </div>
          <button
            type="button"
            className="collapse-rail-btn"
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            onClick={() => setCollapsed(!collapsed)}
          >
            {collapsed ? (
              <PanelLeftOpen size={15} />
            ) : (
              <PanelLeftClose size={15} />
            )}
          </button>
          <Button
            variant="ghost"
            className="mobile-close"
            onClick={() => setMobileOpen(false)}
          >
            <X size={18} />
          </Button>
        </div>
        <div className="workspace-switcher" ref={switchRef}>
          <Button variant="ghost" onClick={() => setSwitchOpen(!switchOpen)}>
            <span className="workspace-logo">
              {isAdmin ? "TN" : workspaceInitials}
            </span>
            <span>
              <small>{portal}</small>
              <strong>{workspaceLabel}</strong>
            </span>
            <ChevronDown size={15} />
          </Button>
          {switchOpen && (
            <div className="switch-menu" style={{ width: "290px", maxHeight: "480px", overflowY: "auto" }}>
              <div className="switch-menu-label">Workspace Portal</div>
              {allowedPortals.map((item) => (
                <Button
                  key={item}
                  variant="ghost"
                  className={portal === item || (item === "Enterprise" && location.pathname.startsWith("/enterprise")) ? "switch-item-active" : ""}
                  onClick={() => switchPortal(item)}
                >
                  {item}
                  {(portal === item || (item === "Enterprise" && location.pathname.startsWith("/enterprise"))) && <Badge tone="blue">Active</Badge>}
                </Button>
              ))}
              <div className="switch-menu-divider" />
              <div className="switch-menu-label">Role: {displayRole}</div>
              <Button
                variant="ghost"
                onClick={() => {
                  setSwitchOpen(false)
                  navigate(`/${portalSlug}`)
                }}
              >
                <Sparkles size={14} /> Workspace Home
              </Button>
              <Button
                variant="ghost"
                onClick={() => {
                  setSwitchOpen(false)
                  navigate(portalSlug === "candidate" ? "/candidate/onboarding" : "/employer/onboarding")
                }}
              >
                <BriefcaseBusiness size={14} /> {portalSlug === "candidate" ? "Candidate Onboarding" : "Employer Onboarding"}
              </Button>
              <Button
                variant="ghost"
                onClick={() => {
                  setSwitchOpen(false)
                  navigate("/?login=1")
                }}
              >
                <LogIn size={14} /> Sign-in Screen
              </Button>
              <div className="switch-menu-divider" />
              <Button
                variant="ghost"
                className="text-blue-600 hover:text-blue-700"
                onClick={() => {
                  setSwitchOpen(false)
                  navigate("/")
                }}
              >
                <Home size={14} /> Public Home Page
              </Button>
              <Button
                variant="ghost"
                className="text-rose-600 hover:text-rose-700 hover:bg-rose-50"
                onClick={() => {
                  setSwitchOpen(false)
                  handleSignOut()
                }}
              >
                <LogOut size={14} /> Sign Out
              </Button>
            </div>
          )}
        </div>
        <nav className="side-nav" aria-label={`${portal} navigation`}>
          {groupedNav.map((group) => (
            <div className="nav-cluster" key={group.name}>
              <div className="nav-cluster-label">{group.name}</div>
              {group.items.map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  title={item.description ? `${item.label} — ${item.description}` : item.label}
                  aria-label={item.label}
                  end={item.to.split("/").length < 3}
                  onClick={() => setMobileOpen(false)}
                  className={({ isActive }) => (isActive ? "active" : "")}
                >
                  {({ isActive }) => (
                    <>
                      <span
                        className="nav-icon-slot"
                        data-active={isActive ? "true" : undefined}
                        style={
                          isActive && collapsed
                            ? { outline: "2px solid currentColor", outlineOffset: "3px", borderRadius: "8px" }
                            : undefined
                        }
                      >
                        {item.icon}
                      </span>
                      <span className="nav-label-slot">{item.label}</span>
                      {isActive && <span className="sr-only"> (current page)</span>}
                      {item.badge && (
                        <span
                          className={`nav-pill ${item.badgeTone ? `tone-${item.badgeTone}` : ""}`}
                        >
                          {item.badge}
                        </span>
                      )}
                    </>
                  )}
                </NavLink>
              ))}
            </div>
          ))}
        </nav>
        <div className="sidebar-foot">
          <div
            className="ai-credit"
            onClick={() =>
              navigate(
                portal === "Candidate"
                  ? "/candidate/profile"
                  : portal === "Platform Admin"
                    ? "/admin/agents"
                    : "/employer/matching",
              )
            }
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault()
                navigate(
                  portal === "Candidate"
                    ? "/candidate/profile"
                    : portal === "Platform Admin"
                      ? "/admin/agents"
                      : "/employer/matching",
                )
              }
            }}
          >
            <span>
              <Sparkles size={14} />{" "}
              {portal === "Candidate" ? "Career Readiness" : "AI Copilot"}
            </span>
            <strong>
              {portal === "Candidate" ? "Profile & CV" : "Active"}
            </strong>
            <div>
              <i />
            </div>
          </div>
          <div className="user-card flex items-center justify-between">
            <div className="flex items-center gap-2 min-w-0">
              <Avatar name={displayName} size="sm" />
              <span className="truncate">
                <strong className="truncate block">{displayName}</strong>
                <small className="truncate block">{displayRole}</small>
              </span>
            </div>
            <button
              type="button"
              onClick={handleSignOut}
              title="Sign Out to Public Home"
              aria-label="Sign Out"
              className="p-1.5 text-slate-400 hover:text-rose-400 hover:bg-white/10 rounded-md transition shrink-0 ml-1"
            >
              <LogOut size={15} />
            </button>
          </div>
        </div>
      </aside>
      <div className="main-shell">
        <header className="topbar">
          <Button
            variant="ghost"
            className="menu-btn"
            onClick={() => setMobileOpen(true)}
            aria-label="Open mobile navigation"
          >
            <Menu size={20} />
          </Button>

          {layout !== "sidebar" && (
            <button
              type="button"
              className="topnav-brand"
              onClick={() => navigate(`/${portalSlug}`)}
            >
              <span className="brand-mark">
                <img
                  src={`${import.meta.env.BASE_URL}makerscorner-logo.png`}
                  alt="MakersCorner"
                  loading="lazy"
                  decoding="async"
                />
              </span>
              <span className="topnav-brand-text">
                <strong>MakersCorner</strong>
                <small>{portal}</small>
              </span>
            </button>
          )}

          {layout === "topnav" && (
            <nav className="topnav-groups" aria-label={`${portal} sections`}>
              {groupedNav.map((group) => {
                const groupActive = group.name === currentGroup?.name
                const isOpen = openGroup === group.name
                return (
                  <div
                    className="topnav-group"
                    key={group.name}
                    onMouseEnter={() => setOpenGroup(group.name)}
                    onMouseLeave={() => setOpenGroup(null)}
                  >
                    <button
                      type="button"
                      aria-expanded={isOpen}
                      className={`topnav-group-btn ${groupActive ? "active" : ""} ${isOpen ? "open" : ""}`}
                      onClick={() => setOpenGroup(isOpen ? null : group.name)}
                    >
                      {group.name} <ChevronDown size={14} />
                    </button>
                    {isOpen && (
                      <div className="mega-menu">
                        <div className="mega-menu-head">
                          <small>{portal}</small>
                          <strong>{group.name}</strong>
                        </div>
                        <div className="mega-menu-grid">
                          {group.items.map((item) => (
                            <NavLink
                              key={item.to}
                              to={item.to}
                              end={item.to.split("/").length < 3}
                              onClick={() => setOpenGroup(null)}
                              className={({ isActive }) =>
                                `mega-item ${isActive ? "active" : ""}`
                              }
                            >
                              <span className="mega-item-icon">
                                {item.icon}
                              </span>
                              <span className="mega-item-copy">
                                <strong>
                                  {item.label}
                                  {item.badge && (
                                    <span
                                      className={`nav-pill ${item.badgeTone ? `tone-${item.badgeTone}` : ""}`}
                                    >
                                      {item.badge}
                                    </span>
                                  )}
                                </strong>
                                <small>{item.description}</small>
                              </span>
                            </NavLink>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )
              })}
            </nav>
          )}

          <button
            type="button"
            className={`global-search spotlight-trigger ${layout === "topnav" ? "compact" : ""}`}
            onClick={() => {
              setCommandQuery("")
              setSelectedIndex(0)
              setCommandOpen(true)
            }}
            aria-label="Global search"
          >
            {layout === "topnav" ? (
              <>
                <span className="spotlight-placeholder">
                  {portal === "Candidate"
                    ? "Search jobs here"
                    : portal === "Employer"
                      ? "Search candidates or jobs"
                      : "Search organizations or agents"}
                </span>
                <span className="search-go">
                  <Search size={15} />
                </span>
              </>
            ) : (
              <>
                <Search size={17} />
                <span className="spotlight-placeholder">
                  {portal === "Candidate"
                    ? "Search jobs, companies, or jump to any tool…"
                    : "Search candidates, jobs, agents, or actions…"}
                </span>
                <kbd>⌘ K</kbd>
              </>
            )}
          </button>

          {layout !== "topnav" && (
          <div
            className="persona-segmented"
            role="group"
            aria-label="Portal switcher"
          >
            {(
              [
                ["Candidate", "Candidate", "/candidate"],
                ["Employer", "Employer", "/employer"],
                ["Platform Admin", "Admin", "/admin"],
              ] as const
            )
              .filter(([key]) => allowedPortals.includes(key))
              .map(([key, label, path]) => (
                <button
                  key={key}
                  type="button"
                  className={`seg-pill ${portal === key ? "active" : ""}`}
                  onClick={() => navigate(path)}
                >
                  {label}
                </button>
              ))}
          </div>
          )}

          <div className="top-actions">
            {import.meta.env.DEV && layout !== "topnav" && (
              <Button
                variant="ghost"
                className="ux-lens-trigger"
                onClick={() => navigate(`/${portalSlug}/ux-analysis`)}
                title="Inspect Apple / Linear / Stripe UI/UX Redesign Benchmarks"
              >
                <Layers size={16} />
                <span>UX Lens</span>
              </Button>
            )}

            <div className="layout-anchor" ref={layoutRef}>
              {layout === "topnav" ? (
                <button
                  type="button"
                  className={`account-pill ${layoutOpen ? "is-open" : ""}`}
                  aria-label="Account and settings"
                  aria-expanded={layoutOpen}
                  onClick={() => setLayoutOpen(!layoutOpen)}
                >
                  <Menu size={18} />
                  <Avatar name={displayName} size="sm" />
                </button>
              ) : (
                <Button
                  variant="ghost"
                  aria-label="Change navigation layout"
                  aria-expanded={layoutOpen}
                  title="Navigation layout"
                  className={layoutOpen ? "is-open" : ""}
                  onClick={() => setLayoutOpen(!layoutOpen)}
                >
                  <LayoutTemplate size={18} />
                </Button>
              )}
              {layoutOpen && (
                <div className="layout-popover">
                  <div className="layout-popover-head">
                    <strong>Workspace view</strong>
                    <small>Choose your portal and how you navigate</small>
                  </div>
                  <div className="layout-portal-row">
                    {(
                      [
                        ["Candidate", "/candidate"],
                        ["Employer", "/employer"],
                        ["Enterprise", "/enterprise"],
                        ["Platform Admin", "/admin"],
                      ] as const
                    )
                      .filter(([key]) => allowedPortals.includes(key))
                      .map(([key, path]) => (
                        <button
                          key={key}
                          type="button"
                          className={portal === key || (key === "Enterprise" && location.pathname.startsWith("/enterprise")) ? "active" : ""}
                          onClick={() => navigate(path)}
                        >
                          {key === "Platform Admin" ? "Admin" : key}
                        </button>
                      ))}
                  </div>
                  <div className="switch-menu-divider" style={{ margin: "6px 0" }} />
                  <button
                    type="button"
                    className="layout-row text-rose-600 hover:text-rose-700 hover:bg-rose-50 font-medium"
                    onClick={() => {
                      setLayoutOpen(false)
                      handleSignOut()
                    }}
                  >
                    <LogOut size={16} />
                    <span>Sign Out</span>
                  </button>
                </div>
              )}
            </div>

            {layout !== "topnav" && (
            <Button
              variant="ghost"
              aria-label={dark ? "Switch to light mode" : "Switch to dark mode"}
              title={dark ? "Cupertino Light Mode" : "Obsidian Dark Mode"}
              onClick={() => setDark(!dark)}
            >
              {dark ? <Sun size={18} /> : <Moon size={18} />}
            </Button>
            )}

            <div className="notif-anchor" ref={notifRef}>
              <Button
                variant="ghost"
                aria-label="Notifications"
                onClick={() => setNotifOpen(!notifOpen)}
              >
                <Bell size={19} />
                {unreadCount > 0 && <span className="notification-dot" />}
              </Button>
              {notifOpen && (
                <div className="notif-popover">
                  <div className="notif-head">
                    <div>
                      <strong>Notifications</strong>
                      <small>{portal} updates</small>
                    </div>
                    <Button
                      variant="ghost"
                      onClick={() => {
                        const prevReadIds = readIds
                        setReadIds(notifications.map((n) => n.id))
                        void fetchWithTimeout("/api/notifications/read-all", {
                          method: "POST",
                          credentials: "include",
                          headers: token ? { Authorization: `Bearer ${token}` } : {},
                        })
                          .then((res) => {
                            if (!res.ok) setReadIds(prevReadIds)
                          })
                          .catch(() => {
                            setReadIds(prevReadIds)
                          })
                      }}
                    >
                      <CheckCheck size={14} /> Mark read
                    </Button>
                  </div>
                  <div className="notif-list">
                    {notifications.length === 0 && (
                      <div style={{ padding: "18px 16px", fontSize: 12, color: "#6b7280" }}>
                        {notifLoading ? "Loading notifications…" : "You're all caught up."}
                      </div>
                    )}
                    {notifications.map((item) => {
                      const isUnread = !readIds.includes(item.id)
                      return (
                        <button
                          type="button"
                          key={item.id}
                          className={`notif-item ${isUnread ? "unread" : ""}`}
                          onClick={() => {
                            const wasRead = readIds.includes(item.id)
                            setReadIds((prev) => (prev.includes(item.id) ? prev : [...prev, item.id]))
                            const shouldPersist =
                              typeof item.isPersisted === "boolean"
                                ? item.isPersisted
                                : !item.id.includes("-") || item.id.length > 15
                            if (shouldPersist) {
                              void fetchWithTimeout(`/api/notifications/${encodeURIComponent(item.id)}/read`, {
                                method: "PATCH",
                                credentials: "include",
                                headers: token ? { Authorization: `Bearer ${token}` } : {},
                              })
                                .then((res) => {
                                  if (!res.ok && !wasRead) {
                                    setReadIds((prev) => prev.filter((id) => id !== item.id))
                                  }
                                })
                                .catch(() => {
                                  if (!wasRead) {
                                    setReadIds((prev) => prev.filter((id) => id !== item.id))
                                  }
                                })
                            }
                            setNotifOpen(false)
                            navigate(item.to)
                          }}
                        >
                          <span className="notif-status-dot" />
                          <div>
                            <strong>{item.title}</strong>
                            <p>{item.detail}</p>
                            <small>{item.time}</small>
                          </div>
                          <ChevronRight size={15} />
                        </button>
                      )
                    })}
                  </div>
                </div>
              )}
            </div>

            {layout !== "topnav" && (
            <Button
              variant="primary"
              className="top-cta-btn"
              onClick={() =>
                navigate(
                  portal === "Employer"
                    ? "/employer/jobs/new"
                    : portal === "Candidate"
                      ? "/candidate/jobs"
                      : "/admin/agents",
                )
              }
            >
              <BriefcaseBusiness size={16} />
              {portal === "Employer"
                ? "Create job"
                : portal === "Candidate"
                  ? "Find jobs"
                  : "Agent catalog"}
            </Button>
            )}

            <Button
              variant="ghost"
              className="home-nav-btn text-xs font-semibold text-slate-700 hover:text-blue-600 hover:bg-slate-100 h-9 px-2.5 flex items-center gap-1.5 transition"
              onClick={() => navigate("/")}
              title="Go to Public Home Page"
            >
              <Home size={15} />
              <span className="hidden xl:inline">Home</span>
            </Button>

            <Button
              variant="ghost"
              className="sign-out-btn text-xs font-semibold text-rose-600 hover:text-rose-700 hover:bg-rose-50 h-9 px-2.5 flex items-center gap-1.5 transition border border-rose-200/60"
              onClick={handleSignOut}
              title="Sign Out to Public Home"
            >
              <LogOut size={15} />
              <span className="inline">Sign Out</span>
            </Button>
          </div>
        </header>

        {location.pathname === "/candidate" && (
          <div className="promo-strip">
            <span className="promo-strip-mark">
              <WandSparkles size={16} /> New
            </span>
            <p>
              Application Studio: tailor your resume to any job in one click
            </p>
            <button
              type="button"
              onClick={() => navigate("/candidate/application-studio")}
            >
              Try it now <ArrowRight size={15} />
            </button>
          </div>
        )}

        {layout !== "topnav" && (
        <div className="wayfinding-bar">
          <div className="breadcrumbs" aria-label="Breadcrumb">
            <button
              type="button"
              className="crumb-root"
              onClick={() => navigate(`/${portalSlug}`)}
            >
              {portal}
            </button>
            <ChevronRight size={13} />
            <span className="crumb-group">
              {currentNavItem?.group || "Workspace"}
            </span>
            <ChevronRight size={13} />
            <strong className="crumb-current">
              {location.pathname.endsWith("/ux-analysis")
                ? "UX Design Lens"
                : currentNavItem?.label || "Overview"}
            </strong>
          </div>
          <div className="guided-next-step">
            <span className="guided-hint">
              <Sparkles size={13} /> {nextStep.hint}
            </span>
            <button
              type="button"
              className="guided-action-pill"
              onClick={() => navigate(nextStep.to)}
            >
              {nextStep.label} <ArrowRight size={13} />
            </button>
          </div>
        </div>
        )}

        <main key={location.pathname} className="page">
          {children}
        </main>

        {layout === "dock" && (
          <nav className="mac-dock" aria-label="Dock navigation">
            {groupedNav.map((group, gi) => (
              <Fragment key={group.name}>
                {gi > 0 && <span className="dock-divider" />}
                {group.items.map((item) => (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    end={item.to.split("/").length < 3}
                    aria-label={item.label}
                    className={({ isActive }) =>
                      `dock-item ${isActive ? "active" : ""}`
                    }
                  >
                    <span className="dock-tooltip">{item.label}</span>
                    <span className={`dock-icon tone-${gi % 3}`}>
                      {item.icon}
                    </span>
                    {item.badge && item.badge.length <= 4 && (
                      <span className="dock-badge">{item.badge}</span>
                    )}
                    <span className="dock-indicator" />
                  </NavLink>
                ))}
              </Fragment>
            ))}
            <span className="dock-divider" />
            <button
              type="button"
              className="dock-item"
              aria-label="Search"
              onClick={() => setCommandOpen(true)}
            >
              <span className="dock-tooltip">Search ⌘K</span>
              <span className="dock-icon tone-search">
                <Search />
              </span>
            </button>
          </nav>
        )}

        {layout !== "topnav" && (
        <div
          className={`apple-tour-dock ${tourMinimized ? "minimized" : ""}`}
          role="region"
          aria-label="Interactive customer tour dock"
        >
          {tourMinimized ? (
            <button
              type="button"
              className="tour-expand-pill"
              onClick={() => setTourMinimized(false)}
            >
              <Sparkles size={14} />
              <span>Guided UX Tour ({activeTourStep ? `${currentTourIdx + 1}/${signatureTourSteps.length}` : `${signatureTourSteps.length} steps`})</span>
            </button>
          ) : (
            <>
              <div className="tour-dock-brand">
                <span className="tour-dock-badge">
                  <Sparkles size={12} /> {activeTourStep?.company ?? "MakersCorner"}
                </span>
                <div>
                  <strong>
                    {activeTourStep ? `Step ${currentTourIdx + 1}/${signatureTourSteps.length} · ${activeTourStep.title}` : "Guided UX Tour"}
                  </strong>
                  <small>Click Next to tour redesigned customer flows</small>
                </div>
              </div>
              <div className="tour-dock-dots">
                {signatureTourSteps.map((s, idx) => (
                  <button
                    key={s.to}
                    type="button"
                    title={`${s.step}. ${s.title} (${s.company})`}
                    aria-label={s.title}
                    className={`tour-dot ${idx === currentTourIdx ? "active" : ""}`}
                    onClick={() => navigate(s.to)}
                  />
                ))}
              </div>
              <div className="tour-dock-controls">
                <button
                  type="button"
                  className="tour-nav-btn"
                  onClick={() => navigate(prevTour.to)}
                  title={`Previous: ${prevTour.title}`}
                >
                  <ChevronLeft size={15} /> Prev
                </button>
                <button
                  type="button"
                  className="tour-nav-btn primary"
                  onClick={() => navigate(nextTour.to)}
                  title={`Next: ${nextTour.title}`}
                >
                  Next: {nextTour.title} <ChevronRight size={15} />
                </button>
                <button
                  type="button"
                  className="tour-close-btn"
                  aria-label="Minimize tour dock"
                  title="Minimize tour dock"
                  onClick={() => setTourMinimized(true)}
                >
                  <X size={14} />
                </button>
              </div>
            </>
          )}
        </div>
        )}

        <nav className="mobile-bottom-dock" aria-label="Mobile quick navigation">
          {mobilePrimaryNav.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.to.split("/").length < 3}
              className={({ isActive }) =>
                `mobile-dock-item ${isActive ? "active" : ""}`
              }
            >
              {item.icon}
              <span>{item.label}</span>
            </NavLink>
          ))}
          <button
            type="button"
            className="mobile-dock-item"
            onClick={() => setCommandOpen(true)}
          >
            <Search size={18} />
            <span>Search</span>
          </button>
        </nav>
      </div>

      {commandOpen && (
        <div
          className="spotlight-backdrop"
          onMouseDown={() => setCommandOpen(false)}
        >
          <div
            className="spotlight-modal"
            role="dialog"
            aria-modal="true"
            aria-label="Spotlight command palette"
            onMouseDown={(e) => e.stopPropagation()}
          >
            <div className="spotlight-input-row">
              <Search size={18} />
              <Input
                autoFocus
                value={commandQuery}
                onChange={(e) => {
                  setCommandQuery(e.target.value)
                  setSelectedIndex(0)
                }}
                onKeyDown={(e) => {
                  if (e.key === "ArrowDown") {
                    e.preventDefault()
                    setSelectedIndex((i) =>
                      Math.min(i + 1, Math.max(commandItems.length - 1, 0)),
                    )
                  } else if (e.key === "ArrowUp") {
                    e.preventDefault()
                    setSelectedIndex((i) => Math.max(i - 1, 0))
                  } else if (e.key === "Enter" && commandItems[selectedIndex]) {
                    e.preventDefault()
                    if (commandItems[selectedIndex].id === "act-signout") {
                      handleSignOut()
                    } else {
                      navigate(commandItems[selectedIndex].to)
                    }
                    setCommandOpen(false)
                  }
                }}
                placeholder="Type a command, screen name, candidate, or role…"
              />
              <kbd onClick={() => setCommandOpen(false)}>ESC</kbd>
            </div>

            <div className="spotlight-quick-chips">
              {(isCandidateRole || isSuperAdmin) && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      navigate("/candidate/jobs")
                      setCommandOpen(false)
                    }}
                  >
                    <Compass size={13} /> Find Jobs
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      navigate("/candidate/application-studio")
                      setCommandOpen(false)
                    }}
                  >
                    <WandSparkles size={13} /> Application Studio
                  </button>
                </>
              )}
              {(isEmployerRole || isSuperAdmin) && (
                <button
                  type="button"
                  onClick={() => {
                    navigate("/employer/matching")
                    setCommandOpen(false)
                  }}
                >
                  <UserCheck size={13} /> AI Candidate Matching
                </button>
              )}
              {import.meta.env.DEV && (
                <button
                  type="button"
                  onClick={() => {
                    navigate(`/${portalSlug}/ux-analysis`)
                    setCommandOpen(false)
                  }}
                >
                  <Layers size={13} /> UX Benchmark Analysis
                </button>
              )}
            </div>

            <div className="spotlight-results">
              {commandItems.map((item, idx) => (
                <button
                  type="button"
                  key={item.id}
                  className={`spotlight-item ${idx === selectedIndex ? "selected" : ""}`}
                  onMouseEnter={() => setSelectedIndex(idx)}
                  onClick={() => {
                    if (item.id === "act-signout") {
                      handleSignOut()
                    } else {
                      navigate(item.to)
                    }
                    setCommandOpen(false)
                  }}
                >
                  <div className="spotlight-item-main">
                    <strong>{item.title}</strong>
                    <small>{item.subtitle}</small>
                  </div>
                  <span className="spotlight-item-meta">
                    <Badge>{item.category}</Badge>
                    <CornerDownLeft size={14} />
                  </span>
                </button>
              ))}
            </div>

            <div className="spotlight-foot">
              <span>
                <kbd>↑</kbd> <kbd>↓</kbd> to navigate · <kbd>↵</kbd> to open ·{" "}
                <kbd>ESC</kbd> to dismiss
              </span>
              <span>Apple Spotlight + Linear ⌘K Architecture</span>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
