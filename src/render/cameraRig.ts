import * as T from 'three'
import { clamp, createEmptyProjection, createEmptySample, smoothstep, type Spline3D } from '../core/spline3d'
import type { CameraView, ComfortMode, SimSnapshot } from '../core/types'

const deg = Math.PI / 180
const wrap = (x: number) => Math.atan2(Math.sin(x), Math.cos(x))

/** Closest the camera may sit to its look-at point (m); keeps the cultivator fully in frame. */
export const MIN_VIEW_DISTANCE = 1.8
/** Closest the camera may sit to the cultivator body centre (m). */
export const MIN_BODY_DISTANCE = 1.5
/** Clearance kept from solid canyon walls and the inner tree-bark arch (m). */
export const WALL_CLEARANCE = 0.85
/** Automatic cinematic yaw speed limit (anti-vertigo). */
export const AUTO_YAW_RATE = 160 * deg
/** Brief carve nudge vs sustained carve three-quarter front view. */
const CARVE_NUDGE_YAW = 26 * deg
const CARVE_FULL_YAW = 135 * deg

export class OdysseyCameraRig {
  readonly camera = new T.PerspectiveCamera(64, 16 / 9, 0.1, 8500)
  private frame = createEmptySample()
  private ahead = createEmptySample()
  private proj = createEmptyProjection()
  private target = new T.Vector3()
  private direction = new T.Vector3()
  private bodyPos = new T.Vector3()
  private tmp = new T.Vector3()
  private obstacleFrame = createEmptySample()
  private back = new T.Vector3()
  private initialized = false
  private lastView: CameraView = 'chase'
  private radius = 5
  private focus = 1
  private roll = 0
  private hold = 0
  private carveHold = 0
  private carveSide = 0
  orbitYaw = 0
  orbitPitch = 0.23
  locked = false

  /** World-space point the lens is aimed at (the cultivator's focus point in third person). */
  get viewTarget(): T.Vector3 {
    return this.target
  }

  reset(clear = false) {
    this.initialized = false
    this.carveHold = 0
    this.carveSide = 0
    if (clear) {
      this.hold = 0
      this.locked = false
    }
  }

  setOrbit(yawRad: number, pitchRad: number) {
    if (!Number.isFinite(yawRad) || !Number.isFinite(pitchRad)) return
    this.orbitYaw = wrap(yawRad)
    this.orbitPitch = clamp(pitchRad, -15 * deg, 38 * deg)
    this.hold = 2.5
  }

  move(yaw: number, pitch: number) {
    this.setOrbit(this.orbitYaw + yaw, this.orbitPitch + pitch)
  }

  toggleLock() {
    this.locked = !this.locked
    this.hold = 2.5
  }

