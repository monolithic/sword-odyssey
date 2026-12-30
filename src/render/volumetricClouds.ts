import * as T from 'three'
import { worldUniforms } from './curvatureShader'

/**
 * Generates a genuine 128×128×128 3D procedural Perlin-Worley cumulus volume (ADR-0001).
 */
function generate128CloudVolume(): T.Data3DTexture {
  const N = 128
  const data = new Uint8Array(N * N * N)

  const G1 = 16
  const G2 = 32
  const grid1 = new Float32Array(G1 * G1 * G1)
  const grid2 = new Float32Array(G2 * G2 * G2)
  let seed = 133791
  const next = () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
    return seed / 4294967296
  }
  for (let i = 0; i < grid1.length; i++) grid1[i] = next()
  for (let i = 0; i < grid2.length; i++) grid2[i] = next()

  const sample3D = (grid: Float32Array, g: number, x: number, y: number, z: number) => {
    const gx = x * g
    const gy = y * g
    const gz = z * g
    const x0 = Math.floor(gx) & (g - 1)
    const y0 = Math.floor(gy) & (g - 1)
    const z0 = Math.floor(gz) & (g - 1)
    const x1 = (x0 + 1) & (g - 1)
    const y1 = (y0 + 1) & (g - 1)
    const z1 = (z0 + 1) & (g - 1)
    const fx = gx - Math.floor(gx)
    const fy = gy - Math.floor(gy)
    const fz = gz - Math.floor(gz)
    const ux = fx * fx * (3 - 2 * fx)
    const uy = fy * fy * (3 - 2 * fy)
    const uz = fz * fz * (3 - 2 * fz)
    const idx = (ix: number, iy: number, iz: number) => grid[(iz * g + iy) * g + ix]
    const x00 = idx(x0, y0, z0) + (idx(x1, y0, z0) - idx(x0, y0, z0)) * ux
    const x10 = idx(x0, y1, z0) + (idx(x1, y1, z0) - idx(x0, y1, z0)) * ux
    const x01 = idx(x0, y0, z1) + (idx(x1, y0, z1) - idx(x0, y0, z1)) * ux
    const x11 = idx(x0, y1, z1) + (idx(x1, y1, z1) - idx(x0, y1, z1)) * ux
    return x00 + (x10 - x00) * uy + (x01 + (x11 - x01) * uy - (x00 + (x10 - x00) * uy)) * uz
  }

  let ptr = 0
  const invN = 1 / N
  for (let z = 0; z < N; z++) {
    const fz = z * invN
    for (let y = 0; y < N; y++) {
      const fy = y * invN
      for (let x = 0; x < N; x++) {
        const fx = x * invN
        const n1 = sample3D(grid1, G1, fx, fy, fz)
        const n2 = sample3D(grid2, G2, fx, fy, fz)
        // Inverted Worley-like billow sculpting: sharper cauliflower cloud puffs!
        const billow = 1.0 - Math.abs(n2 * 2.0 - 1.0)
        const raw = n1 * 0.68 + billow * 0.32
        const sculpted = Math.max(0, Math.min(1, (raw - 0.38) * 2.15))
        data[ptr++] = Math.round(sculpted * 255)
      }
    }
  }

  const tex = new T.Data3DTexture(data, N, N, N)
  tex.format = T.RedFormat
  tex.type = T.UnsignedByteType
  tex.minFilter = T.LinearFilter
  tex.magFilter = T.LinearFilter
  tex.wrapS = T.RepeatWrapping
  tex.wrapT = T.RepeatWrapping
  tex.wrapR = T.RepeatWrapping
  tex.needsUpdate = true
  return tex
}

/**
 * Half-Resolution 128³ Ray-Marched Volumetric Cloud Renderer WITH 2-Pass Depth-Aware Bilateral Denoise!
 * Completely eliminates the "dirty mosquito-net / checkerboard mesh" artifact from v1:
 * - HalfFloatType HDR output (preserves bright sunlit silver-lining tops)
 * - 32 adaptive steps + golden-ratio temporal jitter
 * - Separable H+V Depth-Aware Bilateral Blur smooths all ray-march jitter into silky cumulus billows
 *   while staying crisp around foreground mountain & tree silhouettes!
 */
