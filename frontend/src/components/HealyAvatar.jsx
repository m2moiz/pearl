import pearl from '../assets/pearl.png'

// Pearl's avatar — the pearl mascot. Rendered in a soft mint circle. `mood`/`size`
// are kept for API compatibility (one mascot pose is used for every mood).
export default function HealyAvatar({ mood = 'default', size = 40, ring = true }) {
  return (
    <div
      className={`grid shrink-0 place-items-center overflow-hidden rounded-full bg-heal-mint ${
        ring ? 'ring-1 ring-heal-green/20' : ''
      }`}
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      <img src={pearl} alt="" className="h-full w-full select-none object-contain" draggable="false" />
    </div>
  )
}
