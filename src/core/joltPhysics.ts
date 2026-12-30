import { obstacleGeometry } from './obstacles'
import type JoltTypes from 'jolt-physics'
import { Spline3D, createEmptyProjection, createEmptySample } from './spline3d'
import type { Vec3 } from './types'

export interface ContactReport {
  grounded: boolean
  justJumped: boolean
  wallScrape: number // 0..1 intensity
  hardImpact: number // 0..1 intensity
}

export interface RacerBodyHandle {
  readonly id: number
  reset(pos: Vec3, vel: Vec3, keepHandsOff?: boolean): void
}

export interface RacerStepResult {
  pos: Vec3
  vel: Vec3
  s: number
  lateral: number
  altitude: number
  forwardSpeed: number
  contact: ContactReport
}

export function createEmptyStepResult(): RacerStepResult {
  return {
    pos: { x: 0, y: 0, z: 0 },
    vel: { x: 0, y: 0, z: 0 },
    s: 0,
    lateral: 0,
    altitude: 0,
    forwardSpeed: 0,
    contact: { grounded: true, justJumped: false, wallScrape: 0, hardImpact: 0 },
  }
}

/**
 * Multi-body batched physics contract (ADR-0001 & ADR-0004):
 * Supports 1 solo player in Stage 1 AND 16+ simultaneous colliding cultivators in Stage 2!
 * Caller runs:
 *   1. applyRacerControls(handle, ...) for every racer
 *   2. stepWorld(dt) ONCE per 120 Hz tick
 *   3. readRacerPostStep(handle, ..., out) for every racer
 */
export interface HoverPhysicsBackend {
  readonly isJolt: boolean
  readonly bodyCount: number
  createRacer(pos: Vec3, vel: Vec3): RacerBodyHandle
  applyRacerControls(
    handle: RacerBodyHandle,
    dt: number,
    spline: Spline3D,
    hintS: number,
    steer: number,
    targetSpeed: number,
    carving: boolean,
    jumpQueued: boolean,
  ): void
  stepWorld(dt: number): void
  readRacerPostStep(handle: RacerBodyHandle, dt: number, spline: Spline3D, out: RacerStepResult): RacerStepResult
  dispose(): void
}

interface RacerMeta {
  joltId: JoltTypes.BodyID
  pos: Vec3
  vel: Vec3
  expectedVel: Vec3
  hintS: number
  coyoteTimer: number
  jumpBufferTimer: number
  jumpGraceTimer: number
  impactCooldown: number
  impactDrag: number
  noSteerTimer: number
  justJumpedThisTick: boolean
}

const LAYER_STATIC = 0
const LAYER_DYNAMIC = 1

let cachedJoltPromise: Promise<typeof JoltTypes> | null = null

async function getJoltModule(): Promise<typeof JoltTypes> {
  if (!cachedJoltPromise) {
    cachedJoltPromise = import('jolt-physics').then((mod) => mod.default())
  }
  return cachedJoltPromise
}

/**
 * Genuine Jolt Physics WASM World (ADR-0001):
 * - Dynamic CapsuleShape(0.45, 0.52) per racer with CCD (EMotionQuality_LinearCast) & locked rotation DOFs
 * - True multi-body batched stepping (applyRacerControls -> single stepWorld -> readRacerPostStep)
 * - World-space collision impulse detection (zero phantom collisions on curves/act seams!)
 * - Cooldown-gated discrete slowdown (-14% scrape / -40% hard impact) + smooth sustained wall friction
 * - Zero per-frame WASM heap leaks + safe idempotent dispose()
 */
export class JoltPhysicsWorld implements HoverPhysicsBackend {
  readonly isJolt = true
  private jolt: JoltTypes.JoltInterface
  private bodyInterface: JoltTypes.BodyInterface
  private staticIds: JoltTypes.BodyID[] = []
  private racers: RacerMeta[] = []
  private disposed = false

  // Reusable scratch objects (zero per-frame heap allocation in JS or WASM!)
  private tmpPos: JoltTypes.RVec3
  private tmpVel: JoltTypes.Vec3
  private tmpForce: JoltTypes.Vec3
  private tmpImpulse: JoltTypes.Vec3
  private tmpQuat: JoltTypes.Quat
  private scratchProj = createEmptyProjection()
  private nextFrame = createEmptySample()
  private scratchPost = createEmptyProjection()
  private capsuleShape: JoltTypes.CapsuleShape

