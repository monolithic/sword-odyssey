import { FIXED_DT, FixedClock } from './fixedClock'
import { createEmptyStepResult, type HoverPhysicsBackend, type RacerBodyHandle } from './joltPhysics'
import { Spline3D, clamp, createEmptySample, smoothstep } from './spline3d'
import type { InputState, Phase, SimEvent, SimSnapshot } from './types'

export const CLOUD_THRESHOLD = 0.35
/** Seconds of the return to the launch after missing the ark. */
export const RECALL_DURATION = 0.6
/** Forward-progress stall detector: less than STALL_MIN_PROGRESS metres within STALL_WINDOW seconds. */
export const STALL_WINDOW = 1.2
export const STALL_MIN_PROGRESS = 1.5

const neutral: InputState = {
  steer: 0,
  throttle: false,
  brake: false,
  surge: false,
  jumpQueued: false,
}

const approach = (cur: number, target: number, rate: number, dt: number) =>
  target + (cur - target) * Math.exp(-rate * dt)

export class OdysseySimulation {
  private landingSpeed = 0
  private clock = new FixedClock()
  private pendingJump = false
  private wasInCloud = false
  private wasInChain = false
  private wasAirborne = false
  private scrapeCooldown = 0
  private scratchSample = createEmptySample()
  private stepResult = createEmptyStepResult()
  private playerHandle: RacerBodyHandle
  private state: SimSnapshot
  private recall: {
    s0: number
    s1: number
    lat0: number
    alt0: number
    speed0: number
    speed1: number
  } | null = null
  private progress = new Float64Array(Math.round(STALL_WINDOW / FIXED_DT))
  private progressTicks = 0
  private releaseTime = 0

  constructor(
    readonly spline: Spline3D,
    private physics: HoverPhysicsBackend,
    initialBestTime = 0,
  ) {
    this.state = this.makeInitial('home', 0, initialBestTime)
    this.playerHandle = physics.createRacer(this.state.pos, this.state.vel)
    this.syncPhysicsReset()
  }

  private get speeds() {
    return (
      this.spline.spec.speeds ?? {
        cruise: 24,
        throttle: 47,
        carve: 31,
        brake: 18,
        surge: 78,
      }
    )
  }

  private makeInitial(phase: Phase, runId: number, bestTime: number): SimSnapshot {
    const f = this.spline.sampleAt(0)
    const p = this.spline.toWorld(0, 0, 0.75)
    const initSpeed = this.speeds.cruise
    return {
      runId,
      phase,
      time: 0,
      s: 0,
      lateral: 0,
      altitude: 0.75,
      speed: initSpeed,
      pos: { x: p.x, y: p.y, z: p.z },
      vel: {
        x: f.tangent.x * initSpeed,
        y: f.tangent.y * initSpeed,
        z: f.tangent.z * initSpeed,
      },
      lean: 0,
      pitchOffset: 0,
      qi: 100,
      surging: false,
      carving: false,
      airborne: false,
      gliding: false,
      onDeck: false,
      inTreeHollow: false,
      overWater: false,
      inChainSpan: false,
      cloudDensity: 0,
      stormIntensity: 0,
      waterfallCurtain: 0,
      recallTimer: 0,
      impactShake: 0,
      actIndex: 0,
      actLabel: this.spline.acts[0].label,
      bestTime,
      peakKmh: Math.round(initSpeed * 3.6),
      joltActive: this.physics.isJolt,
    }
  }

  private syncPhysicsReset() {
    this.playerHandle.reset(this.state.pos, this.state.vel)
    this.wasInCloud = false
    this.wasInChain = false
    this.wasAirborne = false
    this.pendingJump = false
    this.scrapeCooldown = 0
    this.recall = null
    this.resetProgress()
  }

  get snapshot(): SimSnapshot {
    return {
      ...this.state,
      pos: { ...this.state.pos },
      vel: { ...this.state.vel },
    }
  }

  home() {
    this.clock.reset()
    this.state = this.makeInitial('home', this.state.runId, this.state.bestTime)
    this.syncPhysicsReset()
  }

  start() {
    this.clock.reset()
    this.state = this.makeInitial('run', this.state.runId + 1, this.state.bestTime)
    this.syncPhysicsReset()
  }

  pause() {
    if (this.state.phase === 'run') this.state.phase = 'paused'
  }

  resume() {
    if (this.state.phase === 'paused') this.state.phase = 'run'
  }

