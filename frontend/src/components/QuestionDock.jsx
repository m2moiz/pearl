import { useState } from 'react'

// Free-text Q&A input for asking Pearl about the lab results, with a
// "Generate action plan" button below it. The button is hidden once a plan has
// already been generated (showGenerate=false) — the Q&A input stays available.
export default function QuestionDock({ onAsk, onGenerate, showGenerate = true }) {
  const [q, setQ] = useState('')

  function send() {
    const t = q.trim()
    if (!t) return
    onAsk(t)
    setQ('')
  }

  return (
    <div className="animate-rise space-y-2">
      <div className="flex items-center gap-2">
        <input
          type="text"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              send()
            }
          }}
          placeholder="Ask about this resident's results…"
          className="flex-1 rounded-full border border-heal-line bg-white px-4 py-2.5 text-[14px] text-heal-ink outline-none
                     placeholder:text-heal-muted/70 focus:border-heal-green focus:ring-2 focus:ring-heal-green/20"
        />
        <button
          type="button"
          onClick={send}
          disabled={!q.trim()}
          aria-label="Send question"
          className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-heal-green text-white shadow-soft
                     transition hover:bg-heal-greenDark active:scale-[0.96] disabled:opacity-50"
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M5 12h13m0 0l-6-6m6 6l-6 6" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
      </div>

      {showGenerate && (
        <button
          type="button"
          onClick={onGenerate}
          className="inline-flex w-full items-center justify-center gap-1.5 rounded-full border border-heal-green/40 bg-white px-4 py-2.5 text-[13px] font-semibold text-heal-greenDark
                     shadow-soft transition hover:bg-heal-mint active:scale-[0.98]"
        >
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M9 18h6M10 21h4M12 2a7 7 0 00-4 12.7V17h8v-2.3A7 7 0 0012 2z" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          Generate action plan
        </button>
      )}
    </div>
  )
}
