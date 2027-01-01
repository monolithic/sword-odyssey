import * as T from 'three'
import type { Spline3D } from '../core/spline3d'
import { applyWorldCurvature } from './curvatureShader'

const lacquer = 0xa03020, bronze = 0xbb8641, jade = 0x56b7a7, tile = 0x16404a
const timber = 0x411f19, stone = 0x485053, ash = 0x858782
const sides = [-1, 1] as const

/** Bake the joinery once per prototype. Keep the lit paper separate from
 * reflective surfaces so it feeds the existing HDR bloom without point lights. */
class Parts {
  private positions: number[] = []
  private normals: number[] = []
  private colors: number[] = []
  private indices: number[] = []

  add(g: T.BufferGeometry, tint: number, gain = 1) {
    const p = g.getAttribute('position'), n = g.getAttribute('normal')
    const base = this.positions.length / 3
    const color = new T.Color(tint).multiplyScalar(gain)
    for (let i = 0; i < p.count; i++) {
      this.positions.push(p.getX(i), p.getY(i), p.getZ(i))
      this.normals.push(n.getX(i), n.getY(i), n.getZ(i))
      this.colors.push(color.r, color.g, color.b)
    }
    const index = g.getIndex()
    for (let i = 0; i < (index?.count ?? p.count); i++) this.indices.push(base + (index ? index.getX(i) : i))
    g.dispose()
  }

  box(color: number, x: number, y: number, z: number, w: number, h: number, d: number, roll = 0) {
    this.add(new T.BoxGeometry(w, h, d).rotateZ(roll).translate(x, y, z), color)
  }

  post(color: number, x: number, y: number, z: number, r: number, h: number) {
    this.add(new T.CylinderGeometry(r * 0.91, r, h, 8).translate(x, y, z), color)
  }

  geometry() {
    const g = new T.BufferGeometry()
    g.setAttribute('position', new T.Float32BufferAttribute(this.positions, 3))
    g.setAttribute('normal', new T.Float32BufferAttribute(this.normals, 3))
    g.setAttribute('color', new T.Float32BufferAttribute(this.colors, 3))
    g.setIndex(this.indices)
    return g
  }
}

function lantern(frame: Parts, light: Parts, x: number, y: number, z: number, hanging = true) {
  if (hanging) {
    frame.post(bronze, x, y + 0.61, z, 0.045, 0.64)
    frame.post(lacquer, x, y - 0.63, z, 0.06, 0.47)
  }
  for (const side of sides) frame.post(bronze, x, y + side * 0.37, z, 0.31, 0.11)
  light.add(new T.CylinderGeometry(0.275, 0.275, 0.68, 8).translate(x, y, z), 0xff8025, 5.8)
}

// Four curved tile fields converging on a short ridge. The brass fascia
// follows the lifted corner rafters, including the exposed underside.
function roof(frame: Parts, y: number, w: number, d: number, rise: number) {
  for (let face = 0; face < 4; face++) {
    const verts: number[] = [], indices: number[] = []
    const columns = 12
    for (let row = 0; row <= 6; row++) {
      const t = row / 6
      const a = w * (1 - t) + w * 0.32 * t
      const b = d * (1 - t) + 0.14 * t
      for (let j = 0; j <= columns; j++) {
        const u = j / columns * 2 - 1
        const lift = rise * (t * t + 0.41 * u ** 4 * (1 - t) ** 3)
        const x = [u, 1, -u, -1][face], z = [1, -u, -1, u][face]
        verts.push(x * a, y + lift, z * b)
        if (!row || !j) continue
        const k = row * (columns + 1) + j, prev = k - columns - 1
        indices.push(prev - 1, prev, k, prev - 1, k, k - 1)
      }
    }
    const surface = new T.BufferGeometry()
    surface.setAttribute('position', new T.Float32BufferAttribute(verts, 3))
    surface.setIndex(indices)
    surface.computeVertexNormals()
    frame.add(surface, tile, face % 2 ? 0.85 : 1)
    const lip = new T.BufferGeometry()
    const strip: number[] = [], quads: number[] = []
    for (let j = 0; j <= columns; j++) {
      const [x, h, z] = verts.slice(j * 3, j * 3 + 3)
      strip.push(x, h, z, x, h - 0.17, z)
      const i = j * 2
      if (j) quads.push(i - 2, i - 1, i, i - 1, i + 1, i)
    }
    lip.setAttribute('position', new T.Float32BufferAttribute(strip, 3))
    lip.setIndex(quads)
    lip.computeVertexNormals()
    frame.add(lip, bronze)
  }
  frame.box(bronze, 0, y + rise, 0, w * 0.76, 0.27, 0.38)
  for (const side of sides) frame.box(bronze, w * 0.37 * side, y + rise + 0.14, 0, 0.7, 0.18, 0.3, side * 0.62)
}

