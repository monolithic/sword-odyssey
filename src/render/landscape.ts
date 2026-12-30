import { obstacleGeometry } from '../core/obstacles'
import * as T from 'three'
import { smoothstep, type Spline3D } from '../core/spline3d'
import { applyWorldCurvature, triplanar, worldUniforms } from './curvatureShader'
import type { PBRTextureSet } from './pbrTextures'

const mix = T.MathUtils.lerp
const hash = (x: number, y: number) => {
  const n = Math.sin(x * 123.1 + y * 67.9) * 43758.5453
  return n - Math.floor(n)
}
function noise(x: number, y: number) {
  const a = Math.floor(x),
    b = Math.floor(y)
  const u = smoothstep(0, 1, x - a),
    v = smoothstep(0, 1, y - b)
  return mix(mix(hash(a, b), hash(a + 1, b), u), mix(hash(a, b + 1), hash(a + 1, b + 1), u), v)
}
function ridge(x: number, z: number) {
  let h = 0,
    amp = 0.54,
    weight = 1
  for (let i = 0; i < 6; i++) {
    const k = 1 - Math.abs(noise(x, z) * 2 - 1)
    h += amp * k * k * weight
    weight = Math.min(1, k * 1.6)
    amp *= 0.52
    const nx = x * 1.67 + z * 1.21
    z = z * 1.67 - x * 1.21
    x = nx
  }
  return h
}

// Each lobe is a closed stack of indexed rings with a single shared vertex at each pole.
// Ring count and profile control the joint spacing, talus slope and amount of weathering.
export function carveRock(kind: number) {
  const names = ['basalt', 'granite', 'shelf', 'tilted-strata', 'breccia', 'scree']
  const positions: number[] = [],
    colors: number[] = [],
    damp: number[] = [],
    indices: number[] = []
  function lobe(
    cx: number,
    cz: number,
    width: number,
    height: number,
    length: number,
    sides: number,
    rings: number,
  ) {
    const seed = positions.length * 0.012 + kind * 7
    const bottom = positions.length / 3
    function vertex(x: number, y: number, z: number, occlusion: number) {
      positions.push(
        cx + x * width + (kind === 3 ? 0.37 : 0.09) * y * height,
        height * (y + x * 0.13 + z * 0.07),
        cz + z * length,
      )
      const ao = occlusion * (0.53 + 0.47 * smoothstep(-0.64, 0.36, y))
      colors.push(0.93 * ao, 0.97 * ao, ao)
      damp.push(kind === 2 ? 0.42 : 0.04)
    }
    vertex(0, -1.65, 0, 0.55)
    for (let i = 0; i < rings; i++) {
      const v = i / (rings - 1)
      const y = -Math.cos(v * Math.PI) * 0.92
      for (let j = 0; j < sides; j++) {
        const a = (j / sides) * Math.PI * 2
        const x = Math.cos(a),
          z = Math.sin(a)
        const face = Math.PI / (kind === 0 ? 6 : 5)
        const cut = Math.cos(face) / Math.cos(((a + face) % (2 * face)) - face)
        const crag = ridge(x * 1.7 + seed + y * 0.25, z * 1.6 + y * 0.72)
        const fault = Math.abs(Math.sin(x * 3.6 + z * 2.4 + y * 1.5 + seed + crag * 0.62))
        const joint = 1 - smoothstep(0.01, 0.34, fault)
        const band = Math.sin(y * 11 + x * 0.68 + seed)
        const cap = 1 - smoothstep(0.62, 1, Math.abs(y)) * 0.46
        let r = cap * cut
        if (kind === 0) r = cut * (1 - 0.12 * smoothstep(0.7, 1, y))
        if (kind === 1) r *= 1 - (0.18 * Math.floor((y + 1) * 2)) / 2 + 0.085 * Math.sign(band)
        if (kind === 2 || kind === 5) r = Math.pow(1 - y * y, 0.38) * (0.95 + 0.05 * cut)
        if (kind === 3) r *= 0.89 + 0.16 * band
        if (kind === 4) r *= 1 - 0.32 * Math.max(0, x + z * 0.46 + y * 0.37)
        r *= 0.88 + crag * (kind === 2 ? 0.21 : 0.36) - 0.105 * joint
        const h = y + (crag - 0.4) * 0.16 - 0.06 * joint
        vertex(x * r, h, z * r, (0.76 + crag * 0.29) * (1 - joint * 0.41))
        const a0 = bottom + 1 + i * sides + j,
          b = bottom + 1 + i * sides + ((j + 1) % sides)
        if (i === 0) indices.push(bottom, a0, b)
        else indices.push(a0 - sides, a0, b, b, b - sides, a0 - sides)
        if (i === rings - 1) indices.push(a0, bottom + 1 + rings * sides, b)
      }
    }
    vertex(0, 1, 0, 1)
  }
  if (kind === 0) {
    lobe(-0.31, 0, 0.55, 1.24, 0.62, 12, 8)
    lobe(0.4, 0.22, 0.45, 0.85, 0.54, 12, 8)
    lobe(0.06, -0.48, 0.44, 0.62, 0.46, 12, 8)
  } else if (kind === 5) {
    for (let i = 0; i < 6; i++) {
      const a = i * 2.4,
        r = Math.sqrt(i) * 0.36
      lobe(Math.cos(a) * r, Math.sin(a) * r, 0.56 - r * 0.24, 0.57 - r * 0.4, 0.48 - r * 0.18, 10, 5)
    }
  } else {
    lobe(0, 0, 1, [0, 0.94, 0.46, 1.22, 0.89][kind], kind === 3 ? 0.55 : 0.85, 20, 15)
  }
  const geo = new T.BufferGeometry()
  geo.name = names[kind]
  geo.setAttribute('position', new T.Float32BufferAttribute(positions, 3))
  geo.setAttribute('color', new T.Float32BufferAttribute(colors, 3))
  geo.setAttribute('damp', new T.Float32BufferAttribute(damp, 1))
  geo.setIndex(indices)
  geo.computeVertexNormals()
  return geo
}