  constructor(
    private J: typeof JoltTypes,
    spline: Spline3D,
  ) {
    const objectFilter = new J.ObjectLayerPairFilterTable(2)
    objectFilter.EnableCollision(LAYER_STATIC, LAYER_DYNAMIC)
    objectFilter.EnableCollision(LAYER_DYNAMIC, LAYER_DYNAMIC)

    const bp0 = new J.BroadPhaseLayer(0)
    const bp1 = new J.BroadPhaseLayer(1)
    const bpInterface = new J.BroadPhaseLayerInterfaceTable(2, 2)
    bpInterface.MapObjectToBroadPhaseLayer(LAYER_STATIC, bp0)
    bpInterface.MapObjectToBroadPhaseLayer(LAYER_DYNAMIC, bp1)
    J.destroy(bp0)
    J.destroy(bp1)

    const objVsBp = new J.ObjectVsBroadPhaseLayerFilterTable(bpInterface, 2, objectFilter, 2)
    const settings = new J.JoltSettings()
    settings.mMaxBodies = 4096
    settings.mMaxBodyPairs = 8192
    settings.mMaxContactConstraints = 4096
    settings.mObjectLayerPairFilter = objectFilter
    settings.mBroadPhaseLayerInterface = bpInterface
    settings.mObjectVsBroadPhaseLayerFilter = objVsBp

    this.jolt = new J.JoltInterface(settings)
    J.destroy(settings)
    // JoltInterface takes ownership of objectFilter/bpInterface/objVsBp and frees them on J.destroy(this.jolt).

    const sys = this.jolt.GetPhysicsSystem()
    const zeroG = new J.Vec3(0, 0, 0)
    sys.SetGravity(zeroG)
    J.destroy(zeroG)
    this.bodyInterface = sys.GetBodyInterface()

    this.tmpPos = new J.RVec3(0, 0, 0)
    this.tmpVel = new J.Vec3(0, 0, 0)
    this.tmpForce = new J.Vec3(0, 0, 0)
    this.tmpImpulse = new J.Vec3(0, 0, 0)
    this.tmpQuat = new J.Quat(0, 0, 0, 1)

    // Explicit Jolt refcount so shared CapsuleShape outlives individual bodies and frees cleanly on dispose()
    this.capsuleShape = new J.CapsuleShape(0.45, 0.52)
    this.capsuleShape.AddRef()

    this.buildStaticWorldColliders(spline)
  }

  get bodyCount() {
    return this.racers.length
  }

  private addStaticBox(
    cx: number,
    cy: number,
    cz: number,
    qx: number,
    qy: number,
    qz: number,
    qw: number,
    hx: number,
    hy: number,
    hz: number,
  ) {
    const J = this.J
    const halfExt = new J.Vec3(hx, hy, hz)
    const shape = new J.BoxShape(halfExt)
    J.destroy(halfExt)
    const p = new J.RVec3(cx, cy, cz)
    const q = new J.Quat(qx, qy, qz, qw)
    const wcs = new J.BodyCreationSettings(shape, p, q, J.EMotionType_Static, LAYER_STATIC)
    wcs.mRestitution = 0.24
    wcs.mFriction = 0.12
    const rawId = this.bodyInterface.CreateAndAddBody(wcs, J.EActivation_DontActivate)
    this.staticIds.push(new J.BodyID(rawId.GetIndexAndSequenceNumber()))
    J.destroy(wcs)
    J.destroy(p)
    J.destroy(q)
    // Do NOT call J.destroy(shape) — Jolt's RefConst<Shape> owns BoxShape and frees it on DestroyBody().
  }

