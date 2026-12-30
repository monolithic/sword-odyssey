import { follow } from './steering'
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as T from 'three'
import { createVerticalSliceSpline } from '../src/core/courseVerticalSlice'
import {
  createEmptyStepResult,
  createHoverPhysics,
  type HoverPhysicsBackend,
  type RacerBodyHandle,
  type RacerStepResult,
} from '../src/core/joltPhysics'
import { OdysseySimulation, STALL_MIN_PROGRESS, STALL_WINDOW } from '../src/core/simulation'
import { createEmptyProjection, FUNNEL_END, FUNNEL_START, type Spline3D } from '../src/core/spline3d'
import type { InputState, SimEvent, SimSnapshot } from '../src/core/types'
import { InputManager, isNativeActivationTarget } from '../src/input/inputManager'
import { AUTO_YAW_RATE, MIN_BODY_DISTANCE, MIN_VIEW_DISTANCE, OdysseyCameraRig } from '../src/render/cameraRig'
import { CultivatorRig } from '../src/render/cultivatorRig'

const neutral: InputState = { steer: 0, throttle: false, brake: false, surge: false, jumpQueued: false }
const deg = Math.PI / 180
const spline = createVerticalSliceSpline()
const HZ = 1 / 120

describe('P0-01 high-speed boarding of the sword ark', () => {
  it.each([24, 47, 78])('boards the deck continuously from the start at %i m/s without bounce or hard impact', async (speed) => {
    const sim = new OdysseySimulation(spline, await createHoverPhysics(spline))
    sim.start()
    const counts: Record<string, number> = {}
    const all: Record<string, number> = {}
    let edgeAltitude = Infinity
    let crossed = false
    let finished = false
    let postFinishSteps = 0
    let maxPostAlt = 0
    let minPostAlt = Infinity
    for (let i = 0; i < 120 * 200 && postFinishSteps < 120 * 14; i++) {
      const s = sim.snapshot.s
      const { snapshot: st, events } = sim.step(HZ, follow(spline, sim.snapshot, speed))
      // Count landing/finish events only for the ark approach (earlier jumps legitimately touch down too).
      for (const e of events) {
        all[e.type] = (all[e.type] ?? 0) + 1
        if (s >= 2980) counts[e.type] = (counts[e.type] ?? 0) + 1
      }
      if (!crossed && st.s >= 3180) {
        crossed = true
        edgeAltitude = st.altitude
      }
      if (st.phase === 'finish') {
        finished = true
        postFinishSteps++
        maxPostAlt = Math.max(maxPostAlt, st.altitude)
        minPostAlt = Math.min(minPostAlt, st.altitude)
      }
    }
    expect(crossed).toBe(true)
    // Enough clearance for the capsule (0.97 m below its centre) at the deck leading edge.
    expect(edgeAltitude).toBeGreaterThanOrEqual(1.25)
    expect(all.hard_impact ?? 0).toBe(0)
    expect(all.wall_scrape ?? 0).toBe(0)
    expect(all.recall ?? 0).toBe(0)
    expect(counts.touchdown).toBe(1)
    expect(counts.finish).toBe(1)
    expect(finished).toBe(true)
    // After landing the capsule hugs the deck support surface and never pops back into the air.
    expect(maxPostAlt).toBeLessThan(1.3)
    expect(minPostAlt).toBeGreaterThan(0.9)
    expect(sim.snapshot.speed).toBe(0)
    sim.dispose()
  })

  it('reaches the deck edge high enough at every speed and never lets touchdown precede the deck', async () => {
    for (const speed of [24, 47, 78]) {
      const sim = new OdysseySimulation(spline, await createHoverPhysics(spline))
      sim.start()
      sim.teleport(2980, speed)
      let touchdownS = 0
      for (let i = 0; i < 120 * 12; i++) {
        const { snapshot: st, events } = sim.step(HZ, { ...neutral, throttle: speed > 24, surge: speed > 47 })
        if (st.s > 3100 && st.s < 3180) expect(st.altitude).toBeGreaterThan(0.97)
        if (events.some((e) => e.type === 'touchdown')) touchdownS = st.s
        if (st.phase === 'finish') break
      }
      expect(touchdownS).toBeGreaterThanOrEqual(3180)
      sim.dispose()
    }
  })

  it.each([-1, 1])('preserves steering in flight and recalls a missed landing on side %i to the launch', async side => {
    const sim = new OdysseySimulation(spline, await createHoverPhysics(spline))
    sim.start()
    sim.teleport(2965, 47)
    let crossed = false, recalled = false
    for (let i = 0; i < 120 * 9; i++) {
      const { snapshot, events } = sim.step(HZ, { ...neutral, throttle: true, steer: i < 150 ? side : 0 })
      expect(snapshot.phase).toBe('run')
      expect(snapshot.onDeck).toBe(false)
      if (snapshot.s >= spline.spec.ark.deck) {
        crossed = true
        expect(snapshot.lateral * side).toBeGreaterThan(spline.spec.ark.width / 2)
      }
      expect(events.some(e => e.type === 'touchdown')).toBe(false)
      if (events.some(e => e.type === 'recall')) {
        expect(snapshot.pos.y).toBeLessThanOrEqual(spline.seaLevel)
        recalled = true
        break
      }
    }
    expect(crossed && recalled).toBe(true)
    for (let i = 0; i < 74; i++) sim.step(HZ, neutral)
    expect(sim.snapshot.s).toBeLessThan(spline.spec.ark.glide)
    expect(sim.snapshot.recallTimer).toBe(0)
    expect(Math.abs(sim.snapshot.lateral)).toBeLessThan(0.1)
    for (let i = 0; i < 2400; i++) sim.step(HZ, neutral)
    expect(sim.snapshot.phase).toBe('finish')
    expect(sim.snapshot.s).toBe(3288)
    sim.dispose()
  })

  it.each([24, 47, 78])('keeps a player-selected noncentral line all the way through braking at %i m/s', async speed => {
    const sim = new OdysseySimulation(spline, await createHoverPhysics(spline))
    sim.start()
    sim.teleport(2980, speed)
    const log: string[] = []
    for (let i = 0; i < 2500; i++) {
      const { events } = sim.step(HZ, { ...neutral, throttle: speed > 24, surge: speed > 47,
        steer: i >= 80 && i < 151 ? 1 : 0 })
      for (const e of events) log.push(e.type)
    }
    expect(log.filter(e => /impact|recall|scrape|touchdown|finish/.test(e))).toEqual(['touchdown', 'finish'])
    expect(sim.snapshot.s).toBe(3288)
    expect(sim.snapshot.lateral).toBeGreaterThan(9)
    expect(sim.snapshot.lateral).toBeLessThan(11)
    sim.dispose()
  })

  it.each([24, 47, 78])('uses the actual deck half-width at %i m/s, including the last 10 cm', async speed => {
    const sim = new OdysseySimulation(spline, await createHoverPhysics(spline))
    for (const limit of [13.91, 14.09]) {
      sim.start()
      sim.teleport(spline.spec.ark.glide + 2, speed)
      const events: string[] = []
      let edge = 0
      for (let tick = 0; tick < 2500 && !events.includes('recall'); tick++) {
        const { snapshot, events: fired } = sim.step(HZ, { ...neutral,
          steer: tick < 120 ? limit / 17.5 : 0, throttle: speed >= 47, surge: speed === 78 })
        if (snapshot.s >= spline.spec.ark.deck && !edge) edge = snapshot.lateral
        for (const e of fired) events.push(e.type)
      }
      expect(Math.abs(edge - limit)).toBeLessThan(0.08)
      if (limit < 14) {
        expect(sim.snapshot.speed).toBe(0)
        expect(sim.snapshot.s).toBe(3288)
        expect(events.filter(e => /impact|recall|scrape|touchdown|finish/.test(e))).toEqual(['touchdown', 'finish'])
      } else {
        expect(sim.snapshot.phase).toBe('run')
        expect(events).toContain('recall')
        expect(events).not.toContain('touchdown')
      }
    }
    sim.dispose()
  })

  it('meets a low entry with a gentle wedge instead of a vertical deck step', async () => {
    // Free-flying capsule (no hover forces) skimming just above the spline floor straight at the deck's
    // leading edge. Without the wedge it jams against the vertical face (z stays ~0.4 m short of the edge).
    const world = await createHoverPhysics(spline)
    const { deck, length } = spline.spec.ark
    const frontZ = spline.sampleAt(deck + length / 2).pos.z + length / 2
    const p = spline.toWorld(3166, 0, 0.3)
    const t = spline.sampleAt(3166).tangent
    const racer = world.createRacer({ x: p.x, y: p.y, z: p.z }, { x: t.x * 20, y: t.y * 20, z: t.z * 20 })
    // White-box: pin the projection hint (normally set by applyRacerControls) so the soft floor is correct.
    ;(world as unknown as { racers: { hintS: number }[] }).racers[racer.id].hintS = 3170
    const out = createEmptyStepResult()
    let maxVy = -Infinity
    for (let i = 0; i < 120 * 1.2; i++) {
      world.stepWorld(HZ)
      world.readRacerPostStep(racer, HZ, spline, out)
      maxVy = Math.max(maxVy, out.vel.y)
    }
    // Rides up the ramp onto the deck: crossed the edge, gained modest height, never stalled at a wall.
    expect(out.pos.z).toBeLessThan(frontZ - 3)
    expect(out.pos.y).toBeGreaterThan(spline.deckElevation + 1)
    expect(maxVy).toBeLessThan(6)
    expect(out.forwardSpeed).toBeGreaterThan(12)
    world.dispose()
  })
})

