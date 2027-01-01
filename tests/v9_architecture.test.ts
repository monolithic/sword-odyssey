import * as T from 'three'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createCourseSpline } from '../src/core/courses'
import { createHoverPhysics } from '../src/core/joltPhysics'
import { OdysseySimulation } from '../src/core/simulation'
import { OdysseyCameraRig } from '../src/render/cameraRig'
import { ResolutionScaler } from '../src/render/sceneController'
import { buildOdysseyWorld, type WorldHandles } from '../src/render/worldBuilder'

function fixture() {
  const t = new T.Texture()
  return {
    cliffColor: t, cliffNormal: t, meadowColor: t, meadowNormal: t, waterNormal: t,
    jointNormalAO: t, grainNormalRoughness: t, barkColor: t, barkNormal: t, needles: t,
    markDirty() {}, dispose() { t.dispose() },
  }
}

describe.each(['classic', 'plunge'] as const)('v9 %s', id => {
  const spline = createCourseSpline(id)
  const scene = new T.Scene(), textures = fixture()
  let world: WorldHandles
  let meshes: T.InstancedMesh[]

  beforeAll(() => {
    world = buildOdysseyWorld(scene, spline, textures)
    scene.updateMatrixWorld(true)
    meshes = world.root.getObjectByName('XianxiaArchitecture')!.children as T.InstancedMesh[]
  }, 20000)
  afterAll(() => {
    world.dispose()
    textures.dispose()
  })

  it('batches solid and HDR assets with valid indices, transforms and unit normals, including shadow cost', () => {
    let calls = 0
    for (const name of ['Pavilion', 'StoneSteps', 'MountainGate']) {
      expect(meshes.some(m => m.name === name)).toBe(true)
      expect(meshes.some(m => m.name === name + '-light')).toBe(true)
    }
    for (const mesh of meshes) {
      expect(mesh).toBeInstanceOf(T.InstancedMesh)
      expect(mesh.count).toBeGreaterThan(0)
      expect(mesh.instanceMatrix.array.every(Number.isFinite)).toBe(true)
      expect(Array.isArray(mesh.material)).toBe(false)
      const mat = mesh.material as T.Material
      expect(mat.customProgramCacheKey()).toContain('taixu_v3')
      calls += 1 + Number(mesh.castShadow)
      const g = mesh.geometry
      for (const attr of Object.values(g.attributes)) expect(attr.array.every(Number.isFinite)).toBe(true)
      const p = g.getAttribute('position'), n = g.getAttribute('normal')
      expect(n.count).toBe(p.count)
      expect(g.index!.count).toBeGreaterThan(0)
      expect(g.index!.array.every(i => i < p.count)).toBe(true)
      if (mesh.name.endsWith('-light')) expect(g.getAttribute('color').array.some(v => v > 1)).toBe(true)
      const normal = new T.Vector3()
      for (let i = 0; i < n.count; i++) {
        if (Math.abs(normal.fromBufferAttribute(n, i).length() - 1) > 1e-4) throw Error(mesh.name + ' invalid normal')
      }
    }
    expect(calls).toBeLessThanOrEqual(12)
  })

  it('keeps complete oriented footprints outside the winding boundary, including adjacent hairpins', () => {
    const points = spline.samples.filter(f => f.s >= 0 && f.s <= spline.length).map(f => ({
      ...f,
      bound: f.s <= spline.spec.ark.glide
        ? Math.max(spline.outerBoundaryAt(f.s, -1), spline.outerBoundaryAt(f.s, 1))
        : Math.max(f.halfWidth, spline.spec.ark.width / 2),
    }))
    const violations: string[] = []
    const matrix = new T.Matrix4(), point = new T.Vector3()
    for (const mesh of meshes) {
      mesh.geometry.computeBoundingBox()
      const box = mesh.geometry.boundingBox!
      for (let i = 0; i < mesh.count; i++) {
        mesh.getMatrixAt(i, matrix)
        matrix.premultiply(mesh.matrixWorld)
        const scale = matrix.getMaxScaleOnAxis()
        matrix.invert()
        let margin = Infinity, at = 0
        for (const { s, pos, bound } of points) {
          point.copy(pos).applyMatrix4(matrix)
          point.y = box.min.y
          const gap = box.distanceToPoint(point) * scale - bound
          if (gap < margin) { margin = gap; at = s }
        }
        if (margin < 0.6) violations.push(`${mesh.name}[${i}] at ${at}: ${margin.toFixed(2)}`)
      }
    }
    expect(violations).toEqual([])
  })

  it('embeds each terrace footing into the actual terrain or cliff face', () => {
    const rocks: T.Mesh[] = []
    world.root.traverse(o => {
      if (o instanceof T.Mesh && o.material instanceof T.Material &&
          o.material.customProgramCacheKey() === 'odyssey-triplanar') rocks.push(o)
    })
    const ray = new T.Raycaster(), matrix = new T.Matrix4(), gaps: string[] = []
    const p = new T.Vector3()
    for (const mesh of meshes.filter(m => m.name === 'Pavilion' || m.name === 'MountainGate')) {
      for (let i = 0; i < mesh.count; i++) {
        mesh.getMatrixAt(i, matrix)
        matrix.premultiply(mesh.matrixWorld)
        const scale = matrix.getMaxScaleOnAxis()
        const depth = mesh.name === 'Pavilion' ? 4 : 2
        ray.far = 12.4 * scale
        ray.ray.direction.set(0, -1, 0)
        const grounded = [-depth, 0, depth - 1].some(z => {
          ray.ray.origin.copy(p.set(0, 0, z).applyMatrix4(matrix))
          return ray.intersectObjects(rocks, false).length > 0
        })
        if (grounded) continue
        ray.ray.direction.set(0, 0, -1).transformDirection(matrix)
        ray.far = 2 * depth * scale
        const anchored = [-1, -4, -8, -12].some(y => {
          ray.ray.origin.copy(p.set(0, y, depth - 0.5).applyMatrix4(matrix))
          return ray.intersectObjects(rocks, false).length > 0
        })
        if (!anchored) gaps.push(mesh.name + i)
      }
    }
    expect(gaps).toEqual([])

    // B-I01 regression: every StoneSteps tread must clear the rock above and rest on rock within its 18m skirt.
    const stepIssues: string[] = []
    const stepsMesh = meshes.find(m => m.name === 'StoneSteps')!
    const upPt = new T.Vector3()
    for (let i = 0; i < stepsMesh.count; i++) {
      stepsMesh.getMatrixAt(i, matrix)
      matrix.premultiply(stepsMesh.matrixWorld)
      const scale = matrix.getMaxScaleOnAxis()
      for (let step = 0; step < 16; step++) {
        const lx = step * 0.5 + 0.25, ly = -(step + 1) * 0.25
        upPt.set(lx, ly + 40, 0).applyMatrix4(matrix)
        p.set(lx, ly, 0).applyMatrix4(matrix)
        ray.far = 110
        ray.ray.origin.set(p.x, p.y + 40, p.z)
        ray.ray.direction.set(0, -1, 0)
        const hits = ray.intersectObjects(rocks, false)
        const rockY = hits.length ? hits[0].point.y : -Infinity
        if (rockY > p.y + 0.05) stepIssues.push(`StoneSteps[${i}] step ${step} buried (${(rockY - p.y).toFixed(2)}m)`)
        if (p.y - rockY > 18.0 * scale) stepIssues.push(`StoneSteps[${i}] step ${step} floating (${(p.y - rockY).toFixed(2)}m)`)
      }
    }
    expect(stepIssues).toEqual([])
  }, 15000)

  it('leaves the flight line, full lateral corridor and orbit sightlines clear', async () => {
    const sim = new OdysseySimulation(spline, await createHoverPhysics(spline))
    const rig = new OdysseyCameraRig(), ray = new T.Raycaster()
    const direction = new T.Vector3()
    function clear(from: T.Vector3, to: T.Vector3, s: number) {
      ray.far = direction.subVectors(to, from).length()
      ray.set(from, direction.normalize())
      const [hit] = ray.intersectObjects(meshes, false)
      if (hit) throw Error(`Blocked by ${hit.object.name} at ${s}`)
    }
    try {
      sim.start()
      for (let s = 0; s < spline.spec.ark.stop; s += 4) {
        const from = spline.toWorld(s, 0, 1.25)
        clear(from, spline.toWorld(s + 10, 0, 1.25), s)
        for (const side of [-1, 1] as const) {
          const bound = spline.outerBoundaryAt(s, side)
          if (Number.isFinite(bound)) clear(from, spline.toWorld(s, side * bound, 1.25), s)
        }
        if (s % 16) continue
        sim.teleport(s)
        for (let j = 0; j < 12; j++) {
          rig.reset()
          rig.setOrbit(j * Math.PI / 6, j % 2 ? 0.6 : -0.24)
          rig.update(sim.snapshot, spline, 'chase', 'cinema', 16 / 9, 1 / 60, 0)
          clear(rig.camera.position, rig.viewTarget, s)
        }
        // B-P01 regression: check chase camera orbits from BOTH outer lateral boundaries.
        for (const side of [-1, 1] as const) {
          const bound = spline.outerBoundaryAt(s, side)
          if (!Number.isFinite(bound)) continue
          const edgeSnap = { ...sim.snapshot, pos: spline.toWorld(s, side * Math.max(0, bound - 0.6), 1.25) }
          for (const [yaw, pitch] of [[side * Math.PI / 2, 0.28], [side * Math.PI / 3, 0.12], [0, 0.15]] as const) {
            rig.reset()
            rig.setOrbit(yaw, pitch)
            rig.update(edgeSnap, spline, 'chase', 'cinema', 16 / 9, 1 / 60, 0)
            clear(rig.camera.position, rig.viewTarget, s)
          }
        }
      }
    } finally {
      sim.dispose()
    }
  }, 20000)

  it('restores the same lit instances after flying out of and back into range', () => {
    const camera = new T.PerspectiveCamera()
    const at = (s: number) => {
      camera.position.copy(spline.toWorld(s))
      world.update(camera, 0, s)
      for (const mesh of meshes.filter(m => !m.name.endsWith('-light'))) {
        const lights = meshes.find(m => m.name === mesh.name + '-light')!
        expect(mesh.count).toBe(lights.count)
        expect(mesh.instanceMatrix.array).toEqual(lights.instanceMatrix.array)
      }
      return meshes.map(m => Array.from(m.instanceMatrix.array.slice(0, m.count * 16)))
    }
    const here = id === 'classic' ? 1806 : 2642
    const near = at(here)
    expect(near.every(a => a.length > 0)).toBe(true)
    expect(at(0)).not.toEqual(near)
    expect(at(here)).toEqual(near)
  })
})