function terrace(frame: Parts, w: number, d: number) {
  // Stepped, recessed footings penetrate past the broken rock crown.
  frame.box(0x303639, 0, -6.4, -0.55, w - 2, 12, d - 1.8)
  for (const side of sides) {
    const x = side * (w / 2 - 1.6)
    frame.box(stone, x, -6.1, d / 2 - 1.4, 1.15, 11.5, 0.97)
    for (let j = 0; j < 4; j++)
      frame.box(0x525553, x, -3.5 - j * 2.2, d / 2 - 1.4, 1.36, 0.27, 1.15)
  }
  for (let row = 0; row < 5; row++) {
    const count = row % 2 ? 6 : 5
    const width = (w - 0.65 - row * 0.26) / count
    for (let j = 0; j < count; j++) {
      frame.box((row + j) % 3 ? stone : 0x555d59, (j - (count - 1) / 2) * width,
        -0.8 - row * 0.68, -0.12 * row, width - 0.025, 0.66, d - 0.62 - row * 0.26)
    }
  }
  frame.box(ash, 0, -0.24, 0, w, 0.48, d)
  for (const side of sides) {
    frame.box(stone, 0, 0.88, side * (d * 0.5 - 0.25), w, 0.15, 0.23)
    for (let j = -4; j <= 4; j++)
      frame.post(ash, (w - 0.5) * j / 8, 0.55, side * (d * 0.5 - 0.25), 0.16, 1.1)
  }
}

function pavilion(frame: Parts, light: Parts) {
  terrace(frame, 13, 10)
  for (const side of sides) {
    for (const x of [-5, -2.5, 0, 2.5, 5]) {
      const z = side * 3.45
      frame.post(lacquer, x, 2.34, z, 0.22, 4.68)
      frame.post(stone, x, 0.23, z, 0.36, 0.46)
      frame.post(bronze, x, 4.1, z, 0.28, 0.22)
      frame.box(lacquer, x, 4.37, z, 0.73, 0.32, 1.6)
      frame.box(bronze, x, 4.62, z, 1.32, 0.18, 2.32)
      if (x !== 0) lantern(frame, light, x, 3.62, side * 4.18)
    }
    for (const x of [-3, -1, 1, 3]) {
      const z = side * 2.73
      light.add(new T.BoxGeometry(1.74, 2.67, 0.1).translate(x, 2.42, z), 0xff9f42, x === -3 ? 0.94 : 2.45)
      for (const offset of [-0.48, 0, 0.48]) frame.box(timber, x + offset, 2.4, z, 0.08, 2.8, 0.16)
      for (const h of [1.51, 3.21]) frame.box(timber, x, h, z, 1.8, 0.09, 0.16)
    }
    for (let j = -1; j <= 1; j++) {
      light.add(new T.BoxGeometry(0.12, 2.55, 1.15).translate(side * 4.01, 2.4, j * 1.55), 0xffa338, 2.1)
      frame.post(lacquer, side * 5, 2.35, j * 1.72, 0.19, 4.7)
    }
  }
  frame.box(timber, 0, 2.34, 0, 8, 4.68, 5.4)
  frame.box(lacquer, 0, 4.68, 0, 11.8, 0.51, 8.6)
  frame.box(timber, 0, 6.33, 0, 7.8, 3.1, 5.3)
  for (const side of sides) {
    for (const sign of sides) {
      frame.post(lacquer, side * 3.94, 6.94, sign * 2.7, 0.18, 2.04)
      frame.box(bronze, side * 4, 7.73, sign * 2.7, 0.97, 0.21, 0.64)
    }
    for (let j = -2; j <= 2; j++)
      light.add(new T.BoxGeometry(0.14, 0.88, 0.64).translate(side * 3.91, 7.12, j * 0.94), 0xff9734, 1.86)
    frame.box(lacquer, side * 3.95, 6.53, 0, 0.23, 0.24, 5.7)
    frame.box(lacquer, 0, 6.53, side * 2.71, 8.2, 0.24, 0.23)
    for (let j = -3; j <= 3; j++)
      light.add(new T.BoxGeometry(0.74, 0.91, 0.14).translate(j, 7.13, side * 2.66), 0xffa040, 2.3)
    frame.box(bronze, 0, 7.76, side * 2.8, 8.9, 0.22, 0.45)
  }
  roof(frame, 4.96, 7.55, 5.84, 2.36)
  roof(frame, 7.89, 5.92, 4.48, 2.85)
  frame.post(bronze, 0, 11.32, 0, 0.15, 1.35)
  frame.add(new T.OctahedronGeometry(0.42).translate(0, 11.89, 0), jade)
}