function scatterRocks(root: T.Group, spline: Spline3D, rock: T.Material, shapes: T.BufferGeometry[]) {
  const pose = new T.Object3D()
  const shapeRadii = shapes.map((geo) => {
    const pos = geo.getAttribute('position')
    let maxR = 0
    for (let k = 0; k < pos.count; k++) {
      maxR = Math.max(maxR, Math.hypot(pos.getX(k), pos.getZ(k)))
    }
    return maxR
  })
  const buckets = new Map<number, { matrix: T.Matrix4; color: T.Color }[]>()
  // Beds, outcrops and loose scree are bucketed separately for frustum and shadow culling.
  for (const [start, end, count, zone] of [
    [-19, 20, 52, 'peak'],
    [553, 1189, 540, 'bank'],
    [551, 1198, 720, 'bed'],
    [1195, 1740, 415, 'gorge'],
    [2002, 2118, 85, 'island'],
    [2380, 2988, 460, 'coast'],
  ] as const) {
    for (let i = 0; i < count; i++) {
      const seed = i + end
      const talus = zone === 'bank' && i < plungeSites.length * 8
      const [at, bankSide] = plungeSites[i % plungeSites.length]
      const s = talus ? at - 16 + hash(seed, 6) * 7 : mix(start, end, hash(seed, 6))
      if (zone === 'gorge' && spline.spec.giantTrees.some((tree) => Math.abs(s - tree.s) < tree.halfLen + 4))
        continue
      const f = spline.sampleAt(s)
      const side = talus ? bankSide : i % 2 ? 1 : -1
      const detail = !talus && i % 4 === 1
      const bed = zone === 'bed',
        bank = zone === 'bank',
        red = zone === 'gorge'
      const kind = talus
        ? [1, 2, 4, 1][Math.floor(i / 4) % 4]
        : bed
          ? i % 3
            ? 5
            : 2
          : detail
            ? 5
            : bank
              ? [1, 2, 4, 2][i % 4]
              : Math.floor(hash(seed, 9) * 5)
      const size = talus
        ? 1.25 + hash(seed, 2) * 1.97
        : bed
          ? 0.32 + hash(seed, 7) * 1.46
          : detail
            ? 0.32 + hash(seed, 7) * 1.1
            : (1.08 + hash(seed, 7) * 2.92) * (red ? 0.82 : 1)
      const shore = bankWidth(s, side)
      const scaleZ = size * (0.78 + hash(seed, 8) * 0.52)
      // Compute exact transformed horizontal bounding radius (accounts for shape profile + non-uniform XZ scale!)
      const envR = shapeRadii[kind] * Math.max(size, scaleZ)
      const rawOffset = talus
        ? shore + 0.8 + hash(seed, 5) * 4.5
        : bed
          ? hash(seed, 3) * shore
          : bank
            ? Math.max(shore + 0.8, shore + 1.2 - hash(seed, 3) * 2.5)
            : red
              ? f.halfWidth + 0.75 + hash(seed, 5) * 1.4
              : 24.8 + hash(seed, 5) * 8.2
      // Enforce envelope clearance outside the full widened outerBoundaryAt(s, side) so NO decorative boulder
      // intrudes inside the playable corridor or occludes free-orbit cameras!
      const outerBound = spline.outerBoundaryAt(s, side)
      const wideClear = Number.isFinite(outerBound) ? outerBound + 0.85 : f.halfWidth + 4.45
      const minClearance = bed
        ? 0
        : red
          ? f.halfWidth + 0.55 + envR
          : bank
            ? Math.max(wideClear, shore + 0.5, f.halfWidth + 4.45) + envR
            : Math.max(wideClear, f.halfWidth + 4.45) + envR
      const offset = Math.max(rawOffset, minClearance)
      const lat = side * offset
      pose.position.copy(f.pos).addScaledVector(f.right, lat)
      let floor = groundHeight(s, lat)
      if (zone === 'island') floor = -smoothstep(10, 32, offset) * (12 + 28 * ridge(lat / 14, s * 0.02))
      if (!bank && !bed) pose.position.addScaledVector(f.up, spline.surfaceOffsetAt(s, lat, f.halfWidth))
      pose.position.y += floor - size * 0.12
      // Large bank rocks root in the bed, rise through the waterline and stay clear of the central lane.
      let height = size * (0.57 + hash(seed, 3) * (red ? 1.52 : 0.72))
      if (bank && !detail) height = Math.max(0.5, -floor + size * 1.16)
      if (bed && offset < 6) height = Math.min(height, Math.max(0.1, -floor - 0.5))
      pose.rotation.set(0, seed * 2.4, 0)
      pose.scale.set(size, height, scaleZ)
      pose.updateMatrix()
      const key = Math.floor((s + 32) / 260) * shapes.length + kind
      if (!buckets.has(key)) buckets.set(key, [])
      const color = red
        ? new T.Color(1.48, 0.78, 0.46)
        : bank || bed
          ? new T.Color(0.48, 0.66, 0.65)
          : new T.Color(0.58, 0.66, 0.73)
      color.multiplyScalar(0.66 + hash(seed, 11) * 0.53)
      buckets.get(key)!.push({ matrix: pose.matrix.clone(), color })
    }
  }
  for (const [key, items] of buckets) {
    const mesh = new T.InstancedMesh(shapes[key % shapes.length], rock, items.length)
    items.forEach(({ matrix, color }, i) => {
      mesh.setMatrixAt(i, matrix)
      mesh.setColorAt(i, color)
    })
    mesh.castShadow = mesh.receiveShadow = true
    root.add(mesh)
  }
}

