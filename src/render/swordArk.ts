import * as T from 'three'
import type { Spline3D } from '../core/spline3d'
import { applyWorldCurvature } from './curvatureShader'
import type { PBRTextureSet } from './pbrTextures'

export function buildSwordArk(root: T.Group, spline: Spline3D, tex: PBRTextureSet) {
  const { deck, length, width } = spline.spec.ark
  const group = new T.Group()
  group.position.copy(spline.sampleAt(deck).pos)
  root.add(group)
  const metal = (color: number, metalness = 0.7, roughness = 0.33) =>
    applyWorldCurvature(new T.MeshStandardMaterial({ color, metalness, roughness, side: T.DoubleSide }))
  const glow = (color: number, strength: number) =>
    applyWorldCurvature(
      new T.MeshBasicMaterial({ color: new T.Color(color).multiplyScalar(strength), side: T.DoubleSide }),
      0,
    )
  const bronze = metal(0x5f4231),
    gilt = metal(0xebb458),
    red = metal(0xa42717, 0.32)
  const tile = metal(0x124146, 0.56),
    jade = metal(0x368582, 0.35)
  const goldLight = glow(0xffad46, 4),
    light = glow(0xffe397, 1.85)
  const add = (geo: T.BufferGeometry, m: T.Material, x: number, y: number, z: number) => {
    const mesh = new T.Mesh(geo, m)
    mesh.position.set(x, y, z)
    mesh.castShadow = mesh.receiveShadow = true
    group.add(mesh)
    return mesh
  }

  // Batch the rail posts, carved trim and window grilles by finish.
  const batches = new Map<T.Material, T.Matrix4[]>()
  const dummy = new T.Object3D()
  function beam(m: T.Material, x: number, y: number, z: number, w: number, h: number, d: number, angle = 0) {
    dummy.position.set(x, y, z)
    dummy.rotation.set(0, angle, 0)
    dummy.scale.set(w, h, d)
    dummy.updateMatrix()
    if (!batches.has(m)) batches.set(m, [])
    batches.get(m)!.push(dummy.matrix.clone())
  }
  // Loft the bronze keel from a narrow stem to a broad stern.
  const half = width / 2
  // The full 28 m landing strip is usable from the bow through the braking mark.
  const outline = (u: number) => half * Math.min(1, 0.47 + (1 - u) * 6)
  const hull = new T.PlaneGeometry(1, 1, 8, 60)
  const hp = hull.getAttribute('position')
  for (let i = 0; i <= 60; i++)
    for (let j = 0; j <= 8; j++) {
      const u = i / 60,
        a = ((j - 4) * Math.PI) / 8
      hp.setXYZ(
        i * 9 + j,
        outline(u) * Math.sin(a),
        -Math.cos(a) * (6 + 4 * Math.sin(u * Math.PI)) - 0.07,
        -u * length,
      )
    }
  hull.computeVertexNormals()
  add(hull, bronze, 0, 0, 0)
  // Seal both keel sections at the stem and stern.
  for (const [z, radius] of [
    [0, outline(0)],
    [-length, outline(1)],
  ]) {
    const face = new T.CircleGeometry(1, 32, Math.PI, Math.PI).scale(radius, 6, 1)
    add(face, bronze, 0, -0.065, z)
    beam(gilt, 0, -0.2, z, radius * 2, 0.22, 0.2)
    beam(jade, 0, -0.8, z, radius * 1.85, 0.6, 0.22)
    add(new T.OctahedronGeometry(1.2), gilt, 0, -2.1, z).scale.set(0.6, 1.55, 0.55)
  }
  const floor = new T.PlaneGeometry(1, 1, 1, 60)
  const fp = floor.getAttribute('position')
  for (let i = 0; i <= 60; i++)
    for (let j = 0; j < 2; j++) fp.setXYZ(2 * i + j, (2 * j - 1) * outline(i / 60), 0, (-length * i) / 60)
  floor.computeVertexNormals()
  const wet = new T.MeshStandardMaterial({
    metalness: 0.52,
    roughness: 0.15,
    side: T.DoubleSide,
    envMapIntensity: 1.45,
  })
  wet.onBeforeCompile = (sh) => {
    sh.uniforms.seams = { value: tex.cliffColor }
    sh.uniforms.ripple = { value: tex.waterNormal }
    sh.fragmentShader =
      'uniform sampler2D seams, ripple;\n' +
      sh.fragmentShader
        .replace(
          '#include <map_fragment>',
          `
        vec2 q = vOdysseyWorldP.xz;
        vec2 seam = abs(fract(q/vec2(2.,4.))-.5);
        float joint = smoothstep(.487,.5,max(seam.x,seam.y));
        float vein = texture2D(seams,q*.12).g;
        diffuseColor.rgb = vec3(.065,.189,.18)*(.62+vein)*(1.-.7*joint);
        vec2 rip = texture2D(ripple,q*.14).xy-.5;
        float puddle = smoothstep(.32,.64,oNoise(q*.48)+.18*rip.x);
      `,
        )
        .replace(
          '#include <normal_fragment_maps>',
          'normal=normalize(normal+mat3(viewMatrix)*vec3(rip.x,0.,rip.y)*.21);',
        )
        .replace(
          '#include <roughnessmap_fragment>',
          '#include <roughnessmap_fragment>\nroughnessFactor=.12+.32*puddle;',
        )
  }
  applyWorldCurvature(wet, 0.32)
  wet.customProgramCacheKey = () => 'wetDeck'
  add(floor, wet, 0, 0, 0)
  for (const side of [-1, 1]) {
    for (let i = 0; i < 60; i++) {
      const a = outline(i / 60),
        b = outline((i + 1) / 60)
      const z = -2 * i - 1
      const sternZone = z <= -82
      const x = side * ((a + b) * 0.5 + (sternZone ? 1.55 : 0.74))
      const yaw = -side * Math.atan2(b - a, 2)
      const d = Math.hypot(b - a, 2) + 0.05
      beam(bronze, side * ((a + b) * 0.5 + 0.36), -0.63, z, 1.24, 1.32, d, yaw)
      beam(gilt, side * ((a + b) * 0.5 + 0.36), -0.1, z, 1.28, 0.18, d, yaw)
      beam(jade, side * ((a + b) * 0.5 + 0.74), -0.92, z, 0.74, 0.34, d, yaw)
      if (sternZone) {
        // Grand crimson balustrades & tall lanterns frame the stern promenade and twin pavilions well outside the 28 m deck.
        beam(red, x, 0.58, z, 0.2, 1.28, 0.21)
        beam(gilt, x, 1.24, z, 0.31, 0.16, 0.31)
        beam(red, x, 1.07, z, 0.19, 0.19, d, yaw)
        beam(gilt, x, 0.42, z, 0.12, 0.09, d, yaw)
        if (i % 4 === 1) {
          beam(red, x, 1.93, z, 0.14, 1.6, 0.14)
          beam(goldLight, x, 2.57, z, 0.58, 0.87, 0.58)
          for (const y of [2.06, 3.06]) beam(gilt, x, y, z, 0.86, 0.16, 0.86)
          for (const k of [-1, 1]) beam(bronze, x + k * 0.3, 2.57, z, 0.045, 0.94, 0.66)
          beam(red, x, 3.22, z, 0.38, 0.23, 0.38)
        }
      } else {
        // Flush low flight-deck edge coaming & recessed golden runway beacons (zero tall obstruction on off-deck misses!).
        beam(gilt, side * ((a + b) * 0.5 + 0.42), 0.09, z, 0.34, 0.16, d, yaw)
        if (i % 4 === 1) {
          beam(bronze, side * ((a + b) * 0.5 + 0.62), 0.15, z, 0.42, 0.26, 0.42)
          beam(goldLight, side * ((a + b) * 0.5 + 0.62), 0.32, z, 0.36, 0.14, 0.36)
        }
      }
    }
    beam(gilt, side * 8.8, 0.016, -58, 0.13, 0.025, 102)
    beam(light, side * 8.5, 0.024, -58, 0.04, 0.025, 102)
  }
  for (const center of [25, 96]) {
    for (const r of [3.75, 5.15, 7.2, 7.51])
      add(new T.RingGeometry(r, r + 0.092, 80).rotateX(-Math.PI / 2), light, 0, 0.035, -center)
    for (let j = 0; j < 8; j++) {
      const a = (j * Math.PI) / 4
      for (let k = 0; k < 3; k++) {
        const r = 5.6 + k * 0.58
        beam(light, Math.sin(a) * r, 0.054, -center + Math.cos(a) * r, 1.78 - k * 0.15, 0.026, 0.19, a)
      }
      beam(gilt, Math.sin(a) * 2, 0.057, -center + Math.cos(a) * 2, 0.18, 0.042, 3.4, a)
    }
  }
  // Swept hip roofs with rising corners, gilded fascia and illuminated lattice.
  for (let level = 0; level < 3; level++) {
    const y = level * 5,
      w = 9 - level * 1.85,
      z = -115
    beam(tile, 0, y + 2.1, z, w * 1.55, 4.2, 6)
    beam(light, 0, y + 2.5, z + 3, w * 1.52, 2.35, 0.12)
    for (let j = -12; j <= 12; j++) beam(red, (j * w) / 16, y + 2.25, z + 3.12, 0.135, 3.8, 0.16)
    for (const side of [-1, 1]) {
      beam(red, side * w * 0.81, y + 2.1, z + 3.22, 0.52, 4.2, 0.52)
      beam(gilt, side * w * 0.81, y + 0.46, z + 3.22, 0.64, 0.52, 0.64)
    }
    for (let j = 0; j < 4; j++) beam(bronze, 0, y + 1.35 + j * 0.76, z + 3.18, w * 1.55, 0.105, 0.12)
    beam(gilt, 0, y + 4.06, z, w * 1.92, 0.25, 7.2)
    for (const trim of [false, true]) {
      const roof = new T.PlaneGeometry(1, 1, 40, 20)
      const rp = roof.getAttribute('position')
      for (let i = 0; i <= 20; i++)
        for (let j = 0; j <= 40; j++) {
          const a = j / 20 - 1,
            b = i / 10 - 1,
            r = Math.max(Math.abs(a), Math.abs(b))
          rp.setXYZ(
            i * 41 + j,
            a * w * 1.2,
            2.55 * (1 - r) ** 2 + 1.6 * (a * b) ** 4 + 0.06 * Math.cos(a * 60),
            b * 5.44,
          )
        }
      roof.computeVertexNormals()
      add(roof, trim ? gilt : tile, 0, y + (trim ? 4.06 : 4.23), z)
    }
  }
  // Matching open pavilions flank the approach and frame the reverse hero shot.
  for (const side of [-1, 1]) {
    const x = side * (half + 3.6),
      z = -96
    beam(bronze, x, 0.31, z, 5, 0.62, 8)
    beam(gilt, side * (half + 1.7), -0.45, z, 5.6, 0.9, 8)
    for (const i of [-1, 1])
      for (const j of [-1, 1]) {
        beam(red, x + 2 * i, 2.58, z + 3 * j, 0.36, 4.2, 0.36)
        beam(gilt, x + 2 * i, 1, z + 3 * j, 0.51, 0.19, 0.51)
        beam(light, x + 2.65 * i, 3.88, z + 3.4 * j, 0.45, 0.86, 0.45)
      }
    for (const h of [4.6, 6.2]) {
      const roof = new T.PlaneGeometry(1, 1, 28, 28)
      const rp = roof.getAttribute('position')
      const w = h === 4.6 ? 3.4 : 2.2
      for (let k = 0; k < rp.count; k++) {
        const a = rp.getX(k) * 2,
          b = rp.getY(k) * 2
        rp.setXYZ(
          k,
          a * w,
          1.84 * (1 - Math.max(Math.abs(a), Math.abs(b))) ** 2 + 0.95 * (a * b) ** 4 + 0.035 * Math.cos(a * 48),
          b * (w + 1),
        )
      }
      roof.computeVertexNormals()
      add(roof, tile, x, h, z)
      add(roof, gilt, x, h - 0.12, z)
      beam(red, x, h - 0.22, z, (w - 0.38) * 2, 0.44, (w + 0.3) * 2)
    }
    beam(jade, x, 5.3, z, 3.3, 1.55, 4.2)
    beam(gilt, x, 8.04, z, 0.2, 1.64, 0.2)
  }
  const halo = new T.Group()
  halo.position.set(0, 13, -116)
  group.add(halo)
  for (let j = 0; j < 12; j++) {
    const arc = new T.Mesh(new T.TorusGeometry(9, 0.095, 6, 12, 0.46), goldLight)
    arc.rotation.z = (j * Math.PI) / 6
    halo.add(arc)
  }
  for (const [m, transforms] of batches) {
    const inst = new T.InstancedMesh(new T.BoxGeometry(), m, transforms.length)
    transforms.forEach((matrix, i) => inst.setMatrixAt(i, matrix))
    inst.castShadow = inst.receiveShadow = true
    group.add(inst)
  }
  const showFrom = deck - 1050
  return (time: number, s: number) => {
    group.visible = s > showFrom
    halo.rotation.z = time * 0.29
  }
}
