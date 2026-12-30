import { follow } from './steering'
import { describe, expect, it } from 'vitest'
import { createVerticalSliceSpline } from '../src/core/courseVerticalSlice'
import { createEmptyStepResult, createHoverPhysics } from '../src/core/joltPhysics'
import { OdysseySimulation } from '../src/core/simulation'
import { createEmptySample } from '../src/core/spline3d'
import { OdysseyCameraRig } from '../src/render/cameraRig'
import type { InputState } from '../src/core/types'

const neutral: InputState = {
  steer: 0,
  throttle: false,
  brake: false,
  surge: false,
  jumpQueued: false,
}

describe('Spline3D parallel-transport frame & 3.4 km 6-act course', () => {
  const spline = createVerticalSliceSpline()

  it('maintains orthonormal frames across 3400m with 6 acts, 1 hollow, and 2 iron-chain spans', () => {
    expect(spline.length).toBe(3400)
    expect(spline.spec.acts.length).toBe(6)
    expect(spline.spec.giantTrees.length).toBe(1)
    expect(spline.spec.chainSpans.length).toBe(2)

    let minPitch = Infinity
    let maxPitch = -Infinity
    let maxBank = 0
    const scratch = createEmptySample()

    for (let s = 0; s <= spline.length; s += 8) {
      const f = spline.sampleAt(s)
      const f2 = spline.sampleAtInto(s, scratch)
      expect(f.tangent.length()).toBeCloseTo(1, 3)
      expect(f.right.length()).toBeCloseTo(1, 3)
      expect(f.up.length()).toBeCloseTo(1, 3)
      expect(Math.abs(f.tangent.dot(f.up))).toBeLessThan(1e-4)
      expect(Math.abs(f.tangent.dot(f.right))).toBeLessThan(1e-4)
      expect(Math.abs(f.right.dot(f.up))).toBeLessThan(1e-4)
      expect(f2.pos.distanceTo(f.pos)).toBeLessThan(1e-6)
      minPitch = Math.min(minPitch, f.pitch)
      maxPitch = Math.max(maxPitch, f.pitch)
      maxBank = Math.max(maxBank, Math.abs(f.bank))
    }

    // Dive, sea cliff launch and banking
    expect(minPitch).toBeLessThan((-14 * Math.PI) / 180)
    expect(maxPitch).toBeGreaterThan((14 * Math.PI) / 180)
    expect(maxBank).toBeGreaterThan((12 * Math.PI) / 180)

    // Strict C0/C1 continuity across all 6 act seams (prevents phantom mid-air collisions!)
    let prev = spline.sampleAt(0)
    for (let s = 1; s <= spline.length; s += 1) {
      const cur = spline.sampleAt(s)
      expect(Math.abs(cur.yaw - prev.yaw)).toBeLessThan(0.03)
      expect(Math.abs(cur.pitch - prev.pitch)).toBeLessThan(0.03)
      expect(Math.abs(cur.bank - prev.bank)).toBeLessThan(0.03)
      const h = 1e-4
      const left = cur.pos
        .clone()
        .sub(spline.sampleAt(s - h).pos)
        .divideScalar(h)
      const right = spline
        .sampleAt(s + h)
        .pos.sub(cur.pos)
        .divideScalar(h)
      expect(left.distanceTo(cur.tangent)).toBeLessThan(1e-5)
      expect(left.distanceTo(right)).toBeLessThan(1e-5)
      prev = cur
    }
  })

  it('projects world positions back to spline coordinates accurately across all acts', () => {
    for (const s of [60, 685, 1320, 1880, 2240, 2750, 3120]) {
      const p = spline.toWorld(s, 2.2, 1.4)
      const proj = spline.projectWorld({ x: p.x, y: p.y, z: p.z }, s - 4)
      expect(proj.s).toBeCloseTo(s, 1)
      expect(proj.lateral).toBeCloseTo(2.2, 1)
      expect(proj.altitude).toBeCloseTo(1.4, 1)
    }
  })
})