  update(
    snap: SimSnapshot,
    spline: Spline3D,
    view: CameraView,
    comfort: ComfortMode,
    aspect: number,
    dt: number,
    time: number,
  ) {
    const f = spline.sampleAtInto(snap.s, this.frame)
    const finish = snap.phase === 'finish'
    // The finish hero shot is always third person so the cultivator is visible, even from blade view.
    const blade = view === 'blade' && !finish,
      cinema = comfort === 'cinema'
    const manual = this.locked || this.hold > 0
    if (!this.locked && !blade) this.hold = Math.max(0, this.hold - dt)
    const snapView = !this.initialized || view !== this.lastView
    this.initialized = true
    this.lastView = view
    const speed = clamp((snap.speed - 22) / 56)
    const scenic = snap.inChainSpan || snap.overWater
    const ark = spline.spec.ark
    const jump = smoothstep(ark.glide - 20, ark.lip + 30, snap.s) * (1 - smoothstep(ark.deck - 30, ark.deck + 5, snap.s))
    const follow = snapView ? 1 : 1 - Math.exp(-dt * (finish ? 1.65 : 5.5))

    // Carve choreography: a short flick only nudges the camera; a sustained carve glides round to the
    // three-quarter front view. The side is latched so lean flicker cannot flip the camera.
    if (snap.carving && snap.phase === 'run') {
      this.carveHold += dt
      if (!this.carveSide) this.carveSide = snap.lean < 0 ? -1 : 1
    } else {
      this.carveHold = Math.max(0, this.carveHold - dt * 2.5)
      if (this.carveHold === 0) this.carveSide = 0
    }
    const carveBlend = smoothstep(0.35, 1.2, this.carveHold)

    if (!manual) {
      let yaw = 0,
        pitch = 0.23
      if (snap.phase === 'home') {
        if (spline.spec.courseId === 'plunge') {
          yaw = 0.08 + Math.sin(time * 0.28) * 0.06
          pitch = 0.16
        } else {
          yaw = 0.32 + Math.sin(time * 0.31) * 0.14
        }
      } else if (finish) {
        // Choose the inboard side when landing near the right gunwale so the stern railing/pavilion never blocks the face!
        yaw = (snap.lateral > 7.5 ? -138 : 138) * deg
        pitch = -0.092
      } else if (cinema && this.carveSide) {
        yaw = this.carveSide * (CARVE_NUDGE_YAW + (CARVE_FULL_YAW - CARVE_NUDGE_YAW) * carveBlend)
        pitch = 0.2 - 0.07 * carveBlend
      } else if (cinema && scenic) {
        yaw = snap.inChainSpan ? -0.32 : 0.36
        pitch = snap.inChainSpan ? 0.29 : 0.18
      } else if (cinema && jump > 0) {
        // Aim down toward the ship even while climbing the launch ramp.
        pitch = clamp(0.23 + jump * (0.19 + f.pitch), 0.08, 38 * deg)
        yaw = -0.18 * jump
      }
      const dYaw = wrap(yaw - this.orbitYaw) * follow
      const maxStep = AUTO_YAW_RATE * Math.max(0, dt)
      this.orbitYaw = wrap(this.orbitYaw + (snapView ? dYaw : clamp(dYaw, -maxStep, maxStep)))
      this.orbitPitch += (pitch - this.orbitPitch) * follow
    }
    const radius = finish ? 3.6 : manual ? 4.05 : 4.85 + speed * 0.85 + (scenic ? 1.7 : 0) + jump * 5
    this.radius += (radius - this.radius) * follow
    const focus = finish ? -0.13 : manual || snap.carving ? 0.94 : 1.48 + jump * 0.55
    this.focus += (focus - this.focus) * follow
    const cam = this.camera
    const fov = blade
      ? cinema
        ? 82 + speed * 15
        : 74
      : finish
        ? 48
        : manual
          ? 55
          : 60 + (cinema ? speed * 12 + (scenic ? 8 : 0) + jump * 5 : 0)
    cam.aspect = aspect
    cam.fov += (fov - cam.fov) * follow
    cam.updateProjectionMatrix()
    cam.position.copy(snap.pos)
    this.bodyPos.set(snap.pos.x, snap.pos.y, snap.pos.z)
    if (blade) {
      cam.position.addScaledVector(f.up, 0.46).addScaledVector(f.tangent, 0.3)
      const ahead = spline.sampleAtInto(snap.s + 24, this.ahead)
      this.target
        .copy(ahead.pos)
        .addScaledVector(ahead.right, snap.lateral * 0.65)
        .addScaledVector(ahead.up, 1.4)
    } else {
      this.target.copy(snap.pos).addScaledVector(f.up, this.focus)
      if (!manual && !finish && cinema) this.target.addScaledVector(f.up, jump * 1.72)
      if (snap.phase === 'home' && !manual) this.target.addScaledVector(f.right, -1.24).addScaledVector(f.up, 0.46)
      const horizontal = this.radius * Math.cos(this.orbitPitch)
      const side = horizontal * Math.sin(this.orbitYaw)
      cam.position
        .copy(snap.pos)
        .addScaledVector(f.up, this.focus)
        .addScaledVector(f.right, side)
        .addScaledVector(f.tangent, -horizontal * Math.cos(this.orbitYaw))
        .addScaledVector(f.up, Math.max(0.2 - snap.altitude - this.focus, this.radius * Math.sin(this.orbitPitch)))
      this.constrain(cam.position, f, spline, snap.s, snap)
    }
    const shake = snap.phase === 'run' && cinema ? speed * 0.014 + snap.impactShake * 0.16 : 0
    cam.position.addScaledVector(f.right, shake * Math.sin(time * 89))
    // Shake must never push the lens back through bark, rock, deck rails, or inside minimum distance.
    if (!blade) this.constrain(cam.position, f, spline, snap.s, snap)
    this.roll += ((cinema ? -0.27 : -0.08) * snap.lean - this.roll) * follow
    this.direction.subVectors(this.target, cam.position).normalize()
    cam.up.copy(f.up).applyAxisAngle(this.direction, this.roll)
    cam.lookAt(this.target)
    cam.updateMatrixWorld()
  }

  /**
   * Full obstacle constraint for the segment look-at -> camera:
   *  1. push clear of obstacles & keep the lens inside canyon walls / tree arch / deck rails,
   *  2. enforce minimum viewing distances (MIN_VIEW_DISTANCE = 1.8m, MIN_BODY_DISTANCE = 1.5m),
   *  3. re-verify walls, obstacles and distances jointly so no step violates another.
   */
  private constrain(
    cam: T.Vector3,
    f: { tangent: T.Vector3; up: T.Vector3 },
    spline: Spline3D,
    sHint: number,
    snap: SimSnapshot,
  ) {
    this.avoidOutcrops(cam, spline, sHint)
    this.clampToWalls(cam, spline, sHint, snap)
    if (this.keepDistance(cam, f)) {
      cam.addScaledVector(f.up, 0.3)
      this.avoidOutcrops(cam, spline, sHint)
      this.clampToWalls(cam, spline, sHint, snap)
      this.keepDistance(cam, f)
    }
  }

