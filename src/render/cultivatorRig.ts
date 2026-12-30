import * as T from 'three'
import type { Spline3D } from '../core/spline3d'
import { clamp, createEmptySample, smoothstep } from '../core/spline3d'
import type { CameraView, SimEvent, SimSnapshot } from '../core/types'
import { applyWorldCurvature, worldUniforms } from './curvatureShader'

/**
 * Refined 8-point multi-bevel ancient Xuan-Iron Jian blade with sculpted waist taper,
 * deep dark-steel fuller recess, and razor mirror-honed edges catching golden-hour IBL!
 */
function createSculptedJianGeo(length = 3.95, halfW = 0.56, halfT = 0.082) {
  const sections: [number, number, number][] = [
    [0.0, halfW * 0.88, halfT],
    [length * 0.14, halfW * 0.84, halfT * 0.96],
    [length * 0.42, halfW * 0.98, halfT * 0.9],
    [length * 0.68, halfW * 0.84, halfT * 0.74],
    [length * 0.86, halfW * 0.48, halfT * 0.48],
    [length * 0.95, halfW * 0.18, halfT * 0.22],
    [length, 0.002, 0.002],
  ]
  const pos: number[] = []
  const uvs: number[] = []
  const tint: number[] = []
  const idx: number[] = []
  const ring = 8

  for (let i = 0; i < sections.length; i++) {
    const [zOff, w, t] = sections[i]
    const z = length * 0.34 - zOff
    const v = zOff / length
    // 8-point forged bevel profile: ridge -> inner fuller -> bevel shoulder -> keen edge -> underside
    const pts: [number, number, number, number][] = [
      [0, t, 0.5, 0.52],
      [w * 0.34, t * 0.62, 0.66, 0.34],
      [w * 0.72, t * 0.44, 0.85, 0.78],
      [w, 0, 1.0, 1.0],
      [w * 0.52, -t * 0.52, 0.74, 0.32],
      [0, -t, 0.5, 0.28],
      [-w * 0.52, -t * 0.52, 0.26, 0.32],
      [-w, 0, 0.0, 1.0],
    ]
    // Make top left symmetric too by mirroring with 8 clean points:
    // Actually use symmetric 8 points around the perimeter:
    const sym: [number, number, number, number][] = [
      [0, t, 0.5, 0.48],
      [w * 0.36, t * 0.6, 0.68, 0.34],
      [w * 0.74, t * 0.36, 0.87, 0.82],
      [w, 0, 1.0, 1.0],
      [0, -t, 0.5, 0.3],
      [-w, 0, 0.0, 1.0],
      [-w * 0.74, t * 0.36, 0.13, 0.82],
      [-w * 0.36, t * 0.6, 0.32, 0.34],
    ]
    void pts
    for (const [x, y, u, shade] of sym) {
      pos.push(x, y, z)
      uvs.push(u, v * 3.2)
      tint.push(shade * 0.82, shade * 0.96, Math.min(1, shade * 1.05))
    }
  }
  for (let s = 0; s < sections.length - 1; s++) {
    const a = s * ring,
      b = (s + 1) * ring
    for (let k = 0; k < ring; k++) {
      const n = (k + 1) % ring
      idx.push(a + k, b + n, b + k, a + k, a + n, b + n)
    }
  }
  const geo = new T.BufferGeometry()
  geo.setAttribute('position', new T.Float32BufferAttribute(pos, 3))
  geo.setAttribute('uv', new T.Float32BufferAttribute(uvs, 2))
  geo.setAttribute('color', new T.Float32BufferAttribute(tint, 3))
  geo.setIndex(idx)
  geo.computeVertexNormals()
  return geo
}

/** Swept-back aerodynamic forged bronze-and-gold cloud-wing crossguard (tips sweep cleanly BACKWARD toward hilt!). */
function createSweptCrossguardGeo(halfSpan = 0.66, depth = 0.24, thickness = 0.068) {
  const s = new T.Shape()
  // Shape +Y maps to -Z (FORWARD toward blade tip) after rotateX(-PI/2); Shape -Y maps to +Z (BACKWARD toward hilt)!
  s.moveTo(0, depth * 0.72) // sharp center diamond cusp onto the blade
  s.quadraticCurveTo(halfSpan * 0.26, depth * 0.44, halfSpan * 0.56, depth * 0.16)
  s.quadraticCurveTo(halfSpan * 0.84, -depth * 0.04, halfSpan, -depth * 0.68) // razor swept-back wingtip
  s.quadraticCurveTo(halfSpan * 0.76, -depth * 0.26, halfSpan * 0.48, -depth * 0.28)
  s.quadraticCurveTo(halfSpan * 0.22, -depth * 0.34, 0, -depth * 0.54)
  s.quadraticCurveTo(-halfSpan * 0.22, -depth * 0.34, -halfSpan * 0.48, -depth * 0.28)
  s.quadraticCurveTo(-halfSpan * 0.76, -depth * 0.26, -halfSpan, -depth * 0.68)
  s.quadraticCurveTo(-halfSpan * 0.84, -depth * 0.04, -halfSpan * 0.56, depth * 0.16)
  s.quadraticCurveTo(-halfSpan * 0.26, depth * 0.44, 0, depth * 0.72)
  const geo = new T.ExtrudeGeometry(s, {
    depth: thickness,
    bevelEnabled: true,
    bevelThickness: 0.018,
    bevelSize: 0.014,
    bevelSegments: 3,
    curveSegments: 16,
  })
  geo.rotateX(-Math.PI / 2)
  geo.translate(0, -thickness * 0.5, 0)
  geo.computeVertexNormals()
  return geo
}

/** Sculpted cord-wrapped sword grip (LatheGeometry with spiral ridges). */
function createWrappedHiltGeo(length = 0.84, r = 0.058) {
  const pts: T.Vector2[] = []
  const steps = 28
  for (let i = 0; i <= steps; i++) {
    const u = i / steps
    const rib = Math.sin(u * Math.PI * 16) * 0.0065
    const waist = 1 - 0.14 * Math.sin(u * Math.PI)
    const flare = u < 0.08 || u > 0.92 ? 1.18 : 1.0
    pts.push(new T.Vector2(Math.max(0.01, r * waist * flare + rib), (u - 0.5) * length))
  }
  const geo = new T.LatheGeometry(pts, 18)
  geo.rotateX(Math.PI / 2)
  geo.computeVertexNormals()
  return geo
}

/** Faceted hexagonal cloud-finial bronze pommel (replaces bowling-ball SphereGeometry!). */
function createFacetedPommelGeo(r = 0.092, len = 0.24) {
  const pts = [
    new T.Vector2(0.01, -len * 0.45),
    new T.Vector2(r * 0.78, -len * 0.32),
    new T.Vector2(r * 1.15, -len * 0.04),
    new T.Vector2(r * 0.92, len * 0.28),
    new T.Vector2(r * 0.42, len * 0.48),
    new T.Vector2(0.004, len * 0.58),
  ]
  const geo = new T.LatheGeometry(pts, 6)
  geo.rotateX(Math.PI / 2)
  geo.computeVertexNormals()
  return geo
}

