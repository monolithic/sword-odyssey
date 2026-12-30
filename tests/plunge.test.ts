import * as T from 'three'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { followPlunge } from './steering'
import { createCourseSpline } from '../src/core/courses'
import { createEmptyStepResult, createHoverPhysics } from '../src/core/joltPhysics'
import { obstacleGeometry } from '../src/core/obstacles'
import { OdysseySimulation } from '../src/core/simulation'
import { createEmptySample } from '../src/core/spline3d'
import type { InputState } from '../src/core/types'
import { MIN_BODY_DISTANCE, MIN_VIEW_DISTANCE, OdysseyCameraRig } from '../src/render/cameraRig'
import type { PBRTextureSet } from '../src/render/pbrTextures'
import { buildOdysseyWorld, type WorldHandles } from '../src/render/worldBuilder'

const neutral: InputState = { steer: 0, throttle: false, brake: false, surge: false, jumpQueued: false }
const HZ = 1 / 120
const deg = Math.PI / 180

describe('V6 Intermediate Training Ground — 绝壁天坠道 (Plunge Route)', () => {
  const spline = createCourseSpline('plunge')
  const scene = new T.Scene()
  const texStub = new T.Texture()
  let world: WorldHandles

  beforeAll(() => {
    const textures: PBRTextureSet = {
      meadowColor: texStub,
      meadowNormal: texStub,
      barkColor: texStub,
      barkNormal: texStub,
      cliffColor: texStub,
      cliffNormal: texStub,
      waterNormal: texStub,
      jointNormalAO: texStub,
      grainNormalRoughness: texStub,
      needles: texStub,
      markDirty() {},
      dispose() {},
    }
    world = buildOdysseyWorld(scene, spline, textures)
    world.root.updateMatrixWorld(true)
  }, 15000)

  afterAll(() => {
    world?.dispose()
    texStub.dispose()
  })

  it('maintains orthonormal C0/C1 frames with a true -60 deg wingsuit plunge and flat 120m Sword Ark deck', () => {
    expect(spline.length).toBe(3100)
    expect(spline.acts.map((a) => a.label)).toEqual(['云巅破云', '百丈湿壁', '双峰刀缝', '寒玉冰渊', '雷云登舟'])
    expect(spline.seaLevel).toBeGreaterThan(-50)

    let minPitch = Infinity
    let maxBank = 0
    const scratch = createEmptySample()
    let prev = spline.sampleAt(0)
    for (let s = 1; s <= spline.length; s++) {
      const cur = spline.sampleAt(s)
      const c2 = spline.sampleAtInto(s, scratch)
      expect(c2.pos.distanceTo(cur.pos)).toBeLessThan(1e-6)
      expect(Math.abs(cur.tangent.dot(cur.up))).toBeLessThan(1e-4)
      expect(Math.abs(cur.tangent.dot(cur.right))).toBeLessThan(1e-4)
      expect(Math.abs(cur.yaw - prev.yaw)).toBeLessThan(0.035)
      expect(Math.abs(cur.pitch - prev.pitch)).toBeLessThan(0.035)
      expect(Math.abs(cur.bank - prev.bank)).toBeLessThan(0.035)
      minPitch = Math.min(minPitch, cur.pitch)
      maxBank = Math.max(maxBank, Math.abs(cur.bank))
      prev = cur
    }
    expect(minPitch).toBeLessThan(-55 * deg)
    expect(maxBank).toBeGreaterThan(16 * deg)
    expect(spline.sampleAt(860).waterfallCurtain).toBeGreaterThan(0.8)
    expect(spline.sampleAt(2500).stormIntensity).toBeGreaterThan(0.9)

    const { deck, length } = spline.spec.ark
    for (let s = deck; s <= deck + length; s += 2) {
      expect(spline.toWorld(s, 8).y).toBeCloseTo(spline.deckElevation, 5)
    }
  })

  it('keeps hands-off flight moving through repeated impacts without a mid-course reset', async () => {
    const sim = new OdysseySimulation(spline, await createHoverPhysics(spline))
    sim.start()
    let impacts = 0
    for (let i = 0; i < 120 * 200 && sim.snapshot.s < spline.spec.ark.glide; i++) {
      const { snapshot, events } = sim.step(HZ, neutral)
      if (snapshot.recallTimer || events.some(e => e.type === 'recall')) throw Error('Unexpected retry at ' + snapshot.s)
      impacts += events.filter(e => e.type === 'hard_impact').length
    }
    expect(sim.snapshot.s).toBeGreaterThanOrEqual(spline.spec.ark.glide)
    expect(impacts).toBeGreaterThan(5)
    sim.dispose()
  })

  it('completes all 5 acts cleanly with active steering (0 impacts/recalls) and stops on Sword Ark at 2988m', async () => {
    const sim = new OdysseySimulation(spline, await createHoverPhysics(spline))
    sim.start()
    const actsVisited = new Set<number>()
    let sawWaterfall = false
    let sawStorm = false
    for (let i = 0; i < 120 * 120 && sim.snapshot.s < spline.spec.ark.stop; i++) {
      const { snapshot, events } = sim.step(HZ, followPlunge(spline, sim.snapshot, 62))
      actsVisited.add(snapshot.actIndex)
      if (snapshot.waterfallCurtain > 0.5) sawWaterfall = true
      if (snapshot.stormIntensity > 0.7) sawStorm = true
      for (const e of events) {
        if (/impact|scrape|recall/.test(e.type)) {
          sim.dispose()
          throw new Error(`Unexpected ${e.type} at s=${snapshot.s.toFixed(1)} lat=${snapshot.lateral.toFixed(2)}`)
        }
      }
    }
    expect(actsVisited.size).toBe(5)
    expect(sawWaterfall).toBe(true)
    expect(sawStorm).toBe(true)
    expect(sim.snapshot.phase).toBe('finish')
    expect(sim.snapshot.s).toBe(spline.spec.ark.stop)
    expect(sim.snapshot.speed).toBe(0)
    expect(sim.snapshot.peakKmh).toBeGreaterThan(210)
    sim.dispose()
  }, 15000)

  it.each([36, 62, 89])('boards the Sword Ark cleanly in a single touchdown at %i m/s (up to 320 km/h)', async (speed) => {
    const sim = new OdysseySimulation(spline, await createHoverPhysics(spline))
    sim.start()
    sim.teleport(spline.spec.ark.glide - 15, speed)
    let touchdowns = 0
    let finishes = 0
    for (let i = 0; i < 2400; i++) {
      const { snapshot, events } = sim.step(HZ, { ...neutral, throttle: speed >= 62, surge: speed >= 89 })
      for (const e of events) {
        if (e.type === 'touchdown') touchdowns++
        if (e.type === 'finish') finishes++
        if (e.type === 'hard_impact' || e.type === 'recall') {
          sim.dispose()
          throw new Error(`Unexpected ${e.type} during ${speed} m/s boarding at s=${snapshot.s.toFixed(1)}`)
        }
      }
    }
    expect([touchdowns, finishes]).toEqual([1, 1])
    expect(sim.snapshot.s).toBe(spline.spec.ark.stop)
    expect(sim.snapshot.speed).toBe(0)
    sim.dispose()
  })

  it.each(spline.spec.obstacles)('collides accurately with rendered $kind Jolt mesh at $s m', async (site) => {
    const mesh = world.root.getObjectByName(site.kind + '-' + site.s) as T.Mesh
    const ref = obstacleGeometry(spline, site)
    expect(mesh.geometry.getAttribute('position').array).toEqual(ref.getAttribute('position').array)
    ref.dispose()

    const worldPhys = await createHoverPhysics(spline)
    const start = site.s - 6
    const body = worldPhys.createRacer(
      spline.toWorld(start, site.lateral, 0.75),
      spline.sampleAt(start).tangent.multiplyScalar(54),
    )
    const out = createEmptyStepResult()
    out.s = start
    for (let tick = 0; tick < 30; tick++) {
      worldPhys.applyRacerControls(body, HZ, spline, out.s, 0, 54, false, false)
      worldPhys.stepWorld(HZ)
      worldPhys.readRacerPostStep(body, HZ, spline, out)
      if (out.contact.hardImpact > 0.1) break
    }
    expect(out.contact.hardImpact).toBeGreaterThan(0.1)
    expect(out.forwardSpeed).toBeLessThan(42)
    worldPhys.dispose()
  })

  it('keeps sheer cliff, twin-peak gap and ice-crevasse walls aligned outside Jolt corridors & free-orbit safe', async () => {
    const walls: T.Mesh[] = []
    world.root.traverse((obj) => {
      if (obj instanceof T.Mesh && /^(plunge-cliff|twin-cliff|ice-wall)-/.test(obj.name)) walls.push(obj)
    })
    expect(walls.length).toBeGreaterThan(10)
    const ray = new T.Raycaster()
    // Continuous 5m scan across ALL Act 2 cliff, Act 2->3 seam (1090..1150m), Act 3 twin-gap, and Act 4 ice crevasse!
    for (let s = 470; s <= 2350; s += 5) {
      const f = spline.sampleAt(s)
      const center = f.pos.clone().addScaledVector(f.up, 2.0)
      const sw = spline.singleWallAt(s)
      const cw = spline.corridorHalfWidthAt(s)
      for (const side of [-1, 1] as const) {
        const limit = Math.min(sw && sw.side === side ? sw.offset : Infinity, cw)
        if (!Number.isFinite(limit)) continue
        ray.set(center, f.right.clone().multiplyScalar(side))
        ray.near = 0.1
        ray.far = limit + 0.2
        expect(ray.intersectObjects(walls, false).length, `wall intruded at s=${s} side=${side}`).toBe(0)
      }
    }

    // P0-01 real 120Hz full-left-steer run across the Act 2 -> Act 3 seam (1070..1165m): 0 rock penetration & 0 camera occlusion!
    const simSeam = new OdysseySimulation(spline, await createHoverPhysics(spline))
    const camSeam = new OdysseyCameraRig()
    simSeam.start()
    simSeam.teleport(1070, 36)
    const dir = new T.Vector3()
    for (let i = 0; i < 120 * 3.5 && simSeam.snapshot.s < 1165; i++) {
      const { snapshot } = simSeam.step(HZ, { ...neutral, steer: -1 })
      camSeam.update(snapshot, spline, 'chase', 'cinema', 16 / 9, HZ, i * HZ)
      const f = spline.sampleAt(snapshot.s)
      const center = f.pos.clone().addScaledVector(f.up, Math.max(0.6, snapshot.altitude))
      ray.set(center, f.right.clone().negate())
      ray.near = 0.1
      ray.far = Math.max(0.2, -snapshot.lateral + 0.35)
      expect(ray.intersectObjects(walls, false).length, `body penetrated cliff at s=${snapshot.s.toFixed(1)}`).toBe(0)
      dir.subVectors(camSeam.viewTarget, camSeam.camera.position)
      const dist = dir.length()
      ray.set(camSeam.camera.position, dir.normalize())
      ray.near = 0.05
      ray.far = dist - 0.15
      expect(ray.intersectObjects(walls, false).length, `camera occluded by cliff at s=${snapshot.s.toFixed(1)}`).toBe(0)
    }
    simSeam.dispose()

    // P0-02 verify Act 4 ice-floor spans strictly wider than both ice walls (zero edge gap!)
    const iceFloor = world.root.getObjectByName('ice-floor') as T.Mesh
    expect(iceFloor).toBeDefined()
    const ifPos = iceFloor.geometry.getAttribute('position')
    let minLat = Infinity,
      maxLat = -Infinity
    for (let i = 0; i < ifPos.count; i += 33) {
      const f = spline.sampleAt(1750 + (i / 33) * 2)
      const vL = new T.Vector3().fromBufferAttribute(ifPos, i).sub(f.pos).dot(f.right)
      const vR = new T.Vector3().fromBufferAttribute(ifPos, i + 32).sub(f.pos).dot(f.right)
      minLat = Math.min(minLat, vL)
      maxLat = Math.max(maxLat, vR)
    }
    expect(minLat).toBeLessThan(-17)
    expect(maxLat).toBeGreaterThan(17)

    // Free-orbit camera clearance along sheer cliff (Act 2) and 11m twin-peak gap (Act 3)
    const sim = new OdysseySimulation(spline, await createHoverPhysics(spline))
    const cam = new OdysseyCameraRig()
    for (const [s, steer] of [
      [740, -1],
      [1350, 1],
      [1980, -1],
    ] as const) {
      sim.start()
      sim.teleport(s, 36)
      cam.reset(true)
      cam.setOrbit(steer * 90 * deg, 0.04)
      cam.toggleLock()
      for (let i = 0; i < 90; i++) {
        const { snapshot } = sim.step(1 / 60, { ...neutral, steer })
        cam.update(snapshot, spline, 'chase', 'cinema', 16 / 9, 1 / 60, i / 60)
        expect(cam.camera.position.distanceTo(cam.viewTarget)).toBeGreaterThanOrEqual(MIN_VIEW_DISTANCE - 1e-6)
        expect(
          cam.camera.position.distanceTo(new T.Vector3(snapshot.pos.x, snapshot.pos.y, snapshot.pos.z)),
        ).toBeGreaterThanOrEqual(MIN_BODY_DISTANCE - 1e-6)
      }
    }
    sim.dispose()
  }, 15000)

  it('switches cleanly between classic and plunge courses repeatedly with zero disposal errors', async () => {
    const tmpScene = new T.Scene()
    const textures: PBRTextureSet = {
      meadowColor: texStub,
      meadowNormal: texStub,
      barkColor: texStub,
      barkNormal: texStub,
      cliffColor: texStub,
      cliffNormal: texStub,
      waterNormal: texStub,
      jointNormalAO: texStub,
      grainNormalRoughness: texStub,
      needles: texStub,
      markDirty() {},
      dispose() {},
    }
    for (const id of ['classic', 'plunge', 'classic', 'plunge'] as const) {
      const sp = createCourseSpline(id)
      const phys = await createHoverPhysics(sp)
      const sim = new OdysseySimulation(sp, phys)
      const w = buildOdysseyWorld(tmpScene, sp, textures)
      sim.start()
      sim.step(1 / 60, neutral)
      const wind = w.root.getObjectByName('BoundaryWindRibbons') as T.Mesh<T.BufferGeometry, T.ShaderMaterial>
      expect(wind).toBeInstanceOf(T.Mesh)
      let geometries = 0, materials = 0
      wind.geometry.addEventListener('dispose', () => geometries++)
      wind.material.addEventListener('dispose', () => materials++)
      w.dispose()
      w.dispose()
      expect([geometries, materials]).toEqual([1, 1])
      sim.dispose()
      sim.dispose()
      expect(tmpScene.children).toHaveLength(0)
    }
  }, 20000)
})