  private buildStaticWorldColliders(spline: Spline3D) {
    const J = this.J
    for (const site of spline.spec.obstacles) {
      const geo = obstacleGeometry(spline, site)
      const pos = geo.getAttribute('position')
      const index = geo.getIndex()!
      const faces = new J.TriangleList()
      faces.resize(index.count / 3)
      for (let i = 0; i < index.count; i++) {
        const k = index.getX(i)
        const v = faces.at(Math.floor(i / 3)).get_mV(i % 3)
        v.x = pos.getX(k)
        v.y = pos.getY(k)
        v.z = pos.getZ(k)
      }
      const settings = new J.MeshShapeSettings(faces)
      J.destroy(faces)
      geo.dispose()
      const result = settings.Create()
      try {
        if (!result.IsValid()) throw new Error('Invalid rock mesh at ' + site.s)
        const body = new J.BodyCreationSettings(result.Get(), this.tmpPos, this.tmpQuat, J.EMotionType_Static, LAYER_STATIC)
        body.mFriction = 0.16
        const id = this.bodyInterface.CreateAndAddBody(body, J.EActivation_DontActivate)
        this.staticIds.push(new J.BodyID(id.GetIndexAndSequenceNumber()))
        J.destroy(body)
      } finally {
        J.destroy(result)
        J.destroy(settings)
      }
    }

    // 1. Colossal Giant Tree Hollows: lower side bark walls + 9-segment circular vault matching the visual arch!
    for (const tree of spline.spec.giantTrees) {
      const f = spline.sampleAt(tree.s)
      const q = frameToQuat(f.right, f.up, f.tangent)
      const sideHalfX = 4.2
      const sideOffset = tree.radius + sideHalfX
      for (const side of [-1, 1]) {
        const wp = f.pos
          .clone()
          .addScaledVector(f.right, side * sideOffset)
          .addScaledVector(f.up, 0.25)
        this.addStaticBox(wp.x, wp.y, wp.z, q.x, q.y, q.z, q.w, sideHalfX, 1.5, tree.halfLen)
      }
      // Circular vault tangent boxes around centre (0, 0.5) with radius = tree.radius (matches visual arch!)
      const archCenter = f.pos.clone().addScaledVector(f.up, 0.5)
      const archThick = 1.6
      const segs = 9
      for (let k = 0; k < segs; k++) {
        const ang = ((k + 0.5) / segs) * Math.PI
        const ca = Math.cos(ang),
          sa = Math.sin(ang)
        const n = f.right.clone().multiplyScalar(ca).addScaledVector(f.up, sa).normalize()
        const tArch = f.right.clone().multiplyScalar(-sa).addScaledVector(f.up, ca).normalize()
        const qa = frameToQuat(n, tArch, f.tangent)
        const halfArc = tree.radius * Math.tan(Math.PI / (2 * segs)) + 0.35
        const wp = archCenter.clone().addScaledVector(n, tree.radius + archThick)
        this.addStaticBox(wp.x, wp.y, wp.z, qa.x, qa.y, qa.z, qa.w, archThick, halfArc, tree.halfLen)
      }
    }

    // A single inner face per side, cut exactly at rock/wind seams. Overlap just the
    // chord ends so the capsule slides across the joints even when banking.
    for (const { start, end, side, open } of spline.boundaries) {
      for (let s = start; s < end; s += 6) {
        const sEnd = Math.min(s + 6, end)
        const a = spline.sampleAt(s), b = spline.sampleAt(sEnd)
        if (a.isTreeHollow && b.isTreeHollow) continue
        const p = a.pos.addScaledVector(a.right, side * spline.outerBoundaryAt(s, side))
        const q = b.pos.addScaledVector(b.right, side * spline.outerBoundaryAt(sEnd, side))
        const dir = q.clone().sub(p).normalize()
        const right = dir.clone().cross(a.up.add(b.up)).normalize()
        const up = right.clone().cross(dir)
        const rot = frameToQuat(right, up, dir)
        const halfThick = open ? 1.8 : 2.4
        const halfLen = p.distanceTo(q) / 2 + (sEnd === spline.spec.ark.glide - 8 ? 0 : 0.15)
        const center = p.lerp(q, 0.5).addScaledVector(right, side * halfThick).addScaledVector(up, 5.5)
        this.addStaticBox(center.x, center.y, center.z, rot.x, rot.y, rot.z, rot.w, halfThick, open ? 12 : 9, halfLen)
      }
    }
    const { deck, length, width } = spline.spec.ark
    const center = spline.sampleAt(deck + length / 2).pos
    this.addStaticBox(center.x, spline.deckElevation - 1, center.z, 0, 0, 0, 1, width / 2, 1, length / 2)
    // Gentle wedge below the deck's leading edge: a low entry meets a 8.5 degree ramp that rises flush
    // into the deck surface instead of a vertical step (the deck heads along -Z, so the edge is at +Z).
    const runLen = 16,
      drop = 2.4,
      thick = 0.6
    const theta = Math.atan2(drop, runLen)
    const frontZ = center.z + length / 2
    const slopeLen = Math.hypot(runLen, drop)
    const nY = Math.cos(theta),
      nZ = Math.sin(theta)
    const mid = { y: spline.deckElevation - drop / 2, z: frontZ + runLen / 2 }
    this.addStaticBox(
      center.x,
      mid.y - nY * thick,
      mid.z - nZ * thick,
      Math.sin(theta / 2),
      0,
      0,
      Math.cos(theta / 2),
      width / 2 + 1,
      thick,
      slopeLen / 2,
    )
  }

