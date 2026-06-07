import { useCallback, useEffect, useState } from 'react'
import { checkHealth } from '../api/predict.js'

// Subtle status chip: pings /health on load (and on tap) so you can see at a glance
// whether the demo is on the real model or the offline fallback.
export default function HealthChip() {
  const [status, setStatus] = useState('checking') // checking | live | offline

  const ping = useCallback(async () => {
    setStatus('checking')
    const h = await checkHealth()
    setStatus(h.ok ? 'live' : 'offline')
  }, [])

  useEffect(() => {
    ping()
  }, [ping])

  const cfg = {
    checking: { dot: 'bg-heal-muted/50', text: 'backend: checking…', cls: 'text-heal-muted' },
    live: { dot: 'bg-heal-green', text: 'backend: live', cls: 'text-heal-greenDark' },
    offline: {
      dot: 'bg-heal-amber',
      text: 'backend: offline — using demo fallback',
      cls: 'text-heal-amber',
    },
  }[status]

  return (
    <button
      type="button"
      onClick={ping}
      title="Tap to re-check the backend"
      className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border border-heal-line/70 bg-card/70 px-2 py-0.5 text-[10px] font-semibold ${cfg.cls} transition hover:bg-heal-mint`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${cfg.dot} ${status === 'checking' ? 'animate-pulse' : ''}`} />
      {cfg.text}
    </button>
  )
}
