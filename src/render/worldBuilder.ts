import { buildBoundaryWindRibbons } from './boundaryGuides'
import { buildXianxiaArchitecture } from './xianxiaArchitecture'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { buildLandscape, plungeSites, vergeDrop, type FloatingPeakAnchor } from './landscape'
import { buildPlungeWorld } from './plungeWorld'
import { spiritCraneGuide } from './spiritCrane'
import { buildSwordArk } from './swordArk'
import * as T from 'three'
import type { Spline3D } from '../core/spline3d'
import { applyWorldCurvature, worldUniforms } from './curvatureShader'
import type { PBRTextureSet } from './pbrTextures'

function rng(seed: number) {
  let s = seed >>> 0
  return () => {
    s = (Math.imul(1664525, s) + 1013904223) >>> 0
    return s / 4294967296
  }
}
/** Merges an array of simple BufferGeometries with position, normal, and vertex color into one fast GPU mesh */
function mergeColorGeos(
  parts: { geo: T.BufferGeometry; color: T.Color; matrix?: T.Matrix4 }[],
): T.BufferGeometry {
  let totalVerts = 0

  const baked = parts.map((p) => {
    const g = p.geo.index ? p.geo.toNonIndexed() : p.geo.clone()
    if (p.matrix) g.applyMatrix4(p.matrix)
    if (!g.getAttribute('normal')) g.computeVertexNormals()
    const count = g.getAttribute('position').count
    totalVerts += count
    return { g, color: p.color, count }
  })
  const pos = new Float32Array(totalVerts * 3)
  const norm = new Float32Array(totalVerts * 3)
  const col = new Float32Array(totalVerts * 3)
  let vOff = 0
  for (const b of baked) {
    const pa = b.g.getAttribute('position')
    const na = b.g.getAttribute('normal')
    for (let i = 0; i < b.count; i++) {
      const k = (vOff + i) * 3
      pos[k] = pa.getX(i)
      pos[k + 1] = pa.getY(i)
      pos[k + 2] = pa.getZ(i)
      norm[k] = na.getX(i)
      norm[k + 1] = na.getY(i)
      norm[k + 2] = na.getZ(i)
      col[k] = b.color.r
      col[k + 1] = b.color.g
      col[k + 2] = b.color.b
    }
    vOff += b.count
    b.g.dispose()
  }
  const out = new T.BufferGeometry()
  out.setAttribute('position', new T.BufferAttribute(pos, 3))
  out.setAttribute('normal', new T.BufferAttribute(norm, 3))
  out.setAttribute('color', new T.BufferAttribute(col, 3))
  out.computeBoundingSphere()
  return out
}
function create3DGrassTuftGeometry(): T.BufferGeometry {
  const parts: { geo: T.BufferGeometry; color: T.Color; matrix?: T.Matrix4 }[] = []
  const rand = rng(5521)
  const blades = 8
  for (let i = 0; i < blades; i++) {
    const ang = (i / blades) * Math.PI * 2 + (rand() - 0.5) * 0.35
    const h = 0.2 + rand() * 0.16
    const w = 0.011 + rand() * 0.009
    const bend = 0.16 + rand() * 0.16
    const ox = Math.cos(ang) * (0.06 + rand() * 0.12)
    const oz = Math.sin(ang) * (0.06 + rand() * 0.12)
    const dx = Math.cos(ang),
      dz = Math.sin(ang)
    const px = -dz * w,
      pz = dx * w

    // 2-segment arched triangular blade (front-facing upward normal -> zero DoubleSide black flip!)
    const pos = new Float32Array([
      ox - px,
      0,
      oz - pz,
      ox + px,
      0,
      oz + pz,
      ox + dx * bend * 0.42 + px * 0.55,
      h * 0.52,
      oz + dz * bend * 0.42 + pz * 0.55,
      ox - px,
      0,
      oz - pz,
      ox + dx * bend * 0.42 + px * 0.55,
      h * 0.52,
      oz + dz * bend * 0.42 + pz * 0.55,
      ox + dx * bend * 0.42 - px * 0.55,
      h * 0.52,
      oz + dz * bend * 0.42 - pz * 0.55,
      ox + dx * bend * 0.42 - px * 0.55,
      h * 0.52,
      oz + dz * bend * 0.42 - pz * 0.55,
      ox + dx * bend * 0.42 + px * 0.55,
      h * 0.52,
      oz + dz * bend * 0.42 + pz * 0.55,
      ox + dx * bend,
      h,
      oz + dz * bend,
    ])
    const norm = new Float32Array(27)
    for (let k = 0; k < 9; k++) {
      norm[k * 3] = dx * 0.25
      norm[k * 3 + 1] = 0.94
      norm[k * 3 + 2] = dz * 0.25
    }
    const g = new T.BufferGeometry()
    g.setAttribute('position', new T.BufferAttribute(pos, 3))
    g.setAttribute('normal', new T.BufferAttribute(norm, 3))
    const shade = new T.Color().setHSL(0.25 + (rand() - 0.5) * 0.035, 0.46, 0.11 + rand() * 0.06)
    parts.push({ geo: g, color: shade })
  }
  // 2 delicate tiny alpine wildflowers nestled inside each grass tuft
  for (let f = 0; f < 2; f++) {
    const a = rand() * Math.PI * 2
    const fg = new T.OctahedronGeometry(0.015, 0)
    fg.translate(Math.cos(a) * 0.18, 0.26 + rand() * 0.14, Math.sin(a) * 0.18)
    parts.push({ geo: fg, color: new T.Color(f === 0 ? 0xfffce8 : 0xffd54a) })
  }
  return mergeColorGeos(parts)
}
// 3 organic conifer variants (tall alpine fir, wind-swept Xianxia cliff pine, dense mountain cedar)
// with naturally bent trunks & asymmetric layered drooping needle fronds (breaks procedural clone look!).
function createPineVariant(variant: number): { trunk: T.BufferGeometry; foliage: T.BufferGeometry } {
  const rand = rng(554 + variant * 197)
  // Gently curved multi-segment trunk (slightly wind-leaning for cliff pines!)
  const leanX = variant === 1 ? 0.12 : (rand() - 0.5) * 0.05
  const leanZ = variant === 1 ? -0.06 : (rand() - 0.5) * 0.05
  const trunk = new T.CylinderGeometry(0.004, variant === 1 ? 0.022 : 0.016, 1, 10, 18).translate(0, 0.48, 0)
  const tp = trunk.getAttribute('position')
  for (let i = 0; i < tp.count; i++) {
    const y = tp.getY(i)
    const bend = y * y
    const swell = 1 + 0.46 * Math.exp(-y * 24) + 0.085 * Math.sin(y * 51 + variant)
    tp.setXYZ(i, tp.getX(i) * swell + leanX * bend, y, tp.getZ(i) * swell + leanZ * bend)
  }
  trunk.computeVertexNormals()
  const wood: T.BufferGeometry[] = [trunk]
  const vertical = new T.Vector3(0, 1, 0)
  function bough(start: T.Vector3, end: T.Vector3, width: number) {
    const axis = end.clone().sub(start)
    const geo = new T.CylinderGeometry(width * 0.24, width, axis.length(), 5, 1, true)
    geo.applyQuaternion(new T.Quaternion().setFromUnitVectors(vertical, axis.normalize()))
    wood.push(geo.translate(...start.clone().lerp(end, 0.5).toArray()))
  }
  const tones: number[] = []

  const positions: number[] = [],
    normals: number[] = [],
    uv: number[] = [],
    indices: number[] = []
  const tiers = variant === 1 ? 6 : 8
  const branches = variant === 2 ? 12 : 10
  for (let tier = 0; tier < tiers; tier++)
    for (let j = 0; j < branches; j++) {
      const u = tier / tiers
      const a = (j * Math.PI * 2) / branches + tier * 2.4 + rand() * 0.32
      // Variant 1 = iconic wide asymmetrical Xianxia pine boughs; Variant 0/2 = tall sharp alpine conifers
      const spread = variant === 1 ? 0.34 - u * 0.16 : variant === 2 ? 0.24 - u * 0.19 : 0.21 - u * 0.185
      const r = spread * (0.64 + rand() * 0.56)
      const h = (variant === 1 ? 0.42 : 0.25) + u * (variant === 1 ? 0.62 : 0.8) + rand() * 0.11
      const cx = leanX * h * h
      const cz = leanZ * h * h
      const dx = Math.sin(a), dz = Math.cos(a)
      const branchPoint = (v: number, w = 0) => new T.Vector3(
        cx + dx * r * v + dz * w,
        h - r * (v * 0.09 + 0.49 * v * v) - Math.abs(w) * 0.54,
        cz + dz * r * v - dx * w,
      )
      const width = (0.0052 - 0.0034 * u) * (variant === 1 ? 1.3 : 1)
      const root = branchPoint(0), elbow = branchPoint(0.38)
      bough(root, elbow, width)
      bough(elbow, branchPoint(0.89), width * 0.62)
      if (j % 3 === 0 && tier < 5) {
        const knot = new T.SphereGeometry(width * 1.45, 6, 4).scale(1, 1.32, 1)
        wood.push(knot.translate(...branchPoint(0.085).toArray()))
        bough(elbow, branchPoint(0.68, r * 0.17), width * 0.53)
      }
      const n = positions.length / 3
      for (let k = 0; k <= 3; k++) {
        const v = k / 3
        for (const side of [-1, 0, 1]) {
          const w = side * r * (0.37 - 0.14 * v)
          const p = branchPoint(v, w)
          positions.push(p.x, p.y + r * (0.02 + (1 - Math.abs(side)) * 0.04), p.z)
          const light = (0.58 + u * 0.55 + 0.34 * v) * (side ? 0.82 : 1.23)
          tones.push(light * (0.84 + u * 0.32), light, light * (1.09 - u * 0.31))
          const normal = new T.Vector3(dx * v * 0.78 + dz * side * 0.61, 1, dz * v * 0.78 - dx * side * 0.61)
          normals.push(...normal.normalize().toArray())
          uv.push((side + 1) / 2, 1 - v)
          if (k && side >= 0) {
            const b = n + k * 3 + side + 1
            indices.push(b - 4, b - 1, b, b, b - 3, b - 4)
          }
        }
      }
    }
  const foliage = new T.BufferGeometry()
  foliage.setAttribute('position', new T.Float32BufferAttribute(positions, 3))
  foliage.setAttribute('normal', new T.Float32BufferAttribute(normals, 3))
  foliage.setAttribute('uv', new T.Float32BufferAttribute(uv, 2))
  foliage.setAttribute('color', new T.Float32BufferAttribute(tones, 3))
  foliage.setIndex(indices)
  const structure = mergeGeometries(wood)
  for (const g of wood) g.dispose()
  return { trunk: structure, foliage }
}

