import { useEffect } from "react"
import { RouterProvider } from "react-router"
import { router } from "./routes"
import { AuthProvider, useAuth } from "../context/AuthContext"
import { AppStateProvider } from "../context/AppStateContext"
import { InterviewCalendarProvider } from "../context/InterviewCalendarContext"
import { CookieConsentBanner } from "../components/CookieConsentBanner"

function PortalScopedProviders() {
  const { user } = useAuth()
  const scopeKey = user ? `${user.id}:${user.role}` : "anon"
  return (
    <AppStateProvider key={`app-${scopeKey}`}>
      <InterviewCalendarProvider key={`cal-${scopeKey}`}>
        <RouterProvider router={router} />
      </InterviewCalendarProvider>
    </AppStateProvider>
  )
}

export default function App() {
  useEffect(() => {
    document.title = "MakersCorner — Intelligence OS"
  }, [])

  return (
    <AuthProvider>
      <PortalScopedProviders />
      <CookieConsentBanner />
    </AuthProvider>
  )
}
