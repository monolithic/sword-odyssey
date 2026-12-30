import * as T from 'three'
import type { ActDefinition, CourseId, Vec3 } from './types'

export interface SplineSample {
  s: number
  pos: T.Vector3
  tangent: T.Vector3
  right: T.Vector3
  up: T.Vector3
  pitch: number
  yaw: number
  bank: number
  halfWidth: number
  curvature: number
  lightLevel: number
  isGlide: boolean
  isDeck: boolean
  isChainSpan: boolean
  isTreeHollow: boolean
  isWaterStream: boolean
  cloudIntensity: number
  stormIntensity: number
  waterfallCurtain: number
}

export interface ProjectionResult {
  s: number
  lateral: number
  altitude: number
  groundOffset: number
  frame: SplineSample
}

export interface CourseObstacle {
  s: number
  lateral: number
  radius: number
  height: number
  kind: 'reef' | 'pillar' | 'ice_spire' | 'cliff_ledge'
}

export interface CorridorSpan {
  startS: number
  endS: number
  funnelStart: number
  funnelExtra: number
}

export interface CliffWallSpan {
  startS: number
  endS: number
  side: -1 | 1
  offset: number
  funnelStart?: number
  endOffset?: number
  endTaperStart?: number
}

export interface CourseSpeeds {
  cruise: number
  throttle: number
  carve: number
  brake: number
  surge: number
}

export interface CourseSpec {
  obstacles: CourseObstacle[]
  id: string
  courseId?: CourseId
  name: string
  tierLabel?: string
  eyebrow?: string
  subtitle?: string
  length: number
  startAltitude?: number
  speeds?: CourseSpeeds
  corridors?: CorridorSpan[]
  cliffWalls?: CliffWallSpan[]
  acts: ActDefinition[]
  ark: { glide: number; lip: number; deck: number; stop: number; length: number; width: number }
  giantTrees: { s: number; halfLen: number; radius: number }[]
  chainSpans: { startS: number; endS: number; sag: number }[]
  pitchAt: (s: number) => number
  yawAt: (s: number) => number
  bankAt: (s: number) => number
  isWaterStreamAt: (s: number) => boolean
  cloudIntensityAt: (s: number) => number
  stormIntensityAt?: (s: number) => number
  waterfallCurtainAt?: (s: number) => number
  /** Exact terrain cross-section elevation relative to spline center (shared by renderer AND Jolt physics!) */
  surfaceOffsetAt: (s: number, lateral: number, halfWidth: number) => number
}

export const clamp = (v: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v))
export const smoothstep = (edge0: number, edge1: number, x: number) => {
  const t = clamp((x - edge0) / Math.max(1e-6, edge1 - edge0))
  return t * t * (3 - 2 * t)
}

/** Final-approach float: the glide corridor rises this much above its nominal profile at the deck edge. */
export const GLIDE_END_LIFT = 0.85
export const GLIDE_END_RUN = 70
/** Funnel guide corridor that narrows the waterfall valley into the red canyon gorge. */
export const FUNNEL_START = 1120
export const FUNNEL_END = 1180
export const FUNNEL_EXTRA = 9.6
export const CANYON_WALL_END = 1750

export function createEmptySample(): SplineSample {
  return {
    s: 0,
    pos: new T.Vector3(),
    tangent: new T.Vector3(0, 0, -1),
    right: new T.Vector3(1, 0, 0),
    up: new T.Vector3(0, 1, 0),
    pitch: 0,
    yaw: 0,
    bank: 0,
    halfWidth: 8,
    curvature: 0,
    lightLevel: 1,
    isGlide: false,
    isDeck: false,
    isChainSpan: false,
    isTreeHollow: false,
    isWaterStream: false,
    cloudIntensity: 0,
    stormIntensity: 0,
    waterfallCurtain: 0,
  }
}

