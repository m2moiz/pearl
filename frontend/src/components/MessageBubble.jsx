import TypingDots from './TypingDots.jsx'

// A single chat row. Healy on the left (no per-message avatar — it lives in the
// header), user on the right. `kind`: 'text' | 'typing' | 'card'.
export default function MessageBubble({ role, kind = 'text', text, children }) {
  const isHealy = role === 'healy'

  if (isHealy) {
    return (
      <div className="flex animate-rise">
        <div className={kind === 'card' ? 'w-full' : 'max-w-[85%]'}>
          {kind === 'card' ? (
            children
          ) : (
            <div className="rounded-[20px] rounded-bl-md border border-heal-line bg-card px-4 py-2.5 shadow-soft">
              {kind === 'typing' ? (
                <TypingDots />
              ) : (
                <p className="text-[15px] leading-relaxed text-heal-ink whitespace-pre-line">{text}</p>
              )}
            </div>
          )}
        </div>
      </div>
    )
  }

  // User
  return (
    <div className="flex justify-end animate-rise">
      <div
        className="max-w-[80%] rounded-[20px] rounded-br-md px-4 py-2.5 text-white shadow-soft"
        style={{ background: 'linear-gradient(180deg, #34C078 0%, #2DB66E 60%, #25A862 100%)' }}
      >
        <p className="text-[15px] leading-relaxed whitespace-pre-line">{text}</p>
      </div>
    </div>
  )
}
