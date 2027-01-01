import { buildBoundaryWindRibbons } from './boundaryGuides'
import { buildXianxiaArchitecture } from './xianxiaArchitecture'
import * as T from 'three'
import { obstacleGeometry } from '../core/obstacles'
import { smoothstep, type Spline3D } from '../core/spline3d'
import { applyWorldCurvature, triplanar, worldUniforms } from './curvatureShader'
import { carveRock } from './landscape'
import type { PBRTextureSet } from './pbrTextures'
import { spiritCraneGuide } from './spiritCrane'
import { buildSwordArk } from './swordArk'
import { createPhysicalSkyDome, type WorldHandles } from './worldBuilder'

const mix = T.MathUtils.lerp
const hash = (x: number, y: number) => {
  const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453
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
  for (let i = 0; i < 5; i++) {
    const k = 1 - Math.abs(noise(x, z) * 2 - 1)
    h += amp * k * k * weight
    weight = Math.min(1, k * 1.55)
    amp *= 0.52
    const nx = x * 1.67 + z * 1.21
    z = z * 1.67 - x * 1.21
    x = nx
  }
  return h
}

function makePatch(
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
  for (let i = 0, k = 0; i <= rows; i++) {
    for (let j = 0; j <= cols; j++, k++) {
      tint.setScalar(1)
      damp.setX(k, vertex(i, j, p, tint))
      pos.setXYZ(k, p.x, p.y, p.z)
      colors.setXYZ(k, tint.r, tint.g, tint.b)
    }
  }
  geo.setAttribute('color', colors)
  geo.setAttribute('damp', damp)
  geo.computeVertexNormals()
  const mesh = new T.Mesh(geo, mat)
  mesh.castShadow = mesh.receiveShadow = shadow
  parent.add(mesh)
  return mesh
}

/** Pure procedural translucent glowing sapphire-jade glacial ice shader (Act 4 寒玉冰渊). */
function createSapphireIceMaterial(tex: PBRTextureSet): T.MeshStandardMaterial {
  const m = new T.MeshStandardMaterial({
    vertexColors: true,
    side: T.DoubleSide,
    roughness: 0.14,
    metalness: 0.08,
    envMapIntensity: 1.55,
  })
  m.onBeforeCompile = (sh) => {
    sh.uniforms.oIceNorm = { value: tex.jointNormalAO }
    sh.uniforms.oIceGrain = { value: tex.grainNormalRoughness }
    sh.uniforms.oSunDir = worldUniforms.uSunDir
    sh.vertexShader =
      'varying vec3 vIceWorldN;\n' +
      sh.vertexShader.replace(
        '#include <beginnormal_vertex>',
        '#include <beginnormal_vertex>\nvIceWorldN = normalize(mat3(modelMatrix) * objectNormal);',
      )
    sh.fragmentShader =
      'varying vec3 vIceWorldN;\nuniform sampler2D oIceNorm, oIceGrain;\nuniform vec3 oSunDir;\n' +
      sh.fragmentShader
        .replace(
          '#include <map_fragment>',
          `
        vec3 wp = vOdysseyWorldP;
        vec3 wn = normalize(vIceWorldN);
        vec3 eye = normalize(cameraPosition - wp);
        float fresnel = pow(1.0 - clamp(abs(dot(eye, wn)), 0.0, 1.0), 2.4);
        float crackA = oNoise(wp.zy * 0.19 + wp.x * 0.07);
        float crackB = oNoise(wp.xy * 0.42 - wp.z * 0.13);
        float vein = smoothstep(0.62, 0.88, abs(crackA * 2.0 - 1.0) * 0.65 + crackB * 0.55);
        float deepGlow = smoothstep(-0.2, 0.85, dot(wn, normalize(oSunDir))) * 0.5 + 0.5;
        vec3 deepSapphire = vec3(0.018, 0.24, 0.38);
        vec3 aquaCore = vec3(0.06, 0.58, 0.72);
        vec3 frostEdge = vec3(0.68, 0.94, 1.0);
        vec3 iceCol = mix(deepSapphire, aquaCore, clamp(deepGlow * 0.75 + crackA * 0.35, 0.0, 1.0));
        iceCol = mix(iceCol, frostEdge, clamp(vein * 0.58 + fresnel * 0.72, 0.0, 1.0));
        diffuseColor.rgb = iceCol * vColor.rgb;
        totalEmissiveRadiance += mix(vec3(0.03, 0.26, 0.38), vec3(0.24, 0.72, 0.92), fresnel) * (0.45 + 0.45 * vein);
      `,
        )
        .replace(
          '#include <normal_fragment_maps>',
          `
        vec2 iUv = vOdysseyWorldP.zy * 0.11 + vOdysseyWorldP.xy * 0.07;
        vec3 iN = texture2D(oIceNorm, iUv).xyz * 2.0 - 1.0;
        normal = normalize(normal + mat3(viewMatrix) * (iN * 0.28));
      `,
        )
        .replace(
          '#include <roughnessmap_fragment>',
          `
        #include <roughnessmap_fragment>
        roughnessFactor = clamp(0.09 + (1.0 - fresnel) * 0.14 + vein * 0.18, 0.07, 0.42);
      `,
        )
  }
  applyWorldCurvature(m, 0.35)
  m.customProgramCacheKey = () => 'sapphire-ice'
  return m
}