export function createEmptyProjection(): ProjectionResult {
  return {
    s: 0,
    lateral: 0,
    altitude: 0,
    groundOffset: 0,
    frame: createEmptySample(),
  }
}

export class Spline3D {
  readonly startS = -24
  readonly endS: number
  readonly step = 1
  readonly samples: SplineSample[] = []
  readonly acts: ActDefinition[]
  readonly length: number
  readonly deckElevation: number
  /** Non-overlapping intervals shared by the Jolt walls and the visible wind. */
  readonly boundaries: { side: -1 | 1; start: number; end: number; open: boolean }[] = []
  private readonly corridors: CorridorSpan[]

  constructor(readonly spec: CourseSpec) {
    this.acts = spec.acts
    this.length = spec.length
    this.endS = spec.length + 72

    const count = Math.ceil((this.endS - this.startS) / this.step) + 1
    const worldUp = new T.Vector3(0, 1, 0)
    const curPos = new T.Vector3(0, spec.startAltitude ?? 320, 0)
    const prevT = new T.Vector3()
    const baseUp = new T.Vector3(0, 1, 0)
    const projUp = new T.Vector3()
    const q = new T.Quaternion()

    for (let i = 0; i < count; i++) {
      const s = this.startS + i * this.step
      const pitch = clamp(spec.pitchAt(s), -1.22, 0.72)
      const yaw = spec.yawAt(s)
      const bank = spec.bankAt(s)
      const cp = Math.cos(pitch)
      const tangent = new T.Vector3(Math.sin(yaw) * cp, Math.sin(pitch), -Math.cos(yaw) * cp).normalize()

      if (i === 0) {
        baseUp.copy(worldUp).addScaledVector(tangent, -worldUp.dot(tangent)).normalize()
      } else {
        curPos.addScaledVector(prevT, this.step / 2).addScaledVector(tangent, this.step / 2)
        q.setFromUnitVectors(prevT, tangent)
        baseUp.applyQuaternion(q)
        projUp.copy(worldUp).addScaledVector(tangent, -worldUp.dot(tangent))
        if (projUp.lengthSq() > 0.04) {
          projUp.normalize()
          baseUp.lerp(projUp, 0.16).addScaledVector(tangent, -baseUp.dot(tangent)).normalize()
        }
      }
      prevT.copy(tangent)

      const up = baseUp.clone().applyAxisAngle(tangent, bank).normalize()
      const right = new T.Vector3().crossVectors(tangent, up).normalize()
      up.crossVectors(right, tangent).normalize()

      const { halfWidth, curvature, lightLevel } = this.blendActProps(s)
      const isTreeHollow = spec.giantTrees.some((tr) => Math.abs(s - tr.s) <= tr.halfLen)
      const isChainSpan = spec.chainSpans.some((cs) => s >= cs.startS && s <= cs.endS)

      this.samples.push({
        s,
        pos: curPos.clone(),
        tangent,
        right,
        up,
        pitch,
        yaw,
        bank,
        halfWidth,
        curvature,
        lightLevel: isTreeHollow ? Math.min(lightLevel, 0.42) : lightLevel,
        isGlide: s >= spec.ark.glide && s < spec.ark.deck,
        isDeck: s >= spec.ark.deck && s <= spec.ark.deck + spec.ark.length,
        isChainSpan,
        isTreeHollow,
        isWaterStream: spec.isWaterStreamAt(s),
        cloudIntensity: spec.cloudIntensityAt(s),
        stormIntensity: spec.stormIntensityAt?.(s) ?? 0,
        waterfallCurtain: spec.waterfallCurtainAt?.(s) ?? 0,
      })
    }
    this.deckElevation = this.sampleAt(spec.ark.deck).pos.y
    this.corridors = spec.corridors ?? [
      { startS: FUNNEL_END, endS: CANYON_WALL_END, funnelStart: FUNNEL_START, funnelExtra: FUNNEL_EXTRA },
    ]
    const limit = spec.ark.glide - 8
    for (const side of [-1, 1] as const) {
      const cuts = new Set([0, limit])
      for (const c of this.corridors) cuts.add(c.funnelStart).add(c.endS)
      for (const w of spec.cliffWalls ?? []) {
        if (w.side === side) cuts.add(w.funnelStart ?? w.startS).add(w.endS)
      }
      const edges = [...cuts].filter(s => s >= 0 && s <= limit).sort((a, b) => a - b)
      for (let i = 1; i < edges.length; i++) {
        const start = edges[i - 1], end = edges[i]
        const mid = (start + end) / 2
        const open = !Number.isFinite(this.corridorHalfWidthAt(mid)) && this.singleWallAt(mid)?.side !== side
        this.boundaries.push({ side, start, end, open })
      }
    }
  }