function pineFronds() {
  const { trunk, foliage } = createPineVariant(0)
  trunk.dispose()
  return foliage
}

function forest(root: T.Group, spline: Spline3D, tex: PBRTextureSet, floatingPeaks: FloatingPeakAnchor[]) {
  const needles = new T.MeshStandardMaterial({
    map: tex.needles,
    vertexColors: true,
    side: T.DoubleSide,
    alphaTest: 0.42,
    roughness: 0.93,
    emissive: 0x091b0f,
  })
  needles.onBeforeCompile = (sh) => {
    sh.fragmentShader = sh.fragmentShader
      .replace(
        '#include <normal_fragment_begin>',
        `
      #include <normal_fragment_begin>
      normal *= faceDirection;
      diffuseColor.rgb *= gl_FrontFacing ? vec3(1.14,1.09,.93) : vec3(.50,.66,.61);
    `,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `
      totalEmissiveRadiance += diffuseColor.rgb * vec3(.29,.29,.18);
    `,
      )
  }
  applyWorldCurvature(needles, 0.03)
  needles.customProgramCacheKey = () => 'fir'
  const trunkMat = applyWorldCurvature(new T.MeshStandardMaterial({ color: 0x764f3a, map: tex.barkColor }))
  const grassMat = applyWorldCurvature(new T.MeshStandardMaterial({ vertexColors: true, side: T.DoubleSide }))
  const grass = create3DGrassTuftGeometry()
  const variants = [createPineVariant(0), createPineVariant(1), createPineVariant(2)]
  const rand = rng(983),
    obj = new T.Object3D()
  const chunks: { group: T.Group; start: number }[] = []

  // Perched wind-swept Xianxia pines atop all 16 Realistic Floating Immortal Mountains + Start Summit!
  const peakMats: T.Matrix4[][] = [[], [], []]
  for (const pk of floatingPeaks) {
    const count = Math.min(10, Math.max(5, Math.round(pk.radius * 0.24)))
    for (let i = 0; i < count; i++) {
      const a = rand() * Math.PI * 2
      const r = Math.sqrt(rand()) * pk.radius * 0.58
      const crownLift = (1 - (r / pk.radius) ** 2) * pk.radius * 0.24
      obj.position.set(pk.pos.x + Math.cos(a) * r, pk.pos.y + crownLift - 0.8, pk.pos.z + Math.sin(a) * r)
      obj.rotation.set(0, rand() * 6.28, (rand() - 0.5) * 0.14)
      const sc = 8 + rand() * 10
      obj.scale.set(sc, sc * (0.85 + rand() * 0.35), sc)
      obj.updateMatrix()
      peakMats[i % 3].push(obj.matrix.clone())
    }
  }
  // Start Main Peak pines flanking the starting cliff terrace (-22..24m)
  for (let i = 0; i < 24; i++) {
    const s = -22 + rand() * 44
    const side = i % 2 ? 1 : -1
    const lat = side * (6.5 + rand() * 14)
    obj.position.copy(spline.toWorld(s, lat, -0.35 - vergeDrop(s, lat)))
    obj.rotation.set(0, rand() * 6.28, (rand() - 0.5) * 0.16)
    const sc = 7 + rand() * 11
    obj.scale.set(sc, sc * (0.88 + rand() * 0.38), sc)
    obj.updateMatrix()
    peakMats[i % 3].push(obj.matrix.clone())
  }
  for (let v = 0; v < 3; v++) {
    const mats = peakMats[v]
    if (!mats.length) continue
    for (const geo of [variants[v].trunk, variants[v].foliage]) {
      const mesh = new T.InstancedMesh(geo, geo === variants[v].trunk ? trunkMat : needles, mats.length)
      mats.forEach((m, i) => {
        mesh.setMatrixAt(i, m)
        if (geo === variants[v].foliage)
          mesh.setColorAt(
            i,
            new T.Color().setRGB(0.62 + rand() * 0.44, 0.72 + rand() * 0.4, 0.7 + rand() * 0.34),
          )
      })
      mesh.castShadow = true
      mesh.receiveShadow = true
      mesh.frustumCulled = false
      root.add(mesh)
    }
  }

  // Spatially chunked valley, playable Floating Island (2000..2120m) & Sea-Cliff conifer forests + grass tufts!
  for (let start = 0; start < spline.length; start += 320) {
    const group = new T.Group()
    chunks.push({ group, start })
    root.add(group)
    // 3 conifer variants per chunk
    const treeBuckets: T.Matrix4[][] = [[], [], []]
    for (let k = 0; k < 230; k++) {
      const s = start + rand() * 320
      const onPlayableIsland = s >= 2002 && s <= 2118
      if (!onPlayableIsland) {
        if (s < 265 || s > 2985 || (s > 538 && s < 1212) || (s > 1740 && s < 2350) || Math.abs(s - 1470) < 25)
          continue
        if (s > 1180 && s < 1750) continue
      }
      const treeSide = rand() < 0.5 ? -1 : 1
      const outerB = spline.outerBoundaryAt(s, treeSide)
      const minTree = Number.isFinite(outerB) ? outerB + 1.6 : 16
      const lat = treeSide * (onPlayableIsland ? minTree + rand() * 8.5 : minTree + rand() * 11)
      obj.position.copy(spline.toWorld(s, lat, -0.35 - vergeDrop(s, lat)))
      obj.rotation.set(0, rand() * 6.28, (rand() - 0.5) * 0.14)
      const size = 5.5 + rand() ** 1.8 * 14.5
      obj.scale.set(size, size * (0.88 + rand() * 0.42), size)
      obj.updateMatrix()
      treeBuckets[k % 3].push(obj.matrix.clone())
    }
    for (let v = 0; v < 3; v++) {
      const mats = treeBuckets[v]
      if (!mats.length) continue
      for (const geo of [variants[v].trunk, variants[v].foliage]) {
        const mesh = new T.InstancedMesh(geo, geo === variants[v].trunk ? trunkMat : needles, mats.length)
        mats.forEach((m, i) => {
          mesh.setMatrixAt(i, m)
          if (geo === variants[v].foliage)
            mesh.setColorAt(
              i,
              new T.Color().setRGB(0.64 + rand() * 0.45, 0.7 + rand() * 0.43, 0.7 + rand() * 0.35),
            )
        })
        mesh.castShadow = true
        mesh.receiveShadow = true
        group.add(mesh)
      }
    }

    // Lush wind-brushed alpine grass tufts across meadows, start peak & playable floating island
    const grassMats: T.Matrix4[] = []
    for (let k = 0; k < 2900; k++) {
      const s = start + rand() * 320
      const onStart = s >= 0 && s <= 28
      const onPlayableIsland = s >= 1998 && s <= 2122
      if (!onStart && !onPlayableIsland) {
        if (s < 265 || s > 2985 || (s > 538 && s < 1212) || (s > 1740 && s < 2350) || Math.abs(s - 1470) < 25)
          continue
      }
      const lat = (rand() < 0.5 ? -1 : 1) * (rand() * 12)
      obj.position.copy(spline.toWorld(s, lat, -0.08 - vergeDrop(s, lat)))
      obj.rotation.set(0, rand() * 6.28, 0)
      const size = 0.36 + rand() * 0.74
      obj.scale.set(size, size * (0.9 + rand() * 0.4), size)
      obj.updateMatrix()
      grassMats.push(obj.matrix.clone())
    }
    if (grassMats.length) {
      const gMesh = new T.InstancedMesh(grass, grassMat, grassMats.length)
      grassMats.forEach((m, i) => gMesh.setMatrixAt(i, m))
      gMesh.receiveShadow = true
      group.add(gMesh)
    }
  }
  return {
    needles,
    update(s: number) {
      for (const { group, start } of chunks) group.visible = s >= start - 320 && s <= start + 640
    },
  }
}