// Indexed patches with per-vertex mineral tint and local waterline moisture.
function patch(
  parent: T.Group,
  mat: T.Material,
  rows: number,
  cols: number,
  vertex: (i: number, j: number, p: T.Vector3, color: T.Color) => number,
  shadow = true,
) {
  const geo = new T.PlaneGeometry(1, 1, cols, rows)
  const pos = geo.getAttribute('position')
  const colors = new T.BufferAttribute(new Float32Array(pos.count * 3), 3)
  const damp = new T.BufferAttribute(new Float32Array(pos.count), 1)
  const p = new T.Vector3(),
    tint = new T.Color()
  for (let i = 0, k = 0; i <= rows; i++)
    for (let j = 0; j <= cols; j++, k++) {
      tint.setScalar(1)
      damp.setX(k, vertex(i, j, p, tint))
      pos.setXYZ(k, p.x, p.y, p.z)
      colors.setXYZ(k, tint.r, tint.g, tint.b)
    }
  geo.setAttribute('color', colors)
  geo.setAttribute('damp', damp)
  geo.computeVertexNormals()
  const mesh = new T.Mesh(geo, mat)
  mesh.receiveShadow = mesh.castShadow = shadow
  parent.add(mesh)
  return mesh
}

/**
 * Heroic Zhangjiajie / Kunlun Realistic Floating Immortal Mountain (写实嶙峋浮空仙山 — ZERO cartoon round cakes!).
 * Uses the exact same world-space Triplanar stratified rock + alpine moss shader, jagged ridged karst spire
 * undersides hanging cleanly in mid-air, orbiting fractured boulders, and terraced cliff ledges.
 */
function buildRealisticFloatingPeak(
  parent: T.Group,
  rock: T.Material,
  center: T.Vector3,
  radius: number,
  depth: number,
  seed: number,
  shapes: T.BufferGeometry[],
) {
  const group = new T.Group()
  group.position.copy(center)

  // Main jagged karst monolith: top grassy/rocky summit plateau + fractured hanging stalactite bottom!
  const cols = 96
  const rows = 56
  patch(
    group,
    rock,
    rows,
    cols,
    (i, j, p, c) => {
      const v = i / rows // 0 = summit crown center, 0.35 = jagged cliff brow, 1.0 = sharp bottom stalactite tip
      const ang = ((j % cols) / cols) * Math.PI * 2
      const ca = Math.cos(ang),
        sa = Math.sin(ang)
      const crag = ridge(ca * 1.9 + seed * 3.1, sa * 1.9 + v * 2.8 + seed)
      const seam = v * 6.2 + 0.06 * Math.sin(ang * 3 + seed)
      const strataStep = 0.105 * (smoothstep(0.04, 0.19, seam % 1) - (seam % 1))
      const flute = Math.pow(Math.abs(Math.sin(ang * 17 + seed + 0.25 * Math.cos(ang * 7))), 0.4)

      let rad: number
      let y: number
      if (v <= 0.34) {
        // Uneven undulating alpine karst summit crown (with stepped rock brow!)
        const u = v / 0.34
        rad = radius * u * (0.76 + 0.42 * crag)
        y = (1 - u * u) * (radius * 0.34) * (0.65 + 0.55 * crag) - smoothstep(0.75, 1.0, u) * 3.5
      } else {
        // Steep stratified overhanging cliff tapering into fractured hanging rock root in mid-air!
        const u = (v - 0.34) / 0.66
        const profile = Math.pow(1 - u, 0.72) * (1 + strataStep)
        rad = radius * profile * (0.64 + 0.38 * crag + 0.22 * flute)
        // Slight organic horizontal sway in the hanging keel so every peak has unique silhouette
        const swayX = Math.sin(u * 3.4 + seed) * radius * 0.14 * u
        const swayZ = Math.cos(u * 2.9 - seed) * radius * 0.14 * u
        y = -Math.pow(u, 1.08) * depth - crag * 6.5 * u
        p.set(ca * rad + swayX, y, sa * rad + swayZ)
        c.setRGB(0.46, 0.54, 0.62).multiplyScalar((0.54 + 0.52 * (1 - u)) * (0.46 + 0.58 * flute))
        return 0
      }
      p.set(ca * rad, y, sa * rad)
      c.setRGB(0.68, 0.78, 0.72)
      return 0
    },
    true,
  )

  // Fractured hexagonal columns. Each shelf has a sunlit broken crown
  // and a narrower, hanging keel. Batch the whole colonnade per peak.
  const ribs = new T.InstancedMesh(shapes[0], rock, 54)
  const pose = new T.Object3D()
  for (let i = 0; i < ribs.count; i++) {
    const layer = i % 3
    const a = i * 2.39996 + seed
    const offset = radius * (0.91 - layer * 0.23 + hash(seed, i) * 0.09)
    const length = depth * (0.12 + hash(i, seed) * 0.1)
    const width = radius * (0.095 + 0.086 * hash(i, 3))
    const ledge = depth * (0.05 - layer * 0.255 + hash(i, 5) * 0.11)
    pose.position.set(Math.cos(a) * offset, ledge - length * 1.3, Math.sin(a) * offset)
    pose.rotation.set(0, -a, -0.12 - hash(seed + i, 8) * 0.17)
    pose.scale.set(width, length, width * 1.34)
    pose.updateMatrix()
    ribs.setMatrixAt(i, pose.matrix)
    ribs.setColorAt(i, new T.Color(0.48, 0.57, 0.65).multiplyScalar(1.07 - layer * 0.14 + 0.24 * hash(i, 9)))
  }
  ribs.castShadow = ribs.receiveShadow = true
  ribs.name = 'basalt-ribs'
  group.add(ribs)

  // 2 secondary jagged side karst spires welded onto the flank (breaks any radial symmetry!)
  for (let s = 0; s < 2; s++) {
    const a = seed * 2.1 + s * 2.6
    const offR = radius * (0.58 + hash(seed, s + 4) * 0.28)
    const subR = radius * (0.36 + hash(seed, s + 9) * 0.18)
    const subH = depth * (0.55 + hash(seed, s + 13) * 0.3)
    const yOff = -radius * 0.12 + (s === 0 ? 4.5 : -6.5)
    patch(
      group,
      rock,
      14,
      16,
      (i, j, p, c) => {
        const v = i / 14
        const ang = ((j % 16) / 16) * Math.PI * 2
        const cr = ridge(Math.cos(ang) * 2.1 + seed + s * 5, Math.sin(ang) * 2.1 + v * 3)
        const r =
          v < 0.25
            ? subR * (v / 0.25) * (0.75 + 0.4 * cr)
            : subR * Math.pow(1 - (v - 0.25) / 0.75, 0.85) * (0.75 + 0.45 * cr)
        const y = v < 0.25 ? (1 - v * 4) * subR * 0.55 : -((v - 0.25) / 0.75) * subH
        p.set(Math.cos(a) * offR + Math.cos(ang) * r, yOff + y, Math.sin(a) * offR + Math.sin(ang) * r)
        c.setRGB(0.5, 0.58, 0.66).multiplyScalar(0.82 + 0.25 * (1 - v))
        return 0
      },
      false,
    )
  }

  // 3 orbiting fractured floating boulder shards hovering close to the underside (never intruding on chain lane!)
  for (let b = 0; b < 3; b++) {
    const ba = seed * 1.7 + b * 2.15
    const dist = radius * (0.92 + hash(seed + b, 3) * 0.26)
    const shR = 2.4 + hash(seed + b, 7) * 3.8
    const m = new T.Mesh(shapes[b === 0 ? 3 : 4], rock)
    m.scale.set(shR, shR * 1.36, shR)
    m.rotation.y = ba
    m.position.set(Math.cos(ba) * dist, -depth * (0.28 + b * 0.22), Math.sin(ba) * dist)
    group.add(m)
  }

  parent.add(group)
  return group
}