  createRacer(pos: Vec3, vel: Vec3): RacerBodyHandle {
    const J = this.J
    const p = new J.RVec3(pos.x, pos.y, pos.z)
    const q = new J.Quat(0, 0, 0, 1)
    const bcs = new J.BodyCreationSettings(this.capsuleShape, p, q, J.EMotionType_Dynamic, LAYER_DYNAMIC)
    bcs.mMotionQuality = J.EMotionQuality_LinearCast // Continuous Collision Detection (zero 300 km/h tunneling!)
    bcs.mAllowedDOFs = J.EAllowedDOFs_TranslationX | J.EAllowedDOFs_TranslationY | J.EAllowedDOFs_TranslationZ
    bcs.mOverrideMassProperties = J.EOverrideMassProperties_CalculateInertia
    bcs.mMassPropertiesOverride.mMass = 1.0
    bcs.mRestitution = 0.25
    bcs.mFriction = 0.12
    bcs.mLinearDamping = 0.015
    const rawId = this.bodyInterface.CreateAndAddBody(bcs, J.EActivation_Activate)
    const joltId = new J.BodyID(rawId.GetIndexAndSequenceNumber())
    J.destroy(bcs)
    J.destroy(p)
    J.destroy(q)

    this.tmpVel.Set(vel.x, vel.y, vel.z)
    this.bodyInterface.SetLinearVelocity(joltId, this.tmpVel)

    const idx = this.racers.length
    this.racers.push({
      joltId,
      pos: { ...pos },
      vel: { ...vel },
      expectedVel: { ...vel },
      hintS: 0,
      coyoteTimer: 0.14,
      jumpBufferTimer: 0,
      jumpGraceTimer: 0,
      impactCooldown: 0,
      impactDrag: 0,
      noSteerTimer: 0,
      justJumpedThisTick: false,
    })

    return {
      id: idx,
      reset: (rp, rv, keepHandsOff = false) => this.resetRacer(idx, rp, rv, keepHandsOff),
    }
  }

  private resetRacer(idx: number, pos: Vec3, vel: Vec3, keepHandsOff = false) {
    const m = this.racers[idx]
    if (!m || this.disposed) return
    m.pos.x = pos.x
    m.pos.y = pos.y
    m.pos.z = pos.z
    m.vel.x = vel.x
    m.vel.y = vel.y
    m.vel.z = vel.z
    m.expectedVel.x = vel.x
    m.expectedVel.y = vel.y
    m.expectedVel.z = vel.z
    m.coyoteTimer = 0.14
    m.jumpBufferTimer = 0
    m.jumpGraceTimer = 0
    m.impactCooldown = 0
    m.impactDrag = 0
    if (!keepHandsOff) m.noSteerTimer = 0
    m.justJumpedThisTick = false

    this.tmpPos.Set(pos.x, pos.y, pos.z)
    this.tmpVel.Set(vel.x, vel.y, vel.z)
    this.tmpQuat.Set(0, 0, 0, 1)
    this.bodyInterface.SetPositionAndRotation(m.joltId, this.tmpPos, this.tmpQuat, this.J.EActivation_Activate)
    this.bodyInterface.SetLinearVelocity(m.joltId, this.tmpVel)
  }