function gate(frame: Parts, light: Parts) {
  terrace(frame, 7, 6)
  for (const side of sides) {
    const x = side * 2.3
    frame.post(stone, x, 0.48, 0, 0.6, 0.96)
    frame.post(lacquer, x, 3.17, 0, 0.32, 5.42)
    for (const h of [1, 4.25, 5.33]) frame.post(bronze, x, h, 0, 0.41, 0.32)
    for (const sign of sides) {
      frame.box(bronze, x + sign * 0.58, 4.89, 0, 1.67, 0.2, 0.38, sign * 0.78)
      lantern(frame, light, x + sign * 0.92, 3.66, 0.34)
    }
  }
  frame.box(bronze, 0, 4.55, 0, 7.6, 0.28, 0.36)
  frame.box(bronze, 0, 5.65, 0, 8.2, 0.45, 0.85)
  frame.box(tile, 0, 5.08, 0, 2.76, 1.19, 0.5)
  frame.add(new T.OctahedronGeometry(0.61).scale(1, 0.86, 0.78).translate(0, 5.07, 0), jade)
  roof(frame, 5.96, 4.6, 1.82, 1.32)
}

// Sixteen treads connect the upper pavilion apron to the lower gate landing.
function stairs(frame: Parts, light: Parts) {
  for (let i = 0; i < 16; i++) {
    const x = i * 0.5 + 0.25, y = -(i + 1) * 0.25
    frame.box(stone, x, y - 9.2, 0, 0.5, 18.0, 3.48)
    frame.box(i % 3 ? ash : 0x717971, x, y - 0.12, 0, 0.52, 0.24, 4)
    if (i % 3 !== 0) continue
    for (const side of sides) {
      frame.post(ash, x, y + 0.61, side * 1.78, 0.15, 1.28)
      if (i % 6 === 0) lantern(frame, light, x, y + 1.56, side * 1.78, false)
    }
  }
  for (const side of sides) frame.box(stone, 4, -1.18, side * 1.78, 9, 0.18, 0.2, -Math.atan(0.5))
}

export interface Summit {
  pos: T.Vector3
  inward: T.Vector3
  radius: number
  hasShrine?: boolean
}