  // Keep the entire sightline on the rider side of a tangent plane to the
  // obstacle footprint. Ease the lens upward as the horizontal arm shortens.
  private avoidOutcrops(cam: T.Vector3, spline: Spline3D, s: number) {
    for (const site of spline.spec.obstacles) {
      if (Math.abs(site.s - s) > 14) continue
      const f = spline.sampleAtInto(site.s, this.obstacleFrame)
      const radial = this.tmp.subVectors(this.target, f.pos).addScaledVector(f.right, -site.lateral)
      const height = radial.dot(f.up)
      if (height > site.height + 1.5) continue
      radial.addScaledVector(f.up, -height)
      const distance = radial.length()
      if (distance < 0.001) continue
      radial.divideScalar(distance)
      const arm = this.back.subVectors(cam, this.target)
      const intrusion = site.radius + 0.65 - distance - radial.dot(arm)
      if (intrusion <= 0) continue
      cam.addScaledVector(radial, intrusion)
      const lift = 1 - smoothstep(0, 3.8, cam.distanceTo(this.target))
      cam.addScaledVector(f.up, lift * 3.6)
    }
  }

  private clampToWalls(cam: T.Vector3, spline: Spline3D, sHint: number, snap: SimSnapshot) {
    const proj = spline.projectWorldInto(cam, sHint, this.proj)
    const frame = proj.frame
    // Keep finish / on-deck camera strictly inboard of the ship's stern railings, pavilions & aft main hall.
    if (snap.phase === 'finish' && frame.isDeck) {
      const deckLimit = spline.spec.ark.width / 2 - 0.6
      const clampedX = clamp(proj.lateral, -deckLimit, deckLimit)
      if (clampedX !== proj.lateral) cam.addScaledVector(frame.right, clampedX - proj.lateral)
      const maxDeckS = spline.spec.ark.deck + 110.5
      if (proj.s > maxDeckS) cam.addScaledVector(frame.tangent, maxDeckS - proj.s)
      return
    }
    const singleWall = spline.singleWallAt(proj.s)
    if (singleWall) {
      const limit = singleWall.offset - WALL_CLEARANCE
      if (singleWall.side < 0 && proj.lateral < -limit) {
        cam.addScaledVector(frame.right, -limit - proj.lateral)
      } else if (singleWall.side > 0 && proj.lateral > limit) {
        cam.addScaledVector(frame.right, limit - proj.lateral)
      }
    }
    const wall = spline.corridorHalfWidthAt(proj.s)
    if (!Number.isFinite(wall)) return
    const rawAlt = proj.altitude + proj.groundOffset
    let x = proj.lateral
    let y = rawAlt
    const tree = spline.spec.giantTrees.find((t) => Math.abs(proj.s - t.s) <= t.halfLen + 1)
    const limit = wall - WALL_CLEARANCE
    x = clamp(x, -limit, limit)
    if (tree) {
      // Arch centre sits 0.5 m above the spline; straight bark sides below it, circular vault above.
      const archR = tree.radius - WALL_CLEARANCE
      if (y > 0.5) {
        const r = Math.hypot(x, y - 0.5)
        if (r > archR) {
          x = (x * archR) / r
          y = 0.5 + ((y - 0.5) * archR) / r
        }
      }
    }
    const dx = x - proj.lateral
    const dy = y - rawAlt
    if (dx !== 0) cam.addScaledVector(frame.right, dx)
    if (dy !== 0) cam.addScaledVector(frame.up, dy)
  }

  /** Back the camera off along the lane until both minimum distances hold. Returns true if it moved. */
  private keepDistance(cam: T.Vector3, f: { tangent: T.Vector3 }) {
    let moved = false
    this.back.copy(f.tangent).negate()
    for (const [center, min] of [
      [this.target, MIN_VIEW_DISTANCE],
      [this.bodyPos, MIN_BODY_DISTANCE],
    ] as const) {
      this.tmp.subVectors(cam, center)
      const c = this.tmp.lengthSq() - min * min
      if (c >= 0) continue
      const b = this.tmp.dot(this.back)
      // Solve |d + back * t| = min for the smallest t >= 0.
      const t = -b + Math.sqrt(Math.max(0, b * b - c))
      cam.addScaledVector(this.back, t)
      moved = true
    }
    return moved
  }
}