  /** Atomic QA/inspection teleport that keeps internal state.s and Jolt body 100% synchronized */
  teleport(s: number, speed = 34) {
    this.pendingJump = false
    this.clock.reset()
    const safeS = clamp(s, 0, this.spline.spec.ark.stop)
    if (this.state.phase === 'finish') this.state.phase = 'run'
    const f = this.spline.sampleAt(safeS)
    const alt = f.isGlide
      ? this.spline.glideAltitudeAt(safeS)
      : f.isDeck
        ? 1.02
        : f.isChainSpan
          ? 2.3
          : 0.75
    const p = this.spline.toWorld(safeS, 0, alt)
    this.state.s = safeS
    this.state.lateral = 0
    this.state.altitude = alt
    this.state.speed = speed
    this.state.pos = { x: p.x, y: p.y, z: p.z }
    this.state.vel = {
      x: f.tangent.x * speed,
      y: f.tangent.y * speed,
      z: f.tangent.z * speed,
    }
    this.state.inTreeHollow = f.isTreeHollow
    this.state.overWater = f.isWaterStream
    this.state.inChainSpan = f.isChainSpan
    this.state.cloudDensity = f.cloudIntensity
    this.state.stormIntensity = f.stormIntensity
    this.state.waterfallCurtain = f.waterfallCurtain
    this.state.actIndex = this.spline.actIndexAt(safeS)
    this.state.actLabel = this.spline.acts[this.state.actIndex].label
    this.state.onDeck = f.isDeck
    this.state.gliding = f.isGlide
    this.state.airborne = f.isChainSpan || f.isGlide
    this.playerHandle.reset(this.state.pos, this.state.vel)
    this.wasInCloud = f.cloudIntensity > CLOUD_THRESHOLD
    this.wasInChain = f.isChainSpan
    this.wasAirborne = this.state.airborne
    this.recall = null
    this.state.recallTimer = 0
    this.resetProgress()
  }

  step(frameDt: number, input: InputState = neutral): { snapshot: SimSnapshot; events: SimEvent[] } {
    const events: SimEvent[] = []
    if (this.state.phase === 'run' && input.jumpQueued) this.pendingJump = true

    if (this.state.phase === 'home') {
      this.state.time += Math.min(0.08, Math.max(0, frameDt))
      this.state.lean = Math.sin(this.state.time * 0.85) * 0.12
      const p = this.spline.toWorld(
        8,
        Math.sin(this.state.time * 0.5) * 0.6,
        0.92 + Math.sin(this.state.time * 2.0) * 0.08,
      )
      this.state.pos = { x: p.x, y: p.y, z: p.z }
      this.state.s = 8
      return { snapshot: this.snapshot, events }
    }

    if (this.state.phase === 'run' || this.state.phase === 'finish') {
      this.clock.advance(frameDt, (dt) => {
        if (this.state.phase === 'finish') this.brakeOnDeck(dt)
        else this.tick(dt, input, events)
      })
    }

    return { snapshot: this.snapshot, events }
  }

  private integrate(dt: number, steer: number, speed: number, carve: boolean, jump: boolean) {
    if (this.releaseTime > 0) {
      this.releaseTime -= dt
      steer = clamp(-this.state.lateral, -1, 1) * 0.55
      carve = true
      speed = 16
    }
    this.physics.applyRacerControls(this.playerHandle, dt, this.spline, this.state.s, steer, speed, carve, jump)
    this.physics.stepWorld(dt)
    const res = this.physics.readRacerPostStep(this.playerHandle, dt, this.spline, this.stepResult)
    const st = this.state
    // A contact solver can move a wedged capsule back a few centimetres. Never rewind race progress.
    st.s = Math.max(st.s, res.s)
    st.lateral = res.lateral
    st.altitude = res.altitude
    st.speed = res.forwardSpeed
    Object.assign(st.pos, res.pos)
    Object.assign(st.vel, res.vel)
    st.airborne = !res.contact.grounded
    return res
  }

  private brakeOnDeck(dt: number) {
    const st = this.state
    const { stop, deck } = this.spline.spec.ark
    if (!st.speed && st.s === stop) return
    // v² = 2 a d, keeping the stopping point invariant across cruise and surge.
    const distance = stop - st.s
    const speed = this.landingSpeed * Math.sqrt(clamp(distance / (stop - deck)))
    this.integrate(dt, 0, Math.min(speed, st.speed), false, false)
    st.lean = approach(st.lean, 0, 4, dt)
    st.pitchOffset = approach(st.pitchOffset, 0, 5, dt)
    st.impactShake = approach(st.impactShake, 0, 8, dt)
    if (stop - st.s < 0.02 || st.speed < 0.05) {
      st.speed = 0
      st.s = stop
      st.altitude = 1.02
      const p = this.spline.toWorld(st.s, st.lateral, st.altitude)
      st.pos = { x: p.x, y: p.y, z: p.z }
      st.vel = { x: 0, y: 0, z: 0 }
      this.playerHandle.reset(st.pos, st.vel)
    }
  }

