import { obstacleGeometry } from '../src/core/obstacles'
import * as T from 'three'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createVerticalSliceSpline } from '../src/core/courseVerticalSlice'
import { createHoverPhysics } from '../src/core/joltPhysics'
import { OdysseySimulation } from '../src/core/simulation'
import { OdysseyCameraRig } from '../src/render/cameraRig'
import { basinProfile, carveRock, plungeSites } from '../src/render/landscape'
import type { PBRTextureSet } from '../src/render/pbrTextures'
import { buildOdysseyWorld, type WorldHandles } from '../src/render/worldBuilder'

describe('V5 geological prototypes', () => {
  it.each([0, 1, 2, 3, 4, 5])('rock %i is closed, smooth, shaded and rooted', (kind) => {
    const geo = carveRock(kind)
    const index = geo.getIndex()!
    const pos = geo.getAttribute('position'),
      normals = geo.getAttribute('normal')
    const colors = geo.getAttribute('color')
    expect(index.count / 3).toBeGreaterThanOrEqual(350)
    expect(index.count / 3).toBeLessThanOrEqual(650)
    const edges = new Map<number, number>()
    const n = new T.Vector3()
    let min = 1,
      max = 0,
      bottom = 0
    for (let i = 0; i < pos.count; i++) {
      expect(n.fromBufferAttribute(normals, i).length()).toBeCloseTo(1, 5)
      bottom = Math.min(bottom, pos.getY(i))
      min = Math.min(min, colors.getX(i))
      max = Math.max(max, colors.getX(i))
    }
    expect(max - min).toBeGreaterThan(0.27)
    expect(bottom).toBeLessThan(-0.5)
    for (let i = 0; i < index.count; i++) {
      const a = index.getX(i),
        b = index.getX(i % 3 === 2 ? i - 2 : i + 1)
      const key = Math.min(a, b) * pos.count + Math.max(a, b)
      edges.set(key, (edges.get(key) ?? 0) + 1)
    }
    expect(new Set(edges.values())).toEqual(new Set([2]))
    geo.dispose()
  })
})

