import * as T from 'three'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createVerticalSliceSpline } from '../src/core/courseVerticalSlice'
import { createHoverPhysics } from '../src/core/joltPhysics'
import { OdysseySimulation } from '../src/core/simulation'
import { createEmptyProjection } from '../src/core/spline3d'
import type { InputState } from '../src/core/types'
import { MIN_BODY_DISTANCE, MIN_VIEW_DISTANCE, OdysseyCameraRig } from '../src/render/cameraRig'
import type { PBRTextureSet } from '../src/render/pbrTextures'
import { buildOdysseyWorld, type WorldHandles } from '../src/render/worldBuilder'

const neutral: InputState = { steer: 0, throttle: false, brake: false, surge: false, jumpQueued: false }
const HZ = 1 / 120
const deg = Math.PI / 180

describe('V5-T11 老法师 P0/P1/P2 blocker regressions', () => {
  const spline = createVerticalSliceSpline()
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

  it('P0-02: red canyon entrance visual cliff stays strictly outside the Jolt funnel across flyable heights', async () => {
    const cliffMeshes: T.Mesh[] = []
    world.root.traverse((obj) => {
      if (obj instanceof T.Mesh && obj.name.startsWith('cliff-')) {
        // Reject distant cliff patches before testing their triangles on every physics tick.
        obj.geometry.computeBoundingBox()
        cliffMeshes.push(obj)
      }
    })
    expect(cliffMeshes.length).toBeGreaterThan(4)
    const ray = new T.Raycaster()
    const sim = new OdysseySimulation(spline, await createHoverPhysics(spline))
    for (const side of [-1, 1]) {
      sim.start()
      sim.teleport(1110, 24)
      for (let i = 0; i < 120 * 10; i++) {
        const { snapshot } = sim.step(HZ, { ...neutral, steer: side })
        if (snapshot.s < 1120 || snapshot.s > 1250) continue
        const f = spline.sampleAt(snapshot.s)
        const center = f.pos.clone().addScaledVector(f.up, Math.max(0.5, snapshot.altitude))
        const dir = f.right.clone().multiplyScalar(side)
        ray.set(center, dir)
        ray.near = 0.1
        ray.far = Math.abs(snapshot.lateral) + 0.4
        const hits = ray.intersectObjects(cliffMeshes, false)
        expect(hits.length, `cliff penetrated at s=${snapshot.s.toFixed(1)} lat=${snapshot.lateral.toFixed(2)}`).toBe(0)
      }
    }
    sim.dispose()
  }, 15000)

  it('P0-03: off-center sea-cliff 90deg orbit (2600m holding A/D) has zero decorative rock occlusion', async () => {
    const rockMeshes: T.InstancedMesh[] = []
    world.root.traverse((obj) => {
      if (obj instanceof T.InstancedMesh && (obj.material as T.Material).customProgramCacheKey?.() === 'odyssey-triplanar') {
        obj.computeBoundingSphere()
        rockMeshes.push(obj)
      }
    })
    const ray = new T.Raycaster()
    const dir = new T.Vector3()
    const sim = new OdysseySimulation(spline, await createHoverPhysics(spline))
    const cam = new OdysseyCameraRig()
    for (const side of [-1, 1]) {
      sim.start()
      sim.teleport(2600, 24)
      cam.reset(true)
      cam.setOrbit(side * 90 * deg, 0.05)
      cam.toggleLock()
      for (let i = 0; i < 180; i++) {
        const { snapshot } = sim.step(1 / 60, { ...neutral, steer: side })
        if (Math.abs(snapshot.lateral) > spline.sampleAt(snapshot.s).halfWidth) continue
        cam.update(snapshot, spline, 'chase', 'cinema', 16 / 9, 1 / 60, i / 60)
        dir.subVectors(cam.viewTarget, cam.camera.position)
        const dist = dir.length()
        ray.set(cam.camera.position, dir.normalize())
        ray.near = 0.05
        ray.far = dist - 0.15
        expect(ray.intersectObjects(rockMeshes, false).length).toBe(0)
      }
    }
    sim.dispose()
  }, 15000)

  it('P1-01: pushing wide just past each reef or pillar never rewinds into it', async () => {
    const sim = new OdysseySimulation(spline, await createHoverPhysics(spline))
    for (const site of spline.spec.obstacles) {
      sim.start()
      const start = site.s + site.radius + 3
      sim.teleport(start, 24)
      const side = spline.sampleAt(start + 20).tangent.dot(spline.sampleAt(start).right) >= 0 ? -1 : 1
      let last = start
      for (let i = 0; i < 120 * 4; i++) {
        const { snapshot, events } = sim.step(HZ, { ...neutral, steer: side, brake: true })
        expect(events.some(e => e.type === 'recall')).toBe(false)
        expect(snapshot.s).toBeGreaterThanOrEqual(last)
        last = snapshot.s
      }
      expect(last).toBeGreaterThan(start + 35)
    }
    sim.dispose()
  })

  it('P1-02: tree-hollow circular arch collider keeps wall-hugging jump strictly inside visual bark arch', async () => {
    const tree = spline.spec.giantTrees[0]
    const proj = createEmptyProjection()
    const sim = new OdysseySimulation(spline, await createHoverPhysics(spline))
    for (const side of [-1, 1]) {
      sim.start()
      sim.teleport(1435, 24)
      for (let i = 0; i < 120 * 3; i++) {
        const wantJump = sim.snapshot.s >= 1449 && sim.snapshot.s < 1451
        const { snapshot } = sim.step(HZ, { ...neutral, steer: side, jumpQueued: wantJump })
        if (Math.abs(snapshot.s - tree.s) <= tree.halfLen) {
          const p = spline.projectWorldInto(snapshot.pos, snapshot.s, proj)
          const y = p.altitude + p.groundOffset
          const r = y > 0.5 ? Math.hypot(p.lateral, y - 0.5) : Math.abs(p.lateral)
          expect(r, `tree arch penetrated at s=${snapshot.s.toFixed(1)}`).toBeLessThanOrEqual(tree.radius - 0.2)
        }
      }
    }
    sim.dispose()
  })

  it('P1-03 & P2-01: right-edge deck hero camera picks inboard side, and outcrop avoidance preserves MIN_VIEW_DISTANCE', async () => {
    const sim = new OdysseySimulation(spline, await createHoverPhysics(spline))
    const cam = new OdysseyCameraRig()

    // P1-03: legal right-edge landing at +13.66m -> hero camera stays inboard (|lat| < 13.5m)
    sim.start()
    sim.teleport(3185, 24)
    const snap = { ...sim.snapshot, phase: 'finish' as const, lateral: 13.66, onDeck: true }
    const p = spline.toWorld(3288, 13.66, 1.02)
    snap.s = 3288
    snap.pos = { x: p.x, y: p.y, z: p.z }
    for (let i = 0; i < 240; i++) cam.update(snap, spline, 'chase', 'cinema', 16 / 9, 1 / 60, i / 60)
    const pr = spline.projectWorld(cam.camera.position, 3288)
    expect(cam.orbitYaw).toBeLessThan(0)
    expect(Math.abs(pr.lateral)).toBeLessThan(spline.spec.ark.width / 2 - 0.5)

    // P2-01: 2711.55m, 165deg orbit, -15deg pitch near coastal pillar -> distance stays >= MIN_VIEW_DISTANCE
    sim.start()
    sim.teleport(2711.55, 24)
    cam.reset(true)
    cam.setOrbit(165 * deg, -15 * deg)
    cam.toggleLock()
    cam.update(sim.snapshot, spline, 'chase', 'cinema', 16 / 9, 1 / 60, 0)
    expect(cam.camera.position.distanceTo(cam.viewTarget)).toBeGreaterThanOrEqual(MIN_VIEW_DISTANCE - 1e-6)
    expect(cam.camera.position.distanceTo(new T.Vector3(sim.snapshot.pos.x, sim.snapshot.pos.y, sim.snapshot.pos.z))).toBeGreaterThanOrEqual(
      MIN_BODY_DISTANCE - 1e-6,
    )
    sim.dispose()
  })

  it('P2-02: local iterative spline projection stays monotonic while moving forward on tight curves', () => {
    let prevS = -Infinity
    for (let s = 1260; s <= 1360; s += 0.25) {
      const f = spline.sampleAt(s)
      const p = f.pos.clone().addScaledVector(f.right, 7.5).addScaledVector(f.up, 0.75)
      const pr = spline.projectWorld({ x: p.x, y: p.y, z: p.z }, prevS > 0 ? prevS : s)
      expect(pr.s).toBeGreaterThanOrEqual(prevS - 1e-4)
      prevS = pr.s
    }
  })
})