  get seaLevel() {
    return this.deckElevation - 18
  }

  overDeck(s: number, lateral: number) {
    const { deck, length, width } = this.spec.ark
    return s >= deck && s <= deck + length && Math.abs(lateral) <= width / 2
  }

  private blendActProps(s: number) {
    const acts = this.acts
    const idx = this.actIndexAt(s)
    const cur = acts[idx]
    let halfWidth = cur.halfWidth
    let curvature = cur.curvature
    let lightLevel = cur.lightLevel

    const blendDist = 48
    if (idx > 0 && s - cur.startS < blendDist) {
      const prev = acts[idx - 1]
      const u = smoothstep(0, blendDist, s - cur.startS)
      halfWidth = prev.halfWidth + (cur.halfWidth - prev.halfWidth) * u
      curvature = prev.curvature + (cur.curvature - prev.curvature) * u
      lightLevel = prev.lightLevel + (cur.lightLevel - prev.lightLevel) * u
    }
    // Taper the canyon into the root arch before the first solid bark face.
    for (const tree of this.spec.giantTrees) {
      const outside = Math.abs(s - tree.s) - tree.halfLen
      const taper = 1 - smoothstep(4, 51, outside)
      halfWidth += (tree.radius - halfWidth) * taper
    }
    return { halfWidth, curvature, lightLevel }
  }

  actIndexAt(s: number) {
    for (let i = 0; i < this.acts.length; i++) {
      if (s < this.acts[i].endS) return i
    }
    return this.acts.length - 1
  }

  /** Zero-allocation hot-path spline sampler for 120 Hz physics & multi-racer packs */
  sampleAtInto(s: number, out: SplineSample): SplineSample {
    const clamped = clamp(s, this.startS, this.endS)
    const f = (clamped - this.startS) / this.step
    const i0 = Math.min(this.samples.length - 2, Math.max(0, Math.floor(f)))
    const i1 = i0 + 1
    const t = clamp(f - i0)
    const a = this.samples[i0]
    const b = this.samples[i1]

    out.s = clamped
    // Cubic Hermite interpolation retains a shared derivative at every metre.
    const u = 1 - t
    out.pos
      .lerpVectors(a.pos, b.pos, t * t * (3 - 2 * t))
      .addScaledVector(a.tangent, this.step * t * u * u)
      .addScaledVector(b.tangent, -this.step * t * t * u)
    out.tangent.lerpVectors(a.tangent, b.tangent, t).normalize()
    out.up.lerpVectors(a.up, b.up, t).normalize()
    out.right.crossVectors(out.tangent, out.up).normalize()
    out.up.crossVectors(out.right, out.tangent).normalize()

    out.pitch = a.pitch + (b.pitch - a.pitch) * t
    out.yaw = a.yaw + (b.yaw - a.yaw) * t
    out.bank = a.bank + (b.bank - a.bank) * t
    out.halfWidth = a.halfWidth + (b.halfWidth - a.halfWidth) * t
    out.curvature = a.curvature + (b.curvature - a.curvature) * t
    out.lightLevel = a.lightLevel + (b.lightLevel - a.lightLevel) * t
    const ark = this.spec.ark
    out.isGlide = clamped >= ark.glide && clamped < ark.deck
    out.isDeck = clamped >= ark.deck && clamped <= ark.deck + ark.length
    out.isChainSpan = t < 0.5 ? a.isChainSpan : b.isChainSpan
    out.isTreeHollow = t < 0.5 ? a.isTreeHollow : b.isTreeHollow
    out.isWaterStream = t < 0.5 ? a.isWaterStream : b.isWaterStream
    out.cloudIntensity = a.cloudIntensity + (b.cloudIntensity - a.cloudIntensity) * t
    out.stormIntensity = a.stormIntensity + (b.stormIntensity - a.stormIntensity) * t
    out.waterfallCurtain = a.waterfallCurtain + (b.waterfallCurtain - a.waterfallCurtain) * t
    return out
  }