describe('Real Jolt WASM physics & OdysseySimulation 3.4 km dynamics', () => {
  const spline = createVerticalSliceSpline()

  it('catches a W-only rider on the outer ridge before any obstacle', async () => {
    const sim = new OdysseySimulation(spline, await createHoverPhysics(spline))
    sim.start()
    let hit = false
    for (let i = 0; i < 120 * 15; i++) {
      const before = sim.snapshot.speed
      const { events, snapshot } = sim.step(1 / 120, { ...neutral, throttle: true })
      expect(snapshot.recallTimer).toBe(0)
      if (events.some(e => e.type === 'hard_impact' || e.type === 'wall_scrape')) {
        expect(snapshot.s).toBeLessThan(580)
        expect(Math.abs(snapshot.lateral)).toBeGreaterThan(22)
        expect(snapshot.speed).toBeLessThan(before * 0.9)
        expect(snapshot.impactShake).toBeGreaterThan(0)
        hit = true
        break
      }
    }
    expect(hit).toBe(true)
    sim.dispose()
  })

  it('finishes on digital W/A/S/D at 12 control samples per second without hits', async () => {
    const sim = new OdysseySimulation(spline, await createHoverPhysics(spline))
    sim.start()
    let input = neutral
    let carved = false
    for (let i = 0; i < 120 * 120 && sim.snapshot.s < 3288; i++) {
      if (i % 10 === 0) {
        const command = follow(spline, sim.snapshot, 47)
        input = { ...command, steer: Math.abs(command.steer) > 0.32 ? Math.sign(command.steer) : 0 }
      }
      const { snapshot, events } = sim.step(1 / 120, input)
      carved ||= snapshot.carving
      for (const e of events) if (/impact|scrape|recall/.test(e.type))
        throw Error(e.type + ' at ' + snapshot.s)
    }
    expect(carved).toBe(true)
    expect(sim.snapshot.s).toBe(3288)
    expect(sim.snapshot.phase).toBe('finish')
    sim.dispose()
  })

  it('can hold the gorge apex with S+D where throttle and full D run wide', async () => {
    const sim = new OdysseySimulation(spline, await createHoverPhysics(spline))
    const lateral = (brake: boolean) => {
      sim.start()
      sim.teleport(1220, 47)
      for (let i = 0; i < 60; i++) sim.step(1 / 120, { ...neutral, steer: 1, throttle: true, brake })
      return sim.snapshot.lateral
    }
    expect(lateral(false)).toBeLessThan(-0.45)
    expect(lateral(true)).toBeGreaterThan(2)
    sim.dispose()
  })

  it('has large opposing sweeps, a straight arch and a straight final approach', () => {
    for (const act of spline.acts.slice(0, 5)) {
      const yaw = spline.samples.filter(f => f.s >= act.startS && f.s <= act.endS).map(f => f.yaw)
      expect(Math.max(...yaw)).toBeGreaterThanOrEqual(1)
      expect(Math.min(...yaw)).toBeLessThanOrEqual(-1)
      expect(Math.max(...yaw.map(Math.abs))).toBeLessThanOrEqual(1.45)
    }
    for (const f of spline.samples) {
      if ((f.s >= 1430 && f.s <= 1510) || f.s >= 2960) expect(f.yaw).toBe(0)
      if (f.s >= 1430 && f.s <= 1510) expect(f.pitch).toBeCloseTo(-5 * Math.PI / 180, 8)
    }
  })

  it.each(spline.spec.obstacles)('collides with the actual $kind mesh at $s m and loses momentum', async site => {
    const world = await createHoverPhysics(spline)
    const start = site.s - 6
    const body = world.createRacer(spline.toWorld(start, site.lateral, 0.72), spline.sampleAt(start).tangent.multiplyScalar(47))
    const out = createEmptyStepResult()
    out.s = start
    for (let tick = 0; tick < 28; tick++) {
      world.applyRacerControls(body, 1 / 120, spline, out.s, 0, 47, false, false)
      world.stepWorld(1 / 120)
      world.readRacerPostStep(body, 1 / 120, spline, out)
      if (out.contact.hardImpact) break
    }
    expect(out.contact.hardImpact).toBeGreaterThan(0.1)
    expect(out.forwardSpeed).toBeLessThan(34)
    expect(Math.abs(site.s - out.s)).toBeLessThan(site.radius + 1)
    world.dispose()
  })

  it.each(spline.spec.obstacles.filter(o => o.kind === 'reef'))('clears reef $s with a real Space jump', async site => {
    const sim = new OdysseySimulation(spline, await createHoverPhysics(spline))
    sim.start()
    sim.teleport(site.s - 13, 24)
    const events = new Set<string>()
    let height = 0
    for (let i = 0; i < 165; i++) {
      const { snapshot, events: stepEvents } = sim.step(1 / 120, { ...neutral, jumpQueued: i === 0 })
      for (const e of stepEvents) events.add(e.type)
      if (Math.abs(snapshot.s - site.s) < 0.2) {
        height = snapshot.altitude
        expect(Math.abs(snapshot.lateral - site.lateral)).toBeLessThan(site.radius)
      }
    }
    expect(height).toBeGreaterThan(site.height + 0.97)
    expect(events.has('jump') && events.has('touchdown')).toBe(true)
    expect([...events].filter(e => /impact|scrape|recall/.test(e))).toEqual([])
    sim.dispose()
  })

  it('steers a Jolt racer across all 3400 m without any false impulses', async () => {
    const world = await createHoverPhysics(spline)
    const racer = world.createRacer(spline.toWorld(0, 0, 0.75), spline.sampleAt(0).tangent.multiplyScalar(47))
    const out = createEmptyStepResult()
    for (let i = 0; i < 10000 && out.s < spline.length; i++) {
      const input = follow(spline, out, 47)
      world.applyRacerControls(racer, 1 / 120, spline, out.s, input.steer, input.brake ? 31 : 47, input.brake, false)
      world.stepWorld(1 / 120)
      world.readRacerPostStep(racer, 1 / 120, spline, out)
      if (out.contact.wallScrape || out.contact.hardImpact) throw new Error('phantom at ' + out.s)
    }
    expect(out.s).toBeGreaterThanOrEqual(3400)
    world.dispose()
  })

  it.each([24, 47, 78])('glides, lands once and stops on deck at %i m/s', async (speed) => {
    const sim = new OdysseySimulation(spline, await createHoverPhysics(spline))
    sim.start()
    sim.teleport(2980, speed)
    let maxAlt = 0,
      touchdown = 0,
      finish = 0
    let prev = Infinity
    for (let i = 0; i < 2500; i++) {
      const { snapshot: st, events } = sim.step(1 / 120, { ...neutral, throttle: speed > 24, surge: speed > 47 })
      if (st.gliding) {
        if (!st.airborne) throw new Error('premature ground')
        maxAlt = Math.max(maxAlt, st.altitude)
      }
      for (const e of events) {
        if (e.type === 'touchdown') touchdown++
        if (e.type === 'finish') {
          finish++
          expect(st.s).toBeGreaterThanOrEqual(3180)
          expect(st.s).toBeLessThan(3215)
          expect(st.pos.y - spline.deckElevation).toBeCloseTo(1, 0)
        }
      }
      if (st.phase === 'finish') {
        if (st.speed > prev + 0.01) throw new Error('accelerated on deck')
        prev = st.speed
      }
    }
    expect(maxAlt).toBeGreaterThan(5)
    expect([touchdown, finish]).toEqual([1, 1])
    expect(sim.snapshot.speed).toBe(0)
    expect(sim.snapshot.s).toBe(spline.spec.ark.stop)
    expect(sim.snapshot.pos.y).toBeCloseTo(spline.deckElevation + 1.02)
    sim.dispose()
    sim.dispose()
  })

  it('boots genuine Jolt WASM, cruises calmly (~86 km/h), and respects W+S Edge Carve override', async () => {
    const backend = await createHoverPhysics(spline)
    expect(backend.isJolt).toBe(true)
    const sim = new OdysseySimulation(spline, backend)
    sim.start()

    // Calm scenic default cruise (no throttle)
    for (let i = 0; i < 120; i++) sim.step(1 / 60, neutral)
    const cruiseKmh = sim.snapshot.speed * 3.6
    expect(cruiseKmh).toBeGreaterThan(72)
    expect(cruiseKmh).toBeLessThan(108)
    expect(sim.snapshot.altitude).toBeGreaterThan(0.5)
    expect(sim.snapshot.altitude).toBeLessThan(1.6)

    // Throttle acceleration
    for (let i = 0; i < 150; i++) sim.step(1 / 60, { ...neutral, throttle: true })
    const throttleKmh = sim.snapshot.speed * 3.6
    expect(throttleKmh).toBeGreaterThan(150)

    // Prism Surge burns Qi and surges past 250 km/h
    for (let i = 0; i < 110; i++) sim.step(1 / 60, { ...neutral, throttle: true, surge: true })
    expect(sim.snapshot.peakKmh).toBeGreaterThan(250)
    const lowQi = sim.snapshot.qi
    expect(lowQi).toBeLessThan(70)

    // W + S + A/D Edge Carve MUST override throttle, slow down, and rapidly recharge Qi!
    for (let i = 0; i < 80; i++) sim.step(1 / 60, { ...neutral, throttle: true, brake: true, steer: 0.85 })
    expect(sim.snapshot.carving).toBe(true)
    expect(sim.snapshot.speed * 3.6).toBeLessThan(throttleKmh)
    expect(sim.snapshot.qi).toBeGreaterThan(lowQi + 20)

    sim.dispose()
  })

  it('executes genuine Jolt Space jump with clear airborne altitude and jump/touchdown events', async () => {
    const backend = await createHoverPhysics(spline)
    const sim = new OdysseySimulation(spline, backend)
    sim.start()
    for (let i = 0; i < 60; i++) sim.step(1 / 60, neutral)

    let jumped = false
    let landed = false
    let maxAlt = 0
    for (let i = 0; i < 140; i++) {
      const { events } = sim.step(1 / 60, { ...neutral, jumpQueued: i === 0 })
      maxAlt = Math.max(maxAlt, sim.snapshot.altitude)
      if (events.some((e) => e.type === 'jump')) jumped = true
      if (events.some((e) => e.type === 'touchdown')) landed = true
    }

    expect(jumped).toBe(true)
    expect(maxAlt).toBeGreaterThan(2.0)
    expect(landed).toBe(true)
    sim.dispose()
  })

  it.each([
    [0.6, 'wall_scrape', 0.11, 0.17],
    [1, 'hard_impact', 0.35, 0.45],
  ] as const)('measures the single-step impact loss at steering %f', async (steer, event, low, high) => {
    const sim = new OdysseySimulation(spline, await createHoverPhysics(spline))
    sim.start()
    sim.teleport(1240, 47)
    let loss = 0
    for (let i = 0; i < 320; i++) {
      const before = sim.snapshot.speed
      const { events, snapshot } = sim.step(1 / 120, { ...neutral, throttle: true, steer })
      if (events.some((e) => e.type === 'wall_scrape' || e.type === 'hard_impact')) {
        expect(events.map(e => e.type)).toContain(event)
        loss = 1 - snapshot.speed / before
        break
      }
    }
    sim.dispose()
    expect(loss).toBeGreaterThanOrEqual(low)
    expect(loss).toBeLessThanOrEqual(high)
  })

  it('applies real Jolt wall/trunk collision slowdown (wall_scrape / hard_impact)', async () => {
    const backend = await createHoverPhysics(spline)
    const sim = new OdysseySimulation(spline, backend)
    sim.start()
    // Teleport just inside the canyon gorge wall zone at high speed and steer hard into the granite cliff
    sim.teleport(1250, 48)
    const speedBefore = sim.snapshot.speed
    let collided = false
    let minSpeedAfter = speedBefore

    for (let i = 0; i < 150; i++) {
      const { events } = sim.step(1 / 60, { ...neutral, throttle: true, steer: 1 })
      if (events.some((e) => e.type === 'wall_scrape' || e.type === 'hard_impact')) {
        collided = true
      }
      if (collided) minSpeedAfter = Math.min(minSpeedAfter, sim.snapshot.speed)
    }

    expect(collided).toBe(true)
    expect(minSpeedAfter).toBeLessThan(speedBefore * 0.88)

    // Sustained wall-carve rubbing stays playable (> 13 m/s, never collapses to dead-stop at 120Hz!)
    sim.teleport(1250, 31)
    for (let i = 0; i < 120; i++) {
      sim.step(1 / 60, { ...neutral, brake: true, steer: 1 })
    }
    expect(sim.snapshot.speed).toBeGreaterThan(13)
    sim.dispose()
  })

  it('maintains positive buoyant altitude over the 210m iron-chain spans (zero underground sink)', async () => {
    const backend = await createHoverPhysics(spline)
    const sim = new OdysseySimulation(spline, backend)
    sim.start()
    sim.teleport(1775, 32)

    let seenChain = false
    let minAltOnChain = Infinity
    for (let i = 0; i < 500; i++) {
      sim.step(1 / 60, neutral)
      if (sim.snapshot.inChainSpan) {
        seenChain = true
        minAltOnChain = Math.min(minAltOnChain, sim.snapshot.altitude)
      }
      if (sim.snapshot.s > 2010) break
    }

    expect(seenChain).toBe(true)
    expect(minAltOnChain).toBeGreaterThan(0.6)
    sim.dispose()
  })

  it('completes the full 3400m 6-act odyssey with real Jolt WASM and smooth post-finish glide', async () => {
    const backend = await createHoverPhysics(spline)
    const sim = new OdysseySimulation(spline, backend)
    sim.start()

    const actsVisited = new Set<number>()
    const eventsSeen = new Set<string>()
    let sawTreeHollow = false
    let sawWater = false
    let sawChain = false

    for (let i = 0; i < 5200 && sim.snapshot.phase === 'run'; i++) {
      const res = sim.step(1 / 60, follow(spline, sim.snapshot, 47))
      actsVisited.add(sim.snapshot.actIndex)
      if (sim.snapshot.inTreeHollow) sawTreeHollow = true
      if (sim.snapshot.overWater) sawWater = true
      if (sim.snapshot.inChainSpan) sawChain = true
      for (const e of res.events) eventsSeen.add(e.type)
    }

    expect(sim.snapshot.phase).toBe('finish')
    expect(sim.snapshot.s).toBeGreaterThanOrEqual(3180)
    expect(sim.snapshot.s).toBeLessThan(3215)
    expect(sim.snapshot.onDeck).toBe(true)
    expect(eventsSeen.has('recall')).toBe(false)
    expect(actsVisited.size).toBe(6)
    expect(sawTreeHollow).toBe(true)
    expect(sawWater).toBe(true)
    expect(sawChain).toBe(true)
    expect(eventsSeen.has('cloud_enter')).toBe(true)
    expect(eventsSeen.has('cloud_exit')).toBe(true)
    expect(eventsSeen.has('finish')).toBe(true)
    // Zero phantom mid-air collisions when flying smoothly down center line across all 6 act seams!
    expect(eventsSeen.has('wall_scrape')).toBe(false)
    expect(eventsSeen.has('hard_impact')).toBe(false)

    // Smooth post-finish glide (doesn't snap-freeze dead on line!)
    const finishS = sim.snapshot.s
    for (let i = 0; i < 30; i++) sim.step(1 / 60, neutral)
    expect(sim.snapshot.s).toBeGreaterThan(finishS + 3)

    sim.dispose()
  })

  it('stays on the sea cliff under full steering and remains 30Hz/144Hz deterministic', async () => {
    const sim = new OdysseySimulation(spline, await createHoverPhysics(spline))
    sim.start()
    sim.teleport(2560, 38)
    let hits = 0
    for (let i = 0; i < 240; i++) {
      const { events, snapshot } = sim.step(1 / 60, { ...neutral, steer: 1, throttle: true })
      expect(snapshot.recallTimer).toBe(0)
      hits += events.filter(e => /impact|scrape/.test(e.type)).length
    }
    expect(hits).toBeGreaterThan(0)
    expect(sim.snapshot.s).toBeGreaterThan(2660)
    sim.dispose()

    // Pause stops progression completely
    const bPause = await createHoverPhysics(spline)
    const simP = new OdysseySimulation(spline, bPause)
    simP.start()
    for (let i = 0; i < 30; i++) simP.step(1 / 60, neutral)
    simP.pause()
    const pausedS = simP.snapshot.s
    for (let i = 0; i < 30; i++) simP.step(1 / 60, { ...neutral, throttle: true })
    expect(simP.snapshot.s).toBe(pausedS)
    simP.dispose()

    // 30Hz vs 144Hz determinism under real Jolt WASM!
    const runAt = async (hz: number) => {
      const b = await createHoverPhysics(spline)
      const s = new OdysseySimulation(spline, b)
      s.start()
      const total = 1.5
      let t = 0
      while (t < total - 1e-9) {
        const dt = Math.min(1 / hz, total - t)
        s.step(dt, { ...neutral, throttle: true, steer: 0.2 })
        t += dt
      }
      const snap = {
        s: Math.round(s.snapshot.s * 100),
        speed: Math.round(s.snapshot.speed * 100),
        qi: Math.round(s.snapshot.qi * 100),
      }
      s.dispose()
      return snap
    }
    expect(await runAt(30)).toEqual(await runAt(144))

    // Multi-body Stage 2 contract (2 racers batched on 1 stepWorld) + safe double-dispose!
    const multi = await createHoverPhysics(spline)
    const f0 = spline.sampleAt(20)
    const p1 = spline.toWorld(20, -2.5, 0.75)
    const p2 = spline.toWorld(20, 2.5, 0.75)
    const v0 = { x: f0.tangent.x * 24, y: f0.tangent.y * 24, z: f0.tangent.z * 24 }
    const r1 = multi.createRacer({ x: p1.x, y: p1.y, z: p1.z }, v0)
    const r2 = multi.createRacer({ x: p2.x, y: p2.y, z: p2.z }, v0)
    const o1 = createEmptyStepResult()
    const o2 = createEmptyStepResult()
    for (let i = 0; i < 120; i++) {
      multi.applyRacerControls(r1, 1 / 120, spline, o1.s || 20, 0, 24, false, false)
      multi.applyRacerControls(r2, 1 / 120, spline, o2.s || 20, 0, 24, false, false)
      multi.stepWorld(1 / 120)
      multi.readRacerPostStep(r1, 1 / 120, spline, o1)
      multi.readRacerPostStep(r2, 1 / 120, spline, o2)
    }
    // 1.0s at 24 m/s -> ~44m (proves 1x time speed with 2 bodies, NOT 2x!)
    expect(o1.s).toBeGreaterThan(40)
    expect(o1.s).toBeLessThan(52)
    expect(o2.s).toBeGreaterThan(40)
    expect(o2.s).toBeLessThan(52)
    multi.dispose()
    expect(() => multi.dispose()).not.toThrow()
  })
})

