import { useEffect, useState } from 'react'
import { WaveMark } from './ui'

/** How long the mark rests on the paper before the veil lifts. */
const HOLD_MS = 780
/** The veil's own fade, matching `launchLift` in styles.css. */
const FADE_MS = 420

/**
 * The cold-start veil on a phone: the mark settles onto the paper, the name
 * follows it, and then the whole thing lifts away from the page underneath.
 * Only a phone-sized screen sees it, only on the first mount of a visit, and
 * never when the person asked for less motion.
 */
export default function LaunchScreen() {
  const [phase, setPhase] = useState<'hold' | 'lift' | 'done'>(() => (wanted() ? 'hold' : 'done'))

  useEffect(() => {
    if (phase !== 'hold') return
    const timer = window.setTimeout(() => setPhase('lift'), HOLD_MS)
    return () => window.clearTimeout(timer)
  }, [phase])

  useEffect(() => {
    if (phase !== 'lift') return
    const timer = window.setTimeout(() => setPhase('done'), FADE_MS)
    return () => window.clearTimeout(timer)
  }, [phase])

  if (phase === 'done') return null

  return (
    <div className={`launch-veil${phase === 'lift' ? ' is-lifting' : ''}`} aria-hidden="true">
      <div className="launch-mark">
        <span className="launch-wave">
          <WaveMark />
        </span>
        <span className="launch-word">Flowstate</span>
      </div>
    </div>
  )
}

function wanted() {
  if (typeof window === 'undefined' || !window.matchMedia) return false
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return false
  return window.matchMedia('(max-width: 820px)').matches
}