  applyRacerControls(
    handle: RacerBodyHandle,
    dt: number,
    spline: Spline3D,
    hintS: number,
    steer: number,
    targetSpeed: number,
    carving: boolean,
    jumpQueued: boolean,
  ) {
    const m = this.racers[handle.id]
    const id = m.joltId
    m.hintS = hintS
    m.justJumpedThisTick = false
    m.impactCooldown = Math.max(0, m.impactCooldown - dt)

    const pRaw = this.bodyInterface.GetPosition(id)
    const vRaw = this.bodyInterface.GetLinearVelocity(id)
    m.pos.x = pRaw.GetX()
    m.pos.y = pRaw.GetY()
    m.pos.z = pRaw.GetZ()
    m.vel.x = vRaw.GetX()
    m.vel.y = vRaw.GetY()
    m.vel.z = vRaw.GetZ()

    const proj = spline.projectWorldInto(m.pos, hintS, this.scratchProj)
    const f = proj.frame

    const vFwd = m.vel.x * f.tangent.x + m.vel.y * f.tangent.y + m.vel.z * f.tangent.z
    const vLat = m.vel.x * f.right.x + m.vel.y * f.right.y + m.vel.z * f.right.z
    const vUp = m.vel.x * f.up.x + m.vel.y * f.up.y + m.vel.z * f.up.z

    // Update coyote, jump-buffer & jump-grace timers
    if (jumpQueued) m.jumpBufferTimer = 0.12
    else m.jumpBufferTimer = Math.max(0, m.jumpBufferTimer - dt)
    m.jumpGraceTimer = Math.max(0, m.jumpGraceTimer - dt)

    const isNearGround = !f.isChainSpan && !f.isGlide && proj.altitude <= 1.25 && m.jumpGraceTimer <= 0
    if (isNearGround) m.coyoteTimer = 0.14
    else m.coyoteTimer = Math.max(0, m.coyoteTimer - dt)

    let jumpBoostUp = 0
    if (!f.isGlide && !f.isDeck && m.jumpBufferTimer > 0 && m.coyoteTimer > 0) {
      // Compensate downward velocity during coyote jump so apex is always crisp & consistent!
      jumpBoostUp = 13.2 + Math.max(0, -vUp)
      this.tmpImpulse.Set(f.up.x * jumpBoostUp, f.up.y * jumpBoostUp, f.up.z * jumpBoostUp)
      this.bodyInterface.AddImpulse(id, this.tmpImpulse)
      m.jumpBufferTimer = 0
      m.coyoteTimer = 0
      m.jumpGraceTimer = 0.26
      m.justJumpedThisTick = true
    }

    // Evaluate canHover AFTER jump trigger so tick-0 hover spring never fights the jump impulse!
    const canHover = !f.isChainSpan && m.jumpGraceTimer <= 0 && vUp <= 2.2

    // 1. Forward thrust along 3D spline tangent (steeper gravity rush on wingsuit plunge slopes!)
    const isPlunge = spline.spec.courseId === 'plunge'
    const slopeAssist = -Math.sin(f.pitch) * (isPlunge ? 13.5 : 8.5)
    // Momentum takes time to rebuild after an impact. Repeated rubbing maintains drag.
    m.impactDrag = Math.max(0, m.impactDrag - dt)
    if (m.impactDrag > 0 && !f.isDeck && !f.isGlide) targetSpeed = Math.max(16, targetSpeed * (1 - 0.65 * m.impactDrag))
    const accelRate = targetSpeed > vFwd ? (isPlunge ? 4.4 : 3.8) : 3.4
    const fFwd = (targetSpeed - vFwd) * (f.isDeck ? 30 : accelRate) + slopeAssist
    // Only the vertical cushion anticipates slope changes. Lateral acceleration
    // comes from the rider and drag on existing slip. Tight turns need S+A/D.
    const next = spline.sampleAtInto(proj.s + 0.5, this.nextFrame)
    const turn = 2 * vFwd * vFwd
    const missed = proj.s >= spline.spec.ark.deck && !spline.overDeck(proj.s, proj.lateral)
    if (Math.abs(steer) > 0.05 || carving || f.isDeck || f.isGlide) m.noSteerTimer = 0
    else m.noSteerTimer += dt
    // Sustained zero steering relaxes lateral grip, letting inertia carry the rider into the outer bends.
    const handsOffDelay = isPlunge ? 1.6 : 4.6
    const handsOff = Math.min(1, Math.max(0, (m.noSteerTimer - handsOffDelay) / 1.2))
    const passiveGrip = 2.45 * (1 - handsOff) + (isPlunge ? 0.06 : 0.12) * handsOff
    const grip = carving ? (isPlunge ? 11.5 : 9) : f.isGlide ? 4 : f.isDeck ? 1 / dt : passiveGrip
    const inputSpeed = steer * (carving ? (isPlunge ? 26 : 22) : isPlunge ? 21 : 17.5) * (m.jumpGraceTimer > 0 ? 0.72 : 1)
    // Once past the bow the brakes damp sideways speed without changing the selected landing line.
    // A slight miss glides cleanly outward off the beveled gunwale so it never clips hull trim or stern railings.
    const halfDeck = spline.spec.ark.width / 2
    const outwardSide = proj.lateral >= 0 ? 1 : -1
    const nearHullMiss = missed && Math.abs(proj.lateral) < halfDeck + 2.8
    const desiredLat = nearHullMiss
      ? outwardSide * Math.max(Math.abs(vLat), 9.5)
      : missed && proj.lateral * vLat > 0
        ? vLat
        : f.isDeck
          ? 0
          : inputSpeed
    const fLat = (desiredLat - vLat) * (nearHullMiss ? 14 : grip)

    // 3. Hover cushion vs graceful Celestial Iron-Chain glide vs ballistic jump arc
    let fUp = 0
    if (missed) {
      fUp = -23.5
    } else if (f.isGlide) {
      const target = spline.glideAltitudeAt(proj.s)
      const liftRate = spline.glideAltitudeRateAt(proj.s) * vFwd
      fUp = (target - proj.altitude) * 65 + (liftRate - vUp) * 15
    } else if (f.isDeck) {
      fUp = (1.02 - proj.altitude) * 100 - vUp * 20
    } else if (f.isChainSpan) {
      fUp = (2.3 - proj.altitude) * 14.0 - vUp * 4.5
    } else if (canHover && proj.altitude < 1.38) {
      const targetAlt = f.isWaterStream ? 0.56 : 0.72
      fUp = (targetAlt - proj.altitude) * 76.0 - vUp * 14.5
    } else {
      fUp = -23.5
    }

    // During the steep plunge the flight frame rotates rapidly even within jump grace.
    if (isPlunge || m.jumpGraceTimer <= 0 || f.isGlide) fUp += turn * next.tangent.dot(f.up)
    if (!f.isGlide && !f.isDeck && proj.altitude > 5) {
      fUp -= (proj.altitude - 5) * 65 + Math.max(0, vUp) * 12
    }

    const ax = f.tangent.x * fFwd + f.right.x * fLat + f.up.x * fUp
    const ay = f.tangent.y * fFwd + f.right.y * fLat + f.up.y * fUp
    const az = f.tangent.z * fFwd + f.right.z * fLat + f.up.z * fUp

    this.tmpForce.Set(ax, ay, az)
    this.bodyInterface.AddForce(id, this.tmpForce, this.J.EActivation_Activate)

    // Store world-space expected post-step velocity for exact frame-independent collision impulse detection!
    m.expectedVel.x = m.vel.x + f.up.x * jumpBoostUp + ax * dt
    m.expectedVel.y = m.vel.y + f.up.y * jumpBoostUp + ay * dt
    m.expectedVel.z = m.vel.z + f.up.z * jumpBoostUp + az * dt
  }