/**
 * Playable Mid-Chain Suspended Floating Immortal Island (1995..2125m):
 * Top surface strictly matches `spline.surfaceOffsetAt()` (100% aligned with Jolt physics),
 * while the perimeter & underside hang freely in mid-air as fractured karst cliffs & stalactite roots!
 */
function buildSuspendedPlayableIsland(
  root: T.Group,
  spline: Spline3D,
  start: number,
  end: number,
  rock: T.Material,
) {
  const steps = end - start
  const skirt = 18
  // 1. Playable plateau + stepped overhanging cliff rim (stops ~24m below deck instead of dropping to sea!)
  patch(root, rock, steps + 2 * skirt, 70, (i, j, p, c) => {
    const s = mix(start, end, Math.min(1, Math.max(0, (i - skirt) / steps)))
    const f = spline.sampleAt(s)
    const lat = j - 35
    p.copy(f.pos)
      .addScaledVector(f.right, lat)
      .addScaledVector(f.up, spline.surfaceOffsetAt(s, lat, f.halfWidth))
    const drop = Math.max(0, skirt - i, i - skirt - steps) / skirt
    const sign = i < skirt ? -1 : 1
    const edgeLat = smoothstep(10, 32, Math.abs(lat))
    const erosion = ridge(lat / 14, drop * 3.8 + s * 0.02)
    // Taper inward underneath as a genuine floating island keel (NOT grounded to ocean floor!)
    const rimDrop = edgeLat * (12 + erosion * 28) + drop * (22 + erosion * 36)
    p.y += (noise(s * 0.25, lat * 0.3) - 0.5) * 0.14 - rimDrop
    p.addScaledVector(f.tangent, sign * drop * (8 + 16 * erosion))
    // Pull outer skirt inward under the island to form a sculpted overhanging floating cliff bowl
    p.addScaledVector(f.right, -lat * Math.min(0.68, drop * 0.55 + edgeLat * 0.22))
    c.setScalar(0.76 - erosion * 0.24)
    return 0
  })

  // 2. Massive jagged inverted karst spire cluster hanging cleanly beneath the island center (visible from Chain 1 & Chain 2!)
  const mid = spline.sampleAt((start + end) * 0.5).pos
  for (const [dx, dz, rad, dep, sd] of [
    [0, 0, 34, 72, 11],
    [-16, -24, 20, 52, 23],
    [18, 22, 22, 56, 37],
  ]) {
    patch(
      root,
      rock,
      16,
      20,
      (i, j, p, c) => {
        const v = i / 16
        const ang = ((j % 20) / 20) * Math.PI * 2
        const cr = ridge(Math.cos(ang) * 2.0 + sd, Math.sin(ang) * 2.0 + v * 3.2)
        const r = rad * Math.pow(1 - v, 0.78) * (0.72 + 0.45 * cr)
        const y = -8 - Math.pow(v, 1.05) * dep - cr * 6 * v
        p.set(mid.x + dx + Math.cos(ang) * r, mid.y + y, mid.z + dz + Math.sin(ang) * r)
        c.setRGB(0.42, 0.5, 0.58).multiplyScalar(0.85 - 0.25 * v)
        return 0
      },
      false,
    )
  }
}

export const plungeSites = [
  [677, -1, 93],
  [805, 1, 91],
  [965, -1, 104],
  [1100, 1, 96],
] as const

function bankWidth(s: number, side: number) {
  // Widen Act 2 waterfall amphitheater banks cleanly outside v8 outerBoundaryAt (24..26m) before tapering into Red Canyon!
  const width = 26.8 + noise(s / 31, side * 8) * 3.8 + noise(s / 7, side) * 1.2
  return mix(width, 7.6, smoothstep(1080, 1185, s))
}

