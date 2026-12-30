import * as T from 'three'
import { createEmptySample, type Spline3D } from '../core/spline3d'
import { applyWorldCurvature, worldUniforms } from './curvatureShader'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'

function craneGeometry() {
  const pieces: T.BufferGeometry[] = []
  function plumage(geo: T.BufferGeometry, tint: number, wing = 0) {
    const g = geo.index ? geo.toNonIndexed() : geo
    const pos = g.getAttribute('position')
    const col = new T.Color(tint)
    const colors = new T.BufferAttribute(new Float32Array(pos.count * 3), 3)
    const weights = new T.BufferAttribute(new Float32Array(pos.count), 1)
    for (let i = 0; i < pos.count; i++) {
      colors.setXYZ(i, col.r, col.g, col.b)
      weights.setX(i, wing ? Math.abs(pos.getX(i)) : 0)
    }
    g.setAttribute('color', colors)
    g.setAttribute('flap', weights)
    pieces.push(g)
  }
  const ivory = 0xfff6df,
    ink = 0x222632
  plumage(new T.SphereGeometry(0.19, 12, 8).scale(1, 0.85, 2.7), ivory)
  const neck = new T.CatmullRomCurve3([
    new T.Vector3(0, 0, -0.26),
    new T.Vector3(0, 0.12, -0.66),
    new T.Vector3(0, 0.16, -1),
  ])
  plumage(new T.TubeGeometry(neck, 8, 0.057, 7), ink)
  plumage(new T.SphereGeometry(0.1, 10, 6).translate(0, 0.18, -1), ivory)
  plumage(new T.SphereGeometry(0.063, 8, 5).translate(0, 0.244, -1.026), 0xd93217)
  plumage(new T.ConeGeometry(0.045, 0.32, 7).rotateX(-Math.PI / 2).translate(0, 0.17, -1.22), 0xda9b43)
  for (const side of [-1, 1]) {
    plumage(new T.CylinderGeometry(0.014, 0.01, 0.81, 5).rotateX(Math.PI / 2).translate(side * 0.05, 0, 0.72), ink)
    for (let j = 0; j < 14; j++) {
      const t = j / 14
      const feather = new T.SphereGeometry(1, 7, 4)
        .scale(0.157, 0.037, 0.42 - 0.15 * t)
        .rotateY(side * (0.15 + 0.6 * t))
        .translate(side * (0.09 + t * 1.34), 0.18 * Math.sin(t * 4), t * 0.22)
      plumage(feather, j > 9 ? ink : ivory, 1)
    }
  }
  const geo = mergeGeometries(pieces)
  pieces.forEach((piece) => piece.dispose())
  return geo
}

export function spiritCraneGuide(root: T.Group, spline: Spline3D) {
  const material = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, emissive: 0x39312a })
  material.onBeforeCompile = (shader) => {
    shader.uniforms.time = worldUniforms.uTime
    shader.vertexShader =
      'attribute float flap; uniform float time;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `
        #include <begin_vertex>
        float phase = time * 5. - flap * .74;
        #ifdef USE_INSTANCING
          phase += instanceMatrix[3].x;
        #endif
        transformed.y += sin(phase)*flap*.57;
        transformed.x *= 1. - .17*sin(phase)*sin(phase)*step(.01,flap);
      `,
      )
  }
  applyWorldCurvature(material, 0)
  material.customProgramCacheKey = () => 'crane'
  const geo = craneGeometry()
  const guide = new T.Mesh(geo, material)
  const flock = new T.InstancedMesh(geo, material, 45)
  flock.frustumCulled = false
  guide.scale.setScalar(1.48)
  root.add(guide, flock)
  const silk = new T.MeshBasicMaterial({ side: T.DoubleSide, transparent: true, depthWrite: false })
  silk.onBeforeCompile = (sh) => {
    sh.uniforms.time = worldUniforms.uTime
    sh.vertexShader =
      'varying vec2 silkUV;\n' +
      sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nsilkUV=uv;')
    sh.fragmentShader =
      'varying vec2 silkUV; uniform float time;\n' +
      sh.fragmentShader.replace(
        '#include <color_fragment>',
        `
      float t = silkUV.y * 16. + time * 3.;
      float fbm = .55*oNoise(vec2(t, silkUV.x))+.28*oNoise(vec2(t*2.,silkUV.x*3.))+.17*oNoise(vec2(t*5.,0.));
      float edge = abs(silkUV.x-.5);
      float gold = smoothstep(.39,.46,edge)+.46*pow(fbm,4.);
      diffuseColor = vec4(mix(vec3(1.48,.023,.006),vec3(4.,1.76,.18),gold),
        smoothstep(.0,.37,silkUV.y+fbm*.1));
    `,
      )
  }
  applyWorldCurvature(silk, 0.01)
  silk.customProgramCacheKey = () => 'guideSilk'
  const ribbon = new T.Mesh(new T.PlaneGeometry(1, 1, 1, 52), silk)
  const pos = ribbon.geometry.getAttribute('position')
  ribbon.frustumCulled = false
  root.add(ribbon)
  const f = createEmptySample(),
    dummy = new T.Object3D()
  const p = new T.Vector3()
  return (time: number, s: number) => {
    flock.visible = s > 260 && s < 1490
    if (flock.visible) {
      for (let i = 0; i < 45; i++) {
        const a = time * (0.39 + 0.025 * (i % 7)) + i * 2.4
        const craneS = 683 + (i % 15) * 27 + Math.cos(a) * 18
        spline.sampleAtInto(craneS, f)
        // When a sheer cliff wall borders one side (e.g. Plunge Act 2 left wall), shift the circling flock
        // cleanly out over the open bay so zero cranes ever clip into solid cliff rock (P1-01!).
        const sw = spline.singleWallAt(craneS)
        const lat = sw
          ? -sw.side * (15 + (i % 7) * 1.8 + Math.sin(a) * 6.5)
          : Math.sin(a) * (7 + (i % 8))
        dummy.position.copy(f.pos).addScaledVector(f.right, lat)
        dummy.position.y += 4 + (i % 11) * 1.56 + 2 * Math.sin(a * 2)
        dummy.rotation.set(0, -a - Math.PI / 2, -0.32)
        dummy.updateMatrix()
        flock.setMatrixAt(i, dummy.matrix)
      }
      flock.instanceMatrix.needsUpdate = true
    }
    guide.visible = ribbon.visible = s < spline.spec.ark.deck
    if (!guide.visible) return
    for (let i = 0; i <= 52; i++) {
      const u = i / 52,
        wave = time * 4 - u * 11
      spline.sampleAtInto(s + 42 - 25 * u, f)
      p.copy(f.pos)
        .addScaledVector(f.up, 2.6 + 0.33 * Math.sin(wave) + 0.17 * Math.cos(wave * 1.9))
        .addScaledVector(f.right, 0.58 * Math.sin(wave * 0.8) * u)
      if (i === 0) {
        guide.position.copy(p)
        guide.rotation.set(f.pitch, -f.yaw, -f.bank, 'YXZ')
      }
      const w = 0.29 * (1 - u * 0.83)
      for (const side of [-1, 1])
        pos.setXYZ(2 * i + (side + 1) / 2, p.x + side * w * Math.cos(wave), p.y + side * w, p.z)
    }
    pos.needsUpdate = true
  }
}