describe('P0-02 red canyon entrance funnel', () => {
  it('has a continuous funnel that narrows to the gorge width', () => {
    let prev = spline.corridorHalfWidthAt(FUNNEL_START)
    expect(prev).toBeGreaterThan(21)
    for (let s = FUNNEL_START + 1; s <= 1230; s++) {
      const w = spline.corridorHalfWidthAt(s)
      expect(w).toBeLessThanOrEqual(prev + 1e-6)
      expect(prev - w).toBeLessThan(0.3)
      prev = w
    }
    expect(spline.corridorHalfWidthAt(FUNNEL_END)).toBeCloseTo(spline.sampleAt(FUNNEL_END).halfWidth, 6)
    expect(spline.corridorHalfWidthAt(FUNNEL_START - 1)).toBe(Infinity)
  })

  it.each([
    [90, -1],
    [90, 1],
    [110, -1],
    [110, 1],
  ])('never stalls or leaves the corridor after %i steering steps on side %i', async (steps, side) => {
    const sim = new OdysseySimulation(spline, await createHoverPhysics(spline))
    sim.start()
    for (let i = 0; i < 120 * 60 && sim.snapshot.s < 1150; i++) sim.step(HZ, follow(spline, sim.snapshot, 24))
    expect(sim.snapshot.s).toBeGreaterThanOrEqual(1150)
    let maxOver = -Infinity
    let windowStartS = sim.snapshot.s
    let windowTime = 0
    let minWindowProgress = Infinity
    let reached = 0
    const types = new Set<string>()
    for (let k = 0; k < 120 * 22; k++) {
      const { snapshot: st, events } = sim.step(HZ, { ...neutral, steer: k < steps ? side : 0 })
      for (const e of events) types.add(e.type)
      const wall = spline.corridorHalfWidthAt(st.s)
      if (Number.isFinite(wall)) maxOver = Math.max(maxOver, Math.abs(st.lateral) - wall)
      windowTime += HZ
      if (windowTime >= STALL_WINDOW) {
        minWindowProgress = Math.min(minWindowProgress, st.s - windowStartS)
        windowStartS = st.s
        windowTime = 0
      }
      reached = Math.max(reached, st.s)
      if (st.s > 1330) break
    }
    // Always inside the solid corridor (never wrapped behind a wall), and honestly progressing.
    expect(maxOver).toBeLessThanOrEqual(0)
    expect(minWindowProgress).toBeGreaterThan(STALL_MIN_PROGRESS)
    expect(reached).toBeGreaterThan(1250)
    expect(types.has('recall')).toBe(false)
    sim.dispose()
  })
})