describe('V5 production world geometry', () => {
  const scene = new T.Scene()
  const spline = createVerticalSliceSpline()
  const t = new T.Texture()
  let world: WorldHandles
  beforeAll(() => {
    // No WebGL renderer needed: real world construction uses only the texture handles here.
    const textures: PBRTextureSet = {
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
    world = buildOdysseyWorld(scene, spline, textures)
  }, 15000)
  afterAll(() => {
    world?.dispose()
    t.dispose()
  })

  const geometry = (name: string) => (world.root.getObjectByName(name) as T.Mesh).geometry

  it('buries both ends and both sides of the water grid in the same continuous terrain', () => {
    const ground = geometry('ridge-260').getAttribute('position')
    const water = geometry('emerald-pool').getAttribute('position')
    let margin = Infinity
    for (let i = 0; i <= 670; i++) {
      for (let j = 0; j <= 68; j++) {
        if (i !== 0 && i !== 670 && j !== 0 && j !== 68) continue
        const k = (540 - 260 + 22 + i) * 97 + 14 + j
        margin = Math.min(margin, ground.getY(k) - water.getY(i * 69 + j))
      }
    }
    expect(margin).toBeGreaterThan(0.05)
  })

  it('keeps the stream bed within depth bounds and sends its actual depth to the material', () => {
    const ground = geometry('ridge-260').getAttribute('position')
    const pool = geometry('emerald-pool')
    const data = pool.getAttribute('poolData'),
      water = pool.getAttribute('position')
    let error = 0,
      min = Infinity,
      max = 0
    for (let s = 540; s <= 1210; s++)
      for (let lat = -34; lat <= 34; lat++) {
        const k = (s - 540) * 69 + lat + 34
        const actual = water.getY(k) - ground.getY((s - 260 + 22) * 97 + lat + 48)
        error = Math.max(error, Math.abs(data.getX(k) - actual))
        if (s < 590 || s > 1165 || basinProfile(s, lat).shore < 4) continue
        min = Math.min(min, actual)
        max = Math.max(max, actual)
      }
    expect(min).toBeGreaterThanOrEqual(2.7999)
    expect(max).toBeLessThanOrEqual(6.8001)
    expect(max - min).toBeGreaterThan(2)
    expect(error).toBeLessThan(0.0001)
    for (const [s, side] of plungeSites) expect(data.getZ((s - 540) * 69 + 34 + side * 24)).toBe(1)
  })

  it('extends both walls below the bed and joins neighboring strip normals', () => {
    for (const side of [-1, 1]) {
      let prev: T.BufferGeometry | undefined
      for (let s = 460; s <= 1210; s += 160) {
        const geo = geometry('cliff-' + side + '-' + s)
        const pos = geo.getAttribute('position')
        if (prev)
          for (const attr of ['position', 'normal']) {
            const a = prev.getAttribute(attr),
              b = geo.getAttribute(attr)
            expect(a.array.slice(-81 * 3)).toEqual(b.array.slice(0, 81 * 3))
          }
        for (let i = 0; i <= 160; i++) {
          if (s + i < 540 || s + i > 1210) continue
          expect(pos.getY(i * 81)).toBeLessThan(spline.sampleAt(s + i).pos.y - 8)
        }
        prev = geo
      }
    }
  })

  it('pairs every cascade with circular instanced spray and retains the flock', () => {
    let streams = 0,
      mist = 0,
      cranes = 0
    world.root.traverse((obj) => {
      if (!(obj instanceof T.Mesh)) return
      const mat = obj.material as T.Material
      if (mat.customProgramCacheKey() === 'braided-cascade') {
        streams++
        expect(obj.geometry.getAttribute('position').count).toBeGreaterThan(2000)
      }
      if (obj instanceof T.InstancedMesh) {
        if (mat.customProgramCacheKey() === 'crane') cranes += obj.count
        if (mat.customProgramCacheKey() === 'plunge-mist') {
          mist++
          expect(obj.geometry).toBeInstanceOf(T.CircleGeometry)
          expect(obj.geometry.getAttribute('puff').count).toBe(obj.count)
        }
      }
    })
    expect(cranes).toBe(45)
    expect(streams).toBe(16)
    expect(mist).toBe(streams)
  })

  it('keeps decorative rock meshes completely clear of Jolt gorge wall-hugging and 2566m 90deg orbit sightlines (P0-01)', async () => {
    const rockMeshes: T.InstancedMesh[] = []
    world.root.updateMatrixWorld(true)
    world.root.traverse((obj) => {
      if (obj instanceof T.InstancedMesh && (obj.material as T.Material).customProgramCacheKey?.() === 'odyssey-triplanar') {
        obj.computeBoundingSphere()
        rockMeshes.push(obj)
      }
    })
    expect(rockMeshes.length).toBeGreaterThan(10)

    const ray = new T.Raycaster()
    const dir = new T.Vector3()
    const checkClear = (camPos: T.Vector3, target: T.Vector3) => {
      dir.subVectors(target, camPos)
      const dist = dir.length()
      if (dist < 0.01) return true
      ray.set(camPos, dir.normalize())
      ray.near = 0.05
      ray.far = dist - 0.15
      const hits = ray.intersectObjects(rockMeshes, false)
      return hits.length === 0
    }

    const backend = await createHoverPhysics(spline)
    const sim = new OdysseySimulation(spline, backend)
    const camRig = new OdysseyCameraRig()

    // 1. Gorge 1240m left & right wall-hugging for 3s at 120Hz (both default chase & locked 90deg side orbit!)
    for (const steer of [-1, 1]) {
      for (const sideOrbit of [false, true]) {
        sim.start()
        sim.teleport(1240, 26)
        camRig.reset(true)
        if (sideOrbit) {
          camRig.setOrbit((steer * Math.PI) / 2, 0)
          camRig.toggleLock()
        }
        let occluded = 0
        for (let i = 0; i < 180; i++) {
          const { snapshot } = sim.step(1 / 60, { steer, throttle: false, brake: false, surge: false, jumpQueued: false })
          camRig.update(snapshot, spline, 'chase', 'cinema', 16 / 9, 1 / 60, i / 60)
          if (!checkClear(camRig.camera.position, camRig.viewTarget)) occluded++
        }
        expect(occluded).toBe(0)
      }
    }

    // 2. Sea-cliff 2566m center-line 90deg side orbit (both sides!)
    for (const yaw of [-Math.PI / 2, Math.PI / 2]) {
      sim.start()
      sim.teleport(2566, 24)
      camRig.reset(true)
      camRig.setOrbit(yaw, 0.05)
      camRig.toggleLock()
      const { snapshot } = sim.step(1 / 60)
      camRig.update(snapshot, spline, 'chase', 'cinema', 16 / 9, 1 / 60, 0)
      expect(checkClear(camRig.camera.position, camRig.viewTarget)).toBe(true)
    }

    sim.dispose()
  }, 15000)

  it('keeps floating peaks and their columns away from every bend', () => {
    world.root.updateMatrixWorld(true)
    const v = new T.Vector3()
    let clearance = Infinity
    world.root.traverse(obj => {
      if (!(obj instanceof T.InstancedMesh) || obj.name !== 'basalt-ribs') return
      obj.computeBoundingBox()
      const box = obj.boundingBox!.clone().applyMatrix4(obj.matrixWorld)
      for (const f of spline.samples) {
        v.copy(f.pos).addScaledVector(f.up, 2)
        clearance = Math.min(clearance, box.distanceToPoint(v))
      }
    })
    expect(clearance).toBeGreaterThan(8)
  })

  it('renders the exact nine Jolt surfaces and leaves seven metres or more on the open side', () => {
    const { obstacles } = spline.spec
    expect(obstacles.filter(o => o.kind === 'reef')).toHaveLength(5)
    expect(obstacles.filter(o => o.kind === 'pillar')).toHaveLength(4)
    for (const site of obstacles) {
      const mesh = world.root.getObjectByName(site.kind + '-' + site.s) as T.Mesh
      const reference = obstacleGeometry(spline, site)
      const pos = mesh.geometry.getAttribute('position')
      expect(pos.array).toEqual(reference.getAttribute('position').array)
      expect(mesh.geometry.index!.array).toEqual(reference.index!.array)
      expect(mesh.geometry.index!.count / 3).toBeGreaterThan(350)
      expect(mesh.matrixWorld.equals(new T.Matrix4())).toBe(true)
      let open = Infinity, high = 0
      for (let i = 0; i < pos.count; i++) {
        const pr = spline.projectWorld(new T.Vector3().fromBufferAttribute(pos, i), site.s)
        open = Math.min(open, pr.frame.halfWidth + Math.sign(site.lateral) * pr.lateral)
        high = Math.max(high, pr.altitude)
      }
      expect(open).toBeGreaterThanOrEqual(7)
      expect(Math.abs(high - site.height)).toBeLessThan(0.15)
      reference.dispose()
    }
  })

  it('keeps both free orbit sightlines clear when passing the nine obstacles', async () => {
    const sim = new OdysseySimulation(spline, await createHoverPhysics(spline))
    const cam = new OdysseyCameraRig()
    const ray = new T.Raycaster()
    const meshes = spline.spec.obstacles.map(o => world.root.getObjectByName(o.kind + '-' + o.s)!)
    world.root.updateMatrixWorld(true)
    sim.start()
    for (const site of spline.spec.obstacles) {
      for (let offset = -8; offset <= 8; offset++) {
        sim.teleport(site.s + offset)
        const st = sim.snapshot
        st.lateral = -Math.sign(site.lateral) * 2.5
        st.pos = spline.toWorld(st.s, st.lateral, st.altitude)
        for (const yaw of [-Math.PI / 2, 0, Math.PI / 2, Math.PI]) {
          cam.reset(true)
          cam.setOrbit(yaw, -0.12)
          cam.update(st, spline, 'chase', 'cinema', 16 / 9, 1 / 60, 0)
          const line = cam.viewTarget.clone().sub(cam.camera.position)
          ray.far = line.length()
          ray.set(cam.camera.position, line.normalize())
          expect(ray.far).toBeGreaterThanOrEqual(1.8)
          expect(ray.intersectObjects(meshes, false)).toHaveLength(0)
        }
      }
    }
    sim.dispose()
  })

  it('uses circular feathered veils, column clusters and branched, shaded conifers', () => {
    let veils = 0, ribs = 0
    const crowns = new Set<T.BufferGeometry>()
    world.root.traverse(obj => {
      if (!(obj instanceof T.InstancedMesh)) return
      const key = (obj.material as T.Material).customProgramCacheKey()
      if (obj.name === 'basalt-ribs') ribs++
      if (key === 'peak-mist') {
        veils++
        expect(obj.geometry).toBeInstanceOf(T.CircleGeometry)
        expect(obj.geometry.getAttribute('puff').count).toBe(obj.count)
      }
      if (key === 'fir') crowns.add(obj.geometry)
    })
    expect(ribs).toBe(16)
    expect(veils).toBeGreaterThanOrEqual(7)
    expect(crowns.size).toBe(3)
    for (const geometry of crowns) {
      const values = geometry.getAttribute('color').array
      expect(Math.max(...values) - Math.min(...values)).toBeGreaterThan(0.7)
    }
  })

  it('releases each instanced buffer owner once, including mist and shared rock prototypes', () => {
    const counts: number[] = []
    world.root.traverse((obj) => {
      if (obj instanceof T.InstancedMesh) {
        const i = counts.push(0) - 1
        obj.addEventListener('dispose', () => counts[i]++)
      }
    })
    expect(counts.length).toBeGreaterThan(60)
    world.dispose()
    world.dispose()
    expect(scene.children).toHaveLength(0)
    expect(new Set(counts)).toEqual(new Set([1]))
  })
})
