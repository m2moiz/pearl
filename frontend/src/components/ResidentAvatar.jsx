import chen from '../assets/residents/chen.jpg'
import wong from '../assets/residents/wong.jpg'
import lam from '../assets/residents/lam.jpg'
import tanaka from '../assets/residents/tanaka.jpg'

// Real resident portraits (demo), keyed by id. Anyone without a photo falls back
// to the generated illustration below.
const PHOTOS = { chen, wong, lam, tanaka }

// Friendly, illustration-style resident avatar — pure inline SVG (no library, no
// network, no real photos, so there are no privacy/representation concerns). A
// gentle bust portrait whose palette and features (skin, hair, clothing, glasses,
// bun) are picked deterministically from a seed, so each resident gets a distinct
// but stable face. Decorative only (aria-hidden).
const BG = ['#E7F5EE', '#FDF1E1', '#EAF0FB', '#F3ECFA', '#FCEEF0', '#E8F4F3']
const SKIN = ['#F2CBA6', '#E7B58E', '#D7A074', '#C28E63']
const HAIR = ['#C2C7CD', '#DADEE3', '#9BA1A8', '#B8A894', '#8C9298']
const CLOTHES = ['#2DB66E', '#5B8DEF', '#E08A4B', '#8E7BD6', '#4FB6C9', '#E0699A']

// FNV-1a hash → stable, well-spread integer from the seed string.
function hash(seed) {
  let h = 2166136261 >>> 0
  const s = String(seed)
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 16777619) >>> 0
  }
  return h
}

export default function ResidentAvatar({ seed = '', size = 44 }) {
  const photo = PHOTOS[seed]
  if (photo) {
    return (
      <img
        src={photo}
        alt=""
        width={size}
        height={size}
        style={{ width: size, height: size }}
        className="block shrink-0 rounded-full object-cover ring-1 ring-heal-green/15"
        aria-hidden="true"
      />
    )
  }

  const h = hash(seed)
  const bg = BG[h % BG.length]
  const skin = SKIN[(h >>> 3) % SKIN.length]
  const hair = HAIR[(h >>> 6) % HAIR.length]
  const clothes = CLOTHES[(h >>> 9) % CLOTHES.length]
  const glasses = ((h >>> 12) & 1) === 1
  const bun = ((h >>> 13) & 1) === 1

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 48 48"
      className="block shrink-0 rounded-full ring-1 ring-heal-green/15"
      aria-hidden="true"
    >
      <circle cx="24" cy="24" r="24" fill={bg} />
      {/* shoulders / clothing */}
      <path d="M7 48c0-9 7.5-14 17-14s17 5 17 14z" fill={clothes} />
      {/* neck */}
      <rect x="21" y="27" width="6" height="8" rx="3" fill={skin} />
      {/* optional hair bun (behind the head) */}
      {bun && <circle cx="24" cy="9.5" r="3.4" fill={hair} />}
      {/* head */}
      <circle cx="24" cy="20" r="8.6" fill={skin} />
      {/* hair cap */}
      <path
        d="M15.4 20c0-7 4-10.5 8.6-10.5S32.6 13 32.6 20c-1.8-2.7-4.8-3.6-8.6-3.6S17.2 17.3 15.4 20z"
        fill={hair}
      />
      {/* ears */}
      <circle cx="15.7" cy="20.6" r="1.5" fill={skin} />
      <circle cx="32.3" cy="20.6" r="1.5" fill={skin} />
      {/* eyes */}
      <circle cx="20.6" cy="20" r="1" fill="#4a4a4a" />
      <circle cx="27.4" cy="20" r="1" fill="#4a4a4a" />
      {/* glasses (some residents) */}
      {glasses && (
        <g fill="none" stroke="#5b6168" strokeWidth="0.9">
          <circle cx="20.6" cy="20" r="2.5" />
          <circle cx="27.4" cy="20" r="2.5" />
          <path d="M23.1 20h1.8" strokeLinecap="round" />
        </g>
      )}
      {/* gentle smile */}
      <path d="M21 23.4c1 1.4 5 1.4 6 0" fill="none" stroke="#b5795a" strokeWidth="1.1" strokeLinecap="round" />
    </svg>
  )
}