  sampleAt(s: number): SplineSample {
    return this.sampleAtInto(s, createEmptySample())
  }

  surfaceOffsetAt(s: number, lateral: number, halfWidth: number): number {
    return this.spec.surfaceOffsetAt(s, lateral, halfWidth)
  }

  /** Target altitude (above spline surface) of the sea-cliff glide; shared by physics, teleport and tests. */
  glideAltitudeAt(s: number): number {
    const { glide, deck } = this.spec.ark
    const phase = ((s - glide) * Math.PI) / (deck - glide)
    return 1.06 + 6 * Math.sin(phase) ** 2 + GLIDE_END_LIFT * smoothstep(deck - GLIDE_END_RUN, deck, s)
  }

  /** d(glideAltitude)/ds */
  glideAltitudeRateAt(s: number): number {
    const { glide, deck } = this.spec.ark
    const phase = ((s - glide) * Math.PI) / (deck - glide)
    let rate = (6 * Math.sin(2 * phase) * Math.PI) / (deck - glide)
    const t = (s - (deck - GLIDE_END_RUN)) / GLIDE_END_RUN
    if (t > 0 && t < 1) rate += (GLIDE_END_LIFT * 6 * t * (1 - t)) / GLIDE_END_RUN
    return rate
  }

  /**
   * Inner half-width (m) of the solid collision corridor at s, or Infinity where the course is open.
   * Shared by Jolt wall construction, visual cliff alignment, the camera rig and regression tests.
   */
  corridorHalfWidthAt(s: number): number {
    const spans = this.spec.corridors ?? [
      { startS: FUNNEL_END, endS: CANYON_WALL_END, funnelStart: FUNNEL_START, funnelExtra: FUNNEL_EXTRA },
    ]
    let best = Infinity
    for (const span of spans) {
      if (s < span.funnelStart || s > span.endS) continue
      const hw = this.sampleAt(s).halfWidth
      const w =
        s < span.startS
          ? hw + span.funnelExtra * (1 - smoothstep(span.funnelStart, span.startS, s))
          : hw
      if (w < best) best = w
    }
    return best
  }

  /** Optional single-sided sheer cliff wall offset (m from centerline on `side`), or null if open. */
  singleWallAt(s: number): { side: -1 | 1; offset: number } | null {
    const walls = this.spec.cliffWalls
    if (!walls) return null
    for (const w of walls) {
      const fStart = w.funnelStart ?? w.startS
      if (s < fStart || s > w.endS) continue
      const extra = s < w.startS ? 12 * (1 - smoothstep(fStart, w.startS, s)) : 0
      let base = w.offset
      if (w.endOffset !== undefined && w.endTaperStart !== undefined && s > w.endTaperStart) {
        const u = smoothstep(w.endTaperStart, w.endS, s)
        base = w.offset + (w.endOffset - w.offset) * u
      }
      return { side: w.side, offset: base + extra }
    }
    return null
  }