  stepWorld(dt: number) {
    this.jolt.Step(dt, 1)
  }

  readRacerPostStep(handle: RacerBodyHandle, dt: number, spline: Spline3D, out: RacerStepResult): RacerStepResult {
    const m = this.racers[handle.id]
    const id = m.joltId

    const pAfter = this.bodyInterface.GetPosition(id)
    const vAfter = this.bodyInterface.GetLinearVelocity(id)
    m.pos.x = pAfter.GetX()
    m.pos.y = pAfter.GetY()
    m.pos.z = pAfter.GetZ()
    m.vel.x = vAfter.GetX()
    m.vel.y = vAfter.GetY()
    m.vel.z = vAfter.GetZ()

    const post = spline.projectWorldInto(m.pos, m.hintS, this.scratchPost)
    const nf = post.frame
    let wallScrape = 0
    let hardImpact = 0

    // Measure REAL world-space Jolt collision impulse (immune to spline curvature & act seams!)
    const dvx = m.vel.x - m.expectedVel.x
    const dvy = m.vel.y - m.expectedVel.y
    const dvz = m.vel.z - m.expectedVel.z
    const dvMag = Math.hypot(dvx, dvy, dvz)
    const dvFwd = -(dvx * nf.tangent.x + dvy * nf.tangent.y + dvz * nf.tangent.z)
    const dvLat = Math.abs(dvx * nf.right.x + dvy * nf.right.y + dvz * nf.right.z)
    const postFwd = m.vel.x * nf.tangent.x + m.vel.y * nf.tangent.y + m.vel.z * nf.tangent.z

    const incoming = Math.max(0, postFwd + dvFwd)
    // A positive forward impulse (dvFwd < -1.5) is a shove from a faster body behind us (rear-end hit),
    // not a wall scrape: the front racer keeps (and benefits from) the momentum it was given.
    const pushedForward = dvFwd < -1.5
    // The deck's upward support impulse belongs to touchdown. Keep lateral
    // and longitudinal impulses from competing capsules independently observable.
    const deckSupport = nf.isDeck && dvy > 0 && Math.hypot(dvx, dvz) < 1.75
    if (!deckSupport && dvMag > 1.75 && !(pushedForward && dvLat <= 9.5)) {
      let keepFwd: number
      if (pushedForward) {
        // Violent sideways shove from behind: report the hit but never remove the forward push.
        hardImpact = Math.min(1, dvLat / 22)
        keepFwd = postFwd
      } else if (m.impactCooldown > 0) {
        wallScrape = 0.35
        keepFwd = Math.max(15, postFwd * Math.exp(-0.55 * dt))
        // Pinched against a rock: redirect blocked thrust into a bounded slide up
        // the face and toward its open side. A rear-end push never enters this branch.
        if (postFwd < 4 && dvFwd > 7.5) {
          const rock = spline.spec.obstacles.find(o =>
            Math.abs(post.s - o.s) < o.radius + 1 && Math.abs(post.lateral - o.lateral) < o.radius * 1.25 + 1)
          if (rock) {
            const side = -Math.sign(rock.lateral)
            const lift = Math.max(0, 6 - nf.up.dot(m.vel))
            const slip = side * Math.max(0, 6 - side * nf.right.dot(m.vel))
            m.vel.x += nf.up.x * lift + nf.right.x * slip
            m.vel.y += nf.up.y * lift + nf.right.y * slip
            m.vel.z += nf.up.z * lift + nf.right.z * slip
          }
        }
      } else if (dvFwd > 7.5 || dvLat > 9.5) {
        hardImpact = Math.min(1, Math.max(dvFwd, dvLat) / 22)
        keepFwd = Math.max(10, incoming * (0.65 - hardImpact * 0.095))
      } else {
        wallScrape = Math.min(1, dvMag / 7.5)
        keepFwd = Math.max(12, incoming * (0.89 - wallScrape * 0.06))
      }
      // Re-arm only after separation. Retain the solved lateral and vertical impulse.
      if (!pushedForward) m.impactDrag = Math.max(m.impactDrag, hardImpact ? 1 : 0.56)
      m.impactCooldown = hardImpact ? 0.24 : 0.22
      const delta = keepFwd - postFwd
      m.vel.x += nf.tangent.x * delta
      m.vel.y += nf.tangent.y * delta
      m.vel.z += nf.tangent.z * delta
      this.tmpVel.Set(m.vel.x, m.vel.y, m.vel.z)
      this.bodyInterface.SetLinearVelocity(id, this.tmpVel)
    }

    // Soft ground safety floor (prevents clipping beneath terrain mesh)
    let alt = post.altitude
    const offDeck = post.s >= spline.spec.ark.deck && !spline.overDeck(post.s, post.lateral)
    if (!offDeck && !nf.isChainSpan && alt < 0.24) {
      const push = 0.24 - alt
      m.pos.x += nf.up.x * push
      m.pos.y += nf.up.y * push
      m.pos.z += nf.up.z * push
      const vn = m.vel.x * nf.up.x + m.vel.y * nf.up.y + m.vel.z * nf.up.z
      if (vn < 0) {
        m.vel.x -= nf.up.x * vn
        m.vel.y -= nf.up.y * vn
        m.vel.z -= nf.up.z * vn
      }
      this.tmpPos.Set(m.pos.x, m.pos.y, m.pos.z)
      this.tmpVel.Set(m.vel.x, m.vel.y, m.vel.z)
      this.tmpQuat.Set(0, 0, 0, 1)
      this.bodyInterface.SetPositionAndRotation(id, this.tmpPos, this.tmpQuat, this.J.EActivation_Activate)
      this.bodyInterface.SetLinearVelocity(id, this.tmpVel)
      alt = 0.24
    }

    const fwdSpeed = Math.max(0, m.vel.x * nf.tangent.x + m.vel.y * nf.tangent.y + m.vel.z * nf.tangent.z)
    out.pos.x = m.pos.x
    out.pos.y = m.pos.y
    out.pos.z = m.pos.z
    out.vel.x = m.vel.x
    out.vel.y = m.vel.y
    out.vel.z = m.vel.z
    out.s = post.s
    out.lateral = post.lateral
    out.altitude = alt
    out.forwardSpeed = fwdSpeed
    out.contact.grounded = !offDeck && !nf.isGlide && !nf.isChainSpan && alt <= 1.25 && m.jumpGraceTimer <= 0
    out.contact.justJumped = m.justJumpedThisTick
    out.contact.wallScrape = wallScrape
    out.contact.hardImpact = hardImpact
    return out
  }

