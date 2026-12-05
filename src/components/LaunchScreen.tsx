import { useEffect, useState } from 'react'
import { WaveMark } from './ui'

/**
 * The phone launch, in three overlapping moves: the wave draws itself onto the
 * paper over a soft halo, the wordmark follows letter by letter, the pair holds
 * for a breath, and then the mark and the veil dissolve as the page rises in.
 *
 * The timeline itself lives in the launch block of styles.css, so it runs on
 * the browser's animation clock rather than on React state: a re-render that
 * landed mid-animation could stall a frame and show up as a stutter. This
 * component only unmounts the veil once its last frame has played, so
 * `TOTAL_MS` has to match that block (2.2s hold + 1s dissolve).
 */
const TOTAL_MS = 3200
const LETTER_BASE_MS = 700
const LETTER_STEP_MS = 42
const WORD = 'Flowstate'

/**
 * The cold-start veil on a phone: the wave draws itself onto the paper, the
 * name rises behind it, the pair breathes once, and then it dissolves away as
 * the page settles in underneath. Only a phone-sized screen sees it, only on
 * the first mount of a visit, and never when the person asked for less motion.
 */
export default function LaunchScreen() {
  const [visible, setVisible] = useState(wanted)

  useEffect(() => {
    if (!visible) return
    const timer = window.setTimeout(() => setVisible(false), TOTAL_MS)
    return () => window.clearTimeout(timer)
  }, [visible])

  if (!visible) return null

  return (
    <div className="launch-veil" aria-hidden="true">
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