// Positive below the waterline. The shallow shelf continues uphill beyond both banks.
// Fully dry end rows bury the ends of the water grid inside the continuous ridge.
export function basinProfile(s: number, lat: number) {
  const shore = bankWidth(s, lat < 0 ? -1 : 1) - Math.abs(lat)
  const pool = smoothstep(540, 590, s) * (1 - smoothstep(1165, 1210, s))
  const bed = 2.8 + 2.65 * smoothstep(3, 13, shore) + 1.35 * noise(s * 0.17, lat * 0.28)
  const shelf = mix(-0.3 - 2.7 * noise(s * 0.28, lat * 0.35), bed, smoothstep(-1.5, 4, shore))
  const gravel = noise(s * 0.34, lat * 0.41) * 0.18 + noise(s * 0.12, lat * 0.17) * 0.31
  const depth = mix(-gravel, shelf, pool)
  return { depth, shore, pool }
}

function groundHeight(s: number, lat: number) {
  const variation = (noise(s * 0.25, lat * 0.3) - 0.5) * 0.14
  const dry = variation - vergeDrop(s, lat)
  if (s <= 540 || s >= 1210) return dry
  const { depth, pool } = basinProfile(s, lat)
  const join = smoothstep(540, 548, s) * (1 - smoothstep(1202, 1210, s))
  return mix(dry, -depth + variation * (1 - pool), join)
}

export interface FloatingPeakAnchor {
  inward: T.Vector3
  pos: T.Vector3
  radius: number
  depth: number
  hasWaterfall: boolean
  hasShrine: boolean
  chainTargetS?: number
}

function buildVistaMountainRange(root: T.Group, spline: Spline3D, sea: number, rock: T.Material) {
  const center = spline.sampleAt(1700).pos
  // Closed nested ranges follow a stadium around the entire route. Deep cool twilight slate shadows
  // vs sunlit high ridges (matching ASHLINE's dramatic atmospheric mountain silhouettes!).
  for (let band = 0; band < 3; band++) {
    const radius = [480, 1030, 1660][band]
    const far = new T.MeshStandardMaterial({
      side: T.DoubleSide,
      vertexColors: true,
      roughness: 0.96,
      metalness: 0.04,
    })
    const mat = applyWorldCurvature(far, 0)
    const n = 1024
    patch(
      root,
      mat,
      n,
      40,
      (i, j, p, c) => {
        const a = ((i % n) / n) * Math.PI * 2,
          u = j / 40
        const d = radius * (0.42 + u * 1.12)
        const x = Math.sin(a) * d,
          z = Math.cos(a) * (d + 1660)
        const h = ridge(x / 290 + band * 5, z / 290)
        const rim = Math.pow(Math.sin(Math.PI * u), 1.65)
        const channel = 0.34 + 0.66 * smoothstep(120, 700, Math.abs(x))
        const elevation = rim * channel * (180 + band * 175 + h * (510 + band * 290)) - 100
        p.set(center.x + x, sea + elevation, center.z + z)
        // Deep moody slate-indigo valleys -> crisp cool-jade mid slopes -> subtle warm snow/gold crest highlights!
        const crest = smoothstep(0.58, 0.92, h) * smoothstep(220, 620, elevation)
        c.setRGB(mix(0.036, 0.14, crest), mix(0.072, 0.17, crest), mix(0.118, 0.21, crest)).multiplyScalar(
          0.62 + 0.65 * h,
        )
        return 0
      },
      false,
    )
  }
  for (const side of [-1, 1]) {
    patch(
      root,
      rock,
      480,
      32,
      (i, j, p, c) => {
        const s = i * 7,
          u = j / 32
        const f = spline.sampleAt(s)
        const r = ridge(s / 154, u * 2.6 + side * 9)
        // Open Act 4 (1740..2380m) sky-abyss wider so floating immortal mountains & chains shine against clouds!
        const openChain = smoothstep(1660, 1800, s) * (1 - smoothstep(2320, 2460, s))
        const span = 128 + openChain * 135 + u * 355 + 44 * noise(s / 140, side)
        const h = (f.pos.y - sea + 90 + 245 * r) * Math.pow(Math.sin(Math.PI * u), 1.4)
        p.set(
          f.pos.x + side * span,
          sea - 65 + h * (1 - 0.48 * smoothstep(2700, 3200, s)) * (1 - smoothstep(3020, 3360, s)),
          f.pos.z + (1 - smoothstep(0, 400, s)) * 550,
        )
        p.y -= 460 * (1 - smoothstep(0, 270, s))
        c.setRGB(0.13, 0.22, 0.34)
        return 0
      },
      false,
    )
  }
}

