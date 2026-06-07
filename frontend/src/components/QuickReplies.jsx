// Row of quick-reply chips. options: [{ label, value }]. Calls onSelect(option).
// Pass `cols` to lay the options out in that many equal-width columns (side by side
// on one row) instead of the default right-aligned wrapping flow.
export default function QuickReplies({ options, onSelect, disabled, cols }) {
  return (
    <div
      className={cols ? 'grid gap-2 animate-rise' : 'flex flex-wrap justify-end gap-2 animate-rise'}
      style={cols ? { gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` } : undefined}
    >
      {options.map((opt) => (
        <button
          key={String(opt.value)}
          type="button"
          disabled={disabled}
          onClick={() => onSelect(opt)}
          className="rounded-full border border-heal-green/35 bg-card px-4 py-2.5 text-center text-[14px] font-semibold text-heal-greenDark
                     shadow-soft transition-all duration-150 hover:-translate-y-0.5 hover:border-heal-green hover:bg-heal-mint hover:shadow-lift
                     active:translate-y-0 active:scale-[0.97] disabled:pointer-events-none disabled:opacity-50"
        >
          {opt.label}
        </button>
      ))}
    </div>
  )
}