/** Backend that never moves forward: proves the stall detector looks at displacement, not speed. */
class StuckBackend implements HoverPhysicsBackend {
  readonly isJolt = true
  readonly bodyCount = 1
  pos = { x: 0, y: 0, z: 0 }
  pinned = true
  private proj = createEmptyProjection()
  createRacer(pos: { x: number; y: number; z: number }): RacerBodyHandle {
    this.pos = { ...pos }
    return {
      id: 0,
      reset: (p) => {
        if (this.pinned) {
          const pr = spline.projectWorldInto(p, 1170, this.proj)
          const w = spline.toWorld(pr.s, 13, 0.75)
          this.pos = { x: w.x, y: w.y, z: w.z }
        } else this.pos = { ...p }
      },
    }
  }
  applyRacerControls() {}
  stepWorld() {}
  readRacerPostStep(_h: RacerBodyHandle, _dt: number, sp: Spline3D, out: RacerStepResult) {
    const pr = sp.projectWorldInto(this.pos, 1170, this.proj)
    out.pos = { ...this.pos }
    out.vel = { x: 0, y: 0, z: 0 }
    out.s = pr.s
    out.lateral = pr.lateral
    out.altitude = pr.altitude
    out.forwardSpeed = 15 // a fake wall-rub speed that must NOT hide the stall
    out.contact.grounded = true
    out.contact.justJumped = false
    out.contact.wallScrape = 0
    out.contact.hardImpact = 0
    return out
  }
  dispose() {}
}

