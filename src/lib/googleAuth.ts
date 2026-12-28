const GSI_SCRIPT_SRC = "https://accounts.google.com/gsi/client"

export function getGoogleClientId(): string {
  return String(import.meta.env.VITE_GOOGLE_CLIENT_ID || "").trim()
}

interface GoogleCredentialResponse {
  credential?: string
}

interface GoogleAccountsId {
  initialize: (options: {
    client_id: string
    callback: (response: GoogleCredentialResponse) => void
    auto_select?: boolean
    cancel_on_tap_outside?: boolean
  }) => void
  prompt: (notification?: (info: { isNotDisplayed: () => boolean; isSkippedMoment: () => boolean }) => void) => void
}

declare global {
  interface Window {
    google?: {
      accounts?: {
        id?: GoogleAccountsId
      }
    }
  }
}

let gsiLoadPromise: Promise<void> | null = null

function loadGoogleIdentityScript(): Promise<void> {
  if (window.google?.accounts?.id) return Promise.resolve()
  if (gsiLoadPromise) return gsiLoadPromise

  gsiLoadPromise = new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(`script[src="${GSI_SCRIPT_SRC}"]`)
    if (existing) {
      const cleanup = () => {
        existing.removeEventListener("load", onLoad)
        existing.removeEventListener("error", onError)
      }
      const onLoad = () => {
        cleanup()
        resolve()
      }
      const onError = () => {
        cleanup()
        gsiLoadPromise = null
        reject(new Error("Failed to load Google Sign-In script."))
      }
      existing.addEventListener("load", onLoad, { once: true })
      existing.addEventListener("error", onError, { once: true })
      return
    }
    const script = document.createElement("script")
    script.src = GSI_SCRIPT_SRC
    script.async = true
    script.defer = true
    script.onload = () => resolve()
    script.onerror = () => {
      gsiLoadPromise = null
      reject(new Error("Failed to load Google Sign-In script."))
    }
    document.head.appendChild(script)
  })

  return gsiLoadPromise
}

export async function requestGoogleIdToken(): Promise<string> {
  const clientId = getGoogleClientId()
  if (!clientId) {
    throw new Error(
      "Google Sign-In is not configured for this deployment (missing VITE_GOOGLE_CLIENT_ID). Please use Email registration or login.",
    )
  }

  await loadGoogleIdentityScript()
  const googleId = window.google?.accounts?.id
  if (!googleId) {
    throw new Error("Google Identity Services did not initialize. Please try email sign-in instead.")
  }

  return new Promise<string>((resolve, reject) => {
    let settled = false
    googleId.initialize({
      client_id: clientId,
      callback: (response) => {
        if (settled) return
        settled = true
        if (response.credential) {
          resolve(response.credential)
        } else {
          reject(new Error("Google did not return a sign-in credential."))
        }
      },
      auto_select: false,
      cancel_on_tap_outside: true,
    })

    googleId.prompt((info) => {
      if (settled) return
      if (info.isNotDisplayed() || info.isSkippedMoment()) {
        settled = true
        reject(new Error("Google Sign-In prompt was closed or blocked by the browser. Please allow popups or use email sign-in."))
      }
    })
  })
}
