// Verbose developer logging for demo prep. ON by default; silence with VITE_DEV_LOG=off.
// Pure logging — never changes app behavior. Visible in the laptop browser devtools.
const ENABLED = (import.meta.env.VITE_DEV_LOG ?? 'on') !== 'off'

const S = {
  tag: 'background:#16241D;color:#7CE0AE;padding:2px 6px;border-radius:4px;font-weight:700',
  real: 'background:#1E9E5B;color:#fff;padding:2px 6px;border-radius:4px;font-weight:700',
  mock: 'background:#E8A33D;color:#fff;padding:2px 6px;border-radius:4px;font-weight:700',
  toggle: 'background:#4FB6C9;color:#fff;padding:2px 6px;border-radius:4px;font-weight:700',
  warn: 'background:#D9626B;color:#fff;padding:2px 6px;border-radius:4px;font-weight:700',
  label: 'color:#2DB66E;font-weight:600',
}

function emit(consoleFn, parts, data) {
  if (!ENABLED) return
  let fmt = ''
  const styles = []
  for (const [text, style] of parts) {
    fmt += `%c${text}%c `
    styles.push(style, '')
  }
  if (data !== undefined) consoleFn(fmt, ...styles, data)
  else consoleFn(fmt, ...styles)
}

export const dlog = {
  enabled: ENABLED,
  // Neutral step.
  step: (label, data) => emit(console.log, [['heal', S.tag], [label, S.label]], data),
  // Result/path provenance — makes REAL vs mock vs toggle obvious at a glance.
  real: (label, data) => emit(console.log, [['heal', S.tag], ['REAL', S.real], [label, S.label]], data),
  mock: (label, data) => emit(console.log, [['heal', S.tag], ['MOCK', S.mock], [label, S.label]], data),
  toggle: (label, data) => emit(console.log, [['heal', S.tag], ['TOGGLE', S.toggle], [label, S.label]], data),
  warn: (label, data) => emit(console.warn, [['heal', S.tag], ['⚠', S.warn], [label, S.label]], data),
}
