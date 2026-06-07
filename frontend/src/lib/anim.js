import { useEffect, useRef, useState } from 'react'

// Shared presentation-only animation helpers. PURELY visual — they interpolate
// between values the caller already has; they never compute or change any value.

// True when the user asked the OS to reduce motion. Read synchronously on first
// render so animated components can show their final state immediately (no flash).
export function usePrefersReducedMotion() {
  const [reduced, setReduced] = useState(() =>
    typeof window !== 'undefined' && window.matchMedia
      ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
      : false,
  )
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)')
    const on = () => setReduced(!!mq.matches)
    on()
    mq.addEventListener?.('change', on)
    return () => mq.removeEventListener?.('change', on)
  }, [])
  return reduced
}

// Tween a number toward `target` (easeOutCubic) over `duration` ms via rAF.
//  • `from` sets the starting value on mount — e.g. 0 for a count-up, or the raw
//    camera estimate for the calibration "correction".
//  • Lands exactly on `target` (no drift).
//  • Reduced motion → returns `target` immediately, no animation.
export function useCountUp(target, { duration = 800, from } = {}) {
  const reduced = usePrefersReducedMotion()
  const [val, setVal] = useState(from != null ? from : target)
  const fromRef = useRef(from != null ? from : target)
  const rafRef = useRef(0)

  useEffect(() => {
    if (reduced) {
      fromRef.current = target
      setVal(target)
      return
    }
    cancelAnimationFrame(rafRef.current)
    let startTs = 0
    const start = fromRef.current
    const tick = (ts) => {
      if (!startTs) startTs = ts
      const t = Math.min(1, (ts - startTs) / duration)
      const e = 1 - Math.pow(1 - t, 3) // easeOutCubic
      setVal(start + (target - start) * e)
      if (t < 1) {
        rafRef.current = requestAnimationFrame(tick)
      } else {
        fromRef.current = target
        setVal(target) // snap to the exact value
      }
    }
    rafRef.current = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(rafRef.current)
  }, [target, duration, reduced])

  return reduced ? target : val
}
