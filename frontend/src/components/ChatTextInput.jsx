import { useState } from 'react'

// Generic free-text input dock for chat answers (age, background, …). The typed
// string is passed straight to onSubmit — no options, no coded values.
export default function ChatTextInput({ placeholder = 'Type your answer…', inputMode = 'text', onSubmit, autoFocus = true }) {
  const [v, setV] = useState('')

  function send() {
    const t = v.trim()
    if (!t) return
    onSubmit(t)
    setV('')
  }

  return (
    <div className="animate-rise flex items-center gap-2">
      <input
        type="text"
        inputMode={inputMode}
        value={v}
        autoFocus={autoFocus}
        onChange={(e) => setV(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault()
            send()
          }
        }}
        placeholder={placeholder}
        className="flex-1 rounded-full border border-heal-line bg-white px-4 py-2.5 text-[14px] text-heal-ink outline-none
                   placeholder:text-heal-muted/70 focus:border-heal-green focus:ring-2 focus:ring-heal-green/20"
      />
      <button
        type="button"
        onClick={send}
        disabled={!v.trim()}
        aria-label="Send"
        className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-heal-green text-white shadow-soft
                   transition hover:bg-heal-greenDark active:scale-[0.96] disabled:opacity-50"
      >
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <path d="M5 12h13m0 0l-6-6m6 6l-6 6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
    </div>
  )
}