  /** Blend on the free side of each rock endpoint, including the wet cliff's exit into the twin gap. */
  outerBoundaryAt(s: number, side: -1 | 1): number {
    if (s > this.spec.ark.glide) return Infinity
    let width = Math.max(this.sampleAt(s).halfWidth + 14, 24)
    for (const span of this.corridors) {
      const edge = clamp(s, span.funnelStart, span.endS)
      const distance = Math.abs(s - edge)
      if (distance < 60) {
        const rock = this.corridorHalfWidthAt(edge)
        width = Math.min(width, rock + (width - rock) * smoothstep(0, 60, distance))
      }
    }
    for (const wall of this.spec.cliffWalls ?? []) {
      if (wall.side !== side) continue
      const edge = clamp(s, wall.funnelStart ?? wall.startS, wall.endS)
      const distance = Math.abs(s - edge)
      if (distance < 60) {
        const rock = this.singleWallAt(edge)!.offset
        width = Math.min(width, rock + (width - rock) * smoothstep(0, 60, distance))
      }
    }
    return width
  }

  toWorld(s: number, lateral = 0, altitude = 0, out = new T.Vector3()): T.Vector3 {
    const f = this.sampleAt(s)
    const groundY = this.surfaceOffsetAt(s, lateral, f.halfWidth)
    return out
      .copy(f.pos)
      .addScaledVector(f.right, lateral)
      .addScaledVector(f.up, groundY + altitude)
  }

  /** Zero-allocation world-to-spline projection with exact ground-surface offset */
  projectWorldInto(p: Vec3, hintS: number, out: ProjectionResult): ProjectionResult {
    const centerIdx = Math.round((clamp(hintS, this.startS, this.endS) - this.startS) / this.step)
    const lo = Math.max(0, centerIdx - 32)
    const hi = Math.min(this.samples.length - 1, centerIdx + 44)

    let bestIdx = centerIdx
    let bestD2 = Infinity
    for (let i = lo; i <= hi; i++) {
      const sp = this.samples[i].pos
      const dx = p.x - sp.x
      const dy = p.y - sp.y
      const dz = p.z - sp.z
      const d2 = dx * dx + dy * dy + dz * dz
      if (d2 < bestD2) {
        bestD2 = d2
        bestIdx = i
      }
    }

    const base = this.samples[bestIdx]
    const dx = p.x - base.pos.x
    const dy = p.y - base.pos.y
    const dz = p.z - base.pos.z
    const ds = dx * base.tangent.x + dy * base.tangent.y + dz * base.tangent.z
    let s = clamp(base.s + ds, this.startS, this.endS)

    // Two local tangent-projection refinement iterations eliminate monotonic-s jitter on tight high-curvature bends.
    let frame = this.sampleAtInto(s, out.frame)
    for (let iter = 0; iter < 2; iter++) {
      const rx0 = p.x - frame.pos.x
      const ry0 = p.y - frame.pos.y
      const rz0 = p.z - frame.pos.z
      const corr = rx0 * frame.tangent.x + ry0 * frame.tangent.y + rz0 * frame.tangent.z
      if (Math.abs(corr) < 1e-4) break
      s = clamp(s + corr, this.startS, this.endS)
      frame = this.sampleAtInto(s, out.frame)
    }

    const rx = p.x - frame.pos.x
    const ry = p.y - frame.pos.y
    const rz = p.z - frame.pos.z
    const lateral = rx * frame.right.x + ry * frame.right.y + rz * frame.right.z
    const rawAlt = rx * frame.up.x + ry * frame.up.y + rz * frame.up.z
    const groundOffset = this.surfaceOffsetAt(s, lateral, frame.halfWidth)

    out.s = s
    out.lateral = lateral
    out.groundOffset = groundOffset
    out.altitude = rawAlt - groundOffset
    return out
  }

  projectWorld(p: Vec3, hintS: number): ProjectionResult {
    return this.projectWorldInto(p, hintS, createEmptyProjection())
  }
}