/** Procedural Canvas 2D multi-channel PBR maps for fabric twill, forged Damascus steel, and embossed leather. */
function createGearMaps() {
  const makeCanvas = (size: number) => {
    const c = document.createElement('canvas')
    c.width = c.height = size
    return { c, ctx: c.getContext('2d')! }
  }

  // 1. Woven silk twill + subtle brocade bump/roughness map
  const fab = makeCanvas(256)
  fab.ctx.fillStyle = '#8080ff'
  fab.ctx.fillRect(0, 0, 256, 256)
  for (let i = -256; i < 512; i += 4) {
    fab.ctx.strokeStyle = i % 8 === 0 ? 'rgba(155,155,255,0.45)' : 'rgba(102,102,240,0.45)'
    fab.ctx.lineWidth = 1.6
    fab.ctx.beginPath()
    fab.ctx.moveTo(i, 0)
    fab.ctx.lineTo(i + 256, 256)
    fab.ctx.stroke()
  }
  const fabricNormal = new T.CanvasTexture(fab.c)
  fabricNormal.wrapS = fabricNormal.wrapT = T.RepeatWrapping
  fabricNormal.repeat.set(3, 3)

  // 2. Forged Xuan-Iron Damascus ripple normal map for blade & armor
  const dam = makeCanvas(256)
  dam.ctx.fillStyle = '#8080ff'
  dam.ctx.fillRect(0, 0, 256, 256)
  for (let y = 0; y < 256; y += 5) {
    dam.ctx.strokeStyle = y % 10 === 0 ? 'rgba(162,148,255,0.52)' : 'rgba(98,112,245,0.48)'
    dam.ctx.lineWidth = 2.2
    dam.ctx.beginPath()
    for (let x = 0; x <= 256; x += 8) {
      const wy = y + Math.sin(x * 0.065 + y * 0.04) * 5.5 + Math.cos(x * 0.14 - y * 0.02) * 2.2
      if (x === 0) dam.ctx.moveTo(x, wy)
      else dam.ctx.lineTo(x, wy)
    }
    dam.ctx.stroke()
  }
  // Subtle central etched rune-bar detail
  dam.ctx.strokeStyle = 'rgba(205,215,255,0.65)'
  dam.ctx.lineWidth = 2
  for (let y = 12; y < 256; y += 28) {
    dam.ctx.strokeRect(118, y, 20, 14)
  }
  const damascusNormal = new T.CanvasTexture(dam.c)
  damascusNormal.wrapS = damascusNormal.wrapT = T.RepeatWrapping
  damascusNormal.repeat.set(1, 2.5)

  // 3. Tactical matte leather grain + stitching normal map
  const lth = makeCanvas(256)
  lth.ctx.fillStyle = '#8080ff'
  lth.ctx.fillRect(0, 0, 256, 256)
  for (let i = 0; i < 650; i++) {
    const x = ((i * 73) % 256)
    const y = ((i * 139) % 256)
    lth.ctx.fillStyle = i % 2 ? 'rgba(148,142,255,0.35)' : 'rgba(108,112,245,0.35)'
    lth.ctx.fillRect(x, y, 3, 2)
  }
  lth.ctx.strokeStyle = 'rgba(195,180,255,0.55)'
  lth.ctx.lineWidth = 2
  lth.ctx.strokeRect(10, 10, 236, 236)
  const leatherNormal = new T.CanvasTexture(lth.c)
  leatherNormal.wrapS = leatherNormal.wrapT = T.RepeatWrapping
  leatherNormal.repeat.set(2, 2)

  return { fabricNormal, damascusNormal, leatherNormal }
}

