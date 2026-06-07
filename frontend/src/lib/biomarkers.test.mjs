// Proof for the biomarker range-bar geometry built from EXPLICIT numeric bounds
// (no hyphen-string parsing). Run:  node src/lib/biomarkers.test.mjs
import { rangeScale } from './biomarkers.js'

let failures = 0
const ok = (name, cond, detail = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'} — ${name}${detail ? `  (${detail})` : ''}`)
  if (!cond) failures++
}
const ordered = (m) => m && m.a >= 0 && m.a <= m.b && m.b <= m.c && m.c <= m.d && m.d <= 100 && m.pVal >= 0 && m.pVal <= 100

// Eosinophils 18–48, value 51.5 (high). The old hyphen split made low=-48/high=18;
// now we get a proper 18→48 range with the dot at the high end — no negative bound.
const eos = rangeScale('51.5', 18.0, 48.0)
ok('eosinophils: real bounds (low 18, high 48, not -48)', eos && eos.low === 18 && eos.high === 48)
ok('eosinophils: geometry ordered & in [0,100]', ordered(eos), JSON.stringify(eos))
ok('eosinophils: dot past the green zone (value above high)', eos.pVal > eos.c, `pVal=${eos.pVal.toFixed(1)} c=${eos.c.toFixed(1)}`)

// Segmented neutrophils 40–75, value 55 (normal) → dot inside the green band.
const seg = rangeScale('55', 40.0, 75.0)
ok('segmented: dot inside green band (normal)', seg && seg.pVal > seg.b && seg.pVal < seg.c, `b=${seg.b.toFixed(1)} pVal=${seg.pVal.toFixed(1)} c=${seg.c.toFixed(1)}`)

// One-sided "<1.5" → low null, high 1.5. No left red/amber; dot placement by status.
const lowOpenNormal = rangeScale('0.8', null, 1.5)
ok('<1.5, value 0.8: open low (no left zones), dot in green', lowOpenNormal && lowOpenNormal.a === 0 && lowOpenNormal.b === 0 && lowOpenNormal.pVal < lowOpenNormal.c, JSON.stringify(lowOpenNormal))
const lowOpenHigh = rangeScale('2.0', null, 1.5)
ok('<1.5, value 2.0: dot in red (above high)', lowOpenHigh && lowOpenHigh.pVal > lowOpenHigh.d, `pVal=${lowOpenHigh.pVal.toFixed(1)} d=${lowOpenHigh.d.toFixed(1)}`)

// One-sided ">40" → low 40, high null. No right red/amber; below-40 is red.
const highOpenLow = rangeScale('35', 40.0, null)
ok('>40, value 35: open high (no right zones), dot in red (below low)', highOpenLow && highOpenLow.c === 100 && highOpenLow.d === 100 && highOpenLow.pVal < highOpenLow.a, JSON.stringify(highOpenLow))

// Non-numeric / both bounds null → no scale (caller shows value + status only).
ok('Negative, no bounds → null (no scale)', rangeScale('Negative', null, null) === null)
ok('numeric value but no bounds → null', rangeScale('5.2', null, null) === null)

console.log(failures === 0 ? '\nAll biomarker range checks passed.' : `\n${failures} check(s) FAILED.`)
process.exit(failures === 0 ? 0 : 1)