/** Act 1 Sky-Ark Open Launch Bay hovering at y=1740m above the sunlit clouds (inspired by s20_01). */
function buildSkyLaunchBay(root: T.Group, spline: Spline3D) {
  const f0 = spline.sampleAt(0)
  const bay = new T.Group()
  bay.position.copy(f0.pos)
  const rot = new T.Matrix4().makeBasis(f0.right, f0.up, f0.tangent.clone().negate())
  bay.quaternion.setFromRotationMatrix(rot)
  root.add(bay)

  const darkBronze = applyWorldCurvature(new T.MeshStandardMaterial({ color: 0x3b3532, metalness: 0.72, roughness: 0.38 }))
  const jadeSteel = applyWorldCurvature(new T.MeshStandardMaterial({ color: 0x2a5458, metalness: 0.56, roughness: 0.36 }))
  const gilt = applyWorldCurvature(new T.MeshStandardMaterial({ color: 0xe6b458, metalness: 0.82, roughness: 0.26 }))
  const lamp = applyWorldCurvature(
    new T.MeshBasicMaterial({ color: new T.Color(0xffe19c).multiplyScalar(3.2) }),
    0,
  )
  const jadeGlow = applyWorldCurvature(
    new T.MeshBasicMaterial({ color: new T.Color(0x52f8d8).multiplyScalar(2.8) }),
    0,
  )

  const add = (geo: T.BufferGeometry, mat: T.Material, x: number, y: number, z: number, rz = 0) => {
    const m = new T.Mesh(geo, mat)
    m.position.set(x, y, z)
    m.rotation.z = rz
    m.castShadow = m.receiveShadow = true
    bay.add(m)
  }

  // Slatted launch deck ramp extending from behind start to lip at z = -12m (forward is -Z in bay local)
  add(new T.BoxGeometry(10.4, 0.7, 26), darkBronze, 0, -0.45, 2)
  for (let z = 12; z >= -10; z -= 2.2) {
    add(new T.BoxGeometry(9.6, 0.08, 0.35), jadeSteel, 0, -0.06, z)
  }
  // Golden hazard / talisman jump lip bar at z = -11m
  add(new T.BoxGeometry(9.8, 0.14, 0.75), gilt, 0, -0.02, -10.8)
  for (const side of [-1, 1]) {
    add(new T.BoxGeometry(0.18, 0.12, 24), gilt, side * 3.8, -0.04, 1)
    // Flanking cabin structural walls & diagonal struts framing the wide cloud vista
    add(new T.BoxGeometry(0.9, 6.8, 22), darkBronze, side * 5.6, 3.1, 3)
    add(new T.BoxGeometry(0.45, 6.4, 0.55), jadeSteel, side * 4.85, 3.0, -7.8)
    add(new T.BoxGeometry(0.32, 4.2, 0.32), gilt, side * 4.65, 2.2, -9.2, side * 0.28)
    // Glowing green-jade navigation status panels & warm overhead cabin sconces
    add(new T.BoxGeometry(0.24, 1.35, 0.55), jadeGlow, side * 4.55, 3.55, -7.8)
    for (const z of [-6, 0, 6]) {
      add(new T.BoxGeometry(0.65, 0.22, 1.5), lamp, side * 4.3, 6.05, z)
      add(new T.BoxGeometry(0.32, 6.6, 0.45), jadeSteel, side * 5.05, 3.1, z)
    }
  }
  // Open arched roof portal frame at the jump threshold
  add(new T.BoxGeometry(11.6, 0.85, 22), darkBronze, 0, 6.65, 3)
  add(new T.BoxGeometry(10.6, 0.36, 0.65), gilt, 0, 6.18, -7.8)
  return bay
}

