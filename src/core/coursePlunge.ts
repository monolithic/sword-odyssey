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
  sunColor = 0xffd596,
  skyColor = 0x3b6799,
  groundColor = 0x4b5c63,
): ActDefinition {
  return { id, label, startS, endS, halfWidth, curvature, lightLevel, fogColor, sunColor, skyColor, groundColor }
}

export const plungeActs: ActDefinition[] = [
  act('sky_launch', '云巅破云', 0, 550, 11, 0.04, 1.14, 0xb8cee2, 0xffdba0, 0x3d70ab, 0x5c6f78),
  act('cliff_dive', '百丈湿壁', 550, 1150, 10, 0.03, 1.06, 0x89b3be, 0xffcf88, 0x2d698c, 0x2c6c78),
  act('twin_gap', '双峰刀缝', 1150, 1750, 5.5, 0.04, 0.86, 0x627c91, 0xffc688, 0x2c4b69, 0x39454e),
  act('ice_crevasse', '寒玉冰渊', 1750, 2350, 7.5, 0.04, 0.96, 0x76bed6, 0xd8f4ff, 0x2779a6, 0x165e7a),
  act('storm_ark', '雷云登舟', 2350, 3100, 13, 0.03, 0.68, 0x162b42, 0x9fc9f0, 0x0f2238, 0x112233),
]

// Sweeping high-speed mountain bends (strictly C0/C1 continuous, straight ramp 0..75m and straight ark approach >=2660m).
const headings: [number, number][] = [
  [0, 0],
  [75, 0],
  [260, 1.08],
  [480, -1.12],
  [690, 0.96],
  [920, -1.04],
  [1120, 0.82],
  [1310, -1.16],
  [1520, 1.18],
  [1720, -1.05],
  [1920, 1.14],
  [2130, -1.15],
  [2330, 1.02],
  [2520, -0.94],
  [2660, 0],
]

export const plungeSpec: CourseSpec = {
  id: 'taixu-plunge-3100',
  courseId: 'plunge',
  name: '绝壁天坠道',
  tierLabel: '中级试炼',
  eyebrow: '中级试炼 · 极速天坠三千一百米',
  subtitle: '云巅破云 · 百丈湿壁穿瀑 · 双峰刀缝 · 寒玉冰渊 · 雷云登舟',
  length: 3100,
  startAltitude: 1740,
  speeds: {
    cruise: 36,
    throttle: 62,
    carve: 40,
    brake: 24,
    surge: 89,
  },
  corridors: [{ startS: 1150, endS: 2350, funnelStart: 1090, funnelExtra: 10.5 }],
  cliffWalls: [{ startS: 540, endS: 1150, side: -1, offset: 6.2, funnelStart: 470, endOffset: 5.5, endTaperStart: 1090 }],
  acts: plungeActs,
  obstacles: [
    // Act 2: 3 jagged cliff spurs jutting from the left sheer wet wall (plenty of open bay space on right)
    { kind: 'cliff_ledge', s: 675, lateral: -3.2, radius: 2.35, height: 4.5 },
    { kind: 'cliff_ledge', s: 945, lateral: -3.1, radius: 2.45, height: 4.8 },
    { kind: 'cliff_ledge', s: 1045, lateral: -3.3, radius: 2.3, height: 4.4 },
    // Act 4: 5 sapphire crystal ice spires inside the 15 m-wide Ice Crevasse (alternating sides, >=8.5 m open lane)
    { kind: 'ice_spire', s: 1835, lateral: 3.1, radius: 2.05, height: 6.4 },
    { kind: 'ice_spire', s: 1950, lateral: -3.0, radius: 2.15, height: 6.8 },
    { kind: 'ice_spire', s: 2065, lateral: 3.2, radius: 2.1, height: 6.5 },
    { kind: 'ice_spire', s: 2180, lateral: -3.15, radius: 2.05, height: 6.9 },
    { kind: 'ice_spire', s: 2280, lateral: 3.05, radius: 2.0, height: 6.2 },
  ],
  giantTrees: [],
  chainSpans: [],
  ark: { glide: 2710, lip: 2740, deck: 2880, stop: 2988, length: 120, width: 28 },

  pitchAt(s) {
    // Launch ramp level-ish (-4 deg) -> dramatic -60 deg wingsuit plunge through golden clouds!
    let p = blend(-4, -60, smoothstep(10, 145, s))
    // Act 2 sheer wet cliff-hugging plunge (-46 deg)
    p = blend(p, -46 + 4 * Math.sin((s - 550) * 0.015), smoothstep(460, 620, s))
    // Act 3 narrow twin-peak gap (-35 deg)
    p = blend(p, -35 + 3 * Math.cos((s - 1150) * 0.018), smoothstep(1060, 1220, s))
    // Act 4 sapphire ice crevasse (-31 deg)
    p = blend(p, -31 + 3 * Math.sin((s - 1750) * 0.016), smoothstep(1680, 1820, s))
    // Act 5 thunderstorm dive (-24 deg) -> sunlit floating-peak pull-up lip (+12 deg) -> glide (-24 deg) -> flat deck (0 deg)
    p = blend(p, -24, smoothstep(2280, 2400, s))
    p = blend(p, 12, smoothstep(2650, this.ark.lip, s))
    p = blend(p, -24, smoothstep(this.ark.lip, 2845, s))
    return blend(p, 0, smoothstep(2845, this.ark.deck, s)) * DEG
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
    const active = smoothstep(70, 160, s) * (1 - smoothstep(2580, 2680, s))
    return 19 * DEG * Math.sin(s * 0.013) * active
  },

  isWaterStreamAt: () => false,

  cloudIntensityAt(s) {
    // Thick golden clouds right below the sky-ark launch ramp + dramatic deep thunderstorm cloud bank!
    return (
      smoothstep(35, 110, s) * (1 - smoothstep(290, 420, s)) * 0.92 +
      smoothstep(2340, 2410, s) * (1 - smoothstep(2625, 2700, s)) * 0.95
    )
  },

  stormIntensityAt(s) {
    return smoothstep(2335, 2410, s) * (1 - smoothstep(2630, 2695, s))
  },

  waterfallCurtainAt(s) {
    return smoothstep(825, 855, s) * (1 - smoothstep(875, 915, s))
  },

  surfaceOffsetAt(s, lateral, halfWidth) {
    // Pure mid-air wingsuit plunge on Acts 1, 2, 3, 5; gentle glacial trough floor in Act 4 ice crevasse
    const edge = Math.min(1.4, Math.abs(lateral) / halfWidth)
    const ice = smoothstep(1720, 1780, s) * (1 - smoothstep(2310, 2370, s))
    return edge * edge * 0.32 * ice
  },
}

export const createPlungeSpline = () => new Spline3D(plungeSpec)
