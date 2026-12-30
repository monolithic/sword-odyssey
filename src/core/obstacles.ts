import * as T from 'three'
import type { CourseObstacle, Spline3D } from './spline3d'

// One indexed, outward-wound surface for the Jolt triangle soup and the rendered
// outcrop. Supports reefs, coastal pillars, sapphire ice spires, and cliff ledges.
export function obstacleGeometry(spline: Spline3D, rock: CourseObstacle) {
  const { s, lateral, radius, height, kind } = rock
  const base = spline.toWorld(s, lateral)
  const frame = spline.sampleAt(s)
  const sides = 24
  const pillar = kind === 'pillar'
  const ice = kind === 'ice_spire'
  const ledge = kind === 'cliff_ledge'
  const points: number[] = [],
    colors: number[] = [],
    damp: number[] = [],
    faces: number[] = []
  const p = new T.Vector3()
  const profile = [-0.4, -0.1, 0.04, 0.18, 0.32, 0.49, 0.54, 0.7, 0.86, 0.93, 1]
  for (const [i, h] of profile.entries()) {
    for (let j = 0; j < sides; j++) {
      const a = (j * 2 * Math.PI) / sides + s
      const facet = ice ? Math.cos(Math.PI / 6) / Math.cos((((a + Math.PI / 6) % (Math.PI / 3)) + Math.PI / 3) % (Math.PI / 3) - Math.PI / 6) : 1
      const flute = ice
        ? (facet - 1) * 0.65 + Math.sin(6 * a + h * 1.4) * 0.05
        : Math.sin(7 * a) * 0.08 + Math.cos(4 * a + s) * 0.06
      const fissure = Math.abs(Math.sin(5 * a + h * 0.7))
      const taper = ice ? 0.68 : ledge ? 0.32 : pillar ? 0.24 : 0.58
      const r =
        radius *
        (0.79 + flute + 0.06 * fissure) *
        (1 - taper * Math.max(0, h) - (h >= 0.54 && !ice ? 0.09 : 0) - (h === 1 ? (ice ? 0.22 : 0.09) : 0))
      const y = i === 0 ? (pillar || ledge || ice ? -3.5 : -8) : height * (h - 0.09 * (1 - Math.cos(a + h)))
      const xStretch = ledge ? 1.25 : 1
      p.copy(base)
        .addScaledVector(frame.right, Math.cos(a) * r * xStretch)
        .addScaledVector(frame.up, y)
        .addScaledVector(frame.tangent, Math.sin(a) * r * (ice ? 0.88 : 0.82))
      points.push(p.x, p.y, p.z)
      const ao = (0.49 + 0.28 * fissure + h * 0.23) * (i === 6 && !ice ? 0.68 : 1)
      if (ice) {
        colors.push(ao * 0.42, ao * 0.92, Math.min(1, ao * 1.15))
        damp.push(0.92)
      } else if (ledge) {
        colors.push(ao * 0.68, ao * 0.72, ao * 0.68)
        damp.push(Math.max(0.25, 1 - h * 0.9))
      } else {
        colors.push(ao * (pillar ? 0.95 : 0.48), ao * 0.78, ao * 0.72)
        damp.push(pillar ? 0 : Math.max(0, 1 - h * 2))
      }
      const k = i * sides + j,
        next = i * sides + ((j + 1) % sides)
      if (i) faces.push(k - sides, next - sides, k, k, next - sides, next)
      if (j > 0 && j < sides - 1) {
        if (!i) faces.push(0, next, k)
        if (i === profile.length - 1) faces.push(i * sides, k, next)
      }
    }
  }
  const geo = new T.BufferGeometry()
  geo.setAttribute('position', new T.Float32BufferAttribute(points, 3))
  geo.setAttribute('color', new T.Float32BufferAttribute(colors, 3))
  geo.setAttribute('damp', new T.Float32BufferAttribute(damp, 1))
  geo.setIndex(faces)
  geo.computeVertexNormals()
  return geo
}