  private tick(dt: number, input: InputState, events: SimEvent[]) {
    const st = this.state
    st.time += dt
    st.impactShake = Math.max(0, st.impactShake - dt * 2.4)
    st.recallTimer = Math.max(0, st.recallTimer - dt)
    this.scrapeCooldown = Math.max(0, this.scrapeCooldown - dt)

    const steer = clamp(input.steer, -1, 1)
    const wantsSurge = input.surge && (st.surging ? st.qi > 1 : st.qi >= 16)
    const prevSurging = st.surging
    st.surging = wantsSurge
    // Close Surge+Carve exploit: cannot gain carving extra lateral grip while surging at 281 km/h!
    const carving = !st.surging && input.brake && Math.abs(steer) > 0.15 && !st.airborne
    st.carving = carving

    if (st.surging) {
      st.qi = Math.max(0, st.qi - 24 * dt)
      if (!prevSurging) events.push({ type: 'surge_start' })
    } else {
      const carveGain = carving ? 24 : 0
      const speedGain = st.speed > 42 ? 4 : 0
      st.qi = Math.min(100, st.qi + (7.5 + carveGain + speedGain) * dt)
    }

    // Course-specific speed envelope (m/s): Classic 86..281 km/h | Plunge 130..320 km/h
    const sp = this.speeds
    let targetSpeed = sp.cruise
    if (st.surging) targetSpeed = sp.surge
    else if (input.brake) targetSpeed = carving ? sp.carve : sp.brake
    else if (input.throttle) targetSpeed = sp.throttle

    const jumpNow = this.pendingJump
    this.pendingJump = false

    const recalling = this.recall !== null
    const res = recalling ? this.advanceRecall() : this.integrate(dt, steer, targetSpeed, carving, jumpNow)
    if (res.contact.justJumped) events.push({ type: 'jump' })

    const kmh = st.speed * 3.6
    if (kmh > st.peakKmh) st.peakKmh = Math.round(kmh)

    const targetLean = steer * (carving ? 0.72 : 0.48)
    st.lean = approach(st.lean, targetLean, 10, dt)
    st.pitchOffset = approach(st.pitchOffset, st.surging ? -0.09 : input.brake ? 0.07 : 0, 8, dt)

    let firedImpact = false
    if (res.contact.hardImpact > 0.1) {
      st.impactShake = Math.max(st.impactShake, 0.52 + res.contact.hardImpact * 0.42)
      events.push({ type: 'hard_impact', intensity: res.contact.hardImpact })
      firedImpact = true
    } else if (res.contact.wallScrape > 0.1 && this.scrapeCooldown <= 0) {
      st.impactShake = Math.max(st.impactShake, 0.22)
      this.scrapeCooldown = 0.22
      events.push({ type: 'wall_scrape', intensity: res.contact.wallScrape })
    }

    const nf = this.spline.sampleAtInto(st.s, this.scratchSample)
    st.gliding = nf.isGlide
    st.onDeck = !this.recall && this.spline.overDeck(st.s, st.lateral)
    const missed = st.s >= this.spline.spec.ark.deck && !st.onDeck
    st.inTreeHollow = nf.isTreeHollow
    st.overWater = nf.isWaterStream
    st.inChainSpan = nf.isChainSpan
    st.cloudDensity = nf.cloudIntensity
    st.stormIntensity = nf.stormIntensity
    st.waterfallCurtain = nf.waterfallCurtain

    if (!this.wasInChain && st.inChainSpan) events.push({ type: 'chain_enter' })
    // Deck touchdown only counts once the capsule is settled on the support surface (no upward bounce).
    const vUp = st.vel.x * nf.up.x + st.vel.y * nf.up.y + st.vel.z * nf.up.z
    const supported = !missed && !st.airborne && (!nf.isDeck || vUp <= 2.5)
    if (!recalling && this.wasAirborne && supported && !st.inChainSpan && !firedImpact) {
      st.impactShake = Math.max(st.impactShake, 0.12)
      events.push({ type: 'touchdown' })
    }
    this.wasAirborne = !supported
    this.wasInChain = st.inChainSpan

    const inCloud = st.cloudDensity > CLOUD_THRESHOLD
    if (inCloud && !this.wasInCloud) events.push({ type: 'cloud_enter' })
    if (!inCloud && this.wasInCloud) events.push({ type: 'cloud_exit' })
    this.wasInCloud = inCloud

    if (!recalling && missed && st.pos.y <= this.spline.seaLevel) this.beginRetry(events)
    if (recalling || missed || st.onDeck) this.resetProgress()
    else this.checkProgress()

    const nextAct = this.spline.actIndexAt(st.s)
    if (nextAct !== st.actIndex) {
      st.actIndex = nextAct
      st.actLabel = this.spline.acts[nextAct].label
      events.push({ type: 'act_change', label: st.actLabel })
    }

    if (!this.recall && st.onDeck && supported) {
      this.landingSpeed = st.speed
      st.surging = st.carving = false
      st.phase = 'finish'
      if (st.bestTime === 0 || st.time < st.bestTime) st.bestTime = st.time
      events.push({ type: 'finish' })
    }
  }