/** Towering realistic ocean & tropical emerald coral bay far below the dive + surrounding horizon peaks. */
function buildBayAndHorizon(root: T.Group, spline: Spline3D, sea: number, tex: PBRTextureSet, rock: T.Material) {
  const center = spline.sampleAt(1600).pos
  const anchor = spline.sampleAt(spline.spec.ark.deck).pos

  // Far mountain amphitheater pushed well beyond fog horizon with organic ridge coastline (no straight/elliptic sea seam!)
  for (let band = 0; band < 2; band++) {
    const radius = [2700, 4100][band]
    const farMat = applyWorldCurvature(
      new T.MeshStandardMaterial({ side: T.DoubleSide, vertexColors: true, roughness: 0.96, metalness: 0.03 }),
      0,
    )
    const n = 512
    makePatch(
      root,
      farMat,
      n,
      24,
      (i, j, p, c) => {
        const a = ((i % n) / n) * Math.PI * 2,
          u = j / 24
        const coastWarp = (ridge(Math.cos(a) * 2.4 + band * 7, Math.sin(a) * 2.4) - 0.5) * 780
        const d = (radius + coastWarp) * (0.62 + u * 0.92)
        const x = Math.sin(a) * d,
          z = Math.cos(a) * (d + 1350)
        const h = ridge(x / 360 + band * 4, z / 360)
        const rim = Math.pow(Math.sin(Math.PI * u), 1.6)
        const elev = rim * (320 + band * 260 + h * (620 + band * 300)) - 140
        p.set(center.x + x, sea + elev, center.z + z)
        const crest = smoothstep(0.6, 0.92, h)
        c.setRGB(mix(0.08, 0.2, crest), mix(0.14, 0.26, crest), mix(0.2, 0.32, crest)).multiplyScalar(0.7 + 0.48 * h)
        return 0
      },
      false,
    )
  }

  // Turquoise-to-sapphire coral ocean far beneath the cliff dive & Sword Ark (smooth atmospheric fog fade, gated wake!)
  const arkVisibleUniform = { value: 0 }
  const bayMat = new T.MeshStandardMaterial({ side: T.DoubleSide, roughness: 0.3, metalness: 0.1 })
  bayMat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, {
      oRipples: { value: tex.waterNormal },
      oTime: worldUniforms.uTime,
      oSun: worldUniforms.uSunDir,
      oFog: worldUniforms.uFogColor,
      oArk: { value: anchor },
      oArkVis: arkVisibleUniform,
    })
    sh.fragmentShader =
      `uniform sampler2D oRipples;\nuniform float oTime, oArkVis;\nuniform vec3 oSun, oFog, oArk;\n` +
      sh.fragmentShader
        .replace(
          '#include <map_fragment>',
          `
        vec2 p = vOdysseyWorldP.xz;
        vec2 flow = vec2(0.032, 0.052) * oTime;
        vec2 wave = texture2D(oRipples, p * 0.034 + flow).xy + texture2D(oRipples, p.yx * 0.072 - flow * 0.62).xy - 1.0;
        vec3 wn = normalize(vec3(wave.x * 0.48, 1.0, wave.y * 0.48));
        vec3 eyeVec = cameraPosition - vOdysseyWorldP;
        float eyeDist = length(eyeVec);
        vec3 eye = eyeVec / max(0.001, eyeDist);
        float fresnel = pow(1.0 - clamp(dot(eye, wn), 0.0, 1.0), 3.0);
        float shoal = smoothstep(0.32, 0.78, oNoise(p * 0.0028));
        vec3 deepSea = vec3(0.018, 0.15, 0.23);
        vec3 coralBay = vec3(0.04, 0.46, 0.52);
        vec3 baseWater = mix(deepSea, coralBay, shoal * 0.82);
        diffuseColor.rgb = mix(baseWater, vec3(0.32, 0.58, 0.72), 0.14 + 0.72 * fresnel);
        float glint = max(0.0, dot(reflect(-eye, wn), normalize(oSun)));
        float foamBreak = smoothstep(0.24, 0.74, oNoise(p * 0.22 + flow * 4.0) + length(wave) * 0.38);
        float wake = oArkVis * foamBreak * (1.0 - smoothstep(1.5, 9.5, abs(length((p - oArk.xz + vec2(0.0, 60.0)) * vec2(1.0, 0.28)) - 19.0))) * 0.48;
        float farAtten = exp(-eyeDist * 0.00055);
        totalEmissiveRadiance += (vec3(1.0, 0.68, 0.34) * (pow(glint, 64.0) * 0.4 + pow(glint, 420.0) * 3.8) + wake * vec3(0.55, 0.88, 0.9)) * farAtten;
      `,
        )
        .replace(
          '#include <opaque_fragment>',
          `outgoingLight = mix(diffuseColor.rgb * 0.58, outgoingLight, 0.3) + 0.82 * totalEmissiveRadiance;
          float horizonFade = 1.0 - exp(-pow(length(cameraPosition - vOdysseyWorldP) * 0.00046, 2.0));
          outgoingLight = mix(outgoingLight, oFog * 0.92, clamp(horizonFade, 0.0, 0.96));
          #include <opaque_fragment>`,
        )
        .replace('#include <normal_fragment_maps>', 'normal = normalize(mat3(viewMatrix) * wn);')
  }
  applyWorldCurvature(bayMat, 0.04)
  bayMat.customProgramCacheKey = () => 'plunge-bay'
  const ocean = new T.Mesh(new T.PlaneGeometry(18000, 18000, 120, 120).rotateX(-Math.PI / 2), bayMat)
  ocean.position.set(center.x, sea, center.z)
  root.add(ocean)

  // Floating dramatic monoliths (Act 1 cloud-piercing cliff pinnacle + Act 5 chained floating peaks gated by visibility!)
  const shapes = Array.from({ length: 6 }, (_, i) => carveRock(i))
  const act5Group = new T.Group()
  root.add(act5Group)
  const peaks: { pos: T.Vector3; rad: number; dep: number; chain?: boolean; s: number }[] = [
    // Act 1 hero monolith emerging through golden clouds right ahead of the -60 deg dive (s20_02!)
    { s: 455, pos: spline.toWorld(455, -52, 8), rad: 38, dep: 220 },
    { s: 320, pos: spline.toWorld(320, 74, -20), rad: 32, dep: 150 },
    // Act 5 heroic chained floating immortal peaks greeting the player emerging from the thunderstorm!
    { s: 2675, pos: spline.toWorld(2675, -58, 12), rad: 32, dep: 92, chain: true },
    { s: 2710, pos: spline.toWorld(2710, 62, 18), rad: 36, dep: 102, chain: true },
    { s: 2775, pos: spline.toWorld(2775, -72, 6), rad: 34, dep: 96, chain: true },
    { s: 2815, pos: spline.toWorld(2815, 76, 14), rad: 38, dep: 106, chain: true },
  ]
  for (let idx = 0; idx < peaks.length; idx++) {
    const pk = peaks[idx]
    for (let pass = 0; pass < 10; pass++) {
      let nearest = spline.samples[0].pos
      let best = Infinity
      for (const f of spline.samples) {
        const d2 = (f.pos.x - pk.pos.x) ** 2 + (f.pos.z - pk.pos.z) ** 2
        if (d2 < best) {
          best = d2
          nearest = f.pos
        }
      }
      const away = pk.pos.clone().sub(nearest).setY(0)
      const delta = pk.rad * 1.48 + 18 - away.length()
      if (delta <= 0) break
      pk.pos.addScaledVector(away.normalize(), delta)
    }
    const g = new T.Group()
    g.position.copy(pk.pos)
    const seed = 31 + idx * 19
    makePatch(
      g,
      rock,
      36,
      54,
      (i, j, p, c) => {
        const v = i / 36
        const ang = ((j % 54) / 54) * Math.PI * 2
        const ca = Math.cos(ang),
          sa = Math.sin(ang)
        const crag = ridge(ca * 1.8 + seed, sa * 1.8 + v * 2.6)
        const flute = Math.pow(Math.abs(Math.sin(ang * 14 + seed)), 0.45)
        if (v <= 0.3) {
          const u = v / 0.3
          const r = pk.rad * u * (0.78 + 0.38 * crag)
          p.set(ca * r, (1 - u * u) * pk.rad * 0.36 * (0.65 + 0.5 * crag), sa * r)
          c.setRGB(0.54, 0.72, 0.58)
        } else {
          const u = (v - 0.3) / 0.7
          const r = pk.rad * Math.pow(1 - u, 0.7) * (0.68 + 0.36 * crag + 0.18 * flute)
          p.set(ca * r, -Math.pow(u, 1.06) * pk.dep, sa * r)
          c.setRGB(0.42, 0.5, 0.58).multiplyScalar(0.55 + 0.48 * (1 - u))
        }
        return 0
      },
      false,
    )
    ;(pk.chain ? act5Group : root).add(g)
  }

  const updateArchitecture = buildXianxiaArchitecture(act5Group, spline, peaks.filter(pk => pk.chain).map(pk => ({
    pos: pk.pos,
    radius: pk.rad,
    inward: spline.toWorld(pk.s).sub(pk.pos).setY(0).normalize(),
  })))

  // Overhead crossing iron chains linking the Act 5 floating peaks well above the flight corridor!
  const linkGeo = new T.TorusGeometry(0.68, 0.19, 8, 14)
  linkGeo.rotateY(Math.PI * 0.5)
  const chainMat = applyWorldCurvature(new T.MeshStandardMaterial({ color: 0x9c7852, metalness: 0.85, roughness: 0.3 }))
  const linkMats: T.Matrix4[] = []
  const dummy = new T.Object3D(),
    dir = new T.Vector3(),
    q = new T.Quaternion(),
    zAxis = new T.Vector3(0, 0, 1)
  const pairs = [
    [peaks[2], peaks[3]],
    [peaks[4], peaks[5]],
  ]
  for (const [a, b] of pairs) {
    const startP = a.pos.clone().add(new T.Vector3(0, 4, 0))
    const endP = b.pos.clone().add(new T.Vector3(0, 5, 0))
    const count = Math.floor(startP.distanceTo(endP) / 1.05)
    for (let i = 0; i <= count; i++) {
      const u = i / count,
        u2 = Math.min(1, (i + 1) / count)
      const p1 = startP.clone().lerp(endP, u)
      p1.y -= 4 * u * (1 - u) * 9
      const p2 = startP.clone().lerp(endP, u2)
      p2.y -= 4 * u2 * (1 - u2) * 9
      dir.subVectors(p2, p1).normalize()
      if (dir.lengthSq() < 1e-4) continue
      q.setFromUnitVectors(zAxis, dir)
      dummy.position.copy(p1)
      dummy.quaternion.copy(q)
      dummy.rotateZ((i % 2) * Math.PI * 0.5)
      dummy.scale.set(1.05, 0.88, 1.35)
      dummy.updateMatrix()
      linkMats.push(dummy.matrix.clone())
    }
  }
  const chainInst = new T.InstancedMesh(linkGeo, chainMat, linkMats.length)
  linkMats.forEach((m, i) => chainInst.setMatrixAt(i, m))
  chainInst.instanceMatrix.needsUpdate = true
  act5Group.add(chainInst)

  shapes.forEach((g) => g.dispose())
  return (s: number, eye: T.Vector3) => {
    const showArk = s > spline.spec.ark.deck - 1050
    updateArchitecture(eye)
    arkVisibleUniform.value = showArk ? 1 : 0
    act5Group.visible = s > 1700
  }
}