describe('V8 displacement-based stall release', () => {
  it('ignores fake speed and gently nudges forward and inward only after 1.2s without progress', () => {
    const backend = new StuckBackend()
    const sim = new OdysseySimulation(spline, backend)
    sim.start()
    sim.teleport(1170, 24)
    backend.pinned = false
    const initial = sim.step(HZ, neutral).snapshot
    for (let i = 1; i < 143; i++) {
      const { snapshot, events } = sim.step(HZ, neutral)
      expect(snapshot.s).toBeCloseTo(initial.s, 5)
      expect(events.some(e => e.type === 'recall')).toBe(false)
    }
    const { snapshot, events } = sim.step(HZ, neutral)
    expect(snapshot.s).toBeGreaterThan(initial.s)
    expect(snapshot.lateral).toBeLessThan(initial.lateral)
    expect(new T.Vector3().copy(snapshot.pos).distanceTo(initial.pos)).toBeLessThan(0.3)
    expect(snapshot.recallTimer).toBe(0)
    expect(events.some(e => e.type === 'recall')).toBe(false)
    expect(backend.pos).toEqual(snapshot.pos)
    sim.dispose()
  })
})

describe('P1-02 multi-body forward-momentum protection', () => {
  it('lets a rear-ended front racer keep the shove while the striking racer takes the hit', async () => {
    const world = await createHoverPhysics(spline)
    const mk = (s: number, v: number) => {
      const p = spline.toWorld(s, 0, 0.75)
      const t = spline.sampleAt(s).tangent
      return world.createRacer({ x: p.x, y: p.y, z: p.z }, { x: t.x * v, y: t.y * v, z: t.z * v })
    }
    const front = mk(300, 18)
    const back = mk(292, 47)
    const of = createEmptyStepResult()
    const ob = createEmptyStepResult()
    of.s = 300
    of.forwardSpeed = 18
    ob.s = 292
    let frontBefore = 0
    let frontAfter = 0
    let hitTick = -1
    let frontFlags = 0
    let backFlags = 0
    for (let i = 0; i < 120; i++) {
      world.applyRacerControls(front, HZ, spline, of.s, 0, 18, false, false)
      world.applyRacerControls(back, HZ, spline, ob.s, 0, 47, false, false)
      world.stepWorld(HZ)
      const prevFront = of.forwardSpeed
      world.readRacerPostStep(front, HZ, spline, of)
      world.readRacerPostStep(back, HZ, spline, ob)
      if (hitTick < 0 && of.forwardSpeed - prevFront > 3) {
        hitTick = i
        frontBefore = prevFront
      }
      if (hitTick >= 0) {
        frontAfter = Math.max(frontAfter, of.forwardSpeed)
        // Only the first impact frames matter; later separation/overtake is free flight.
        if (i <= hitTick + 3) {
          frontFlags += of.contact.wallScrape + of.contact.hardImpact
          backFlags += ob.contact.wallScrape + ob.contact.hardImpact
        }
      }
    }
    expect(hitTick).toBeGreaterThan(0)
    // The front capsule gains a clear forward impulse and is not misclassified as scraping a wall.
    expect(frontAfter).toBeGreaterThan(frontBefore + 5)
    expect(frontFlags).toBe(0)
    // The striker is the one that is reported (and slowed) by the collision.
    expect(backFlags).toBeGreaterThan(0)
    world.dispose()
  })
})