  private resetProgress() {
    this.progressTicks = 0
    this.progress[0] = this.state.s
    this.releaseTime = 0
  }

  /** Rolling displacement window: a high reported speed can still mean a pinned capsule. */
  private checkProgress() {
    const st = this.state
    const i = ++this.progressTicks % this.progress.length
    const advanced = st.s - this.progress[i]
    this.progress[i] = st.s
    if (this.progressTicks < this.progress.length || advanced >= STALL_MIN_PROGRESS) return
    // Release a wedged contact by a fraction of the capsule radius, then let CCD take over.
    st.s += 0.16
    st.lateral -= clamp(st.lateral, -0.08, 0.08)
    const frame = this.spline.sampleAtInto(st.s, this.scratchSample)
    const pos = this.spline.toWorld(st.s, st.lateral, st.altitude)
    const vel = frame.tangent.clone().multiplyScalar(12).addScaledVector(frame.right, clamp(-st.lateral, -4, 4))
    Object.assign(st.pos, pos)
    Object.assign(st.vel, vel)
    this.resetProgress()
    this.releaseTime = 0.4
    st.speed = 12
    this.playerHandle.reset(st.pos, st.vel, true)
  }

  private beginRetry(events: SimEvent[]) {
    const st = this.state
    this.recall = {
      s0: st.s,
      s1: this.spline.spec.ark.glide - 25,
      lat0: st.lateral,
      alt0: st.altitude,
      speed0: Math.max(st.speed, 0),
      speed1: 18,
    }
    st.recallTimer = RECALL_DURATION
    events.push({ type: 'recall' })
  }

  /** One 120 Hz step of the recall pull. The body is carried kinematically (no collision) for 0.6 s. */
  private advanceRecall() {
    const st = this.state
    const rc = this.recall!
    const u = smoothstep(0, 1, 1 - st.recallTimer / RECALL_DURATION)
    const speed = rc.speed0 + (rc.speed1 - rc.speed0) * u
    const s = clamp(rc.s0 + (rc.s1 - rc.s0) * u, 0, this.spline.length - 10)
    const f = this.spline.sampleAtInto(s, this.scratchSample)
    const alt1 = f.isChainSpan
      ? 2.3
      : f.isGlide
        ? this.spline.glideAltitudeAt(s)
        : f.isDeck
          ? 1.02
          : 0.9
    const lateral = rc.lat0 * (1 - smoothstep(0.15, 1, u))
    const altitude = rc.alt0 + (alt1 - rc.alt0) * smoothstep(0, 0.12, u) + 6 * Math.sin(Math.PI * u)
    const p = this.spline.toWorld(s, lateral, altitude)
    const done = st.recallTimer <= 0
    st.pos = { x: p.x, y: p.y, z: p.z }
    st.vel = { x: f.tangent.x * speed, y: f.tangent.y * speed, z: f.tangent.z * speed }
    st.s = s
    st.lateral = lateral
    st.altitude = altitude
    st.speed = speed
    st.airborne = f.isGlide || f.isChainSpan || altitude > 1.25
    this.playerHandle.reset(st.pos, st.vel, true)
    if (done) this.recall = null
    const res = this.stepResult
    res.contact.justJumped = false
    res.contact.wallScrape = 0
    res.contact.hardImpact = 0
    return res
  }

  dispose() {
    this.physics.dispose()
  }
}