function waterfalls(root: T.Group, spline: Spline3D, floatingPeaks: FloatingPeakAnchor[]) {
  const falls = new T.Group()
  root.add(falls)
  const rand = rng(677)
  function mistMaterial(ring: boolean) {
    const spray = new T.MeshBasicMaterial({ transparent: true, depthWrite: false })
    spray.onBeforeCompile = (sh) => {
      sh.uniforms.oTime = worldUniforms.uTime
      sh.uniforms.ring = { value: ring ? 1 : 0 }
      // Each translation-only instance faces the lens before the shared curvature transform.
      sh.vertexShader =
        `
        attribute vec3 puff;
        varying vec3 mistUV;
      ` +
        sh.vertexShader.replace(
          '#include <begin_vertex>',
          `
        mistUV = vec3(uv,puff.z);
        vec2 drift = vec2(sin(puff.z),cos(puff.z))*position.y*.18;
        vec3 transformed = vec3((position.xy+drift)*puff.xy,0.)*mat3(viewMatrix);
      `,
        )
      sh.fragmentShader =
        `
        uniform float oTime, ring;
        varying vec3 mistUV;
      ` +
        sh.fragmentShader.replace(
          '#include <color_fragment>',
          `
        vec2 uv = mistUV.xy;
        float fade = 1. - smoothstep(0., .5, length(uv-.5));
        vec2 q = uv*4. + mistUV.z + mix(vec2(.14,-.42),vec2(.09,-.018),ring)*oTime;
        q += .52*vec2(oNoise(q+.3*oTime),oNoise(q.yx-.17*oTime));
        float fbm = .51*oNoise(q)+.27*oNoise(q*2.13-.34*oTime)
                  + .15*oNoise(q*4.5+.38*oTime)+.07*oNoise(q*9.1);
        float opacity = fade*smoothstep(.29,.82,fbm)*mix(.49,.31,ring);
        diffuseColor = vec4(mix(vec3(.28,.49,.56),vec3(1.,1.07,1.09),fbm),opacity);
      `,
        )
    }
    applyWorldCurvature(spray, 0.01)
    spray.customProgramCacheKey = () => ring ? 'peak-mist' : 'plunge-mist'
    return spray
  }
  const spray = mistMaterial(false)
  const veil = mistMaterial(true)
  for (const pk of floatingPeaks) {
    if (!pk.hasShrine && !pk.hasWaterfall) continue
    const count = 40
    const disc = new T.CircleGeometry(0.5, 20)
    const puff = new T.InstancedBufferAttribute(new Float32Array(count * 3), 3)
    disc.setAttribute('puff', puff)
    const mist = new T.InstancedMesh(disc, veil, count)
    const radius = pk.radius
    for (let i = 0; i < count; i++) {
      const a = i * Math.PI * 2 / count
      const r = radius * (0.91 + 0.21 * rand())
      const p = pk.pos.clone().add(new T.Vector3(r * Math.cos(a),
        -pk.depth * (0.28 + 0.07 * Math.sin(a * 2) + 0.05 * rand()), r * Math.sin(a)))
      puff.setXYZ(i, radius * (0.74 + rand()), radius * (0.22 + 0.36 * rand()), rand() * 73)
      mist.setMatrixAt(i, new T.Matrix4().makeTranslation(p))
    }
    mist.computeBoundingSphere()
    mist.boundingSphere!.radius += radius
    mist.renderOrder = 2
    root.add(mist)
  }

  const water = new T.MeshBasicMaterial({ transparent: true, side: T.DoubleSide, depthWrite: false })
  water.forceSinglePass = true
  water.onBeforeCompile = (sh) => {
    sh.uniforms.time = worldUniforms.uTime
    sh.uniforms.sun = worldUniforms.uSunDir
    sh.vertexShader =
      'varying vec2 fallUV;\n' +
      sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nfallUV=uv;')
    sh.fragmentShader =
      'uniform float time; uniform vec3 sun; varying vec2 fallUV;\n' +
      sh.fragmentShader.replace(
        '#include <color_fragment>',
        `
      vec2 st = fallUV;
      float seed = floor(st.x);
      st.x = fract(st.x);
      float edge = smoothstep(0.,.26,min(st.x,1.-st.x))
                 * smoothstep(0.,.105,st.y)*(1.-smoothstep(.83,1.,st.y));
      float phase = seed*37. + time*(1.6+.13*mod(seed,4.));
      vec2 q = vec2(st.x*8.+seed*13.,st.y*(10.+st.y*5.)+phase);
      q.x += 1.15*oNoise(q*.7)+.38*oNoise(q*2.);
      float strand = oNoise(q*vec2(1.,.38));
      float foam = .55*oNoise(q*vec2(3.,1.7)+vec2(0.,time)) +
                   .3*oNoise(q*vec2(8.,4.)-vec2(0.,time*1.8)) + .15*oNoise(q*18.);
      float breakup = smoothstep(.16,.83,foam*.57+strand*.63);
      float flash = smoothstep(.76,.94,foam)*(.4+.6*abs(dot(sun,normalize(cameraPosition-vOdysseyWorldP))));
      vec3 color = mix(vec3(.075,.24,.29),vec3(.71,.87,.98),breakup*breakup);
      diffuseColor = vec4(color+flash*vec3(2.6,1.9,1.1),edge*(.045+.76*breakup));
    `,
      )
  }
  applyWorldCurvature(water, 0.01)
  water.customProgramCacheKey = () => 'braided-cascade'

  function cascade(
    parent: T.Group,
    foot: T.Vector3,
    outward: T.Vector3,
    height: number,
    reach: number,
    sky: boolean,
  ) {
    const along = new T.Vector3(-outward.z, 0, outward.x)
    const positions: number[] = [],
      uv: number[] = [],
      indices: number[] = []
    const strands = sky ? 5 : 9
    const spread = sky ? 5 : 14
    for (let k = 0; k < strands; k++) {
      const start = positions.length / 3
      const offset = (k / (strands - 1) - 0.5) * spread
      const width = (sky ? 2.1 : 3.8) * (0.7 + rand() * 0.9)
      const phase = rand() * 6.28
      for (let i = 0; i <= 48; i++) {
        const v = i / 48
        // Ballistic arc: horizontal travel slows relative to the accelerating fall.
        const bend = reach * (1 - Math.sqrt(1 - v))
        for (let j = 0; j <= 8; j++) {
          const u = j / 8 - 0.5
          const lateral = offset + Math.sin(v * 8 + phase) * 1.1 + width * u * (1.48 - 0.7 * v)
          const x = bend + Math.cos(phase + v * 7) * 1.6 + 0.52 * Math.sin(phase + u * 6 + v * 13)
          const p = foot.clone().addScaledVector(outward, x).addScaledVector(along, lateral)
          positions.push(p.x, foot.y - (sky ? 0 : 4) + v * height, p.z)
          uv.push(k + u + 0.5, v)
          const a = start + i * 9 + j
          if (i && j) indices.push(a - 10, a - 9, a, a - 10, a, a - 1)
        }
      }
    }
    const geo = new T.BufferGeometry()
    geo.setAttribute('position', new T.Float32BufferAttribute(positions, 3))
    geo.setAttribute('uv', new T.Float32BufferAttribute(uv, 2))
    geo.setIndex(indices)
    const stream = new T.Mesh(geo, water)
    stream.renderOrder = 1
    parent.add(stream)

    const count = sky ? 9 : 18
    const disc = new T.CircleGeometry(0.5, 20)
    const puff = new T.InstancedBufferAttribute(new Float32Array(count * 3), 3)
    disc.setAttribute('puff', puff)
    const mist = new T.InstancedMesh(disc, spray, count)
    for (let i = 0; i < count; i++) {
      const t = i / count
      const p = foot
        .clone()
        .addScaledVector(along, (rand() - 0.5) * spread * 1.6)
        .addScaledVector(outward, (rand() - 0.65) * 6)
      p.y += sky ? t * 11 : 0.3 + t * t * 6
      puff.setXYZ(i, 8 + rand() * 11, 5 + t * 11, rand() * 112)
      mist.setMatrixAt(i, new T.Matrix4().makeTranslation(p))
    }
    mist.computeBoundingSphere()
    mist.boundingSphere!.radius += 12
    mist.renderOrder = 2
    parent.add(mist)
  }

  for (const [s, side, height] of plungeSites) {
    const f = spline.sampleAt(s)
    const outward = f.right.clone().multiplyScalar(side)
    cascade(falls, f.pos.clone().addScaledVector(outward, 24), outward, height, 42, false)
  }
  for (const pk of floatingPeaks) {
    if (!pk.hasWaterfall) continue
    const inward = pk.inward
    const foot = pk.pos.clone().addScaledVector(inward, pk.radius * 1.18)
    foot.y -= pk.depth * 1.18
    cascade(root, foot, inward, pk.depth * 1.2, -pk.radius * 0.55, true)
  }
  return falls
}

