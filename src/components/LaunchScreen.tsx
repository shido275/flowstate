import { useEffect, useState } from 'react'
import { WaveMark } from './ui'

/**
 * The shape of the phone launch, in one place so the component and its CSS stay
 * in step: the stroke draws itself, the wordmark follows letter by letter, the
 * pair holds for a breath, and then the veil lifts away as the page rises in.
 * `HOLD_MS` is when the lift starts (the last letter has landed by then) and
 * `FADE_MS` is how long that lift takes. Both also appear as durations in the
 * launch block of styles.css; change them together.
 */
const HOLD_MS = 1750
const FADE_MS = 850
const LETTER_BASE_MS = 560
const LETTER_STEP_MS = 30
const WORD = 'Flowstate'

/**
 * The cold-start veil on a phone: the wave draws itself onto the paper, the
 * name rises behind it, the whole thing breathes once, and then it lifts away
 * as the page settles in underneath. Only a phone-sized screen sees it, only on
 * the first mount of a visit, and never when the person asked for less motion.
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
        <span className="launch-word">
          {Array.from(WORD).map((letter, index) => (
            <span
              key={`${letter}-${index}`}
              style={{ animationDelay: `${LETTER_BASE_MS + index * LETTER_STEP_MS}ms` }}
            >
              {letter}
            </span>
          ))}
        </span>
      </div>
    </div>
  )
}

function wanted() {
  if (typeof window === 'undefined' || !window.matchMedia) return false
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return false
  return window.matchMedia('(max-width: 820px)').matches
}
