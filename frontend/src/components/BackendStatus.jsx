import { useCallback, useEffect, useState } from 'react'
import { checkHealth } from '../api/predict.js'

// Discreet bottom-left dot showing backend health: green = live, red = unreachable
// (grey while checking). Tap to re-check. Replaces the old scenario toggle.
export default function BackendStatus() {
  const [status, setStatus] = useState('checking') // checking | live | offline

  const ping = useCallback(async () => {
    setStatus('checking')
    const h = await checkHealth()
    setStatus(h.ok ? 'live' : 'offline')
  }, [])

  useEffect(() => {
    ping()
  }, [ping])

  const color = status === 'live' ? '#2DB66E' : status === 'offline' ? '#D9626B' : '#9AA0A6'
  const title =
    status === 'live' ? 'Backend live' : status === 'offline' ? 'Backend unreachable' : 'Checking backend…'

  return (
    <button
      type="button"
      onClick={ping}
      title={title}
      aria-label={title}
      className="fixed bottom-4 left-4 z-50 grid h-7 w-7 place-items-center rounded-full border border-heal-line bg-card/80 shadow-soft backdrop-blur transition hover:scale-105"
    >
      <span
        className={`h-2.5 w-2.5 rounded-full ${status === 'checking' ? 'animate-pulse' : ''}`}
        style={{ background: color }}
      />
    </button>
  )
}