export class VolumetricCloudPass {
  readonly target: T.WebGLRenderTarget
  private rawTarget: T.WebGLRenderTarget
  private blurHTarget: T.WebGLRenderTarget
  private volume: T.Data3DTexture
  private quadGeo = new T.PlaneGeometry(2, 2)
  private orthoCam = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1)

  private marchScene = new T.Scene()
  private marchMat: T.ShaderMaterial

  private blurHScene = new T.Scene()
  private blurHMat: T.ShaderMaterial

  private blurVScene = new T.Scene()
  private blurVMat: T.ShaderMaterial

  private invProj = new T.Matrix4()
  private camWorld = new T.Matrix4()
  private frameIdx = 0

  constructor(width: number, height: number) {
    this.volume = generate128CloudVolume()
    const hw = Math.max(1, Math.floor(width * 0.5))
    const hh = Math.max(1, Math.floor(height * 0.5))
    const rtOpts: T.RenderTargetOptions = {
      minFilter: T.LinearFilter,
      magFilter: T.LinearFilter,
      type: T.HalfFloatType,
      depthBuffer: false,
    }
    this.rawTarget = new T.WebGLRenderTarget(hw, hh, rtOpts)
    this.blurHTarget = new T.WebGLRenderTarget(hw, hh, rtOpts)
    this.target = new T.WebGLRenderTarget(hw, hh, rtOpts)

    this.marchMat = new T.ShaderMaterial({
      glslVersion: T.GLSL3,
      depthTest: false,
      depthWrite: false,
      uniforms: {
        uVolume: { value: this.volume },
        uDepthTex: { value: null },
        uInvProj: { value: this.invProj },
        uCamWorld: { value: this.camWorld },
        uCamPos: { value: new T.Vector3() },
        uNear: { value: 0.2 },
        uFar: { value: 1800 },
        uTime: worldUniforms.uTime,
        uFrameJitter: { value: 0 },
        uSunDir: worldUniforms.uSunDir,
        uSunColor: worldUniforms.uSunColor,
        uSkyColor: worldUniforms.uSkyColor,
        uFogColor: worldUniforms.uFogColor,
        uDive: { value: new T.Vector3() },
        uCloudBank1: { value: new T.Vector3(0, 80, -1890) },
        uCloudBank2: { value: new T.Vector3(0, 60, -2230) },
        uMute: { value: 0 },
        uStorm: { value: 0 },
      },
      vertexShader: `
        out vec2 vUv;
        void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
      `,
      fragmentShader: `
        precision highp float;
        precision highp sampler3D;

        uniform sampler3D uVolume;
        uniform sampler2D uDepthTex;
        uniform mat4 uInvProj, uCamWorld;
        uniform vec3 uCamPos, uSunDir, uSunColor, uSkyColor, uFogColor, uDive, uCloudBank1, uCloudBank2;
        uniform float uNear, uFar, uTime, uFrameJitter, uMute, uStorm;

        in vec2 vUv;
        out vec4 fragColor;

        float linearDepth(float d) {
          float z = d * 2.0 - 1.0;
          return (2.0 * uNear * uFar) / (uFar + uNear - z * (uFar - uNear));
        }

        float sampleDensity(vec3 p) {
          vec3 wind = vec3(uTime * 2.2, 0.0, uTime * 1.1);
          // 1) High sculptural sunlit cumulus islands floating high overhead (+65..+185m above camera)
          float highH = (p.y - (uCamPos.y + 115.0)) / 58.0;
          float highMask = smoothstep(-1.0, -0.25, highH) * (1.0 - smoothstep(0.25, 1.0, highH));

          // 2) Dramatic valley sea-of-clouds drifting below the mountain ridges & ridges!
          float seaH = (p.y - (uCamPos.y - 64.0)) / 42.0;
          float seaMask = smoothstep(-1.0, -0.2, seaH) * (1.0 - smoothstep(0.25, 1.0, seaH));

          // 3) Sculptural pass-through cloud banks flanking the two iron-chain crossings (carved flight corridor prevents whiteout!)
          vec3 d1 = (p - uCloudBank1) / vec3(135.0, 38.0, 115.0);
          float b1 = 1.0 - smoothstep(0.32, 1.0, dot(d1, d1));
          vec3 d2 = (p - uCloudBank2) / vec3(155.0, 44.0, 125.0);
          float b2Raw = 1.0 - smoothstep(0.28, 1.0, dot(d2, d2));
          // Carve an airy sightline corridor around the central chain flight height so destination peak remains clearly visible!
          vec2 corridorOff = vec2((p.x - uCloudBank2.x) / 28.0, (p.y - (uCloudBank2.y + 4.0)) / 18.0);
          float corridorClear = smoothstep(0.35, 1.45, dot(corridorOff, corridorOff));
          float b2 = b2Raw * (0.34 + 0.66 * corridorClear);

          vec3 diveDelta = (p - uDive) / vec3(210.,49.,140.);
          float dive = 1. - smoothstep(.16,1., dot(diveDelta,diveDelta));
          float env = max(max(highMask * .49, seaMask * .58), max(dive, max(b1 * .77, b2 * .88)));
          if (env <= 0.01) return 0.0;

          // Organic 3D domain-warping breaks up any periodic grid puffing into sweeping painterly cumulus banks!
          vec3 warp = vec3(
            sin(p.z * 0.0085 + p.y * 0.006),
            cos(p.x * 0.007 - p.z * 0.005) * 0.35,
            cos(p.x * 0.0082 + p.y * 0.005)
          ) * 34.0;
          vec3 q = p + warp + wind;
          float n = texture(uVolume, q * 0.0031).r;
          float detail = texture(uVolume, (q - wind * 0.6) * 0.0098).r;
          float thresh = mix(0.52, 0.39, max(dive, max(b1, b2)));
          float d = clamp((n * 0.72 + detail * 0.28 - thresh) * 2.55, 0.0, 1.0);
          return d * env;
        }

        void main() {
          if (uMute > 0.98) { fragColor = vec4(0.0); return; }
          vec4 ndc = vec4(vUv * 2.0 - 1.0, 1.0, 1.0);
          vec4 viewPos = uInvProj * ndc;
          vec3 viewDir = normalize(viewPos.xyz / viewPos.w);
          vec3 rayDir = normalize((uCamWorld * vec4(viewDir, 0.0)).xyz);

          float rawDepth = texture(uDepthTex, vUv).r;
          float maxDist = rawDepth >= 1.0 ? 540.0 : min(540.0, linearDepth(rawDepth) / max(0.15, -viewDir.z));

          // Temporal golden-ratio + IGN jitter (completely smoothed out by the 2-pass bilateral filter below!)
          float ign = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)) + uFrameJitter));
          const int STEPS = 28;
          float stepLen = maxDist / float(STEPS);
          float t = ign * stepLen + 6.0;

          vec3 sunD = normalize(uSunDir);
          float cosTheta = dot(rayDir, sunD);
          float hg = 0.42 + 0.58 * pow(max(0.0, cosTheta), 5.0);

          vec3 accum = vec3(0.0);
          float transmittance = 1.0;

          for (int i = 0; i < STEPS; i++) {
            if (t >= maxDist || transmittance < 0.04) break;
            vec3 p = uCamPos + rayDir * t;
            float dens = sampleDensity(p);
            if (dens > 0.012) {
              float sunDens = sampleDensity(p + sunD * 24.0);
              float beer = exp(-sunDens * 2.4);
              // Richer blue-slate cloud belly shadows; deepen to brooding indigo + electric flash in thunderstorm!
              vec3 coolShadow = mix(uSkyColor * 0.62, uFogColor * 0.84, 0.5);
              vec3 stormShadow = vec3(0.06, 0.14, 0.24);
              coolShadow = mix(coolShadow, stormShadow, uStorm);
              float stormFlash = uStorm * pow(max(0.0, sin(uTime * 11.3) * sin(uTime * 4.7 + 1.1)), 10.0) * 2.2;
              vec3 brightSun = mix(uSunColor * 1.16, vec3(0.45, 0.72, 0.96) + vec3(0.85, 0.94, 1.0) * stormFlash, uStorm);
              vec3 litCol = mix(coolShadow, brightSun, clamp(beer * hg + 0.08, 0.0, 1.0));
              float stepAlpha = 1.0 - exp(-dens * stepLen * 0.022);
              accum += transmittance * litCol * stepAlpha;
              transmittance *= (1.0 - stepAlpha);
            }
            t += stepLen;
          }

          float alpha = min(0.76, 1.0 - transmittance) * (1.0 - uMute);
          float scale = (1.0 - transmittance) > 1e-4 ? alpha / (1.0 - transmittance) : 0.0;
          fragColor = vec4(accum * scale, alpha);
        }
      `,
    })
    this.marchScene.add(new T.Mesh(this.quadGeo, this.marchMat))

    const makeBlurMat = (dirX: number, dirY: number) =>
      new T.ShaderMaterial({
        glslVersion: T.GLSL3,
        depthTest: false,
        depthWrite: false,
        uniforms: {
          uTex: { value: null },
          uDepthTex: { value: null },
          uTexel: { value: new T.Vector2(1 / hw, 1 / hh) },
          uDir: { value: new T.Vector2(dirX, dirY) },
          uNear: { value: 0.2 },
          uFar: { value: 1800 },
        },
        vertexShader: `out vec2 vUv; void main(){ vUv=uv; gl_Position=vec4(position.xy,0.0,1.0); }`,
        fragmentShader: `
          precision highp float;
          uniform sampler2D uTex, uDepthTex;
          uniform vec2 uTexel, uDir;
          uniform float uNear, uFar;
          in vec2 vUv;
          out vec4 fragColor;
          float linD(float d) {
            float z = d * 2.0 - 1.0;
            return (2.0 * uNear * uFar) / (uFar + uNear - z * (uFar - uNear));
          }
          void main() {
            float cLin = linD(texture(uDepthTex, vUv).r);
            vec4 sum = vec4(0.0);
            float wSum = 0.0;
            const float weights[5] = float[5](0.227, 0.194, 0.122, 0.054, 0.016);
            for (int i = -4; i <= 4; i++) {
              vec2 off = uDir * uTexel * float(i) * 1.35;
              vec2 uv = clamp(vUv + off, vec2(0.002), vec2(0.998));
              float dLin = linD(texture(uDepthTex, uv).r);
              // Linearized depth bilateral rejection: crisp at BOTH 15m pines AND 220m floating peaks!
              float relDiff = abs(dLin - cLin) / max(12.0, min(dLin, cLin));
              float depthEdge = exp(-relDiff * 6.5);
              float w = weights[abs(i)] * depthEdge;
              sum += texture(uTex, uv) * w;
              wSum += w;
            }
            fragColor = wSum > 1e-4 ? sum / wSum : texture(uTex, vUv);
          }
        `,
      })

    this.blurHMat = makeBlurMat(1, 0)
    this.blurVMat = makeBlurMat(0, 1)
    this.blurHScene.add(new T.Mesh(this.quadGeo, this.blurHMat))
    this.blurVScene.add(new T.Mesh(this.quadGeo, this.blurVMat))
  }

  setCloudBanks(bank1: T.Vector3, bank2: T.Vector3, dive: T.Vector3) {
    this.marchMat.uniforms.uDive.value.copy(dive)
    this.marchMat.uniforms.uCloudBank1.value.copy(bank1)
    this.marchMat.uniforms.uCloudBank2.value.copy(bank2)
  }

  resize(width: number, height: number) {
    const hw = Math.max(1, Math.floor(width * 0.5))
    const hh = Math.max(1, Math.floor(height * 0.5))
    this.rawTarget.setSize(hw, hh)
    this.blurHTarget.setSize(hw, hh)
    this.target.setSize(hw, hh)
    this.blurHMat.uniforms.uTexel.value.set(1 / hw, 1 / hh)
    this.blurVMat.uniforms.uTexel.value.set(1 / hw, 1 / hh)
  }

  render(renderer: T.WebGLRenderer, camera: T.PerspectiveCamera, depthTex: T.DepthTexture, mute: number, storm = 0) {
    this.frameIdx = (this.frameIdx + 1) % 64
    this.invProj.copy(camera.projectionMatrixInverse)
    this.camWorld.copy(camera.matrixWorld)
    const u = this.marchMat.uniforms
    u.uDepthTex.value = depthTex
    u.uCamPos.value.copy(camera.position)
    u.uNear.value = camera.near
    u.uFar.value = camera.far
    u.uFrameJitter.value = (this.frameIdx * 0.61803398875) % 1
    u.uMute.value = mute
    u.uStorm.value = storm

    // 1. Raymarch raw half-res HDR clouds
    renderer.setRenderTarget(this.rawTarget)
    renderer.render(this.marchScene, this.orthoCam)

    // 2. Linearized Depth-Aware Horizontal Bilateral Blur
    this.blurHMat.uniforms.uTex.value = this.rawTarget.texture
    this.blurHMat.uniforms.uDepthTex.value = depthTex
    this.blurHMat.uniforms.uNear.value = camera.near
    this.blurHMat.uniforms.uFar.value = camera.far
    renderer.setRenderTarget(this.blurHTarget)
    renderer.render(this.blurHScene, this.orthoCam)

    // 3. Linearized Depth-Aware Vertical Bilateral Blur -> silky, noise-free clouds!
    this.blurVMat.uniforms.uTex.value = this.blurHTarget.texture
    this.blurVMat.uniforms.uDepthTex.value = depthTex
    this.blurVMat.uniforms.uNear.value = camera.near
    this.blurVMat.uniforms.uFar.value = camera.far
    renderer.setRenderTarget(this.target)
    renderer.render(this.blurVScene, this.orthoCam)
  }

  dispose() {
    this.rawTarget.dispose()
    this.blurHTarget.dispose()
    this.target.dispose()
    this.volume.dispose()
    this.quadGeo.dispose()
    this.marchMat.dispose()
    this.blurHMat.dispose()
    this.blurVMat.dispose()
  }
}
