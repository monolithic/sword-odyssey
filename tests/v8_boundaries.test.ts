import * as T from 'three'
import { describe, expect, it } from 'vitest'
import { createCourseSpline } from '../src/core/courses'
import { createHoverPhysics } from '../src/core/joltPhysics'
import { OdysseySimulation, RECALL_DURATION } from '../src/core/simulation'
import { buildBoundaryWindRibbons } from '../src/render/boundaryGuides'
import { worldUniforms } from '../src/render/curvatureShader'
import type { PBRTextureSet } from '../src/render/pbrTextures'
import { buildOdysseyWorld } from '../src/render/worldBuilder'
import { follow, followPlunge } from './steering'

const dt = 1 / 120
const throttle = { throttle: true, steer: 0, brake: false, jumpQueued: false, surge: false }

describe.each(['classic', 'plunge'] as const)('V8 %s', id => {
  const spline = createCourseSpline(id)
  const { glide, deck, stop } = spline.spec.ark

  it('blends over 60m, respects the solid side and stays continuous through every seam', () => {
    for (const side of [-1, 1] as const) {
      let prev = spline.outerBoundaryAt(0, side)
      let maxSlope = 0
      for (let i = 1; i <= glide * 4; i++) {
        const s = i / 4
        const w = spline.outerBoundaryAt(s, side)
        maxSlope = Math.max(maxSlope, Math.abs(w - prev) * 4)
        prev = w
      }
      expect(maxSlope).toBeLessThan(0.55)
      expect(spline.outerBoundaryAt(glide + 0.01, side)).toBe(Infinity)
      const end = id === 'classic' ? 1750 : 2350
      const rock = spline.corridorHalfWidthAt(end)
      expect(spline.outerBoundaryAt(end, side)).toBe(rock)
      for (const [distance, fraction] of [[15, 0.15625], [30, 0.5], [60, 1]]) {
        const wide = Math.max(24, spline.sampleAt(end + distance).halfWidth + 14)
        expect(spline.outerBoundaryAt(end + distance, side)).toBeCloseTo(rock + (wide - rock) * fraction, 6)
      }
    }
    if (id === 'plunge') {
      expect(spline.outerBoundaryAt(750, -1)).toBe(6.2)
      expect(spline.outerBoundaryAt(750, 1)).toBe(24)
      expect(spline.outerBoundaryAt(1120, -1)).toBe(spline.singleWallAt(1120)!.offset)
      expect(spline.outerBoundaryAt(1120, 1)).toBe(spline.corridorHalfWidthAt(1120))
    } else {
      expect(spline.outerBoundaryAt(750, -1)).toBe(26)
      expect(spline.outerBoundaryAt(1470, 1)).toBe(6.2)
    }
  })

  it.each([-1, 1])('slides forward under full steering %i even with repeated jumps and surge', async steer => {
    const sim = new OdysseySimulation(spline, await createHoverPhysics(spline))
    try {
      for (const surge of [false, true]) {
        sim.start()
        let maxOverflow = -Infinity, maxBacktrack = 0, hitAt = -1, maxLoss = 0, maxFlash = 0
        let st = sim.snapshot
        for (let tick = 0; tick < 120 * 150 && st.s < glide; tick++) {
          const prev = st
          const result = sim.step(dt, { ...throttle, steer, surge, jumpQueued: surge && tick % 150 === 0 })
          st = result.snapshot
          maxBacktrack = Math.max(maxBacktrack, prev.s - st.s)
          maxFlash = Math.max(maxFlash, st.recallTimer)
          if (result.events.some(e => e.type === 'recall')) throw Error('Unexpected retry at ' + st.s)
          if (st.s >= glide - 8) continue
          const side = st.lateral < 0 ? -1 : 1
          const gap = spline.outerBoundaryAt(st.s, side) - Math.abs(st.lateral)
          maxOverflow = Math.max(maxOverflow, -gap)
          if (gap < 1.5 && !Number.isFinite(spline.corridorHalfWidthAt(st.s)) &&
              spline.singleWallAt(st.s)?.side !== side && result.events.some(e => /impact|scrape/.test(e.type))) {
            if (hitAt < 0) hitAt = st.s
            maxLoss = Math.max(maxLoss, 1 - st.speed / prev.speed)
            expect(st.impactShake).toBeGreaterThan(0)
          }
        }
        expect(hitAt).toBeGreaterThan(0)
        expect(maxLoss).toBeGreaterThan(0.1)
        expect(maxOverflow).toBeLessThanOrEqual(0)
        expect(maxBacktrack).toBe(0)
        expect(maxFlash).toBe(0)
        expect(st.s).toBeGreaterThanOrEqual(glide)
        expect(st.s - hitAt).toBeGreaterThan(200)
      }
    } finally {
      sim.dispose()
    }
  })

  it('rewards clean steering over W alone both before launch and at the finish', async () => {
    async function run(active: boolean) {
      const sim = new OdysseySimulation(spline, await createHoverPhysics(spline))
      const drive = id === 'classic' ? follow : followPlunge
      sim.start()
      let hits = 0, launch = 0
      try {
        for (let tick = 0; tick < 120 * 150; tick++) {
          const input = active ? drive(spline, sim.snapshot, spline.spec.speeds!.throttle) : throttle
          const { snapshot, events } = sim.step(dt, input)
          if (!launch && events.some(e => e.type === 'recall')) throw Error('Unexpected retry')
          if (!launch && snapshot.s >= glide) launch = snapshot.time
          hits += events.filter(e => /impact|scrape/.test(e.type)).length
          if (snapshot.phase === 'finish') return { hits, launch, time: snapshot.time }
        }
        throw Error('Did not finish at ' + sim.snapshot.s)
      } finally {
        sim.dispose()
      }
    }
    const clean = await run(true)
    const passive = await run(false)
    expect(clean.hits).toBe(0)
    expect(passive.hits).toBeGreaterThan(10)
    expect(passive.launch).toBeGreaterThan(clean.launch * 1.15)
    expect(passive.time).toBeGreaterThan(clean.time * 1.15)
  })

  it('only retries after falling to sea level and then boards safely', async () => {
    const sim = new OdysseySimulation(spline, await createHoverPhysics(spline))
    sim.start()
    sim.teleport(glide - 8, 47)
    let retries = 0
    for (let tick = 0; tick < 120 * 20 && sim.snapshot.s !== stop; tick++) {
      const { snapshot, events } = sim.step(dt, retries ? throttle : { ...throttle, steer: 1 })
      if (events.some(e => e.type === 'recall')) {
        expect(snapshot.s).toBeGreaterThanOrEqual(deck)
        expect(snapshot.onDeck).toBe(false)
        expect(snapshot.pos.y).toBeLessThanOrEqual(spline.seaLevel)
        expect(snapshot.recallTimer).toBe(RECALL_DURATION)
        retries++
      }
    }
    expect(retries).toBe(1)
    expect(sim.snapshot.phase).toBe('finish')
    expect(sim.snapshot.s).toBe(stop)
    sim.dispose()
  })

  it('places both transparent layers along open walls only, with no triangles crossing the centre', () => {
    const wind = buildBoundaryWindRibbons(new T.Group(), spline)
    const { geometry, material } = wind
    expect(material.uniforms.uSwordPos).toBe(worldUniforms.uSwordPos)
    expect(material.uniforms.uTime).toBe(worldUniforms.uTime)
    expect(material.depthWrite).toBe(false)
    expect(material.transparent).toBe(true)
    const pos = geometry.getAttribute('position'), uv = geometry.getAttribute('wind')
    const point = new T.Vector3()
    let maxError = 0, maxEdge = 0
    const layers = new Set<string>()
    for (let i = 0; i < pos.count; i++) {
      const s = uv.getX(i)
      const p = spline.projectWorld(point.fromBufferAttribute(pos, i), s)
      const side = p.lateral < 0 ? -1 : 1
      const layer = uv.getZ(i)
      layers.add(side + '/' + layer)
      if (s > glide - 8 || (uv.getW(i) > 0 && (Number.isFinite(spline.corridorHalfWidthAt(s)) ||
          spline.singleWallAt(s)?.side === side))) throw Error('Wind on solid wall or launch at ' + s)
      maxError = Math.max(maxError, Math.abs(Math.abs(p.lateral) + layer * 0.24 - spline.outerBoundaryAt(s, side)),
        Math.abs(p.altitude - (0.4 + 4.8 * uv.getY(i))))
    }
    const index = geometry.getIndex()!
    const other = new T.Vector3()
    for (let i = 0; i < index.count; i++) {
      const next = i % 3 === 2 ? i - 2 : i + 1
      point.fromBufferAttribute(pos, index.getX(i))
      other.fromBufferAttribute(pos, index.getX(next))
      maxEdge = Math.max(maxEdge, point.distanceTo(other))
    }
    expect(layers.size).toBe(4)
    expect(maxEdge).toBeLessThan(7)
    expect(maxError).toBeLessThan(0.01)
    geometry.dispose()
    material.dispose()
  })

  it('keeps all visual cliff walls strictly outside outerBoundaryAt across the entire course (P0-01 Raycaster)', () => {
    const scene = new T.Scene()
    const t = new T.Texture()
    const tex: PBRTextureSet = {
      meadowColor: t,
      meadowNormal: t,
      barkColor: t,
      barkNormal: t,
      cliffColor: t,
      cliffNormal: t,
      waterNormal: t,
      jointNormalAO: t,
      grainNormalRoughness: t,
      needles: t,
      markDirty() {},
      dispose() {},
    }
    const world = buildOdysseyWorld(scene, spline, tex)
    try {
      scene.updateMatrixWorld(true)
      const walls: T.Object3D[] = []
      world.root.traverse((o) => {
        if (o instanceof T.Mesh && /^(cliff-|plunge-cliff-|twin-cliff-|ice-wall-)/.test(o.name)) {
          walls.push(o)
        }
      })
      expect(walls.length).toBeGreaterThan(0)
      const ray = new T.Raycaster()
      const dir = new T.Vector3()
      const orig = new T.Vector3()
      const intrusions: string[] = []
      for (let s = 20; s <= glide - 10; s += 10) {
        const f = spline.sampleAt(s)
        for (const side of [-1, 1] as const) {
          const bound = spline.outerBoundaryAt(s, side)
          if (!Number.isFinite(bound)) continue
          orig.copy(f.pos).addScaledVector(f.up, 1.4)
          dir.copy(f.right).multiplyScalar(side)
          ray.set(orig, dir)
          ray.near = 0.1
          ray.far = bound - 0.3
          const hits = ray.intersectObjects(walls, false)
          if (hits.length > 0) {
            intrusions.push(`s=${s} side=${side} hit=${hits[0].distance.toFixed(2)} < bound=${bound.toFixed(2)} (${hits[0].object.name})`)
          }
        }
      }
      expect(intrusions).toEqual([])
    } finally {
      world.dispose()
      t.dispose()
    }
  }, 20000)
})