const snapAt = (sim: OdysseySimulation, patch: Partial<SimSnapshot> = {}): SimSnapshot => ({ ...sim.snapshot, ...patch })

describe('P0-03 free-orbit camera obstacle safety', () => {
  const proj = createEmptyProjection()
  const tree = spline.spec.giantTrees[0]

  function checkFrame(cam: OdysseyCameraRig, st: SimSnapshot) {
    const pos = cam.camera.position
    const body = new T.Vector3(st.pos.x, st.pos.y, st.pos.z)
    expect(pos.distanceTo(body)).toBeGreaterThanOrEqual(MIN_BODY_DISTANCE - 1e-6)
    expect(pos.distanceTo(cam.viewTarget)).toBeGreaterThanOrEqual(MIN_VIEW_DISTANCE - 1e-6)
    const p = spline.projectWorldInto(pos, st.s, proj)
    const wall = spline.corridorHalfWidthAt(p.s)
    if (Number.isFinite(wall)) expect(Math.abs(p.lateral)).toBeLessThanOrEqual(wall - 0.85 + 0.02)
    if (Math.abs(p.s - tree.s) <= tree.halfLen) {
      const y = p.altitude + p.groundOffset
      const r = y > 0.5 ? Math.hypot(p.lateral, y - 0.5) : Math.abs(p.lateral)
      expect(r).toBeLessThanOrEqual(tree.radius - 0.85 + 0.02)
    }
  }

  it.each([-1, 1])('keeps a 90 degree / 38 degree orbit inside the tree arch during a jump (side %i)', async (side) => {
    const sim = new OdysseySimulation(spline, await createHoverPhysics(spline))
    sim.start()
    sim.teleport(1452, 24)
    const cam = new OdysseyCameraRig()
    cam.setOrbit(side * 90 * deg, 38 * deg)
    cam.toggleLock()
    let maxAlt = 0
    for (let i = 0; i < 120 * 2; i++) {
      const { snapshot } = sim.step(HZ, { ...neutral, jumpQueued: i === 10 })
      cam.update(snapshot, spline, 'chase', 'cinema', 16 / 9, HZ, i * HZ)
      maxAlt = Math.max(maxAlt, snapshot.altitude)
      checkFrame(cam, snapshot)
    }
    expect(maxAlt).toBeGreaterThan(2)
    sim.dispose()
  })

  it.each([-1, 1])('never squeezes the lens into the cultivator hugging the gorge wall (side %i)', async (side) => {
    const sim = new OdysseySimulation(spline, await createHoverPhysics(spline))
    sim.start()
    sim.teleport(1240, 24)
    const cam = new OdysseyCameraRig()
    cam.setOrbit(side * 90 * deg, 0)
    cam.toggleLock()
    let minDist = Infinity
    for (let i = 0; i < 120 * 3; i++) {
      const { snapshot } = sim.step(HZ, { ...neutral, steer: side })
      cam.update(snapshot, spline, 'chase', 'cinema', 16 / 9, HZ, i * HZ)
      checkFrame(cam, snapshot)
      minDist = Math.min(minDist, cam.camera.position.distanceTo(cam.viewTarget))
    }
    // Wall contact really happened (|lateral| pinned at the inner face), and the view stayed >= 1.8 m.
    expect(Math.abs(sim.snapshot.lateral)).toBeGreaterThan(6.5)
    expect(minDist).toBeGreaterThanOrEqual(MIN_VIEW_DISTANCE - 1e-6)
    sim.dispose()
  })

  it('clamps again after screen shake', async () => {
    const sim = new OdysseySimulation(spline, await createHoverPhysics(spline))
    sim.start()
    sim.teleport(1240, 24)
    const cam = new OdysseyCameraRig()
    cam.setOrbit(90 * deg, 0)
    cam.toggleLock()
    const base = sim.snapshot
    for (let i = 0; i < 90; i++) {
      const snap = snapAt(sim, { ...base, lateral: 7.9, speed: 78, impactShake: 1, phase: 'run' })
      const p = spline.toWorld(base.s, 7.9, 0.75)
      snap.pos = { x: p.x, y: p.y, z: p.z }
      cam.update(snap, spline, 'chase', 'cinema', 16 / 9, HZ, i * 0.013)
      checkFrame(cam, snap)
    }
    sim.dispose()
  })
})

