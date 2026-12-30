import { Spline3D, smoothstep, type CourseSpec } from './spline3d'
import type { ActDefinition } from './types'

const DEG = Math.PI / 180
const blend = (a: number, b: number, t: number) => a + (b - a) * t
function act(
  id: ActDefinition['id'],
  label: string,
  startS: number,
  endS: number,
  halfWidth: number,
  curvature: number,
  lightLevel: number,
  fogColor: number,
): ActDefinition {
  return {
    id,
    label,
    startS,
    endS,
    halfWidth,
    curvature,
    lightLevel,
    fogColor,
    sunColor: 0xffcf88,
    skyColor: 0x355c8e,
    groundColor: 0x746453,
  }
}

export const verticalSliceActs = [
  act('ridge', '破云凌峰', 0, 580, 10, 0.09, 1.1, 0xabc0d3),
  act('waterfall', '悬瀑鹤谷', 580, 1180, 12, 0.06, 1, 0x87acb2),
  act('red_canyon', '赤壁一线天', 1180, 1750, 8.5, 0.05, 0.91, 0xc1a59a),
  act('chain_peaks', '锁链浮峰', 1750, 2380, 10, 0.14, 1.09, 0xa3b9d2),
  act('sea_cliff', '苍松海崖', 2380, 2980, 10, 0.07, 1.08, 0xc7b1ac),
  act('sword_ark', '御剑登舟', 2980, 3400, 14, 0.025, 1.1, 0xe0bda8),
]

// Heading extrema joined with zero slope at either end. The narrowest reversal
// is the red gorge. Leave the arch and the entire launch approach straight.
const headings = [
  [0, 0], [170, 1.12], [395, -1.19], [590, 1.04],
  [790, -1.16], [990, 1.24], [1180, -1.03],
  [1315, 1.29], [1430, 0], [1510, 0], [1620, -1.23],
  [1820, 1.08], [2050, -1.02], [2300, 1.06],
  [2490, -1.17], [2680, 1.31], [2860, -1.02], [2960, 0],
]

export const verticalSliceSpec: CourseSpec = {
  id: 'taixu-odyssey-3400',
  name: '御剑太虚',
  length: 3400,
  acts: verticalSliceActs,
  obstacles: [
    { kind: 'reef', s: 659, lateral: -1.6, radius: 2.55, height: 2.4 },
    { kind: 'reef', s: 781, lateral: 1.4, radius: 2.6, height: 2.9 },
    { kind: 'reef', s: 878, lateral: -1.5, radius: 2.45, height: 2.6 },
    { kind: 'reef', s: 985, lateral: 1.65, radius: 2.7, height: 3.1 },
    { kind: 'reef', s: 1080, lateral: -1.55, radius: 2.6, height: 2.7 },
    { kind: 'pillar', s: 2450, lateral: 2.35, radius: 2.8, height: 4.4 },
    { kind: 'pillar', s: 2540, lateral: -2.1, radius: 2.65, height: 5.2 },
    { kind: 'pillar', s: 2716, lateral: 2.2, radius: 2.85, height: 4.9 },
    { kind: 'pillar', s: 2885, lateral: -2.25, radius: 2.7, height: 4.6 },
  ],
  giantTrees: [{ s: 1470, halfLen: 20, radius: 6.2 }],
  chainSpans: [
    { startS: 1785, endS: 1995, sag: 12 },
    { startS: 2125, endS: 2335, sag: 14 },
  ],
  ark: { glide: 2990, lip: 3020, deck: 3180, stop: 3288, length: 120, width: 28 },
  pitchAt(s) {
    let p = -18 - 19 * Math.sin(s * 0.006) + 3 * Math.sin(s * 0.019)
    p = blend(p, -9 + 8 * Math.sin((s - 580) * 0.02), smoothstep(410, 600, s))
    p = blend(p, -1, smoothstep(720, 860, s))
    p = blend(p, -5 + 2 * Math.cos(s * 0.033), smoothstep(1120, 1240, s))
    p = blend(p, -5, smoothstep(1380, 1430, s) * (1 - smoothstep(1510, 1560, s)))
    p = blend(p, -3, smoothstep(1660, 1760, s))
    for (const span of this.chainSpans) {
      const u = (s - span.startS) / (span.endS - span.startS)
      if (u > 0 && u < 1) p -= (32 * span.sag * u * (1 - u) * (1 - 2 * u)) / (210 * DEG)
    }
    p = blend(p, -6 + 4 * Math.sin(s * 0.018), smoothstep(2340, 2440, s))
    p = blend(p, 18, smoothstep(2940, this.ark.lip, s))
    p = blend(p, -29, smoothstep(this.ark.lip, 3140, s))
    return blend(p, 0, smoothstep(3140, this.ark.deck, s)) * DEG
  },
  yawAt(s) {
    for (let i = 1; i < headings.length; i++) {
      const [end, b] = headings[i]
      if (s <= end) {
        const [start, a] = headings[i - 1]
        return blend(a, b, smoothstep(start, end, s))
      }
    }
    return 0
  },
  bankAt(s) {
    const open = 1 - smoothstep(460, 580, s) + smoothstep(2380, 2460, s) * (1 - smoothstep(2810, 2940, s))
    return 15 * DEG * Math.sin(s * 0.011) * open
  },
  isWaterStreamAt: (s) => s >= 580 && s <= 1180,
  cloudIntensityAt(s) {
    return (
      smoothstep(18, 72, s) * (1 - smoothstep(108, 178, s)) +
      smoothstep(2150, 2205, s) * (1 - smoothstep(2260, 2315, s))
    )
  },
  surfaceOffsetAt(s, lateral, halfWidth) {
    const edge = Math.min(1.5, Math.abs(lateral) / halfWidth)
    const land =
      1 -
      smoothstep(510, 580, s) +
      smoothstep(1180, 1220, s) -
      smoothstep(1740, 1785, s) +
      smoothstep(2335, 2380, s) -
      smoothstep(2940, 2990, s)
    return edge * edge * 0.38 * land
  },
}

export const createVerticalSliceSpline = () => new Spline3D(verticalSliceSpec)