  dispose() {
    if (this.disposed) return
    this.disposed = true
    const J = this.J
    for (const id of this.staticIds) {
      this.bodyInterface.RemoveBody(id)
      this.bodyInterface.DestroyBody(id)
      J.destroy(id)
    }
    this.staticIds.length = 0
    for (const m of this.racers) {
      this.bodyInterface.RemoveBody(m.joltId)
      this.bodyInterface.DestroyBody(m.joltId)
      J.destroy(m.joltId)
    }
    this.racers.length = 0
    this.capsuleShape.Release()
    J.destroy(this.tmpPos)
    J.destroy(this.tmpVel)
    J.destroy(this.tmpForce)
    J.destroy(this.tmpImpulse)
    J.destroy(this.tmpQuat)
    J.destroy(this.jolt)
  }
}

export async function createHoverPhysics(spline: Spline3D): Promise<HoverPhysicsBackend> {
  const J = await getJoltModule()
  return new JoltPhysicsWorld(J, spline)
}

function frameToQuat(
  r: { x: number; y: number; z: number },
  u: { x: number; y: number; z: number },
  t: { x: number; y: number; z: number },
) {
  const m00 = r.x,
    m01 = u.x,
    m02 = -t.x
  const m10 = r.y,
    m11 = u.y,
    m12 = -t.y
  const m20 = r.z,
    m21 = u.z,
    m22 = -t.z
  const tr = m00 + m11 + m22
  let x = 0,
    y = 0,
    z = 0,
    w = 1
  if (tr > 0) {
    const s = Math.sqrt(tr + 1.0) * 2
    w = 0.25 * s
    x = (m21 - m12) / s
    y = (m02 - m20) / s
    z = (m10 - m01) / s
  } else if (m00 > m11 && m00 > m22) {
    const s = Math.sqrt(1.0 + m00 - m11 - m22) * 2
    w = (m21 - m12) / s
    x = 0.25 * s
    y = (m01 + m10) / s
    z = (m02 + m20) / s
  } else if (m11 > m22) {
    const s = Math.sqrt(1.0 + m11 - m00 - m22) * 2
    w = (m02 - m20) / s
    x = (m01 + m10) / s
    y = 0.25 * s
    z = (m12 + m21) / s
  } else {
    const s = Math.sqrt(1.0 + m22 - m00 - m11) * 2
    w = (m10 - m01) / s
    x = (m02 + m20) / s
    y = (m12 + m21) / s
    z = 0.25 * s
  }
  const len = Math.hypot(x, y, z, w) || 1
  return { x: x / len, y: y / len, z: z / len, w: w / len }
}