/** Fluid FBM-dissolving sword-qi ribbon */
function createFluidTrail(parent: T.Object3D, segments: number, colorHex: number) {
  const geo = new T.BufferGeometry()
  const pos = new T.BufferAttribute(new Float32Array((segments + 1) * 6), 3)
  const uvs = new Float32Array((segments + 1) * 4)
  const idx: number[] = []
  for (let i = 0; i <= segments; i++) {
    const v = i / segments
    uvs[i * 4] = 0
    uvs[i * 4 + 1] = v
    uvs[i * 4 + 2] = 1
    uvs[i * 4 + 3] = v
    if (i > 0) {
      const k = i * 2
      idx.push(k - 2, k - 1, k, k - 1, k + 1, k)
    }
  }
  geo.setAttribute('position', pos)
  geo.setAttribute('uv', new T.BufferAttribute(uvs, 2))
  geo.setIndex(idx)

  const mat = applyWorldCurvature(
    new T.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: T.DoubleSide,
      blending: T.AdditiveBlending,
      uniforms: {
        uTime: worldUniforms.uTime,
        uColor: { value: new T.Color(colorHex) },
        uOpacity: { value: 0.72 },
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
        uniform float uTime, uOpacity;
        uniform vec3 uColor;
        varying vec2 vUv;
        float h(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float n(vec2 p){
          vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
          return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y);
        }
        void main() {
          float edge = pow(sin(vUv.x * 3.14159265), 2.1);
          float lengthFade = pow(1.0 - vUv.y, 1.65) * smoothstep(0.0, 0.06, vUv.y);
          float fbm = n(vec2(vUv.x * 3.5, vUv.y * 8.0 - uTime * 7.5)) * 0.65
                    + n(vec2(vUv.x * 8.0, vUv.y * 16.0 - uTime * 11.0)) * 0.35;
          float wisps = smoothstep(0.22, 0.85, fbm + (1.0 - vUv.y) * 0.35);
          float a = edge * lengthFade * wisps * uOpacity;
          gl_FragColor = vec4(uColor * (1.25 + 0.5 * (1.0 - vUv.y)), a);
        }
      `,
    }),
    0,
  )
  const mesh = new T.Mesh(geo, mat)
  mesh.frustumCulled = false
  parent.add(mesh)
  return { pos, mat, mesh }
}

function makeClothRibbon(parent: T.Object3D, segments: number, colorHex: number) {
  const geo = new T.BufferGeometry()
  const vCount = (segments + 1) * 2
  const posArr = new Float32Array(vCount * 3)
  const normArr = new Float32Array(vCount * 3)
  for (let i = 0; i <= segments; i++) {
    const z = 0.16 + (i / segments) * 0.9
    const k0 = i * 6
    posArr[k0] = -0.04
    posArr[k0 + 1] = 0.2
    posArr[k0 + 2] = z
    posArr[k0 + 3] = 0.04
    posArr[k0 + 4] = 0.2
    posArr[k0 + 5] = z
    normArr[k0 + 1] = 1
    normArr[k0 + 4] = 1
  }
  const pos = new T.BufferAttribute(posArr, 3)
  const idx: number[] = []
  for (let i = 1; i <= segments; i++) {
    const k = i * 2
    idx.push(k - 2, k - 1, k, k - 1, k + 1, k)
  }
  geo.setAttribute('position', pos)
  geo.setAttribute('normal', new T.BufferAttribute(normArr, 3))
  geo.setIndex(idx)
  const mat = applyWorldCurvature(
    new T.MeshStandardMaterial({ color: colorHex, roughness: 0.65, metalness: 0.04, side: T.DoubleSide }),
    0.05,
  )
  const mesh = new T.Mesh(geo, mat)
  mesh.frustumCulled = false
  mesh.castShadow = true
  parent.add(mesh)
  return pos
}

function silkWeave(base: number, trimHex: string, fabricNormal: T.CanvasTexture) {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 512
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#' + base.toString(16).padStart(6, '0')
  ctx.fillRect(0, 0, 512, 512)
  for (let i = 0; i < 512; i++) {
    ctx.fillStyle = i % 2 ? 'rgba(0,0,0,0.09)' : 'rgba(255,248,210,0.06)'
    ctx.fillRect(0, i, 512, 1)
    ctx.fillStyle = 'rgba(0,0,0,' + (0.045 + 0.038 * Math.cos(i * 0.147)) + ')'
    ctx.fillRect(i, 0, 1, 512)
  }
  ctx.strokeStyle = trimHex
  for (const y of [15, 460, 465, 497]) {
    ctx.lineWidth = 3
    ctx.beginPath()
    ctx.moveTo(0, y)
    ctx.lineTo(512, y)
    ctx.stroke()
  }
  for (let y = 0; y < 7; y++) {
    for (let x = 0; x < 16; x++) {
      ctx.save()
      ctx.translate(32 * x + 16, 481 - y * 69)
      ctx.scale(1, 0.8)
      ctx.rotate(Math.PI / 4)
      ctx.globalAlpha = y === 0 ? 0.92 : 0.24
      ctx.lineWidth = 2
      ctx.strokeRect(-9, -9, 18, 18)
      ctx.strokeRect(-4, -4, 8, 8)
      ctx.restore()
    }
  }
  const map = new T.CanvasTexture(canvas)
  map.colorSpace = T.SRGBColorSpace
  map.anisotropy = 4
  return applyWorldCurvature(
    new T.MeshStandardMaterial({
      map,
      normalMap: fabricNormal,
      normalScale: new T.Vector2(0.45, 0.45),
      side: T.DoubleSide,
      roughness: 0.64,
      metalness: 0.08,
    }),
    0.05,
  )
}

function folds(geo: T.BufferGeometry, strength: number) {
  const pos = geo.getAttribute('position')
  const dye = new T.BufferAttribute(new Float32Array(pos.count * 3), 3)
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i),
      y = pos.getY(i),
      z = pos.getZ(i),
      a = Math.atan2(x, z)
    const fold = 0.66 * Math.cos(11 * a + 2.7 * y + 0.23 * Math.sin(6 * y)) + 0.34 * Math.sin(17 * a - y * 4)
    const pleat = 1 + strength * (1.05 - 0.63 * y) * fold
    const ao = 0.56 + smoothstep(-1, 0.66, fold) * 0.48
    dye.setXYZ(i, ao, ao * 0.98, 0.14 + ao * 0.86)
    pos.setXYZ(i, x * pleat, y, z * pleat)
  }
  geo.setAttribute('color', dye)
  geo.computeVertexNormals()
  return geo
}

export class CultivatorRig {
  readonly worldRoot = new T.Group()
  readonly bladeViewRoot = new T.Group()

  private rollGroup = new T.Group()
  private hips = new T.Group()
  private torso = new T.Group()
  private head = new T.Group()
  private cape: T.Mesh<T.PlaneGeometry>
  private tails: T.Mesh<T.PlaneGeometry>[] = []
  private streaks: T.InstancedMesh
  private streakPose = new T.Object3D()
  private disposed = false
  private arms: T.Group[] = []
  private shins: T.Group[] = []
  private thighs: T.Group[] = []
  private locks: T.Mesh[] = []
  private ribbons: T.BufferAttribute[] = []
  private trailMain: { pos: T.BufferAttribute; mat: T.ShaderMaterial; mesh: T.Mesh }
  private trailHistory: T.Vector3[] = Array.from({ length: 24 }, () => new T.Vector3())
  private sparks: { mesh: T.Mesh; vel: T.Vector3; life: number; isWater: boolean }[] = []
  private surgeAura: T.Mesh
  private fpSwordGroup = new T.Group()
  private gearMaps: { fabricNormal: T.CanvasTexture; damascusNormal: T.CanvasTexture; leatherNormal: T.CanvasTexture }

  private hipDisp = 0
  private hipVel = 0
  private lastRunId = -1
  private basis = new T.Matrix4()
  private targetQuat = new T.Quaternion()
  private curQuat = new T.Quaternion()
  private scratchSample = createEmptySample()
  private tmpTail = new T.Vector3()
  private tmpNegT = new T.Vector3()

  constructor(
    private scene: T.Scene,
    private camera: T.PerspectiveCamera,
  ) {
    scene.add(this.worldRoot)
    camera.add(this.bladeViewRoot)

    this.gearMaps = createGearMaps()
    const { fabricNormal, damascusNormal, leatherNormal } = this.gearMaps

    // --- Xuanxia Streamlined Warrior Material Palette (high-contrast matte cloth vs leather vs brushed antique gold vs dark Xuan-iron!) ---
    const whiteRobe = silkWeave(0xd4cbb8, '#d4af68', fabricNormal)
    const tealCoat = silkWeave(0x103942, '#cfa75e', fabricNormal)
    const pleated = (map: T.Texture | null) =>
      applyWorldCurvature(
        new T.MeshStandardMaterial({
          map,
          normalMap: fabricNormal,
          normalScale: new T.Vector2(0.55, 0.55),
          vertexColors: true,
          roughness: 0.62,
          metalness: 0.06,
          side: T.DoubleSide,
        }),
        0.05,
      )
    const ivorySilk = pleated(whiteRobe.map)
    const jadeSilk = pleated(tealCoat.map)

    // Tactical matte-leather trousers/straps/boots & dark brushed obsidian-bronze armor plates
    const fittedTrousers = applyWorldCurvature(
      new T.MeshStandardMaterial({
        color: 0x16242f,
        normalMap: fabricNormal,
        normalScale: new T.Vector2(0.4, 0.4),
        roughness: 0.78,
        metalness: 0.06,
      }),
      0.06,
    )
    const matteLeather = applyWorldCurvature(
      new T.MeshStandardMaterial({
        color: 0x221d1a,
        normalMap: leatherNormal,
        normalScale: new T.Vector2(0.6, 0.6),
        roughness: 0.66,
        metalness: 0.14,
      }),
      0.06,
    )
    const armorSteel = applyWorldCurvature(
      new T.MeshStandardMaterial({
        color: 0x25353c,
        normalMap: damascusNormal,
        normalScale: new T.Vector2(0.32, 0.32),
        roughness: 0.3,
        metalness: 0.88,
      }),
      0.08,
    )
    const antiqueGold = applyWorldCurvature(
      new T.MeshStandardMaterial({
        color: 0xd4a958,
        normalMap: damascusNormal,
        normalScale: new T.Vector2(0.22, 0.22),
        roughness: 0.24,
        metalness: 0.9,
      }),
      0.08,
    )
    const hairMat = applyWorldCurvature(
      new T.MeshStandardMaterial({ color: 0x101520, roughness: 0.4, metalness: 0.18 }),
      0.02,
    )
    const skinMat = applyWorldCurvature(new T.MeshStandardMaterial({ color: 0xd19b7f, roughness: 0.56 }), 0.05)

    // Forged Xuan-Iron Greatsword steel with Damascus normal waves & crisp metallic bevel contrast
    const bladeMetal = applyWorldCurvature(
      new T.MeshStandardMaterial({
        color: 0xc2ebe8,
        vertexColors: true,
        normalMap: damascusNormal,
        normalScale: new T.Vector2(0.35, 0.35),
        emissive: 0x1c5964,
        emissiveIntensity: 0.36,
        roughness: 0.16,
        metalness: 0.94,
      }),
      0.1,
    )
    const fpBladeMetal = new T.MeshStandardMaterial({
      color: 0xdaf7f6,
      vertexColors: true,
      normalMap: damascusNormal,
      normalScale: new T.Vector2(0.32, 0.32),
      emissive: 0x208892,
      emissiveIntensity: 0.46,
      roughness: 0.13,
      metalness: 0.95,
    })
    const fpGoldMat = new T.MeshStandardMaterial({
      color: 0xd8ad5a,
      normalMap: damascusNormal,
      normalScale: new T.Vector2(0.2, 0.2),
      roughness: 0.22,
      metalness: 0.91,
    })
    const fpArmorMat = new T.MeshStandardMaterial({ color: 0x25353c, roughness: 0.3, metalness: 0.88 })

    const hdrGlowColor = new T.Color(0x52f9ef).multiplyScalar(2.4)
    const glowMat = applyWorldCurvature(
      new T.MeshBasicMaterial({
        color: hdrGlowColor,
        transparent: true,
        opacity: 0.4,
        blending: T.AdditiveBlending,
        depthWrite: false,
      }),
      0,
    )
    const fpGlowMat = new T.MeshBasicMaterial({
      color: hdrGlowColor.clone(),
      transparent: true,
      opacity: 0.52,
      blending: T.AdditiveBlending,
      depthWrite: false,
    })
    const edgeGlow = applyWorldCurvature(new T.MeshBasicMaterial({ color: new T.Color(0.54, 2.75, 2.38) }), 0)

    function detail(parent: T.Object3D, geo: T.BufferGeometry, mat: T.Material, x: number, y: number, z: number) {
      const mesh = new T.Mesh(geo, mat)
      mesh.position.set(x, y, z)
      mesh.castShadow = true
      mesh.receiveShadow = true
      parent.add(mesh)
      return mesh
    }
    function piping(parent: T.Object3D, points: number[][], radius: number, mat: T.Material) {
      detail(
        parent,
        new T.TubeGeometry(new T.CatmullRomCurve3(points.map((p) => new T.Vector3(...p))), 18, radius, 7, false),
        mat,
        0,
        0,
        0,
      )
    }

    // --- 1. Heroic Aerodynamic Xuan-Iron Greatsword (1.12m wide forged blade, swept cloud-wing guard, faceted pommel!) ---
    this.worldRoot.add(this.rollGroup)
    this.streaks = new T.InstancedMesh(
      new T.CylinderGeometry(0.002, 0.009, 1, 4),
      applyWorldCurvature(new T.MeshBasicMaterial({ color: new T.Color(5, 1.62, 0.14) }), 0),
      96,
    )
    this.streaks.frustumCulled = false
    scene.add(this.streaks)

    const sword = new T.Group()
    sword.position.y = 0.12

    // Main 3.95m x 1.12m sculpted forged blade
    const bladeMesh = new T.Mesh(createSculptedJianGeo(3.95, 0.56, 0.082), bladeMetal)
    bladeMesh.position.z = -0.35
    bladeMesh.castShadow = true
    bladeMesh.receiveShadow = true
    sword.add(bladeMesh)

    // Recessed dark-obsidian forged fuller spine + inlaid antique-gold rune lozenges
    const fullerMesh = new T.Mesh(createSculptedJianGeo(3.12, 0.22, 0.094), armorSteel)
    fullerMesh.position.set(0, 0.003, -0.18)
    fullerMesh.receiveShadow = true
    sword.add(fullerMesh)

    const inlays = new T.InstancedMesh(new T.TorusGeometry(0.056, 0.007, 5, 4), antiqueGold, 16)
    const stamp = new T.Object3D()
    for (let i = 0; i < inlays.count; i++) {
      const side = i % 2 ? -1 : 1
      const t = Math.floor(i / 2) / 7
      stamp.position.set(side * (0.205 - 0.088 * t), 0.055 - 0.007 * t, 0.66 - t * 2.75)
      stamp.rotation.set(-Math.PI / 2, 0, 0)
      stamp.scale.set(1 - 0.3 * t, 2.5, 1)
      stamp.updateMatrix()
      inlays.setMatrixAt(i, stamp.matrix)
    }
    sword.add(inlays)

    // Tapered central forged gold ridge & contoured glowing jade energy edges
    const ridgeSpine = new T.Mesh(new T.BoxGeometry(0.052, 0.026, 2.65), antiqueGold)
    ridgeSpine.position.set(0, 0.082, -0.36)
    sword.add(ridgeSpine)
    for (const side of [-1, 1]) {
      // Sleek curved luminous energy blade edge following the exact tapered blade contour
      piping(
        sword,
        [
          [side * 0.49, 0.004, 0.92],
          [side * 0.47, 0.004, 0.38],
          [side * 0.545, 0.004, -0.68],
          [side * 0.46, 0.004, -1.72],
          [side * 0.25, 0.002, -2.42],
          [0, 0, -2.92],
        ],
        0.015,
        edgeGlow,
      )
      // Secondary dark-gold inner fuller edge filament
      piping(
        sword,
        [
          [side * 0.19, 0.048, 0.84],
          [side * 0.16, 0.046, -0.35],
          [side * 0.11, 0.036, -1.65],
          [0, 0.016, -2.35],
        ],
        0.009,
        antiqueGold,
      )
    }

    // Swept-back forged obsidian-bronze & antique-gold cloud-wing crossguard (NO yellow block!)
    const guardBase = detail(sword, createSweptCrossguardGeo(0.68, 0.24, 0.072), armorSteel, 0, 0.024, 0.96)
    guardBase.name = 'swept-crossguard'
    detail(sword, createSweptCrossguardGeo(0.58, 0.17, 0.048), antiqueGold, 0, 0.056, 0.95)
    // Inset luminous spirit jade core + twin brushed-gold clasp brackets
    const guardGem = detail(sword, new T.OctahedronGeometry(0.115, 0), edgeGlow, 0, 0.095, 0.94)
    guardGem.scale.set(1.15, 0.48, 1.45)
    for (const side of [-1, 1]) {
      piping(
        sword,
        [
          [side * 0.12, 0.072, 0.88],
          [side * 0.42, 0.068, 0.98],
          [side * 0.66, 0.032, 1.14],
        ],
        0.018,
        antiqueGold,
      )
    }

    // Cord-wrapped sculpted grip + twin gold collars + hexagonal faceted bronze-gold pommel (NO bowling ball!)
    detail(sword, createWrappedHiltGeo(0.76, 0.056), matteLeather, 0, 0.015, 1.4)
    detail(sword, new T.CylinderGeometry(0.068, 0.074, 0.065, 12).rotateX(Math.PI / 2), antiqueGold, 0, 0.015, 1.04)
    detail(sword, new T.CylinderGeometry(0.062, 0.068, 0.055, 12).rotateX(Math.PI / 2), antiqueGold, 0, 0.015, 1.74)
    const pommel = detail(sword, createFacetedPommelGeo(0.092, 0.25), armorSteel, 0, 0.015, 1.88)
    pommel.name = 'faceted-pommel'
    detail(sword, new T.TorusGeometry(0.074, 0.012, 6, 6), antiqueGold, 0, 0.015, 1.84)
    const tailGem = detail(sword, new T.OctahedronGeometry(0.042, 0), edgeGlow, 0, 0.015, 2.02)
    tailGem.scale.set(0.85, 0.85, 1.4)

    this.surgeAura = new T.Mesh(new T.SphereGeometry(0.68, 12, 10), glowMat)
    this.surgeAura.scale.set(1.05, 0.22, 3.6)
    this.surgeAura.position.set(0, 0.02, -0.55)
    sword.add(this.surgeAura)
    this.rollGroup.add(sword)

    // --- 2. Athletic Warrior Legs, Knee Guards, Greaves & Sculpted Boots (VISIBLE — no bucket skirt!) ---
    for (const side of [-1, 1]) {
      const ankle = new T.Group()
      ankle.position.set(side * 0.16, 0.23, side * 0.26)
      this.rollGroup.add(ankle)

      // Streamlined martial boot with armored toe cap, sole lug & bronze ankle ring
      const bootBody = detail(
        ankle,
        new T.CapsuleGeometry(0.072, 0.17, 6, 14).rotateX(Math.PI / 2).scale(0.92, 0.72, 1.08),
        matteLeather,
        0,
        0,
        -0.02,
      )
      void bootBody
      detail(ankle, new T.BoxGeometry(0.115, 0.032, 0.29), armorSteel, 0, -0.046, -0.02)
      detail(ankle, new T.SphereGeometry(0.068, 12, 8).scale(0.95, 0.65, 1.2), armorSteel, 0, -0.01, -0.12)
      detail(ankle, new T.TorusGeometry(0.068, 0.008, 6, 18), antiqueGold, 0, 0.085, 0.01).rotation.x = Math.PI / 2

      const shin = new T.Group()
      shin.position.y = 0.06
      ankle.add(shin)
      this.shins.push(shin)
      // Sculpted calf + dark armored shin greave & gold strap
      detail(shin, new T.CylinderGeometry(0.074, 0.056, 0.34, 14), fittedTrousers, 0, 0.17, 0)
      detail(shin, new T.CylinderGeometry(0.078, 0.062, 0.22, 12, 1, false, -1.1, 2.2), armorSteel, 0, 0.14, -0.01)
      detail(shin, new T.TorusGeometry(0.072, 0.007, 6, 16), antiqueGold, 0, 0.24, 0).rotation.x = Math.PI / 2
      // Sculpted bronze-edged knee guard
      detail(shin, new T.SphereGeometry(0.066, 12, 10).scale(0.95, 1.15, 0.75), armorSteel, 0, 0.32, -0.045)
      detail(shin, new T.TorusGeometry(0.048, 0.007, 5, 12), antiqueGold, 0, 0.32, -0.078)

      const thigh = new T.Group()
      thigh.position.y = 0.32
      shin.add(thigh)
      this.thighs.push(thigh)
      detail(thigh, new T.CylinderGeometry(0.094, 0.074, 0.33, 14), fittedTrousers, 0, 0.165, 0)
      // Tactical leather thigh strap with antique-gold buckle
      detail(thigh, new T.CylinderGeometry(0.088, 0.084, 0.048, 12), matteLeather, 0, 0.19, 0)
      detail(thigh, new T.BoxGeometry(0.025, 0.038, 0.042), antiqueGold, side * 0.084, 0.19, 0)
    }

    // --- 3. Fitted Warrior Pelvis, War Belt, Sculpted Torso & Laminated Shoulder Pauldrons ---
    this.hips.position.y = 0.73
    this.rollGroup.add(this.hips)
    this.hips.add(this.torso)

    // Fitted armored hip guard + wide stitched leather war belt + antique-gold buckle (replaces bucket skirt!)
    detail(this.hips, new T.CylinderGeometry(0.165, 0.185, 0.16, 18).scale(1.06, 1, 0.86), fittedTrousers, 0, -0.03, 0)
    detail(this.hips, new T.CylinderGeometry(0.178, 0.184, 0.115, 20).scale(1.06, 1, 0.88), matteLeather, 0, 0.048, 0)
    detail(this.hips, new T.CylinderGeometry(0.183, 0.186, 0.022, 20).scale(1.06, 1, 0.88), antiqueGold, 0, 0.088, 0)
    detail(this.hips, new T.CylinderGeometry(0.184, 0.188, 0.018, 20).scale(1.06, 1, 0.88), antiqueGold, 0, 0.01, 0)
    // Back lumbar plate (high visual detail in rear chase view!)
    detail(this.hips, new T.BoxGeometry(0.22, 0.13, 0.045), armorSteel, 0, 0.052, 0.158)
    detail(this.hips, new T.BoxGeometry(0.16, 0.075, 0.052), antiqueGold, 0, 0.052, 0.164)
    // Short sculpted side-hip tassets (armored hip flaps leaving legs cleanly exposed!)
    for (const side of [-1, 1]) {
      const tasset = detail(this.hips, new T.BoxGeometry(0.055, 0.22, 0.19), armorSteel, side * 0.192, -0.08, 0.01)
      tasset.rotation.z = side * 0.16
      const trim = detail(this.hips, new T.BoxGeometry(0.06, 0.024, 0.196), antiqueGold, side * 0.205, -0.175, 0.01)
      trim.rotation.z = side * 0.16
    }

    // Athletic V-tapered layered martial tunic (ivory inner + deep ink-teal outer vest with crisp back seam & diagonal leather baldric!)
    const torsoMesh = new T.Mesh(
      folds(new T.CylinderGeometry(0.215, 0.168, 0.52, 64, 10).scale(1.08, 1, 0.82), 0.036),
      ivorySilk,
    )
    torsoMesh.position.y = 0.28
    torsoMesh.castShadow = true
    torsoMesh.receiveShadow = true
    this.torso.add(torsoMesh)

    // Deep-ink-teal tailored martial vest over chest & back with gold-piped spine seam
    const vestMesh = new T.Mesh(
      folds(new T.CylinderGeometry(0.224, 0.176, 0.44, 48, 8).scale(1.08, 1, 0.84), 0.025),
      jadeSilk,
    )
    vestMesh.position.y = 0.295
    vestMesh.castShadow = true
    this.torso.add(vestMesh)
    // Sculpted back dorsal spine trim & bronze back-plate clasp (gives wingsuit-grade equipment detail from rear chase view!)
    detail(this.torso, new T.BoxGeometry(0.065, 0.36, 0.032), armorSteel, 0, 0.31, 0.178)
    detail(this.torso, new T.BoxGeometry(0.022, 0.34, 0.038), antiqueGold, 0, 0.31, 0.184)
    // Diagonal leather sword-baldric strap across chest and back
    piping(
      this.torso,
      [
        [-0.17, 0.52, -0.14],
        [0.02, 0.31, -0.188],
        [0.17, 0.09, -0.11],
        [0.19, 0.11, 0.11],
        [0.01, 0.32, 0.188],
        [-0.17, 0.52, 0.13],
      ],
      0.022,
      matteLeather,
    )

    // Streamlined oval bronze-bound scabbard slung diagonally across back (NOT a square box!)
    const scabbard = new T.Group()
    scabbard.position.set(0.04, 0.21, 0.23)
    scabbard.rotation.set(-0.14, 0, -0.62)
    this.torso.add(scabbard)
    detail(scabbard, new T.CylinderGeometry(0.046, 0.036, 1.36, 14).scale(1.25, 1, 0.65), matteLeather, 0, 0, 0)
    for (const y of [-0.62, -0.15, 0.28, 0.58, 0.67]) {
      detail(scabbard, new T.CylinderGeometry(0.052, 0.048, 0.034, 14).scale(1.28, 1, 0.72), antiqueGold, 0, y, 0)
    }
    const crimson = applyWorldCurvature(new T.MeshStandardMaterial({ color: 0x52181c, roughness: 0.56 }))
    detail(scabbard, createSweptCrossguardGeo(0.115, 0.042, 0.024).rotateX(-Math.PI / 2), antiqueGold, 0, 0.68, 0)
    detail(scabbard, createWrappedHiltGeo(0.21, 0.02).rotateX(Math.PI / 2), crimson, 0, 0.8, 0)
    detail(scabbard, createFacetedPommelGeo(0.032, 0.07).rotateX(-Math.PI / 2), antiqueGold, 0, 0.91, 0)

    // Fitted athletic arms with laminated pauldrons, armored forearm bracers & gloved hands
    for (const side of [-1, 1]) {
      const arm = new T.Group()
      arm.position.set(side * 0.24, 0.485, 0)
      this.torso.add(arm)
      this.arms.push(arm)
      // Upper arm tailored ivory sleeve tapering smoothly into forearm armor bracer
      detail(arm, new T.CylinderGeometry(0.072, 0.062, 0.28, 16), ivorySilk, 0, -0.14, 0)
      detail(arm, new T.CylinderGeometry(0.066, 0.05, 0.24, 16), armorSteel, 0, -0.37, 0)
      detail(arm, new T.TorusGeometry(0.064, 0.008, 6, 16), antiqueGold, 0, -0.26, 0).rotation.x = Math.PI / 2
      detail(arm, new T.TorusGeometry(0.052, 0.008, 6, 16), antiqueGold, 0, -0.47, 0).rotation.x = Math.PI / 2
      // Leather glove & fingers
      const palm = detail(arm, new T.SphereGeometry(0.05, 14, 10), matteLeather, 0, -0.54, 0)
      palm.scale.set(0.68, 1.12, 0.9)
      for (let finger = 0; finger < 4; finger++) {
        const digit = detail(
          arm,
          new T.CapsuleGeometry(0.01, 0.045 - finger * 0.004, 4, 6),
          skinMat,
          -side * 0.014,
          -0.6 + finger * 0.004,
          (finger - 1.5) * 0.02,
        )
        digit.rotation.z = -side * 0.25
      }
      detail(arm, new T.CapsuleGeometry(0.015, 0.04, 4, 6), matteLeather, -side * 0.026, -0.555, -0.04).rotation.z =
        -side * 0.48

      // Laminated 2-tier sculpted obsidian-gold shoulder pauldrons
      for (let tier = 0; tier < 2; tier++) {
        const pauldron = detail(
          this.torso,
          new T.SphereGeometry(0.142 - tier * 0.018, 18, 12, 0, Math.PI * 2, 0, Math.PI * 0.52),
          tier === 0 ? armorSteel : antiqueGold,
          side * (0.225 + tier * 0.018),
          0.515 - tier * 0.042,
          0,
        )
        pauldron.scale.set(1.02, 0.58, 1.16)
        pauldron.rotation.z = -side * (0.34 + tier * 0.14)
      }

      // Sleek crossover lapel piping
      piping(
        this.torso,
        [
          [side * 0.16, 0.55, 0],
          [side * 0.12, 0.49, -0.18],
          [-side * 0.14, 0.15, -0.13],
        ],
        0.022,
        tealCoat,
      )
      piping(
        this.torso,
        [
          [side * 0.155, 0.56, 0],
          [side * 0.11, 0.5, -0.19],
          [-side * 0.147, 0.17, -0.14],
        ],
        0.008,
        antiqueGold,
      )

      // Independent split hip coattails flanking the legs (dynamic wind wave mesh!)
      const tail = new T.Mesh(
        new T.PlaneGeometry(0.24, 0.86, 6, 14),
        applyWorldCurvature(
          new T.MeshStandardMaterial({
            map: side === 1 ? tealCoat.map : whiteRobe.map,
            normalMap: fabricNormal,
            normalScale: new T.Vector2(0.45, 0.45),
            color: side === 1 ? 0x164a52 : 0xcbc2ae,
            side: T.DoubleSide,
            roughness: 0.66,
          }),
          0.05,
        ),
      )
      tail.castShadow = true
      tail.frustumCulled = false
      this.hips.add(tail)
      this.tails.push(tail)
    }

    // Flowing aerodynamic back cape attached at shoulder clasps (signature wingsuit/Xianxia dynamic silhouette!)
    const capeGeo = new T.PlaneGeometry(0.56, 1.24, 12, 18)
    this.cape = new T.Mesh(
      capeGeo,
      applyWorldCurvature(
        new T.MeshStandardMaterial({
          map: tealCoat.map,
          normalMap: fabricNormal,
          normalScale: new T.Vector2(0.55, 0.55),
          color: 0x1a505a,
          side: T.DoubleSide,
          roughness: 0.56,
          metalness: 0.1,
        }),
        0.05,
      ),
    )
    this.cape.castShadow = true
    this.cape.frustumCulled = false
    this.torso.add(this.cape)

    // Waist jade talisman + high armored collar
    const lapis = applyWorldCurvature(
      new T.MeshStandardMaterial({ color: 0x5be0d4, metalness: 0.36, roughness: 0.16 }),
    )
    detail(this.torso, new T.OctahedronGeometry(0.068), lapis, 0, 0.058, -0.195)
    detail(this.torso, new T.CylinderGeometry(0.128, 0.148, 0.12, 24), armorSteel, 0, 0.545, 0)
    detail(this.torso, new T.TorusGeometry(0.132, 0.009, 6, 24), antiqueGold, 0, 0.595, 0).rotation.x = Math.PI / 2

    // --- 4. Sculpted Head, Sharp Martial Features, Crown & Hair ---
    this.head.position.set(0, 0.72, -0.03)
    this.head.scale.setScalar(0.85)
    this.torso.add(this.head)

    const complexion = applyWorldCurvature(
      new T.MeshStandardMaterial({ color: 0xe2ab93, vertexColors: true, roughness: 0.68 }),
      0.03,
    )
    const face = detail(this.head, new T.SphereGeometry(1, 72, 54), complexion, 0, 0, -0.037)
    const skin = face.geometry.getAttribute('position')
    const blush = new T.BufferAttribute(new Float32Array(skin.count * 3), 3)
    for (let i = 0; i < skin.count; i++) {
      const x = skin.getX(i),
        y = skin.getY(i),
        z = skin.getZ(i)
      const front = smoothstep(0.12, 0.82, -z)
      const cheek = Math.exp(-15 * ((Math.abs(x) - 0.52) ** 2 + (y + 0.13) ** 2)) * front
      const socket = Math.exp(-19 * (Math.abs(x) - 0.45) ** 2 - 63 * (y - 0.14) ** 2) * front
      const bridge = Math.exp(-86 * x * x - 9 * (y + 0.08) ** 2)
      const nose = Math.exp(-88 * x * x - 85 * (y + 0.14) ** 2)
      const jaw = smoothstep(0.09, 0.98, -y)
      skin.setXYZ(
        i,
        x * (1 - 0.31 * jaw),
        y,
        z - front * (0.094 * bridge + 0.105 * nose + 0.27 * jaw + 0.04 * cheek - 0.045 * socket),
      )
      const shade =
        0.92 -
        0.24 * front * Math.exp(-72 * x * x - 340 * (y + 0.22) ** 2) -
        0.32 * socket -
        0.18 * jaw -
        0.25 * smoothstep(0.31, 0.77, y)
      blush.setXYZ(i, shade, shade - 0.16 * cheek - 0.09 * socket, shade - 0.11 * cheek)
    }
    face.geometry.setAttribute('color', blush)
    face.geometry.computeVertexNormals()
    face.scale.set(0.133, 0.173, 0.145)

    const hair = detail(this.head, new T.SphereGeometry(1, 28, 20), hairMat, 0, 0.046, 0.035)
    hair.scale.set(0.154, 0.195, 0.15)
    const fringe = detail(
      this.head,
      new T.SphereGeometry(1, 32, 14, 0, Math.PI * 2, 0, 1.22),
      hairMat,
      0,
      0.029,
      -0.014,
    )
    fringe.scale.set(0.15, 0.188, 0.175)
    const sheen = applyWorldCurvature(new T.MeshStandardMaterial({ color: 0x263345, roughness: 0.28 }), 0.02)
    const ivory = applyWorldCurvature(new T.MeshStandardMaterial({ color: 0xf3e4d5 }), 0.02)
    const iris = applyWorldCurvature(new T.MeshStandardMaterial({ color: 0x3b2318, roughness: 0.22 }), 0.01)

    const lock = (points: number[][], width: number, mat: T.Material, moving: boolean) => {
      const root = new T.Vector3(...points[0])
      const curve = new T.CatmullRomCurve3(points.map((p) => new T.Vector3(...p).sub(root)))
      const geo = new T.TubeGeometry(curve, 16, width, 6, false)
      const pos = geo.getAttribute('position')
      for (let i = 0; i <= 16; i++) {
        const center = curve.getPointAt(i / 16)
        for (let j = 0; j < 7; j++) {
          const k = i * 7 + j
          const q = new T.Vector3().fromBufferAttribute(pos, k).lerp(center, (i / 16) ** 1.56 * 0.98)
          pos.setXYZ(k, q.x, q.y, q.z)
        }
      }
      geo.computeVertexNormals()
      const part = detail(this.head, geo, mat, root.x, root.y, root.z)
      if (moving) this.locks.push(part)
    }

    for (const side of [-1, 1]) {
      lock(
        [
          [side * 0.022, 0.051, -0.175],
          [side * 0.065, 0.062, -0.157],
          [side * 0.105, 0.064, -0.124],
        ],
        0.0065,
        hairMat,
        false,
      )
      const eye = detail(this.head, new T.SphereGeometry(1, 20, 12), ivory, side * 0.058, 0.014, -0.164)
      eye.scale.set(0.032, 0.012, 0.007)
      eye.rotation.y = -side * 0.45
      eye.rotation.z = side * 0.115
      lock(
        [
          [side * 0.026, 0.015, -0.18],
          [side * 0.058, 0.026, -0.17],
          [side * 0.088, 0.024, -0.148],
          [side * 0.101, 0.031, -0.134],
        ],
        0.004,
        hairMat,
        false,
      )
      detail(this.head, new T.SphereGeometry(0.011, 14, 10), iris, side * 0.055, 0.014, -0.172)
      detail(this.head, new T.SphereGeometry(0.007, 10, 8), hairMat, side * 0.055, 0.015, -0.179)
      detail(this.head, new T.SphereGeometry(0.0028, 8, 6), ivory, side * 0.055 - 0.003, 0.019, -0.185)
      for (let k = 0; k < 5; k++) {
        const w = k * 0.008
        lock(
          [
            [side * (0.021 + w), 0.17, -0.097],
            [side * (0.092 + w), 0.103, -0.151 + w],
            [side * (0.112 + w), 0.009, -0.127 + w * 1.6],
            [side * (0.14 + w), -0.16 - k * 0.038, -0.076 + w * 6],
          ],
          k % 2 ? 0.005 : 0.014,
          k % 2 ? sheen : hairMat,
          true,
        )
      }
      for (let k = 0; k < 3; k++) {
        const d = k * 0.013
        lock(
          [
            [-0.026, 0.175, -0.094],
            [side * (0.012 + d), 0.113, -0.17],
            [side * (0.06 + d), 0.086, -0.163 + d],
            [side * (0.085 + d), 0.044 - d, -0.146 + d],
          ],
          k === 1 ? 0.005 : 0.014,
          k === 1 ? sheen : hairMat,
          true,
        )
      }
      detail(this.head, new T.SphereGeometry(0.027, 12, 10), skinMat, side * 0.13, -0.013, 0).scale.y = 1.45
      detail(this.head, new T.OctahedronGeometry(0.018), lapis, side * 0.134, -0.072, 0).scale.y = 2
    }
    const lips = applyWorldCurvature(new T.MeshStandardMaterial({ color: 0x994b44, roughness: 0.58 }), 0.02)
    piping(
      this.head,
      [
        [-0.029, -0.062, -0.178],
        [-0.009, -0.063, -0.184],
        [0, -0.064, -0.185],
        [0.009, -0.063, -0.184],
        [0.029, -0.062, -0.178],
      ],
      0.0038,
      lips,
    )
    const bun = detail(this.head, new T.SphereGeometry(0.09, 18, 16), hairMat, 0, 0.237, 0.083)
    bun.scale.y = 1.18
    detail(this.head, new T.CylinderGeometry(0.082, 0.098, 0.064, 8), armorSteel, 0, 0.218, 0.08)
    detail(this.head, new T.TorusGeometry(0.088, 0.009, 6, 8), antiqueGold, 0, 0.242, 0.08).rotation.x = Math.PI / 2
    detail(this.head, new T.CylinderGeometry(0.008, 0.009, 0.36, 12), antiqueGold, 0, 0.258, 0.085).rotation.z = 1.39

    this.ribbons = [
      makeClothRibbon(this.head, 8, 0x101724),
      makeClothRibbon(this.head, 9, 0xc82416),
      makeClothRibbon(this.head, 9, 0xc82416),
    ]

    this.trailMain = createFluidTrail(scene, 23, 0x56f9ef)

    // Soft feathered radial-gradient particle texture
    const pCanvas = document.createElement('canvas')
    pCanvas.width = pCanvas.height = 64
    const pCtx = pCanvas.getContext('2d')!
    const grad = pCtx.createRadialGradient(32, 32, 2, 32, 32, 30)
    grad.addColorStop(0, 'rgba(255,255,255,1)')
    grad.addColorStop(0.45, 'rgba(255,255,255,0.65)')
    grad.addColorStop(1, 'rgba(255,255,255,0)')
    pCtx.fillStyle = grad
    pCtx.fillRect(0, 0, 64, 64)
    const pTex = new T.CanvasTexture(pCanvas)
    const pGeo = new T.PlaneGeometry(0.42, 0.42)
    const sparkMat = applyWorldCurvature(
      new T.MeshBasicMaterial({
        map: pTex,
        color: new T.Color(0xffd56b).multiplyScalar(2.6),
        transparent: true,
        depthWrite: false,
        blending: T.AdditiveBlending,
        side: T.DoubleSide,
      }),
      0,
    )
    const sprayMat = applyWorldCurvature(
      new T.MeshBasicMaterial({
        map: pTex,
        color: 0xeefcff,
        transparent: true,
        opacity: 0.29,
        depthWrite: false,
        side: T.DoubleSide,
      }),
      0,
    )
    for (let i = 0; i < 112; i++) {
      const isWater = i >= 76
      const mesh = new T.Mesh(pGeo, isWater ? sprayMat : sparkMat)
      mesh.visible = false
      scene.add(mesh)
      this.sparks.push({ mesh, vel: new T.Vector3(), life: 0, isWater })
    }

    // --- 5. First-Person "剑锋视角 (Blade View)": Forged Xuan-Iron Greatsword Underfoot ---
    this.fpSwordGroup.position.set(0, -0.54, -1.04)
    this.bladeViewRoot.add(this.fpSwordGroup)
    const fpBlade = new T.Mesh(createSculptedJianGeo(3.2, 0.26, 0.042), fpBladeMetal)
    fpBlade.position.set(0, 0.03, -1.2)
    fpBlade.rotation.x = 0.05
    const fpFuller = new T.Mesh(createSculptedJianGeo(2.4, 0.11, 0.048), fpArmorMat)
    fpFuller.position.set(0, 0.034, -1.06)
    fpFuller.rotation.x = 0.05
    const fpSpine = new T.Mesh(new T.BoxGeometry(0.034, 0.018, 2.05), fpGoldMat)
    fpSpine.position.set(0, 0.062, -1.16)
    fpSpine.rotation.x = 0.05
    const fpGuard = new T.Mesh(createSweptCrossguardGeo(0.36, 0.14, 0.038), fpArmorMat)
    fpGuard.name = 'swept-crossguard'
    fpGuard.position.set(0, 0.008, -0.11)
    const fpGuardTrim = new T.Mesh(createSweptCrossguardGeo(0.3, 0.1, 0.026), fpGoldMat)
    fpGuardTrim.position.set(0, 0.024, -0.11)
    const fpCore = new T.Mesh(new T.OctahedronGeometry(0.052, 0), fpGlowMat)
    fpCore.scale.set(1.1, 0.55, 1.3)
    fpCore.position.set(0, 0.048, -0.11)
    for (const side of [-1, 1]) {
      const rail = new T.Mesh(new T.BoxGeometry(0.014, 0.014, 1.72), fpGlowMat)
      rail.position.set(side * 0.215, 0.038, -1.16)
      rail.rotation.set(0.05, side * -0.055, 0)
      this.fpSwordGroup.add(rail)
    }
    const fpAura = new T.Mesh(new T.SphereGeometry(0.14, 10, 8), fpGlowMat)
    fpAura.scale.set(1.85, 0.1, 9.2)
    fpAura.position.set(0, 0.015, -1.24)
    fpAura.rotation.x = 0.05
    this.fpSwordGroup.add(fpBlade, fpFuller, fpSpine, fpGuard, fpGuardTrim, fpCore, fpAura)
  }

  private emitParticles(origin: T.Vector3, count: number, isWater: boolean) {
    let spawned = 0
    for (const s of this.sparks) {
      if (s.life > 0 || s.isWater !== isWater) continue
      s.mesh.position.copy(origin)
      if (isWater) {
        const side = Math.random() < 0.5 ? -1 : 1
        s.vel.set(side * (1 + Math.random() * 4), 1.5 + Math.random() * 2.5, (Math.random() - 0.5) * 4)
        s.life = 0.32 + Math.random() * 0.25
      } else {
        s.vel.set((Math.random() - 0.5) * 14, 3 + Math.random() * 9, (Math.random() - 0.5) * 14)
        s.life = 0.26 + Math.random() * 0.24
      }
      s.mesh.visible = true
      if (++spawned >= count) break
    }
  }

  update(snap: SimSnapshot, spline: Spline3D, view: CameraView, events: SimEvent[], dt: number, time: number) {
    const f = spline.sampleAtInto(snap.s, this.scratchSample)
    const isChase = view === 'chase' || snap.phase === 'finish'
    this.worldRoot.visible = isChase
    this.bladeViewRoot.visible = !isChase

    const reset = snap.runId !== this.lastRunId || this.worldRoot.position.distanceToSquared(snap.pos) > 144
    if (reset) {
      for (const sp of this.sparks) {
        sp.life = 0
        sp.mesh.visible = false
      }
      this.lastRunId = snap.runId
      this.hipDisp = this.hipVel = 0
      const p0 = new T.Vector3(snap.pos.x, snap.pos.y, snap.pos.z)
      this.trailHistory.forEach((pt) => pt.copy(p0))
    }

    if (events.some((e) => e.type === 'touchdown' || e.type === 'hard_impact')) {
      this.hipVel = -3.4
    }
    const stepDt = clamp(dt, 0, 0.05)
    const acc = -220 * this.hipDisp - 18 * this.hipVel
    this.hipVel += acc * stepDt
    this.hipDisp = clamp(this.hipDisp + this.hipVel * stepDt, -0.25, 0.1)

    this.worldRoot.position.set(snap.pos.x, snap.pos.y, snap.pos.z)
    const settling = clamp((snap.s - (spline.spec.ark.deck - 20)) / 20)
    this.worldRoot.position.addScaledVector(f.up, -0.96 * settling)
    this.tmpNegT.copy(f.tangent).negate()
    this.basis.makeBasis(f.right, f.up, this.tmpNegT)
    this.targetQuat.setFromRotationMatrix(this.basis)
    if (reset || stepDt <= 0) this.curQuat.copy(this.targetQuat)
    else this.curQuat.slerp(this.targetQuat, 1 - Math.exp(-12 * stepDt))
    this.worldRoot.quaternion.copy(this.curQuat)

    // Enhanced aerodynamic dive tuck on steep plunges (-60 deg) & 250-330 km/h high-speed sprints!
    const speedTuck = clamp((snap.speed - 24) / 56)
    const diveFactor = clamp((-f.pitch - 0.35) / 0.72)
    const crouch = clamp(
      speedTuck * 0.48 +
        diveFactor * 0.34 +
        (snap.onDeck ? 0.44 * clamp(snap.speed / 20) : 0) +
        (snap.carving ? 0.36 : 0) -
        this.hipDisp * 2.2,
      0,
      1,
    )
    this.rollGroup.rotation.z = -snap.lean * 0.86
    this.rollGroup.rotation.x = snap.pitchOffset - speedTuck * 0.16 - diveFactor * 0.12
    this.hips.position.y = 0.73 - crouch * 0.25 + this.hipDisp
    this.torso.rotation.x = -0.18 - crouch * 0.62

    // Solve both 32 cm athletic leg segments from staggered boots to hips
    for (let i = 0; i < 2; i++) {
      const height = this.hips.position.y - 0.26
      const offset = i ? -0.24 : 0.24
      const knee = Math.acos(clamp(Math.hypot(height, offset) / 0.64))
      this.shins[i].rotation.x = Math.atan2(offset, height) - knee
      this.thighs[i].rotation.x = 2 * knee
    }
    this.arms.forEach((arm, i) => {
      const side = i ? 1 : -1
      // Sweep arms slightly outward & back during steep dives for wingsuit balance silhouette
      arm.rotation.z = side * (0.42 + diveFactor * 0.34 + (snap.airborne ? 0.42 : 0) + Math.abs(snap.lean) * 0.38)
      arm.rotation.x = (i ? 0.44 : -0.28) + diveFactor * 0.42 - crouch * 0.4
    })

    const auraScale = snap.surging ? 1.85 + 0.15 * Math.sin(time * 28) : 0.54 + speedTuck * 0.4
    this.surgeAura.scale.set(0.78 * auraScale, 0.22 * auraScale, 3.4 * auraScale)
    ;(this.surgeAura.material as T.MeshBasicMaterial).color
      .setHex(snap.surging ? 0xffd266 : 0x52f9ef)
      .multiplyScalar(snap.surging ? 2.8 : 2.1)

    this.head.rotation.x = 0.14 + crouch * 0.46
    this.head.rotation.y = snap.onDeck ? -0.34 : -snap.lean * 0.32
    this.locks.forEach((lock, i) => {
      const gust = Math.sin(time * (5 + i * 0.2) + i * 1.8)
      lock.rotation.x = -(0.06 + 0.24 * speedTuck) * (1 + 0.42 * gust)
      lock.rotation.z = 0.025 * gust - snap.lean * 0.12
    })

    // Dynamic aerodynamic back cape streaming cleanly behind shoulders (compensates torso pitch so it never sticks up sideways!)
    const windSpeed = clamp(snap.speed / 34, 0.45, 2.5)
    const torsoTilt = -this.torso.rotation.x
    const cPitch = Math.cos(torsoTilt)
    const sPitch = Math.sin(torsoTilt)
    const capePos = this.cape.geometry.getAttribute('position')
    for (let i = 0; i < capePos.count; i++) {
      const row = Math.floor(i / 13)
      const col = i % 13
      const u = row / 18 // 0 = shoulder clasp, 1 = trailing hem
      const v = col / 12 - 0.5 // -0.5 .. +0.5 across cape width
      const flutter =
        Math.sin(u * 13 - time * (11 * windSpeed) + v * 5.0) * 0.052 +
        Math.cos(u * 23 - time * (17 * windSpeed) - v * 6.5) * 0.02
      const spread = 0.34 + u * (0.28 + speedTuck * 0.1)
      const x = v * spread - snap.lean * u * 0.18 + flutter * u * 0.3
      // Compute upright world-relative drape, then rotate into pitched torso space so cape streams cleanly backward!
      const drapeBack = u * (0.36 + speedTuck * 0.72 + diveFactor * 0.24)
      const drapeDrop = -(0.88 - speedTuck * 0.36 - diveFactor * 0.16) * u + flutter * u * 0.75
      const y = 0.52 + drapeDrop * cPitch - drapeBack * sPitch
      const z = 0.16 + drapeDrop * sPitch + drapeBack * cPitch
      capePos.setXYZ(i, x, y, z)
    }
    capePos.needsUpdate = true
    this.cape.geometry.computeVertexNormals()

    // Independent split hip coattails fluttering cleanly outside the legs (clamped above sword blade surface!)
    const minTailY = -(this.hips.position.y - 0.26)
    this.tails.forEach((tail, j) => {
      const pos = tail.geometry.getAttribute('position')
      for (let i = 0; i < pos.count; i++) {
        const u = Math.floor(i / 7) / 14,
          v = (i % 7) / 6 - 0.5
        const gust = Math.sin(u * 10 - time * (9 * windSpeed) + j * 1.7)
        const side = j ? 1 : -1
        const rawY = -0.44 * u - 0.06 * u * u + 0.06 * u * gust + speedTuck * 0.14 * u
        pos.setXYZ(
          i,
          side * (0.17 + u * 0.13 + u * 0.04 * gust) + v * (0.16 + u * 0.06),
          Math.max(minTailY, rawY),
          0.11 + u * (0.34 + speedTuck * 0.44) + 0.025 * Math.sin(v * 9 + time * 4),
        )
      }
      pos.needsUpdate = true
      tail.geometry.computeVertexNormals()
    })

    // Crimson hair & silk ribbons fluttering smoothly
    this.ribbons.forEach((pos, j) => {
      const side = j === 0 ? 0 : j === 1 ? -1 : 1
      const segs = j === 0 ? 8 : 9
      for (let i = 0; i <= segs; i++) {
        const u = i / segs
        const wave = Math.sin(time * (13 * windSpeed) - u * 6.5 + j * 1.4)
        const dx = u * (side * (0.34 + j * 0.05) - snap.lean * 0.52 + wave * 0.11)
        const dy = 0.22 + u * (wave * 0.1 - 0.24 + speedTuck * 0.18)
        const z = 0.16 + u * (j === 0 ? 0.88 : 1.38)
        const w = (j === 0 ? 0.078 : 0.042) * (1 - 0.7 * u * u)
        pos.setXYZ(i * 2, dx - w, dy - w * 0.5, z)
        pos.setXYZ(i * 2 + 1, dx + w, dy + w * 0.5, z)
      }
      pos.needsUpdate = true
    })

    // Update fluid FBM sword-qi ribbon trail
    this.tmpTail.copy(this.worldRoot.position).addScaledVector(f.up, 0.14)
    if (this.tmpTail.distanceTo(this.trailHistory[0]) > 0.32 || snap.phase === 'home') {
      for (let i = this.trailHistory.length - 1; i > 0; i--) this.trailHistory[i].copy(this.trailHistory[i - 1])
      this.trailHistory[0].copy(this.tmpTail)
    }
    this.trailMain.mesh.visible = isChase && snap.speed > 2
    this.trailMain.mat.uniforms.uColor.value.setHex(snap.surging ? 0xffd56b : 0x56f9ef)
    this.trailMain.mat.uniforms.uOpacity.value = snap.surging ? 0.92 : 0.45 + speedTuck * 0.3
    const pos = this.trailMain.pos
    for (let i = 0; i < this.trailHistory.length; i++) {
      const pt = this.trailHistory[i]
      const w = (0.28 + (snap.surging ? 0.22 : 0)) * (1 - i / this.trailHistory.length)
      pos.setXYZ(i * 2, pt.x - f.right.x * w, pt.y - f.right.y * w, pt.z - f.right.z * w)
      pos.setXYZ(i * 2 + 1, pt.x + f.right.x * w, pt.y + f.right.y * w, pt.z + f.right.z * w)
    }
    pos.needsUpdate = true

    if (!isChase) {
      const vib = Math.sin(time * 38) * 0.003 * speedTuck
      this.fpSwordGroup.position.set(
        -snap.lean * 0.1,
        -0.52 + this.hipDisp * 0.2 + vib + (snap.surging ? 0.03 : 0),
        -1.06 - (snap.surging ? 0.09 : 0),
      )
      this.fpSwordGroup.rotation.set(
        snap.pitchOffset * 0.5 + (snap.airborne ? -0.06 : 0),
        -snap.lean * 0.18,
        -snap.lean * 0.36,
      )
    }

    if (events.some((e) => e.type === 'wall_scrape' || e.type === 'hard_impact')) {
      this.emitParticles(this.worldRoot.position, 10, false)
    }
    if (snap.onDeck && stepDt > 0 && snap.speed > 1) {
      this.emitParticles(this.tmpTail, 3, false)
      this.emitParticles(this.tmpTail, 2, true)
    }
    if (snap.phase === 'run' && snap.overWater && snap.altitude < 1.6 && stepDt > 0) {
      this.emitParticles(this.tmpTail, 2, true)
    }
    this.streaks.visible = snap.onDeck && snap.speed > 1
    if (this.streaks.visible) {
      const pose = this.streakPose
      for (let i = 0; i < this.streaks.count; i++) {
        const u = (time * (1.2 + (i % 8) * 0.08) + i * 0.618) % 1
        const side = i % 2 ? 1 : -1
        const length = u * Math.min(19, snap.speed * 0.72)
        pose.position
          .copy(this.tmpTail)
          .addScaledVector(f.tangent, -0.45 - length)
          .addScaledVector(f.right, side * (0.1 + u * (1.1 + Math.sin(i * 327))))
        pose.position.y += u * (1 - u) * (0.6 + (i % 7) * 0.52)
        pose.rotation.set(1.57 + 0.18 * (u - 0.5), side * 0.075, 0, 'YXZ')
        pose.scale.set(1 - u, 0.09 + (1 - u) * snap.speed * 0.019, 1 - u)
        pose.updateMatrix()
        this.streaks.setMatrixAt(i, pose.matrix)
      }
      this.streaks.instanceMatrix.needsUpdate = true
    }
    for (const sp of this.sparks) {
      if (sp.life <= 0) continue
      sp.life -= stepDt
      if (sp.life <= 0) {
        sp.mesh.visible = false
        continue
      }
      sp.vel.y -= (sp.isWater ? 14 : 26) * stepDt
      sp.mesh.position.addScaledVector(sp.vel, stepDt)
      sp.mesh.quaternion.copy(this.camera.quaternion)
      if (snap.onDeck && !sp.isWater) {
        sp.mesh.scale.set(sp.life * 0.24, sp.life * 2.4, 1)
        sp.mesh.rotateZ(Math.atan2(sp.vel.x, snap.speed + sp.vel.z))
      } else sp.mesh.scale.setScalar(sp.life * (sp.isWater ? 3.2 : 2.2))
    }
  }

  dispose() {
    if (this.disposed) return
    this.disposed = true
    const maps = new Set<T.Texture>([
      this.gearMaps.fabricNormal,
      this.gearMaps.damascusNormal,
      this.gearMaps.leatherNormal,
    ])
    const geos = new Set<T.BufferGeometry>()
    const mats = new Set<T.Material>()
    const collect = (root: T.Object3D) => {
      root.traverse((o) => {
        if (o instanceof T.InstancedMesh) o.dispose()
        if (o instanceof T.Mesh) {
          geos.add(o.geometry)
          const ms = Array.isArray(o.material) ? o.material : [o.material]
          ms.forEach((m) => {
            mats.add(m)
            if (m.map) maps.add(m.map)
            if ('normalMap' in m && m.normalMap) maps.add(m.normalMap as T.Texture)
          })
        }
      })
    }
    collect(this.streaks)
    this.scene.remove(this.streaks)
    collect(this.worldRoot)
    collect(this.bladeViewRoot)
    collect(this.trailMain.mesh)
    this.sparks.forEach((s) => {
      geos.add(s.mesh.geometry)
      const mat = s.mesh.material as T.MeshBasicMaterial
      if (mat.map) maps.add(mat.map)
      mats.add(mat)
      this.scene.remove(s.mesh)
    })
    maps.forEach((m) => m.dispose())
    geos.forEach((g) => g.dispose())
    mats.forEach((m) => m.dispose())
    this.scene.remove(this.worldRoot)
    this.scene.remove(this.trailMain.mesh)
    this.camera.remove(this.bladeViewRoot)
  }
}