/** Act 2 roaring pass-through waterfall curtain (s20_05) with curved foam & radial feathered mist puffs. */
function buildPassThroughWaterfall(root: T.Group, spline: Spline3D) {
  const group = new T.Group()
  root.add(group)

  const waterMat = new T.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: T.DoubleSide,
    uniforms: {
      uTime: worldUniforms.uTime,
      uSun: worldUniforms.uSunColor,
      uSky: worldUniforms.uSkyColor,
    },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        vec3 transformed = position;
        #include <project_vertex>
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform vec3 uSun, uSky;
      varying vec2 vUv;
      float h(vec2 p){ return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453); }
      float n(vec2 p){
        vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f);
        return mix(mix(h(i),h(i+vec2(1,0)),f.x), mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x), f.y);
      }
      void main() {
        vec2 uv = vUv;
        float flow = uTime * 2.1;
        float s1 = n(vec2(uv.x * 16.0, uv.y * 6.0 + flow));
        float s2 = n(vec2(uv.x * 34.0 + s1 * 1.4, uv.y * 12.0 + flow * 1.7));
        float strands = smoothstep(0.18, 0.82, s1 * 0.52 + s2 * 0.68);
        float edgeX = sin(uv.x * 3.14159);
        float edgeY = smoothstep(0.0, 0.12, uv.y) * smoothstep(1.0, 0.86, uv.y);
        float alpha = clamp((0.28 + strands * 0.72) * edgeX * edgeY * 0.88, 0.0, 0.88);
        vec3 col = mix(vec3(0.56, 0.84, 0.92), vec3(0.98, 1.0, 1.0) * (0.9 + 0.25 * uSun), strands);
        gl_FragColor = vec4(col, alpha);
      }
    `,
  })
  applyWorldCurvature(waterMat, 0)
  waterMat.customProgramCacheKey = () => 'plunge-curtain'

  // 4 layered curved waterfall sheets intersecting the flight corridor directly across s = 858..878m (P1-01 fix!)
  for (let layer = 0; layer < 4; layer++) {
    const geo = new T.PlaneGeometry(34 + layer * 5, 175, 28, 52)
    const pos = geo.getAttribute('position')
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i),
        y = pos.getY(i)
      const drop = (87.5 - y) / 175
      // Curve smoothly outward toward the open bay (+X) and gently forward (-Z) so the curtain crosses s=860..878 directly!
      const arcZ = -drop * drop * 18 + Math.sin(x * 0.22 + layer) * 1.6
      const arcX = drop * drop * 12
      pos.setXYZ(i, x + arcX, y, arcZ)
    }
    geo.computeVertexNormals()
    const m = new T.Mesh(geo, waterMat)
    const fLayer = spline.sampleAt(862 + layer * 4.5)
    m.position.copy(fLayer.pos).addScaledVector(fLayer.right, -1.5 + layer * 1.2).addScaledVector(fLayer.up, -4)
    const basis = new T.Matrix4().makeBasis(
      fLayer.right,
      new T.Vector3(0, 1, 0),
      fLayer.tangent.clone().setY(0).normalize().negate(),
    )
    m.quaternion.setFromRotationMatrix(basis)
    group.add(m)
  }

  // Radial-feathered circular mist puffs (strict prompt.pdf zero-square discipline!)
  const mistMat = new T.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { uTime: worldUniforms.uTime, uFog: worldUniforms.uFogColor },
    vertexShader: `
      attribute vec4 puff;
      varying vec2 vUv;
      varying float vPhase;
      void main() {
        vUv = uv;
        vPhase = puff.w;
        vec3 center = (instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
        float sc = puff.x;
        vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
        vec3 up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
        vec3 wp = center + (right * position.x + up * position.y) * sc;
        vec3 transformed = wp;
        #include <project_vertex>
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform vec3 uFog;
      varying vec2 vUv;
      varying float vPhase;
      void main() {
        vec2 p = vUv * 2.0 - 1.0;
        float r = length(p);
        float soft = pow(max(0.0, 1.0 - smoothstep(0.12, 1.0, r)), 1.9);
        float billow = 0.72 + 0.28 * sin(p.x * 4.5 + uTime * 1.4 + vPhase) * cos(p.y * 4.2 - uTime * 1.2);
        gl_FragColor = vec4(mix(uFog, vec3(0.95, 0.99, 1.0), 0.72), soft * billow * 0.34);
      }
    `,
  })
  mistMat.customProgramCacheKey = () => 'plunge-curtain-mist'
  const count = 48
  const circle = new T.CircleGeometry(1, 18)
  const puffAttr = new T.InstancedBufferAttribute(new Float32Array(count * 4), 4)
  circle.setAttribute('puff', puffAttr)
  const mist = new T.InstancedMesh(circle, mistMat, count)
  const dummy = new T.Object3D()
  for (let i = 0; i < count; i++) {
    const a = hash(i, 1) * Math.PI * 2
    const rad = 4 + hash(i, 2) * 18
    const sOff = (hash(i, 3) - 0.5) * 44
    const ff = spline.sampleAt(860 + sOff)
    dummy.position
      .copy(ff.pos)
      .addScaledVector(ff.right, Math.cos(a) * rad * 0.65)
      .addScaledVector(ff.up, (hash(i, 4) - 0.45) * 28)
    dummy.updateMatrix()
    mist.setMatrixAt(i, dummy.matrix)
    puffAttr.setXYZW(i, 8 + hash(i, 5) * 14, 1, 1, hash(i, 6) * 6.28)
  }
  mist.instanceMatrix.needsUpdate = true
  group.add(mist)
  return group
}

/** Act 5 procedural branching 3D lightning bolts inside the dark-blue thunderstorm cloud bank (s20_11!). */
function buildThunderstormLightning(root: T.Group, spline: Spline3D) {
  const group = new T.Group()
  root.add(group)
  const bolts: { meshes: T.Mesh[]; mat: T.MeshBasicMaterial; phase: number; speed: number }[] = []

  for (let b = 0; b < 10; b++) {
    const s = 2385 + b * 28
    const f = spline.sampleAt(s)
    const side = b % 2 === 0 ? -1 : 1
    const base = f.pos
      .clone()
      .addScaledVector(f.right, side * (11 + hash(b, 2) * 16))
      .addScaledVector(f.up, 68)

    const pts: T.Vector3[] = []
    const cur = base.clone()
    const segs = 14
    for (let k = 0; k <= segs; k++) {
      pts.push(cur.clone())
      cur.y -= 11.5
      cur.x += (hash(b * 19 + k, 3) - 0.5) * 9.5
      cur.z += (hash(b * 19 + k, 7) - 0.5) * 9.5
    }
    const mat = new T.MeshBasicMaterial({
      color: new T.Color(0xe6f6ff).multiplyScalar(7.5),
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
      blending: T.AdditiveBlending,
    })
    const mainMesh = new T.Mesh(new T.TubeGeometry(new T.CatmullRomCurve3(pts), 30, 0.28, 5, false), mat)
    group.add(mainMesh)
    const meshes = [mainMesh]

    // Add 2 forked sub-branches off mid-bolt for authentic jagged storm-cloud lightning (s20_11!)
    for (const forkIdx of [4, 8]) {
      const fPts: T.Vector3[] = [pts[forkIdx].clone()]
      const fc = pts[forkIdx].clone()
      const fDir = forkIdx === 4 ? side : -side
      for (let k = 1; k <= 5; k++) {
        fc.y -= 7.2
        fc.x += fDir * 4.2 + (hash(b * 41 + forkIdx + k, 5) - 0.5) * 5.0
        fc.z += (hash(b * 41 + forkIdx + k, 9) - 0.5) * 5.0
        fPts.push(fc.clone())
      }
      const fm = new T.Mesh(new T.TubeGeometry(new T.CatmullRomCurve3(fPts), 12, 0.14, 4, false), mat)
      group.add(fm)
      meshes.push(fm)
    }
    bolts.push({ meshes, mat, phase: b * 0.95, speed: 1.85 + (b % 3) * 0.45 })
  }

  return (time: number, s: number) => {
    const active = s > 2240 && s < 2760
    group.visible = active
    if (!active) return
    for (let i = 0; i < bolts.length; i++) {
      const bolt = bolts[i]
      const cycle = (time * bolt.speed + bolt.phase) % 2.8
      // Crisp bright crackle + persistent subtle ionized flicker so lightning is vividly present in storm runs!
      const flash =
        cycle < 0.14
          ? 1.0
          : cycle < 0.26
            ? 0.28
            : cycle < 0.48
              ? 0.92
              : cycle < 0.85
                ? (0.85 - cycle) / 0.37 * 0.45
                : i % 3 === 0
                  ? 0.38
                  : 0.0
      bolt.mat.opacity = flash
      const vis = flash > 0.03
      for (const m of bolt.meshes) m.visible = vis
    }
  }
}

export function buildPlungeWorld(scene: T.Scene, spline: Spline3D, tex: PBRTextureSet): WorldHandles {
  const root = new T.Group()
  const skyDome = createPhysicalSkyDome()
  scene.add(root, skyDome)
  buildBoundaryWindRibbons(root, spline)

  const sea = spline.seaLevel
  const rock = triplanar(tex, sea)
  const iceMat = createSapphireIceMaterial(tex)

  // 1. Real Jolt obstacles (3 wet cliff ledges in Act 2 + 5 glowing sapphire ice spires in Act 4)
  for (const site of spline.spec.obstacles) {
    const mesh = new T.Mesh(obstacleGeometry(spline, site), site.kind === 'ice_spire' ? iceMat : rock)
    mesh.name = site.kind + '-' + site.s
    mesh.castShadow = mesh.receiveShadow = true
    root.add(mesh)
  }

  // 2. Sky-Ark Open Launch Bay at s = 0 (Act 1)
  const bay = buildSkyLaunchBay(root, spline)

  // 3. Bay ocean, horizon peaks, Act 1 cloud monolith & Act 5 chained floating peaks
  const updateBayAndPeaks = buildBayAndHorizon(root, spline, sea, tex, rock)

  // 4. Act 2 Sheer Left Wet Vertical Cliff Wall (470..1150m) — aligned 100% with Jolt singleWall + twin-gap corridor (P0-01!)
  for (let lo = 470; lo < 1150; lo += 160) {
    const rows = Math.min(160, 1150 - lo)
    const wall = makePatch(root, rock, rows, 42, (i, j, p, c) => {
      const s = lo + i
      const f = spline.sampleAt(s)
      const sw = spline.singleWallAt(s)
      const cw = spline.corridorHalfWidthAt(s)
      const physLeft = Math.min(sw && sw.side === -1 ? sw.offset : Infinity, cw)
      const minWall = (Number.isFinite(physLeft) ? physLeft : 6.2) + 0.55
      const u = j / 42 // 0 = deep bay base (-140m), 1 = sheer crest (+105m)
      const y = mix(-145, 108, u)
      const joint = noise(s * 0.14, y * 0.045)
      const crag = (joint - 0.5) * 4.4 + (noise(s * 0.42, y * 0.28) - 0.5) * 1.1
      // Sweep the cliff nose smoothly back into the mountain massif at s=470..540 so no thin ribbon edge shows from Act 1!
      const leadSweep = (1 - smoothstep(470, 545, s)) * 38
      let dist = minWall + 0.8 + leadSweep + Math.max(-0.5, crag) + (1 - smoothstep(-10, 25, y)) * 6 + smoothstep(60, 108, y) * 18
      const flyBand = smoothstep(-8, -2, y) * (1 - smoothstep(14, 24, y))
      if (flyBand > 0 && dist < minWall) dist = mix(dist, minWall, flyBand)
      p.copy(f.pos).addScaledVector(f.right, -dist).addScaledVector(f.up, y)
      const wet = 0.55 * (1 - smoothstep(15, 70, y)) + 0.35 * smoothstep(815, 860, s) * (1 - smoothstep(875, 920, s))
      c.setRGB(0.62, 0.58, 0.52).multiplyScalar(0.58 + 0.55 * joint)
      return wet
    })
    wall.name = 'plunge-cliff-' + lo
  }

  // 5. Act 3 Twin-Peak 11m Narrow Basalt Gap (1090..1765m) — sheer cliffs on BOTH sides (s20_06!)
  for (const side of [-1, 1]) {
    for (let lo = 1090; lo < 1765; lo += 160) {
      const rows = Math.min(160, 1765 - lo)
      const wall = makePatch(root, rock, rows, 42, (i, j, p, c) => {
        const s = lo + i
        const f = spline.sampleAt(s)
        const corridor = spline.corridorHalfWidthAt(s)
        const minWall = (Number.isFinite(corridor) ? corridor : f.halfWidth) + 0.55
        const u = j / 42
        const y = mix(-115, 135, u)
        const joint = noise(s * 0.16 + side * 3, y * 0.05)
        const crag = (joint - 0.5) * 4.2 + (noise(s * 0.45, y * 0.31) - 0.5) * 1.15
        let dist = minWall + 0.45 + Math.max(-0.4, crag) + smoothstep(35, 135, y) * 26
        const flyBand = smoothstep(-6, -1, y) * (1 - smoothstep(14, 24, y))
        if (flyBand > 0 && dist < minWall) dist = mix(dist, minWall, flyBand)
        p.copy(f.pos).addScaledVector(f.right, side * dist).addScaledVector(f.up, y)
        c.setRGB(0.32, 0.4, 0.48).multiplyScalar(0.52 + 0.62 * joint)
        return 0.18
      })
      wall.name = 'twin-cliff-' + side + '-' + lo
    }
  }

  // 6. Act 4 Translucent Sapphire Glacial Ice Crevasse (1750..2360m) — grouped & s-gated so zero distant glow peeks into Act 1!
  const iceGroup = new T.Group()
  root.add(iceGroup)
  for (const side of [-1, 1]) {
    for (let lo = 1750; lo < 2360; lo += 160) {
      const rows = Math.min(160, 2360 - lo)
      const wall = makePatch(iceGroup, iceMat, rows, 36, (i, j, p, c) => {
        const s = lo + i
        const f = spline.sampleAt(s)
        const corridor = spline.corridorHalfWidthAt(s)
        const minWall = (Number.isFinite(corridor) ? corridor : f.halfWidth) + 0.55
        const u = j / 36
        const y = mix(-22, 110, u)
        const facet = ridge(s * 0.09 + side * 4, y * 0.06)
        const wave = Math.sin(y * 0.22 + s * 0.08 + side) * 1.6
        let dist = minWall + 0.35 + facet * 3.8 + wave + smoothstep(38, 110, y) * 16
        const flyBand = smoothstep(-5, -1, y) * (1 - smoothstep(14, 24, y))
        if (flyBand > 0 && dist < minWall) dist = mix(dist, minWall, flyBand)
        p.copy(f.pos).addScaledVector(f.right, side * dist).addScaledVector(f.up, y)
        c.setRGB(0.75 + 0.25 * facet, 0.94, 1.0)
        return 0.85
      })
      wall.name = 'ice-wall-' + side + '-' + lo
    }
  }
  // Glacial ice floor trough under Act 4: wide 36m span + drooping outer ice skirt buried deep inside BOTH ice walls (P0-02!)
  const iceFloor = makePatch(iceGroup, iceMat, 305, 32, (i, j, p, c) => {
    const s = 1750 + i * 2
    const f = spline.sampleAt(s)
    const lat = (j / 32 - 0.5) * 36
    const off = spline.surfaceOffsetAt(s, lat, f.halfWidth)
    const skirtDrop = smoothstep(13, 18, Math.abs(lat)) * 7.5
    p.copy(f.pos)
      .addScaledVector(f.right, lat)
      .addScaledVector(f.up, off - 0.12 - skirtDrop)
    c.setRGB(0.72, 0.92, 1.0)
    return 0.9
  })
  iceFloor.name = 'ice-floor'

  // 7. Act 2 roaring pass-through waterfall curtain + Act 5 lightning + Spirit Crane Guide + Sword Ark
  const curtain = buildPassThroughWaterfall(root, spline)
  const updateLightning = buildThunderstormLightning(root, spline)
  const updateGuide = spiritCraneGuide(root, spline)
  const updateArk = buildSwordArk(root, spline, tex)

  let disposed = false
  return {
    root,
    skyDome,
    update(camera, time, s) {
      skyDome.position.copy(camera.position)
      bay.visible = s < 420
      curtain.visible = s > 350 && s < 1350
      iceGroup.visible = s > 1250 && s < 2650
      updateBayAndPeaks(s, camera.position)
      updateLightning(time, s)
      updateGuide(time, s)
      updateArk(time, s)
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
