import * as T from 'three'
import type { Spline3D } from '../core/spline3d'
import { applyWorldCurvature, worldUniforms } from './curvatureShader'

/** One indexed mesh for both banks. Disconnected strips never bridge a rock face or cross the course. */
export function buildBoundaryWindRibbons(parent: T.Group, spline: Spline3D) {
  const positions: number[] = [], coords: number[] = [], indices: number[] = []
  for (const { start, end, side, open } of spline.boundaries) {
    if (!open) continue
    for (const layer of [0, 1]) {
      const rows = Math.ceil((end - start) / 2)
      for (let i = 0; i <= rows; i++) {
        const s = start + (end - start) * i / rows
        const lateral = side * (spline.outerBoundaryAt(s, side) - layer * 0.24)
        const k = positions.length / 3
        const fade = Math.min(1, (s - start) / 9, (end - s) / 9)
        for (const v of [0, 1]) {
          const point = spline.toWorld(s, lateral, 0.4 + 4.8 * v)
          positions.push(point.x, point.y, point.z)
          coords.push(s, v, layer, fade)
        }
        if (i) indices.push(k - 2, k - 1, k, k, k - 1, k + 1)
      }
    }
  }
  const geometry = new T.BufferGeometry()
  geometry.setAttribute('position', new T.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('wind', new T.Float32BufferAttribute(coords, 4))
  geometry.setIndex(indices)

  const material = applyWorldCurvature(new T.ShaderMaterial({
    uniforms: { uTime: worldUniforms.uTime, uSwordPos: worldUniforms.uSwordPos },
    transparent: true,
    side: T.DoubleSide,
    forceSinglePass: true,
    depthWrite: false,
    vertexShader: `
      attribute vec4 wind;
      varying vec4 vWind;
      void main() {
        vWind = wind;
        #include <begin_vertex>
        #include <project_vertex>
      }`,
    fragmentShader: `
      uniform float uTime;
      uniform vec3 uSwordPos;
      varying vec3 vOdysseyWorldP;
      varying vec4 vWind;
      float strand(float x, float width) {
        float aa = min(0.06, fwidth(x));
        return 1.0 - smoothstep(width * 0.25, width + aa, abs(x));
      }
      void main() {
        float d = distance(vOdysseyWorldP, uSwordPos);
        float nearWall = 1.0 - smoothstep(1.0, 11.0, d);
        float viewDist = distance(cameraPosition, vOdysseyWorldP);
        float fade = vWind.w * smoothstep(2.0, 5.0, viewDist) * (1.0 - smoothstep(105.0, 240.0, viewDist));
        // Thin the foreground veil when orbiting outside the bank, without clamping the camera.
        float swordDepth = distance(cameraPosition, uSwordPos);
        fade *= mix(0.25, 1.0, smoothstep(swordDepth - 1.0, swordDepth + 0.25, viewDist));
        if (fade <= 0.001) discard;
        float layer = vWind.z;
        float x = vWind.x - uTime * (7.5 + 4.0 * layer);
        float h = vWind.y;
        float wave = 0.075 * sin(x * 0.125 + layer * 3.0) + 0.03 * sin(x * 0.31 + layer);
        float y = h - wave;
        float core = strand(y - 0.23 - layer * 0.20, 0.024 + 0.006 * sin(0.25 * x));
        float edge = strand(y - 0.18 - layer * 0.20, 0.033);
        float crest = strand(y - 0.73 + 0.11 * sin(x * 0.18 + layer * 2.0), 0.017);
        float gust = pow(0.5 + 0.5 * cos(x * 0.24 + 6.0 * h + layer * 2.0), 3.0);
        float gold = (0.18 + 0.82 * max(gust, nearWall)) * strand(y - 0.52 + 0.14 * sin(x * 0.17), 0.031);
        float ripple = 0.5 + 0.5 * sin(32.0 * y + 0.8 * x + 2.0 * sin(x * 0.3));
        float veil = smoothstep(0.0, 0.14, h) * (1.0 - smoothstep(0.72, 1.0, h));
        float lines = max(core, max(crest * 0.85, gold));
        float alpha = 0.025 + 0.18 * max(edge, lines) + 0.035 * gust;
        alpha += nearWall * (0.065 + 0.18 * ripple * ripple + 0.15 * lines);
        vec3 cyan = mix(vec3(0.025, 0.65, 0.82), vec3(0.22, 1.95, 2.35), lines);
        cyan = mix(cyan, vec3(0.005, 0.115, 0.18), edge * (1.0 - lines) * (1.0 - nearWall));
        vec3 tint = mix(cyan, vec3(3.3, 1.55, 0.23), gold);
        gl_FragColor = vec4(tint * (1.0 + nearWall * 0.7), min(0.52, alpha) * fade * veil);
      }`,
  }), 0)
  const mesh = new T.Mesh(geometry, material)
  mesh.name = 'BoundaryWindRibbons'
  parent.add(mesh)
  return mesh
}
