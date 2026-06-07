export default function TypingDots() {
  return (
    <div className="flex items-center gap-1.5 py-1.5" aria-label="Pearl is typing">
      {[0, 1, 2].map((i) => (
        <span
          key={i}
          className="h-2 w-2 rounded-full bg-heal-muted"
          style={{ animation: `blink 1.2s ${i * 0.18}s infinite ease-in-out` }}
        />
      ))}
    </div>
  )
}