function buildOceanSurface(
  root: T.Group,
  spline: Spline3D,
  sea: number,
  tex: PBRTextureSet,
  rock: T.Material,
) {
  const anchor = spline.sampleAt(spline.spec.ark.deck).pos
  const reefs: T.Vector3[] = []
  for (let i = 0; i < 18; i++) {
    const x = (i % 2 ? 1 : -1) * (24 + hash(i, 8) * 94)
    const z = 194 - i * 19
    const radius = 6 + hash(i, 3) * 16
    reefs.push(new T.Vector3(anchor.x + x, anchor.z + z, radius))
    patch(root, rock, 28, 14, (a, b, p, c) => {
      const angle = ((a % 28) * Math.PI) / 14,
        t = b / 14
      const sharp = ridge(Math.cos(angle) * 1.8 + i, Math.sin(angle) * 1.8 + t * 2)
      const r = radius * (1 - t ** (1.5 + hash(i, 2) * 2.8)) * (0.76 + 0.63 * sharp)
      p.set(
        anchor.x + x + Math.cos(angle) * r + t * radius * 0.3,
        sea - 3 + t * radius * (0.48 + hash(i, 4)) * (1 + sharp * (1 - t) * 1.6),
        anchor.z + z + Math.sin(angle) * r,
      )
      c.setRGB(0.18, 0.26, 0.34)
      return 0
    })
  }
  function water(pool: boolean) {
    const m = new T.MeshStandardMaterial({ side: T.DoubleSide, roughness: 0.34, metalness: 0.1 })
    m.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, {
        oRipples: { value: tex.waterNormal },
        oTime: worldUniforms.uTime,
        oSun: worldUniforms.uSunDir,
        oReef: { value: reefs },
        oArk: { value: anchor },
      })
      if (pool) {
        sh.vertexShader =
          'attribute vec3 poolData; varying vec3 vPool;\n' +
          sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvPool=poolData;')
      }
      sh.fragmentShader =
        (pool ? 'varying vec3 vPool;\n' : '') +
        `
        uniform sampler2D oRipples;
        uniform float oTime;
        uniform vec3 oSun,oReef[18],oArk;
      ` +
        sh.fragmentShader
          .replace(
            '#include <map_fragment>',
            `
        vec2 p = vOdysseyWorldP.xz;
        vec2 flow = vec2(.034,.054)*oTime;
        p += vec2(oNoise(p*.15+flow),oNoise(p*.17-flow))*2.6;
        vec2 wave = texture2D(oRipples,p*.041+flow).xy+texture2D(oRipples,p.yx*.085-flow*.68).xy-1.;
        wave += texture2D(oRipples,p*.009+flow*.26).xy-.5;
        wave += .37*(texture2D(oRipples,p*.28-flow*2.).xy-.5);
        vec3 wn = normalize(vec3(wave.x*.56,1.,wave.y*.56));
        vec3 eye = normalize(cameraPosition-vOdysseyWorldP);
        vec3 reflected = reflect(-eye,wn);
        float fresnel = pow(1.-clamp(dot(eye,wn),0.,1.),3.);
        float glint = max(0.,dot(reflected,oSun));
        float foam = 0.;
        ${
          pool
            ? `
          float depth = max(0.,vPool.x);
          float shore = max(0.,vPool.y);
          float impact = vPool.z;
          float path = depth/max(.52,abs(dot(eye,wn)));
          vec3 transmittance = exp(-vec3(.96,.36,.29)*path);
          float shallow = 1.-smoothstep(.3,4.8,depth);
          vec2 refracted = p + wave*min(1.8,depth)*.63;
          float caustic = oNoise(refracted*1.96-flow*2.);
          vec3 jade = mix(vec3(.003,.145,.147),vec3(.023,.43,.26),transmittance.g);
          jade += shallow*vec3(.025,.12,.084)*caustic;
          diffuseColor.rgb = mix(jade,vec3(.19,.32,.39),.032+.31*fresnel);
          float roll = oNoise(refracted*.78-flow*4.)*.6+oNoise(p*3.+flow*5.)*.4;
          float bankWash = 1.-smoothstep(.05,2.5+roll*1.4,shore);
          float swash = (1.-smoothstep(.05,.35,depth))*smoothstep(.38,.82,roll);
          float wash = max(bankWash,.52*swash);
          foam = smoothstep(.32,.72,roll+.24*length(wave)) * clamp(wash*.8+impact*1.75,0.,1.);
          diffuseColor.a = smoothstep(0.,.16,depth)*clamp(1.-transmittance.b*(1.-.7*fresnel)+foam,.19,1.);
          `
            : `
          diffuseColor.rgb = mix(vec3(.006,.076,.11),vec3(.39,.52,.68),.14+.8*fresnel);
          if (length(p-oArk.xz)<330.) {
            float d = 1000.;
            for(int i=0;i<18;i++) d=min(d,length(p-oReef[i].xy)-oReef[i].z);
            d = min(d,abs(length((p-oArk.xz+vec2(0.,60.))*vec2(1.,.28))-19.)+2.);
            foam = (1.-smoothstep(1.,6.,abs(d+wave.y*8.))) * smoothstep(.1,.39,length(wave));
          }`
        }
        totalEmissiveRadiance += vec3(1.,.58,.24) * (pow(glint,68.)*.44 + pow(glint,510.)*4.4)
          + foam*vec3(.56,.85,.84);
      `,
          )
          .replace(
            '#include <opaque_fragment>',
            `
         outgoingLight = mix(diffuseColor.rgb*.49,outgoingLight,.26) + .84*totalEmissiveRadiance;
         #include <opaque_fragment>
      `,
          )
          .replace('#include <normal_fragment_maps>', 'normal = normalize(mat3(viewMatrix)*wn);')
    }
    applyWorldCurvature(m, 0.05)
    m.customProgramCacheKey = () => (pool ? 'pool' : 'ocean')
    return m
  }
  const ocean = new T.Mesh(new T.PlaneGeometry(11000, 12500, 120, 130).rotateX(-Math.PI / 2), water(false))
  ocean.position.set(0, sea, -1600)
  root.add(ocean)
  const pool = water(true)
  pool.transparent = true
  pool.forceSinglePass = true
  // Write water depth ahead of spray and trails, but after the opaque submerged rock.
  const data = new T.BufferAttribute(new Float32Array(671 * 69 * 3), 3)
  const surface = patch(
    root,
    pool,
    670,
    68,
    (i, j, p) => {
      const s = 540 + i,
        lat = j - 34
      const f = spline.sampleAt(s)
      p.copy(f.pos).addScaledVector(f.right, lat)
      const { pool, shore } = basinProfile(s, lat)
      const join = smoothstep(540, 548, s) * (1 - smoothstep(1202, 1210, s))
      p.y -= (1 - join) * (1 + vergeDrop(s, lat))
      let foam = 0
      for (const [at, side] of plungeSites) {
        const r = Math.hypot((s - at) * 0.75, lat - side * 24)
        foam = Math.max(foam, 1 - smoothstep(2, 10, r))
      }
      const bedY =
        f.pos.y +
        f.right.y * lat +
        groundHeight(s, lat) +
        f.up.y * spline.surfaceOffsetAt(s, lat, f.halfWidth) * (1 - pool)
      data.setXYZ(i * 69 + j, p.y - bedY, shore, foam)
      return 0
    },
    false,
  )
  surface.geometry.setAttribute('poolData', data)
  surface.renderOrder = -1
  surface.name = 'emerald-pool'
}