it('releases every attached geometry, material and instance buffer once across repeated world swaps', () => {
  const scene = new T.Scene(), textures = fixture()
  for (const id of ['classic', 'plunge', 'classic', 'plunge'] as const) {
    const world = buildOdysseyWorld(scene, createCourseSpline(id), textures)
    const tracked = new Set<T.EventDispatcher<{ dispose: {} }>>()
    scene.traverse(o => {
      if (o instanceof T.InstancedMesh) tracked.add(o)
      if (o instanceof T.Mesh) {
        tracked.add(o.geometry)
        for (const m of Array.isArray(o.material) ? o.material : [o.material]) tracked.add(m)
      }
    })
    const counts = new Map<object, number>()
    for (const resource of tracked) {
      resource.addEventListener('dispose', () => counts.set(resource, (counts.get(resource) ?? 0) + 1))
    }
    world.dispose()
    world.dispose()
    expect(tracked.size).toBeGreaterThan(0)
    expect(counts.size).toBe(tracked.size)
    expect(new Set(counts.values())).toEqual(new Set([1]))
    expect(scene.children).toHaveLength(0)
  }
  textures.dispose()
}, 30000)

describe('v9 resolution', () => {
  it('rejects spikes, holds the dead band, drops smoothly and recovers more slowly', () => {
    const scale = new ResolutionScaler()
    const run = (ms: number, n: number) => { for (let i = 0; i < n; i++) scale.sample(ms) }
    scale.sample(80)
    run(16, 90)
    expect(scale.quality).toBe(1)
    run(24, 24)
    expect(scale.quality).toBeCloseTo(0.95)
    run(40, 200)
    expect(scale.quality).toBe(0.7)
    run(19, 150)
    expect(scale.quality).toBe(0.7)
    run(16, 80)
    expect(scale.quality).toBeCloseTo(0.725)
    run(16, 1000)
    expect(scale.quality).toBe(1)
  })

  it('clamps and pins explicit scales, ignores NaN, and resumes automatic scaling', () => {
    const scale = new ResolutionScaler()
    scale.setQualityScale(-5)
    expect(scale.quality).toBe(0.7)
    scale.setQualityScale(10)
    expect(scale.quality).toBe(1)
    scale.setQualityScale(0.84)
    scale.setQualityScale(NaN)
    for (let i = 0; i < 200; i++) scale.sample(50)
    expect(scale.quality).toBe(0.84)
    scale.setQualityScale()
    for (let i = 0; i < 200; i++) scale.sample(50)
    expect(scale.quality).toBe(0.7)
  })
})