export function buildXianxiaArchitecture(parent: T.Group, spline: Spline3D, peaks: Summit[]) {
  const root = new T.Group()
  root.name = 'XianxiaArchitecture'
  parent.add(root)
  type Placement = { matrix: T.Matrix4; center: T.Vector3 }
  const halls: Placement[] = [], paths: Placement[] = [], gates: Placement[] = []

  parent.updateMatrixWorld(true)
  // Build a lightweight 16m XZ triangle spatial hash once so hundreds of rock
  // elevation queries complete in <10ms (100x faster than unindexed Raycaster).
  const CELL = 16
  const grid = new Map<string, number[]>()
  const vA = new T.Vector3(), vB = new T.Vector3(), vC = new T.Vector3()
  parent.traverse(o => {
    if (!(o instanceof T.Mesh) || !(o.material instanceof T.Material) ||
        o.material.customProgramCacheKey() !== 'odyssey-triplanar') return
    const pos = o.geometry.getAttribute('position')
    if (!pos) return
    const idx = o.geometry.getIndex()
    const mat = o.matrixWorld
    const triCount = idx ? idx.count / 3 : pos.count / 3
    for (let t = 0; t < triCount; t++) {
      const i0 = idx ? idx.getX(t * 3) : t * 3
      const i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1
      const i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2
      vA.fromBufferAttribute(pos, i0).applyMatrix4(mat)
      vB.fromBufferAttribute(pos, i1).applyMatrix4(mat)
      vC.fromBufferAttribute(pos, i2).applyMatrix4(mat)
      const det = (vC.x - vA.x) * (vB.z - vA.z) - (vB.x - vA.x) * (vC.z - vA.z)
      if (Math.abs(det) < 1e-6) continue
      const x0 = Math.floor(Math.min(vA.x, vB.x, vC.x) / CELL)
      const x1 = Math.floor(Math.max(vA.x, vB.x, vC.x) / CELL)
      const z0 = Math.floor(Math.min(vA.z, vB.z, vC.z) / CELL)
      const z1 = Math.floor(Math.max(vA.z, vB.z, vC.z) / CELL)
      for (let gz = z0; gz <= z1; gz++) {
        for (let gx = x0; gx <= x1; gx++) {
          const key = gx + ',' + gz
          let bucket = grid.get(key)
          if (!bucket) { bucket = []; grid.set(key, bucket) }
          bucket.push(vA.x, vA.y, vA.z, vB.x, vB.y, vB.z, vC.x, vC.y, vC.z)
        }
      }
    }
  })
  const hasRocks = grid.size > 0
  function rockYAt(x: number, z: number, refY: number): number | null {
    const bucket = grid.get(Math.floor(x / CELL) + ',' + Math.floor(z / CELL))
    if (!bucket) return null
    let best = -Infinity
    const minY = refY - 80, maxY = refY + 80
    for (let i = 0; i < bucket.length; i += 9) {
      const ax = bucket[i], ay = bucket[i + 1], az = bucket[i + 2]
      const bx = bucket[i + 3], by = bucket[i + 4], bz = bucket[i + 5]
      const cx = bucket[i + 6], cy = bucket[i + 7], cz = bucket[i + 8]
      const v0x = cx - ax, v0z = cz - az
      const v1x = bx - ax, v1z = bz - az
      const v2x = x - ax, v2z = z - az
      const det = v0x * v1z - v1x * v0z
      const u = (v2x * v1z - v1x * v2z) / det
      if (u < -1e-5 || u > 1 + 1e-5) continue
      const v = (v0x * v2z - v2x * v0z) / det
      if (v < -1e-5 || u + v > 1 + 1e-5) continue
      const y = ay + u * (cy - ay) + v * (by - ay)
      if (y <= maxY && y >= minY && y > best) best = y
    }
    return best > -Infinity ? best : null
  }

  // Local +Z looks out over the valley. Only use settled, post-clearance
  // mountain anchors, never the uncorrected spline offsets at hairpins.
  function site(origin: T.Vector3, inward: T.Vector3, size: number, gateOnly = false, seatToRock = false) {
    const yaw = Math.atan2(inward.x, inward.z)
    const seated = origin.clone()
    if (seatToRock && hasRocks) {
      const m0 = new T.Matrix4().makeRotationY(yaw).scale(new T.Vector3(size, size, size)).setPosition(seated)
      const hallPt = new T.Vector3(-6, 0, 0).applyMatrix4(m0)
      const hallRock = rockYAt(hallPt.x, hallPt.z, seated.y)
      if (hallRock !== null) seated.y = hallRock + 1.5 * size
    }
    let includeStairs = !gateOnly
    if (!gateOnly && hasRocks) {
      const m = new T.Matrix4().makeRotationY(yaw).scale(new T.Vector3(size, size, size)).setPosition(seated)
      let maxTreadLift = 0
      let allSupported = true
      const worldPt = new T.Vector3()
      const hallPt = new T.Vector3(-6, 0, 0).applyMatrix4(m)
      const hallRock = rockYAt(hallPt.x, hallPt.z, seated.y)
      for (const i of [0, 3, 6, 9, 12, 15]) {
        const lx = 0.5 + i * 0.5 + 0.25
        const ly = -(i + 1) * 0.25
        worldPt.set(lx, ly, 0).applyMatrix4(m)
        const ry = rockYAt(worldPt.x, worldPt.z, seated.y)
        if (ry === null) {
          allSupported = false
          break
        }
        const treadY = seated.y + ly * size
        if (ry > treadY - 0.15) maxTreadLift = Math.max(maxTreadLift, ry - treadY + 0.35)
        if (treadY - ry > 16.5 * size) allSupported = false
      }
      if (allSupported && maxTreadLift > 0) {
        if (hallRock === null || seated.y + maxTreadLift - hallRock <= 9.5 * size) {
          seated.y += maxTreadLift
          // Re-verify step footing depth after lifting.
          const m2 = new T.Matrix4().makeRotationY(yaw).scale(new T.Vector3(size, size, size)).setPosition(seated)
          for (let i = 0; i < 16; i++) {
            const lx = 0.5 + i * 0.5 + 0.25, ly = -(i + 1) * 0.25
            worldPt.set(lx, ly, 0).applyMatrix4(m2)
            const ry = rockYAt(worldPt.x, worldPt.z, seated.y)
            if (ry === null || ry > seated.y + ly * size - 0.02 || seated.y + ly * size - ry > 17.5 * size) {
              allSupported = false
              break
            }
          }
        } else {
          allSupported = false
        }
      } else if (allSupported) {
        // Verify intermediate treads as well so none poke into rock.
        for (let i = 0; i < 16; i++) {
          const lx = 0.5 + i * 0.5 + 0.25, ly = -(i + 1) * 0.25
          worldPt.set(lx, ly, 0).applyMatrix4(m)
          const ry = rockYAt(worldPt.x, worldPt.z, seated.y)
          if (ry === null || ry > seated.y + ly * size - 0.02 || seated.y + ly * size - ry > 17.5 * size) {
            allSupported = false
            break
          }
        }
      }
      includeStairs = allSupported
    }
    const base = new T.Matrix4().makeRotationY(yaw)
      .scale(new T.Vector3(size, size, size)).setPosition(seated)
    const place = (x: number, y: number) => ({
      matrix: base.clone().multiply(new T.Matrix4().makeTranslation(x, y, 0)),
      center: seated,
    })
    if (gateOnly) {
      gates.push(place(0, 0))
      return
    }
    halls.push(place(-6, 0))
    if (includeStairs) {
      paths.push(place(0.5, 0))
      const gatePt = new T.Vector3(12, -4, 0).applyMatrix4(base)
      const gateRock = rockYAt(gatePt.x, gatePt.z, seated.y)
      if (gateRock !== null && gateRock <= gatePt.y + 0.2 && gatePt.y - gateRock <= 11.5 * size) gates.push(place(12, -4))
    }
  }

  for (const peak of peaks) {
    const { pos, inward, radius, hasShrine } = peak
    const pad = pos.clone().addScaledVector(inward, radius * (hasShrine ? 0.68 : 0.54))
    pad.y += radius * (hasShrine ? 0.24 : 0.36)
    site(pad, inward, radius / 29, hasShrine, false)
  }
  if (spline.spec.courseId === 'classic') {
    for (const [s, side, distance, size] of [
      [787, 1, 34, 0.82], [891, -1, 35, 0.9],
      [1013, 1, 34, 0.76], [2958, -1, 36, 1], [2972, 1, 46, 0.88],
    ]) {
      const f = spline.sampleAt(s)
      const pad = f.pos.clone().addScaledVector(f.right, side * distance)
      site(pad, f.right.clone().multiplyScalar(-side), size, false, true)
    }
  }

  const surface = new T.MeshStandardMaterial({
    vertexColors: true, side: T.DoubleSide, metalness: 0.22, roughness: 0.68,
  })
  surface.onBeforeCompile = shader => {
    shader.fragmentShader = shader.fragmentShader.replace('#include <color_fragment>', `
      #include <color_fragment>
      vec2 stoneUV = vec2(vOdysseyWorldP.x + vOdysseyWorldP.z, vOdysseyWorldP.y);
      float grain = oNoise(stoneUV * vec2(5., 17.));
      float damp = oNoise(stoneUV * vec2(1.2, 0.28));
      diffuseColor.rgb *= 0.65 + 0.36 * grain + 0.31 * damp;
    `)
  }
  applyWorldCurvature(surface)
  surface.customProgramCacheKey = () => 'taixu_v3_architecture'
  const gold = applyWorldCurvature(new T.MeshBasicMaterial({ vertexColors: true }), 0)
  const updates: ((eye: T.Vector3) => void)[] = []
  function batch(name: string, assemble: typeof pavilion, placements: Placement[]) {
    const solid = new Parts(), lights = new Parts()
    assemble(solid, lights)
    const pair: T.InstancedMesh[] = []
    for (const [parts, material] of [[solid, surface], [lights, gold]] as const) {
      const mesh = new T.InstancedMesh(parts.geometry(), material, placements.length)
      mesh.name = name + (parts === lights ? '-light' : '')
      mesh.castShadow = mesh.receiveShadow = parts === solid
      placements.forEach(({ matrix }, i) => mesh.setMatrixAt(i, matrix))
      root.add(mesh)
      pair.push(mesh)
    }
    // Each batch spans kilometres. Compact nearby instances in place only
    // when the visible set changes, keeping solid and lantern indices paired.
    const active = placements.map(() => true)
    updates.push(eye => {
      let changed = false
      for (let i = 0; i < placements.length; i++) {
        const near = placements[i].center.distanceToSquared(eye) < 750 ** 2
        if (active[i] !== near) changed = true
        active[i] = near
      }
      if (!changed) return
      for (const mesh of pair) {
        mesh.count = 0
        for (let i = 0; i < placements.length; i++)
          if (active[i]) mesh.setMatrixAt(mesh.count++, placements[i].matrix)
        mesh.instanceMatrix.needsUpdate = true
        mesh.visible = mesh.count > 0
        mesh.computeBoundingSphere()
      }
    })
  }
  batch('Pavilion', pavilion, halls)
  batch('StoneSteps', stairs, paths)
  batch('MountainGate', gate, gates)
  return (eye: T.Vector3) => {
    for (const update of updates) update(eye)
  }
}