describe('P1-03 finish hero shot from blade view', () => {
  afterEach(() => vi.unstubAllGlobals())
  // The procedural silk/bark textures draw on 2D canvases: give the node test a no-op canvas.
  const stubCanvas = () => {
    const ctx: unknown = new Proxy(function () {}, {
      get: (_t, k) => (k === 'measureText' ? () => ({ width: 10 }) : ctx),
      apply: () => ctx,
      set: () => true,
    })
    vi.stubGlobal('document', { createElement: () => ({ width: 0, height: 0, style: {}, getContext: () => ctx }) })
  }
  it.each(['chase', 'blade'] as const)('switches %s view to the third-person hero close-up with the cultivator visible', async (view) => {
    stubCanvas()
    const sim = new OdysseySimulation(spline, await createHoverPhysics(spline))
    sim.start()
    sim.teleport(3100, 47)
    const cam = new OdysseyCameraRig()
    const rig = new CultivatorRig(new T.Scene(), cam.camera)
    let t = 0
    const frame = () => {
      const { snapshot, events } = sim.step(1 / 60, neutral)
      cam.update(snapshot, spline, view, 'cinema', 16 / 9, 1 / 60, t)
      rig.update(snapshot, spline, view, events as SimEvent[], 1 / 60, t)
      t += 1 / 60
      return snapshot
    }
    // While running, blade view hides the sword-man model; chase shows it.
    const running = frame()
    expect(running.phase).toBe('run')
    expect(rig.worldRoot.visible).toBe(view === 'chase')
    expect(rig.bladeViewRoot.visible).toBe(view === 'blade')

    let st = running
    for (let i = 0; i < 60 * 30 && st.phase !== 'finish'; i++) st = frame()
    expect(st.phase).toBe('finish')
    for (let i = 0; i < 60 * 4; i++) st = frame()
    expect(rig.worldRoot.visible).toBe(true)
    expect(rig.bladeViewRoot.visible).toBe(false)
    const body = new T.Vector3(st.pos.x, st.pos.y, st.pos.z)
    expect(cam.camera.position.distanceTo(body)).toBeGreaterThan(2.5)
    expect(cam.camera.position.distanceTo(body)).toBeLessThan(6)
    expect(cam.orbitYaw).toBeCloseTo(138 * deg, 1)
    expect(cam.orbitPitch).toBeLessThan(0)
    rig.dispose()
    sim.dispose()
  })
})

describe('P1-05 anti-vertigo carve camera', () => {
  const runCarve = async (carveFrames: number, totalFrames: number, lean: number) => {
    const sim = new OdysseySimulation(spline, await createHoverPhysics(spline))
    sim.start()
    const cam = new OdysseyCameraRig()
    const base = sim.snapshot
    const dt = 1 / 60
    cam.update(snapAt(sim, base), spline, 'chase', 'cinema', 16 / 9, dt, 0)
    let prev = cam.orbitYaw
    let maxRate = 0
    let peak = 0
    for (let i = 0; i < totalFrames; i++) {
      const carving = i < carveFrames
      cam.update(snapAt(sim, { ...base, phase: 'run', carving, lean: carving ? lean : 0 }), spline, 'chase', 'cinema', 16 / 9, dt, i * dt)
      let d = cam.orbitYaw - prev
      d = Math.atan2(Math.sin(d), Math.cos(d))
      maxRate = Math.max(maxRate, Math.abs(d) / dt)
      peak = Math.max(peak, Math.abs(cam.orbitYaw))
      prev = cam.orbitYaw
    }
    sim.dispose()
    return { maxRate, peak, yaw: cam.orbitYaw }
  }

  it('limits automatic yaw speed to 160 deg/s', async () => {
    expect(AUTO_YAW_RATE).toBeCloseTo(160 * deg, 9)
    for (const lean of [0.7, -0.7]) {
      const r = await runCarve(240, 300, lean)
      expect(r.maxRate).toBeLessThanOrEqual(160 * deg + 1e-6)
    }
  })

  it('only nudges the view on a short flick and swings round to the 3/4 front on a sustained carve', async () => {
    const flick = await runCarve(12, 90, 0.7)
    expect(flick.peak).toBeLessThan(40 * deg)
    const sustained = await runCarve(300, 300, 0.7)
    expect(sustained.yaw).toBeGreaterThan(120 * deg)
    const left = await runCarve(300, 300, -0.7)
    expect(left.yaw).toBeLessThan(-120 * deg)
  })
})