export function vergeDrop(s: number, lat: number) {
  const edge = smoothstep(25, 44, Math.abs(lat) + 3 * Math.sin(0.035 * s))
  const bank = smoothstep(500, 540, s) * (1 - smoothstep(1210, 1250, s))
  return edge * (1 - bank) * (18 + noise(s * 0.04, lat * 0.12) * 64)
}

export function buildLandscape(root: T.Group, spline: Spline3D, tex: PBRTextureSet): FloatingPeakAnchor[] {
  const sea = spline.seaLevel
  const rock = triplanar(tex, sea)
  for (const site of spline.spec.obstacles) {
    const mesh = new T.Mesh(obstacleGeometry(spline, site), rock)
    mesh.name = site.kind + '-' + site.s
    mesh.castShadow = mesh.receiveShadow = true
    root.add(mesh)
  }
  buildVistaMountainRange(root, spline, sea, rock)
  buildOceanSurface(root, spline, sea, tex, rock)

  // Single continuous 1 m grid through both transitions (wide ±48m span keeps widened ±34m river basin buried cleanly).
  for (const [start, end] of [
    [-32, 32],
    [260, 1785],
    [2335, 3020],
  ]) {
    const skirt = 22
    const ground = patch(root, rock, end - start + 2 * skirt, 96, (i, j, p, c) => {
      const s = T.MathUtils.clamp(start + i - skirt, start, end)
      const f = spline.sampleAt(s)
      const lat = j - 48
      const basin = s >= 540 && s <= 1210
      const profile = basin ? basinProfile(s, lat) : null
      const wet = profile?.pool ?? 0
      p.copy(f.pos)
        .addScaledVector(f.right, lat)
        .addScaledVector(f.up, spline.surfaceOffsetAt(s, lat, f.halfWidth) * (1 - wet))
      p.y += groundHeight(s, lat)
      const drop = Math.max(0, skirt - i, i - skirt - end + start) / skirt
      const erosion = noise(s * 0.09, lat * 0.23)
      if (drop) {
        p.y = mix(p.y, sea - 35, drop)
        p.addScaledVector(f.tangent, (i < skirt ? -1 : 1) * drop * (12 + 35 * erosion))
        p.addScaledVector(f.right, drop * lat * (0.6 + erosion))
      }
      c.setRGB(0.89 - 0.41 * wet, 0.91 - 0.18 * wet, 0.85 - 0.06 * wet).multiplyScalar(0.71 + erosion * 0.39)
      return smoothstep(0, 0.075, wet)
    })
    ground.name = 'ridge-' + start
  }

  // Playable Mid-Chain Suspended Floating Immortal Island (1995..2125m) — hangs freely in mid-air above the clouds!
  buildSuspendedPlayableIsland(root, spline, 1995, 2125, rock)

  // No separate canyon end caps: the same strips blend into the approach and red sandstone.
  for (const side of [-1, 1]) {
    for (const [start, end] of [
      [-20, 1750],
      [2380, 3010],
    ]) {
      // One metre along the flight corridor, dense at the foot and coarser over the skyline.
      let previous: T.BufferGeometry | undefined
      for (let lo = start; lo < end; lo += 160) {
        const rows = Math.min(160, end - lo)
        const wall = patch(root, rock, rows, 80, (i, j, p, c) => {
          const s = lo + i
          const f = spline.sampleAt(s)
          const water = smoothstep(506, 540, s) * (1 - smoothstep(1160, 1195, s))
          const red = start < 0 ? smoothstep(1160, 1195, s) : 0
          const canyon = Math.min(1, water + red)
          const t = j <= 44 ? j / 120 : Math.min(1, 44 / 120 + ((j - 44) * (1 - 44 / 120)) / 26)
          const outer = Math.max(0, (j - 70) / 10)
          const reveal = smoothstep(95, 520, s) * (1 - smoothstep(2650, 3010, s))
          const h = mix(28, 78, canyon) + ridge(s / 70, side * 3) * mix(112, 54, canyon)
          const peak = h * reveal * mix(side > 0 ? 0.79 : 1, 1, canyon)
          const base = mix(
            14 + noise(s * 0.024, side * 3) * 30,
            bankWidth(s, side) - 0.7 + 2.2 * (noise(s * 0.17 + side, 0.2) - 0.5),
            canyon,
          )
          const foot = mix(base, f.halfWidth, red)
          const bottom = mix(sea - f.pos.y - 16, -11, canyon)
          const y = mix(bottom, peak, t)
          const joint = noise(s * 0.17 + side, y * 0.045)
          const broken = (joint - 0.5) * 4.8 + (noise(s * 0.49, y * 0.37) - 0.5) * 1.2
          const shelves = Math.sin(y * 0.74 + s * 0.13 + joint * 2) * 0.42
          const relief = (broken + shelves + t * mix(17, 9, red)) * smoothstep(-7, 6, y)
          let dist = foot + Math.max(-0.18 * red - 2 * (1 - red), relief) + outer * 95
          // Share the exact full-course outer boundary (open wind-barrier + solid funnel/canyon) across flyable heights
          // so NO visual cliff ever intrudes inside the playable Jolt flight boundary (P0-01 / P0-02).
          const bound = spline.outerBoundaryAt(s, side as -1 | 1)
          if (Number.isFinite(bound)) {
            const flyBand = smoothstep(-5, -1, y) * (1 - smoothstep(14, 24, y))
            const minWall = bound + 0.85
            if (flyBand > 0 && dist < minWall) dist = mix(dist, minWall, flyBand)
          }
          p.copy(f.pos).addScaledVector(f.right, side * dist)
          p.y += y - (1 - reveal) * (f.pos.y - sea + 12) - outer * outer * (peak + f.pos.y - sea + 60)
          c.setRGB(0.47 + red * 0.67, 0.61 + red * 0.03, 0.69 - red * 0.25).multiplyScalar(
            (0.49 + 0.74 * joint) * (0.66 + 0.48 * noise(s / 11, t * 19)),
          )
          return water * (1 - smoothstep(1, 21, y))
        })
        // Weld shading at shared rows while keeping independent culling bounds.
        if (previous) {
          const prev = previous.getAttribute('normal'),
            next = wall.geometry.getAttribute('normal')
          const n = new T.Vector3(),
            other = new T.Vector3()
          for (let j = 0; j <= 80; j++) {
            const k = prev.count - 81 + j
            n.fromBufferAttribute(prev, k).add(other.fromBufferAttribute(next, j)).normalize()
            prev.setXYZ(k, n.x, n.y, n.z)
            next.setXYZ(j, n.x, n.y, n.z)
          }
        }
        previous = wall.geometry
        wall.name = 'cliff-' + side + '-' + lo
      }
    }
  }

  // 16 Monumental Realistic Zhangjiajie/Kunlun Floating Immortal Mountains (主峰远眺 + 锁链群峰 + 悬空仙岛群!)
  const peakSpecs: {
    s: number
    lat: number
    up: number
    rad: number
    depth: number
    wf: boolean
    shrine: boolean
    chainS?: number
  }[] = [
    // Visible right from the Main Peak Start Vista (0..300m) floating dramatically above the sunlit cloud sea!
    { s: 104, lat: -144, up: -19, rad: 34, depth: 82, wf: true, shrine: true },
    { s: 235, lat: 96, up: 36, rad: 38, depth: 94, wf: true, shrine: false },
    { s: 410, lat: -115, up: 48, rad: 42, depth: 102, wf: true, shrine: false },
    { s: 495, lat: 122, up: 34, rad: 36, depth: 86, wf: false, shrine: true },
    // Flanking Act 4 Iron-Chain Span 1 (Main Peak 1785m -> Playable Floating Island 1995m)
    { s: 1845, lat: -62, up: 12, rad: 28, depth: 76, wf: true, shrine: false },
    { s: 1915, lat: 64, up: 22, rad: 32, depth: 88, wf: true, shrine: true },
    { s: 1965, lat: -84, up: -14, rad: 26, depth: 66, wf: false, shrine: false },
    // Companion Floating Peaks chained directly off the sides of our Playable Floating Island (2060m)!
    { s: 2048, lat: -58, up: 6, rad: 24, depth: 68, wf: true, shrine: true, chainS: 2045 },
    { s: 2076, lat: 60, up: 10, rad: 26, depth: 72, wf: true, shrine: false, chainS: 2075 },
    // Flanking Act 4 Iron-Chain Span 2 (Playable Floating Island 2125m -> Coastal Peak 2335m, piercing clouds!)
    { s: 2180, lat: -66, up: 18, rad: 30, depth: 82, wf: true, shrine: false },
    { s: 2245, lat: 68, up: 24, rad: 34, depth: 92, wf: true, shrine: true },
    { s: 2300, lat: -78, up: -10, rad: 28, depth: 70, wf: false, shrine: false },
    // Distant majestic floating spires framing Act 5 Sea-Cliff & the horizon!
    { s: 2560, lat: -118, up: 38, rad: 38, depth: 95, wf: true, shrine: true },
    { s: 2740, lat: 126, up: 44, rad: 40, depth: 98, wf: true, shrine: false },
    { s: 2890, lat: -135, up: 28, rad: 36, depth: 88, wf: false, shrine: false },
    { s: 1580, lat: 112, up: 68, rad: 36, depth: 90, wf: true, shrine: false },
  ]

  const shapes = Array.from({ length: 6 }, (_, i) => carveRock(i))
  const anchors: FloatingPeakAnchor[] = []
  peakSpecs.forEach((pk, idx) => {
    const pos = spline.toWorld(pk.s, pk.lat, pk.up)
    // A normal at a hairpin can point across another part of the route.
    // Move the peak progressively away from its nearest flight sample.
    for (let pass = 0; pass < 12; pass++) {
      let nearest = spline.samples[0].pos
      let best = Infinity
      for (const f of spline.samples) {
        const d2 = (f.pos.x - pos.x) ** 2 + (f.pos.z - pos.z) ** 2
        if (d2 < best) {
          best = d2
          nearest = f.pos
        }
      }
      const away = pos.clone().sub(nearest).setY(0)
      const delta = pk.rad * 1.52 + 18 - away.length()
      if (delta <= 0) break
      pos.addScaledVector(away.normalize(), delta)
    }
    buildRealisticFloatingPeak(root, rock, pos, pk.rad, pk.depth, 41 + idx * 17, shapes)
    anchors.push({
      inward: spline.toWorld(pk.s).sub(pos).setY(0).normalize(),
      pos,
      radius: pk.rad,
      depth: pk.depth,
      hasWaterfall: pk.wf,
      hasShrine: pk.shrine,
      chainTargetS: pk.chainS,
    })
  })

  scatterRocks(root, spline, rock, shapes)

  return anchors
}
