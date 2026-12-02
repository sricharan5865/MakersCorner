import { useEffect } from "react"
import { RouterProvider } from "react-router"
import { router } from "./routes"
import { AuthProvider } from "../context/AuthContext"
import { AppStateProvider } from "../context/AppStateContext"
import { InterviewCalendarProvider } from "../context/InterviewCalendarContext"

export default function App() {
  useEffect(() => {
    document.title = "MakersCorner — Intelligence OS"
  }, [])

  return (
    <AuthProvider>
      <AppStateProvider>
        <InterviewCalendarProvider>
          <RouterProvider router={router} />
        </InterviewCalendarProvider>
      </AppStateProvider>
    </AuthProvider>
  )
}
