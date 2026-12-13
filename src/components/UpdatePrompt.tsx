import { useEffect, useState } from 'react'
import { X } from 'lucide-react'

/**
 * The service worker takes a new build as soon as it installs, but the page
 * that is already open keeps running the old one until it reloads. An installed
 * app can stay open for days, so it would never see a fix. This watches for a
 * new worker and offers the reload.
 */
export default function UpdatePrompt() {
  const [ready, setReady] = useState(false)
  const [dismissed, setDismissed] = useState(false)

  useEffect(() => {
    if (!('serviceWorker' in navigator) || !import.meta.env.PROD) return
    let stopped = false
    let timer = 0
    let registration: ServiceWorkerRegistration | null = null

    const offer = () => {
      if (!stopped) setReady(true)
    }

    const watch = (reg: ServiceWorkerRegistration) => {
      // A worker found on an earlier visit can still be waiting.
      if (reg.waiting && navigator.serviceWorker.controller) offer()
      reg.addEventListener('updatefound', () => {
        const worker = reg.installing
        if (!worker) return
        worker.addEventListener('statechange', () => {
          // On the first install there is no controller yet: nothing to update.
          if (worker.state === 'installed' && navigator.serviceWorker.controller) offer()
        })
      })
    }

    // A tab that stays open never asks again on its own, so ask on a timer and
    // whenever the app comes back to the screen.
    const check = () => {
      if (registration) void registration.update().catch(() => undefined)
    }
    const onVisible = () => {
      if (document.visibilityState === 'visible') check()
    }

    const start = async () => {
      try {
        const reg = await navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`)
        if (stopped) return
        registration = reg
        watch(reg)
        timer = window.setInterval(check, 30 * 60 * 1000)
        document.addEventListener('visibilitychange', onVisible)
      } catch {
        // No service worker: the app still runs, it just cannot update itself.
      }
    }

    void start()
    return () => {
      stopped = true
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [])

  if (!ready || dismissed) return null

  return (
    <div className="update-bar" role="status">
      <span>A new version is ready.</span>
      <button className="update-reload" onClick={() => window.location.reload()}>
        Reload
      </button>
      <button className="update-dismiss" onClick={() => setDismissed(true)} aria-label="Dismiss">
        <X size={13} />
      </button>
    </div>
  )
}