describe('v3 fixed-step flight and camera choreography', () => {
  const spline = createVerticalSliceSpline()

  it('finishes cruise at the same fixed tick at 30 and 144 Hz, including braking', async () => {
    async function run(hz: number) {
      const sim = new OdysseySimulation(spline, await createHoverPhysics(spline))
      sim.start()
      const milestones: string[] = []
      let input = neutral
      for (let i = 0; i < hz * 149; i++) {
        // Same six control samples per second on both displays.
        if (i % (hz / 6) === 0) input = follow(spline, sim.snapshot, 24)
        const { events } = sim.step(1 / hz, input)
        for (const e of events) milestones.push(e.type)
      }
      const final = sim.snapshot
      sim.dispose()
      expect(final.phase).toBe('finish')
      expect(final.time).toBeGreaterThan(120)
      expect(final.time).toBeLessThan(140)
      expect(final.speed).toBe(0)
      expect(milestones.filter((x) => x === 'finish')).toHaveLength(1)
      expect(milestones.filter((x) => /impact|scrape|recall/.test(x))).toEqual([])
      return { final, milestones }
    }
    expect(await run(30)).toEqual(await run(144))
  })

  it('keeps a level deck and six ordered acts, with two 210 m crossings', () => {
    expect(spline.acts.map((a) => [a.label, a.startS, a.endS])).toEqual([
      ['破云凌峰', 0, 580],
      ['悬瀑鹤谷', 580, 1180],
      ['赤壁一线天', 1180, 1750],
      ['锁链浮峰', 1750, 2380],
      ['苍松海崖', 2380, 2980],
      ['御剑登舟', 2980, 3400],
    ])
    expect(spline.spec.chainSpans.map((span) => span.endS - span.startS)).toEqual([210, 210])
    const { deck, stop, width, length } = spline.spec.ark
    expect([deck, length, width]).toEqual([3180, 120, 28])
    expect(stop).toBeLessThan(deck + length)
    for (let s = deck; s <= deck + length; s += 0.5) {
      const frame = spline.sampleAt(s)
      expect(frame.isDeck).toBe(true)
      expect(frame.isGlide).toBe(false)
      expect(spline.toWorld(s, 8).y).toBeCloseTo(spline.deckElevation, 6)
    }
  })

  it('preserves the manual orbit through V and F, waits 2.5s and returns to the cinematic shot', async () => {
    const sim = new OdysseySimulation(spline, await createHoverPhysics(spline))
    sim.start()
    const camera = new OdysseyCameraRig()
    const update = (frames: number, view: 'blade' | 'chase' = 'chase') => {
      for (let i = 0; i < frames; i++) camera.update(sim.snapshot, spline, view, 'cinema', 16 / 9, 1 / 60, i / 60)
    }
    camera.setOrbit(Math.PI * 2 + 2, Math.PI)
    update(149)
    expect(camera.orbitYaw).toBeCloseTo(2)
    expect(camera.orbitPitch).toBeCloseTo((38 * Math.PI) / 180)
    camera.toggleLock()
    update(240)
    update(1, 'blade')
    expect(camera.camera.position.distanceTo(sim.snapshot.pos)).toBeLessThan(1)
    update(1)
    expect(camera.camera.position.distanceTo(sim.snapshot.pos)).toBeGreaterThan(3)
    expect(camera.orbitYaw).toBeCloseTo(2)
    camera.toggleLock()
    update(149)
    expect(camera.orbitYaw).toBeCloseTo(2)
    update(120)
    expect(camera.orbitYaw).toBeCloseTo(0, 3)
    sim.teleport(3080)
    update(120)
    expect(camera.camera.position.distanceTo(sim.snapshot.pos)).toBeGreaterThan(8)
    sim.teleport(3180)
    sim.step(1 / 60)
    update(300)
    expect(camera.orbitYaw).toBeCloseTo((138 * Math.PI) / 180, 2)
    expect(camera.orbitPitch).toBeLessThan(0)
    sim.dispose()
  })
})

describe('contact inside the sacred tree', () => {
  const spline = createVerticalSliceSpline()
  it('hits the bark before the outer canyon wall', async () => {
    const sim = new OdysseySimulation(spline, await createHoverPhysics(spline))
    sim.start()
    sim.teleport(1452, 24)
    let contact = false
    for (let i = 0; i < 100; i++) {
      const { events, snapshot } = sim.step(1 / 120, { ...neutral, steer: 1 })
      if (events.some((e) => e.type === 'hard_impact' || e.type === 'wall_scrape')) {
        contact = true
        expect(snapshot.inTreeHollow).toBe(true)
        expect(Math.abs(snapshot.lateral)).toBeLessThan(6.2)
        break
      }
    }
    sim.dispose()
    expect(contact).toBe(true)
  })
  it.each([-1, 1])('can slide past the hollow entrance on side %i', async (steer) => {
    const sim = new OdysseySimulation(spline, await createHoverPhysics(spline))
    sim.start()
    sim.teleport(1400, 31)
    for (let i = 0; i < 120 * 7; i++) sim.step(1 / 120, { ...neutral, steer, brake: true })
    expect(sim.snapshot.s).toBeGreaterThan(1492)
    sim.dispose()
  })
})