describe('P1-06 keyboard focus isolation and P1-04 frozen input', () => {
  afterEach(() => vi.unstubAllGlobals())

  function mount() {
    const handlers: Record<string, (e: unknown) => void> = {}
    vi.stubGlobal('window', {
      addEventListener: (n: string, h: (e: unknown) => void) => (handlers[n] = h),
      removeEventListener: () => {},
    })
    vi.stubGlobal('document', { addEventListener: () => {}, removeEventListener: () => {}, hidden: false })
    vi.stubGlobal('navigator', { getGamepads: () => [] })
    const canvas = { addEventListener: () => {}, removeEventListener: () => {}, setPointerCapture: () => {} }
    const commands: string[] = []
    const input = new InputManager((c) => commands.push(c), () => {}, canvas as unknown as HTMLCanvasElement, () => {})
    const key = (code: string, target: unknown) => {
      const prevented = vi.fn()
      handlers.keydown({ code, repeat: false, target, preventDefault: prevented })
      return prevented
    }
    return { input, commands, key, handlers }
  }
  const buttonTarget = { closest: (sel: string) => (sel.includes('button') ? {} : null) }
  const bodyTarget = { closest: () => null }

  it('recognises native activation targets', () => {
    expect(isNativeActivationTarget(buttonTarget as unknown as EventTarget)).toBe(true)
    expect(isNativeActivationTarget(bodyTarget as unknown as EventTarget)).toBe(false)
    expect(isNativeActivationTarget(null)).toBe(false)
  })

  it('keeps native Enter/Space on a focused button but still drives the game from the page', () => {
    const { input, commands, key } = mount()
    const spacePrevented = key('Space', buttonTarget)
    const enterPrevented = key('Enter', buttonTarget)
    expect(spacePrevented).not.toHaveBeenCalled()
    expect(enterPrevented).not.toHaveBeenCalled()
    expect(commands).toEqual([])
    expect(input.poll(0.016).jumpQueued).toBe(false)

    expect(key('Space', bodyTarget)).toHaveBeenCalled()
    expect(key('Enter', bodyTarget)).toHaveBeenCalled()
    expect(commands).toEqual(['start'])
    expect(input.poll(0.016).jumpQueued).toBe(true)

    // Other hotkeys keep working even with a button focused.
    key('KeyP', buttonTarget)
    expect(commands).toEqual(['start', 'togglePause'])
    input.dispose()
  })

  it('drops and ignores all gameplay input while suspended (context lost) and resumes cleanly', () => {
    const { input, key, handlers } = mount()
    key('KeyW', bodyTarget)
    key('Space', bodyTarget)
    input.setSuspended(true)
    key('KeyD', bodyTarget)
    key('Space', bodyTarget)
    expect(input.poll(0.016)).toEqual(neutral)
    handlers.keyup({ code: 'KeyW' })
    input.setSuspended(false)
    const after = input.poll(0.016)
    expect(after.throttle).toBe(false)
    expect(after.steer).toBe(0)
    expect(after.jumpQueued).toBe(false)
    key('KeyD', bodyTarget)
    expect(input.poll(0.016).steer).toBe(1)
    input.dispose()
  })
})