function buildColossalHollowTree(
  spline: Spline3D,
  centerS: number,
  halfLen: number,
  archRadius: number,
  barkMat: T.Material,
  foliageMat: T.Material,
  beamMat: T.Material,
) {
  const tree = new T.Group()
  const f = spline.sampleAt(centerS)
  tree.position.copy(f.pos)
  tree.quaternion.setFromRotationMatrix(new T.Matrix4().makeBasis(f.right, f.up, f.tangent.clone().negate()))

  // 1. Thick-walled arched wooden root hollow (42m long, 4m thick solid bark walls — ZERO paper-thin box!)
  const archShape = new T.Shape()
  const outerR = archRadius + 4.4
  archShape.absarc(0, 0.5, outerR, -0.15, Math.PI + 0.15, false)
  archShape.lineTo(-archRadius, -0.5)
  archShape.absarc(0, 0.5, archRadius, Math.PI, 0, true)
  archShape.closePath()

  const hollowGeo = new T.ExtrudeGeometry(archShape, {
    depth: halfLen * 2,
    bevelEnabled: true,
    bevelThickness: 0.48,
    bevelSize: 0.18,
    bevelSegments: 3,
    curveSegments: 16,
  })
  hollowGeo.translate(0, 0, -halfLen)
  // ExtrudeGeometry outputs raw world-meter UVs -> rescale to clean tiled bark grain on interior vault!
  const hUv = hollowGeo.getAttribute('uv')
  if (hUv) {
    for (let i = 0; i < hUv.count; i++) hUv.setXY(i, hUv.getX(i) * 0.085, hUv.getY(i) * 0.085)
    hUv.needsUpdate = true
  }
  const hollowMesh = new T.Mesh(hollowGeo, barkMat)
  hollowMesh.castShadow = true
  hollowMesh.receiveShadow = true
  tree.add(hollowMesh)

  // Gnarled wooden bark-root floor strip inside the hollow (replaces bright green lawn grass inside tree!)
  const floorGeo = new T.PlaneGeometry(archRadius * 2.15, halfLen * 2 + 4, 4, 8)
  floorGeo.rotateX(-Math.PI / 2)
  const fUv = floorGeo.getAttribute('uv')
  for (let i = 0; i < fUv.count; i++) fUv.setXY(i, fUv.getX(i) * 2.5, fUv.getY(i) * 5.5)
  const floorMesh = new T.Mesh(floorGeo, barkMat)
  floorMesh.position.set(0, 0.08, 0)
  floorMesh.receiveShadow = true
  tree.add(floorMesh)

  // 2. Massive sprawling buttress roots gripping the hillside left & right (makes it read 100% as a giant tree!)
  const rand = rng(Math.round(centerS * 17))
  for (const side of [-1, 1]) {
    for (let i = 0; i < 4; i++) {
      const zOff = (i - 1.5) * (halfLen * 0.55)
      const rootGeo = new T.CylinderGeometry(1.4, 3.2, 22, 8)
      const rootMesh = new T.Mesh(rootGeo, barkMat)
      rootMesh.position.set(side * (outerR + 4.5), 3.8, zOff)
      rootMesh.rotation.set((rand() - 0.5) * 0.35, 0, side * 0.72)
      rootMesh.castShadow = true
      rootMesh.receiveShadow = true
      tree.add(rootMesh)
    }
  }

  // 3. Towering 75-meter main sacred tree trunk rising straight above the root arch!
  const mainTrunk = new T.Mesh(new T.CylinderGeometry(4.2, 10.2, 63, 32, 12), barkMat)
  const trunkPos = mainTrunk.geometry.getAttribute('position')
  for (let i = 0; i < trunkPos.count; i++) {
    const x = trunkPos.getX(i),
      y = trunkPos.getY(i),
      z = trunkPos.getZ(i)
    const r = 1 + 0.095 * Math.sin(Math.atan2(x, z) * 11 + y * 0.085)
    trunkPos.setXYZ(i, x * r + Math.sin(y * 0.19), y, z * r)
  }
  mainTrunk.geometry.computeVertexNormals()
  mainTrunk.position.set(0, 39, 0)
  mainTrunk.castShadow = true
  tree.add(mainTrunk)

  // Sweeping colossal branches & lush 68-meter-wide volumetric emerald canopy high overhead!
  const crown = pineFronds()
  for (let i = 0; i < 14; i++) {
    const ang = (i / 14) * Math.PI * 2 + rand() * 0.3
    const tier = i % 3
    const dist = 12 + tier * 9 + rand() * 6
    const y = 38 + tier * 9 + rand() * 5
    // Thick curving branch
    const br = new T.Mesh(new T.CylinderGeometry(0.34, 2.5, dist * 1.1, 13), barkMat)
    br.position.set(Math.cos(ang) * dist * 0.45, y - 4, Math.sin(ang) * dist * 0.45)
    br.rotation.set(Math.sin(ang) * 0.65, 0, -Math.cos(ang) * 0.65)
    tree.add(br)

    const canopy = new T.Mesh(crown, foliageMat)
    canopy.scale.set(34, 24, 34)
    canopy.position.set(Math.cos(ang) * dist * 0.68, y - 7, Math.sin(ang) * dist * 0.68)
    tree.add(canopy)
  }
  // 4. Warm HDR glowing spirit lanterns framing hollow entrance + soft feathered sunbeam curtains!
  const lanternMat = applyWorldCurvature(
    new T.MeshBasicMaterial({ color: new T.Color(0xffd578).multiplyScalar(2.8) }),
    0,
  )
  for (const zPos of [-halfLen - 1.2, -halfLen * 0.42, 0, halfLen * 0.42, halfLen + 1.2]) {
    for (const side of [-1, 1]) {
      const lan = new T.Mesh(new T.SphereGeometry(0.48, 10, 8), lanternMat)
      lan.position.set(side * (archRadius - 0.35), 3.4, zPos)
      tree.add(lan)
    }
  }
  // 3 soft planar feathered sunbeam shafts (FrontSide only -> ZERO faceted cylinder seams or overlap rims!)
  for (const [xOff, zOff, tilt] of [
    [-2.5, -halfLen * 0.4, 0.32],
    [2.6, 0.0, -0.3],
    [-2.2, halfLen * 0.4, 0.28],
  ]) {
    const shaftGeo = new T.PlaneGeometry(4.4, 11.5)
    const ray = new T.Mesh(shaftGeo, beamMat)
    ray.position.set(xOff, 4.4, zOff)
    ray.rotation.set(0, 0, tilt)
    tree.add(ray)
  }

  return tree
}
function buildCelestialIronChains(
  spline: Spline3D,
  cliffMat: T.Material,
  chainMat: T.Material,
  bannerMat: T.Material,
  lanternMat: T.Material,
  floatingPeaks: FloatingPeakAnchor[],
) {
  const group = new T.Group()
  // Pre-rotate link into YZ plane so ring lies ALONG +Z chain tangent (interlocking iron chain, NOT hula-hoops!)
  const linkGeo = new T.TorusGeometry(0.56, 0.145, 7, 14)
  linkGeo.rotateY(Math.PI * 0.5)
  const linkMatrices: T.Matrix4[] = []
  const dummy = new T.Object3D()
  const nextP = new T.Vector3()
  const dir = new T.Vector3()
  const q = new T.Quaternion()
  const zAxis = new T.Vector3(0, 0, 1)

  for (const span of spline.spec.chainSpans) {
    // Carved stone anchor obelisks flanking the outer boundary at start and end of each iron-chain span
    for (const endS of [span.startS - 3, span.endS + 3]) {
      const f = spline.sampleAt(endS)
      for (const side of [-1, 1] as const) {
        const ob = spline.outerBoundaryAt(endS, side)
        const pillarLat = Number.isFinite(ob) ? ob + 1.5 : 25.5
        const pillar = new T.Mesh(new T.BoxGeometry(2.4, 9.5, 2.4), cliffMat)
        pillar.position
          .copy(f.pos)
          .addScaledVector(f.right, side * pillarLat)
          .addScaledVector(f.up, 3.6)
        pillar.castShadow = true
        group.add(pillar)
        const capLantern = new T.Mesh(new T.SphereGeometry(0.82, 10, 8), lanternMat)
        capLantern.position.copy(pillar.position).addScaledVector(f.up, 5.4)
        group.add(capLantern)
      }
    }

    // 4 massive catenary-sagging ancient iron chains (2 inner lower chains + 2 wider scenic flank chains)
    const chainOffsets = [
      { lat: -6.8, lift: 0.4, sagMul: 0 },
      { lat: 6.8, lift: 0.4, sagMul: 0 },
      { lat: -11.5, lift: 3.6, sagMul: 0.25 },
      { lat: 11.5, lift: 3.6, sagMul: 0.25 },
    ]
    const totalLen = span.endS - span.startS
    // Tight 0.92m spacing + 1.38x Z stretch -> consecutive alternating 90° links PHYSICALLY INTERLOCK!
    const linkStep = 0.92

    for (const cfg of chainOffsets) {
      let linkIdx = 0
      for (let s = span.startS; s <= span.endS; s += linkStep) {
        const u = (s - span.startS) / totalLen
        const sag = -4 * u * (1 - u) * span.sag * cfg.sagMul
        const f = spline.sampleAt(s)
        const pos = f.pos
          .clone()
          .addScaledVector(f.right, cfg.lat)
          .addScaledVector(f.up, cfg.lift + sag)

        const uNext = Math.min(1, (s + linkStep - span.startS) / totalLen)
        const sagNext = -4 * uNext * (1 - uNext) * span.sag * cfg.sagMul
        const fNext = spline.sampleAt(Math.min(span.endS, s + linkStep))
        nextP
          .copy(fNext.pos)
          .addScaledVector(fNext.right, cfg.lat)
          .addScaledVector(fNext.up, cfg.lift + sagNext)

        dir.subVectors(nextP, pos).normalize()
        q.setFromUnitVectors(zAxis, dir)
        dummy.position.copy(pos)
        dummy.quaternion.copy(q)
        // Alternate 90° around the chain axis (+Z) for authentic interlocking forged iron chain links!
        dummy.rotateZ((linkIdx % 2) * (Math.PI * 0.5))
        dummy.scale.set(1.0, 0.84, 1.38)
        dummy.updateMatrix()
        linkMatrices.push(dummy.matrix.clone())

        // Hang glowing HDR lanterns & fluttering crimson banners every ~28m along the inner chains
        if (Math.abs(cfg.lat) < 8 && linkIdx % 30 === 14) {
          const banner = new T.Mesh(new T.PlaneGeometry(1.1, 4.2), bannerMat)
          banner.position.copy(pos).add(new T.Vector3(0, -2.5, 0))
          banner.rotation.y = f.yaw + Math.PI * 0.5
          group.add(banner)
          const lan = new T.Mesh(new T.SphereGeometry(0.55, 8, 8), lanternMat)
          lan.position.copy(pos).add(new T.Vector3(0, -0.8, 0))
          group.add(lan)
        }
        linkIdx++
      }
    }
  }

  // Secondary cross-sky iron chains linking our Playable Floating Island directly to flanking smaller floating peaks!
  for (const pk of floatingPeaks) {
    if (!pk.chainTargetS) continue
    const f = spline.sampleAt(pk.chainTargetS)
    const side = pk.pos.clone().sub(f.pos).dot(f.right) >= 0 ? 1 : -1
    const startP = f.pos
      .clone()
      .addScaledVector(f.right, side * 12)
      .addScaledVector(f.up, 2.2)
    const endP = pk.pos.clone().add(new T.Vector3(0, 3.5, 0))
    const spanDist = startP.distanceTo(endP)
    const count = Math.floor(spanDist / 0.96)
    for (let i = 0; i <= count; i++) {
      const u = i / count
      const uNext = Math.min(1, (i + 1) / count)
      const pA = startP.clone().lerp(endP, u)
      pA.y -= 4 * u * (1 - u) * 7.5
      const pB = startP.clone().lerp(endP, uNext)
      pB.y -= 4 * uNext * (1 - uNext) * 7.5
      dir.subVectors(pB, pA).normalize()
      if (dir.lengthSq() < 0.001) continue
      q.setFromUnitVectors(zAxis, dir)
      dummy.position.copy(pA)
      dummy.quaternion.copy(q)
      dummy.rotateZ((i % 2) * (Math.PI * 0.5))
      dummy.scale.set(1.05, 0.86, 1.38)
      dummy.updateMatrix()
      linkMatrices.push(dummy.matrix.clone())
    }
  }

  const inst = new T.InstancedMesh(linkGeo, chainMat, linkMatrices.length)
  linkMatrices.forEach((m, i) => inst.setMatrixAt(i, m))
  inst.instanceMatrix.needsUpdate = true
  inst.castShadow = true
  group.add(inst)
  return group
}
export function createPhysicalSkyDome(): T.Mesh {
  const skyGeo = new T.SphereGeometry(7600, 32, 24)
  const skyMat = new T.ShaderMaterial({
    side: T.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      uSkyColor: worldUniforms.uSkyColor,
      uFogColor: worldUniforms.uFogColor,
      uSunColor: worldUniforms.uSunColor,
      uSunDir: worldUniforms.uSunDir,
    },
    vertexShader: `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform vec3 uSkyColor, uFogColor, uSunColor, uSunDir;
      varying vec3 vDir;
      void main() {
        vec3 d = normalize(vDir);
        float elev = clamp(d.y, -0.35, 1.0);
        // Smooth physical Rayleigh sky zenith -> warm misty horizon -> deep misty valley below
        vec3 zenith = uSkyColor * 0.74;
        vec3 midSky = mix(uFogColor, uSkyColor * 1.15, smoothstep(-0.04, 0.42, elev));
        vec3 col = mix(midSky, zenith, smoothstep(0.35, 0.92, elev));
        // Below-horizon soft cloud-sea mist blend
        col = mix(uFogColor * 0.92, col, smoothstep(-0.28, 0.04, elev));
        // Mie forward scattering solar aureole + HDR blazing sun disc (blooms naturally!)
        float sunDot = max(0.0, dot(d, normalize(uSunDir)));
        col += vec3(1.,.29,.065) * pow(sunDot,6.) * .36;
        col += uSunColor * (pow(sunDot, 7.0) * 0.22 + pow(sunDot, 48.0) * 0.65 + pow(sunDot, 360.0) * 1.9 + smoothstep(.99969,.99987,sunDot)*9.);
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  })
  return new T.Mesh(skyGeo, skyMat)
}

export interface WorldHandles {
  root: T.Group
  skyDome: T.Mesh
  update: (camera: T.PerspectiveCamera, time: number, s: number) => void
  dispose: () => void
}

export function buildOdysseyWorld(scene: T.Scene, spline: Spline3D, tex: PBRTextureSet): WorldHandles {
  if (spline.spec.courseId === 'plunge') return buildPlungeWorld(scene, spline, tex)
  const root = new T.Group()
  const skyDome = createPhysicalSkyDome()
  scene.add(root, skyDome)
  buildBoundaryWindRibbons(root, spline)
  const floatingPeaks = buildLandscape(root, spline, tex)
  const updateArchitecture = buildXianxiaArchitecture(root, spline, floatingPeaks)
  const firs = forest(root, spline, tex, floatingPeaks)
  const falls = waterfalls(root, spline, floatingPeaks)
  const guide = spiritCraneGuide(root, spline)
  const ship = buildSwordArk(root, spline, tex)

  // Ornate miniature Xianxia cliffside shrines perched on hero Floating Immortal Mountains (gives massive scale!)
  const shrineRoofMat = applyWorldCurvature(
    new T.MeshStandardMaterial({ color: 0x204d56, roughness: 0.38, metalness: 0.28 }),
  )
  const shrineWallMat = applyWorldCurvature(new T.MeshStandardMaterial({ color: 0xa2281c, roughness: 0.45 }))
  const shrineGlowMat = applyWorldCurvature(
    new T.MeshBasicMaterial({ color: new T.Color(0xffcf6e).multiplyScalar(2.8) }),
    0,
  )
  for (const pk of floatingPeaks) {
    if (!pk.hasShrine) continue
    const sh = new T.Group()
    sh.position.set(pk.pos.x, pk.pos.y + pk.radius * 0.25, pk.pos.z)
    const base = new T.Mesh(new T.CylinderGeometry(4.4, 5.2, 1.8, 8), shrineWallMat)
    const columns = new T.InstancedMesh(new T.CylinderGeometry(0.21, 0.28, 5.2, 8), shrineWallMat, 8)
    for (let i = 0; i < 8; i++) {
      const a = i * Math.PI / 4
      columns.setMatrixAt(i, new T.Matrix4().makeTranslation(3.6 * Math.cos(a), 3.15, 3.6 * Math.sin(a)))
    }
    const eaves = (radius: number, height: number) => {
      const g = new T.ConeGeometry(radius, 3.2, 64, 8)
      const pos = g.getAttribute('position')
      for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i), z = pos.getZ(i)
        const t = Math.hypot(x, z) / radius
        const tip = Math.pow(Math.cos(4 * Math.atan2(x, z)), 8) * t ** 4
        pos.setXYZ(i, x * (1 + tip * 0.17), pos.getY(i) - 2.6 * t * (1 - t) + tip * 1.18, z * (1 + tip * 0.17))
      }
      g.computeVertexNormals()
      const roof = new T.Mesh(g, shrineRoofMat)
      roof.position.y = height
      return roof
    }
    const orb = new T.Mesh(new T.SphereGeometry(0.82, 12, 8), shrineGlowMat)
    orb.position.y = 3.6
    const finial = new T.Mesh(new T.ConeGeometry(0.44, 2.4, 8), shrineGlowMat)
    finial.position.y = 12
    sh.add(base, columns, eaves(6.8, 7.2), eaves(4.45, 9.45), orb, finial)
    root.add(sh)
  }
  const bark = applyWorldCurvature(
    new T.MeshStandardMaterial({
      map: tex.barkColor,
      normalMap: tex.barkNormal,
      roughness: 0.85,
      side: T.DoubleSide,
    }),
  )
  const beam = applyWorldCurvature(
    new T.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: T.AdditiveBlending,
      side: T.DoubleSide,
      vertexShader: `varying vec2 st;
void main(){
  st = uv;
  vec3 transformed = position;
  #include <project_vertex>
}`,
      fragmentShader: `varying vec2 st; void main(){
      float a=sin(st.x*3.14159)*sin(st.y*3.14159);
      gl_FragColor=vec4(1.,.8,.45,.16*a*a);
    }`,
    }),
    0,
  )
  for (const t of spline.spec.giantTrees)
    root.add(buildColossalHollowTree(spline, t.s, t.halfLen, t.radius, bark, firs.needles, beam))
  const chains = buildCelestialIronChains(
    spline,
    applyWorldCurvature(new T.MeshStandardMaterial({ color: 0x826951, map: tex.cliffColor })),
    applyWorldCurvature(new T.MeshStandardMaterial({ color: 0x9a7450, metalness: 0.84, roughness: 0.32 })),
    applyWorldCurvature(new T.MeshStandardMaterial({ color: 0x902010, side: T.DoubleSide })),
    applyWorldCurvature(new T.MeshBasicMaterial({ color: new T.Color(0xffb345).multiplyScalar(2.55) }), 0),
    floatingPeaks,
  )
  root.add(chains)
  let disposed = false
  return {
    root,
    skyDome,
    update(camera, time, s) {
      skyDome.position.copy(camera.position)
      chains.visible = s > 1040 && s < 3020
      updateArchitecture(camera.position)
      falls.visible = s > 0 && s < 1840
      firs.update(s)
      guide(time, s)
      ship(time, s)
    },
    dispose() {
      if (disposed) return
      disposed = true
      const geos = new Set<T.BufferGeometry>(),
        mats = new Set<T.Material>()
      root.add(skyDome)
      root.traverse((obj) => {
        if (obj instanceof T.InstancedMesh) obj.dispose()
        if (obj instanceof T.Mesh) {
          geos.add(obj.geometry)
          for (const m of Array.isArray(obj.material) ? obj.material : [obj.material]) mats.add(m)
        }
      })
      geos.forEach((g) => g.dispose())
      mats.forEach((m) => m.dispose())
      scene.remove(root)
    },
  }
}
