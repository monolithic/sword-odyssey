import * as T from 'three'
import { clamp } from '../core/spline3d'
import type { ComfortMode, SimSnapshot } from '../core/types'
import { VolumetricCloudPass } from './volumetricClouds'

/**
 * 3A Cinematic Post-Processing Pipeline (v2):
 * - HDR HalfFloat primary target + DepthTexture
 * - Denoised 128³ Half-Res Volumetric Clouds (premultiplied-alpha bug fixed!)
 * - Real 4-level Kawase HDR Bloom (makes sun disc, sword qi, lanterns & Heaven's Gate glow!)
 * - Crisp FXAA anti-aliasing (eliminates jagged foliage & geometry edges!)
 * - Auto-Exposure eye adaptation + peripheral radial motion blur + subtle fisheye + ACES Filmic
 */
export class CinematicPostPipeline {
  readonly mainTarget: T.WebGLRenderTarget
  readonly depthTex: T.DepthTexture
  readonly clouds: VolumetricCloudPass

  private bloomA: T.WebGLRenderTarget
  private bloomB: T.WebGLRenderTarget
  private bloomPasses: readonly [T.WebGLRenderTarget, T.WebGLRenderTarget, number][]
  private quadGeo = new T.PlaneGeometry(2, 2)
  private orthoCam = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1)

  private bloomExtractScene = new T.Scene()
  private bloomExtractMat: T.ShaderMaterial
  private bloomBlurScene = new T.Scene()
  private bloomBlurMat: T.ShaderMaterial

  private postScene = new T.Scene()
  private postMat: T.ShaderMaterial
  private smoothExposure = 1.0

  constructor(width: number, height: number) {
    const w = Math.max(1, width)
    const h = Math.max(1, height)
    this.depthTex = new T.DepthTexture(w, h)
    this.depthTex.type = T.UnsignedIntType
    this.mainTarget = new T.WebGLRenderTarget(w, h, {
      minFilter: T.LinearFilter,
      magFilter: T.LinearFilter,
      type: T.HalfFloatType,
      depthTexture: this.depthTex,
    })

    const bw = Math.max(1, Math.floor(w * 0.25))
    const bh = Math.max(1, Math.floor(h * 0.25))
    const bloomOpts: T.RenderTargetOptions = {
      minFilter: T.LinearFilter,
      magFilter: T.LinearFilter,
      type: T.HalfFloatType,
      depthBuffer: false,
    }
    this.bloomA = new T.WebGLRenderTarget(bw, bh, bloomOpts)
    this.bloomB = new T.WebGLRenderTarget(bw, bh, bloomOpts)
    this.bloomPasses = [
      [this.bloomA, this.bloomB, 1.4],
      [this.bloomB, this.bloomA, 2.6],
      [this.bloomA, this.bloomB, 4.2],
      [this.bloomB, this.bloomA, 6.0],
    ]

    this.clouds = new VolumetricCloudPass(w, h)

    this.bloomExtractMat = new T.ShaderMaterial({
      glslVersion: T.GLSL3,
      depthTest: false,
      depthWrite: false,
      uniforms: { uSceneTex: { value: this.mainTarget.texture } },
      vertexShader: `out vec2 vUv; void main(){ vUv=uv; gl_Position=vec4(position.xy,0.0,1.0); }`,
      fragmentShader: `
        precision highp float;
        uniform sampler2D uSceneTex;
        in vec2 vUv;
        out vec4 fragColor;
        void main() {
          vec3 c = texture(uSceneTex, vUv).rgb;
          if (!(abs(c.x) + abs(c.y) + abs(c.z) < 200000.)) c = vec3(0.0);
          c = clamp(c, vec3(0.0), vec3(10.0));
          float luma = dot(c, vec3(0.2126, 0.7152, 0.0722));
          float soft = smoothstep(0.84, 1.42, luma);
          fragColor = vec4(c * soft, 1.0);
        }
      `,
    })
    this.bloomExtractScene.add(new T.Mesh(this.quadGeo, this.bloomExtractMat))

    this.bloomBlurMat = new T.ShaderMaterial({
      glslVersion: T.GLSL3,
      depthTest: false,
      depthWrite: false,
      uniforms: {
        uTex: { value: null },
        uTexel: { value: new T.Vector2(1 / bw, 1 / bh) },
        uStep: { value: 1.5 },
      },
      vertexShader: `out vec2 vUv; void main(){ vUv=uv; gl_Position=vec4(position.xy,0.0,1.0); }`,
      fragmentShader: `
        precision highp float;
        uniform sampler2D uTex;
        uniform vec2 uTexel;
        uniform float uStep;
        in vec2 vUv;
        out vec4 fragColor;
        void main() {
          vec2 d = uTexel * uStep;
          vec3 c = texture(uTex, vUv).rgb * 0.25;
          c += texture(uTex, vUv + vec2( d.x,  d.y)).rgb * 0.1875;
          c += texture(uTex, vUv + vec2(-d.x,  d.y)).rgb * 0.1875;
          c += texture(uTex, vUv + vec2( d.x, -d.y)).rgb * 0.1875;
          c += texture(uTex, vUv + vec2(-d.x, -d.y)).rgb * 0.1875;
          fragColor = vec4(c, 1.0);
        }
      `,
    })
    this.bloomBlurScene.add(new T.Mesh(this.quadGeo, this.bloomBlurMat))

    this.postMat = new T.ShaderMaterial({
      glslVersion: T.GLSL3,
      depthTest: false,
      depthWrite: false,
      uniforms: {
        uSceneTex: { value: this.mainTarget.texture },
        uCloudTex: { value: this.clouds.target.texture },
        uBloomTex: { value: this.bloomA.texture },
        uTexel: { value: new T.Vector2(1 / w, 1 / h) },
        uExposure: { value: 1.0 },
        uBlurStrength: { value: 0.0 },
        uFisheye: { value: 0.0 },
        uCloudImmersion: { value: 0.0 },
        uSurgeFlash: { value: 0.0 },
        uRecallFlash: { value: 0.0 },
        uRain: { value: 0.0 },
        uTime: { value: 0.0 },
      },
      vertexShader: `out vec2 vUv; void main(){ vUv=uv; gl_Position=vec4(position.xy,0.0,1.0); }`,
      fragmentShader: `
        precision highp float;
        uniform sampler2D uSceneTex, uCloudTex, uBloomTex;
        uniform vec2 uTexel;
        uniform float uExposure, uBlurStrength, uFisheye, uCloudImmersion, uSurgeFlash, uRecallFlash, uRain, uTime;
        in vec2 vUv;
        out vec4 fragColor;

        vec3 aces(vec3 x) {
          const float a = 2.51, b = 0.03, c = 2.43, d = 0.59, e = 0.14;
          return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
        }

        vec2 warpFisheye(vec2 uv, float k) {
          vec2 p = uv * 2.0 - 1.0;
          p *= (1.0 - k * 0.88);
          float r2 = dot(p, p);
          p *= (1.0 + k * r2 * 0.42);
          return clamp(p * 0.5 + 0.5, vec2(0.002), vec2(0.998));
        }

        // Fixed Premultiplied-Alpha Cloud Composite + NaN guard!
        vec3 sampleSceneAndCloud(vec2 uv) {
          vec3 sCol = texture(uSceneTex, uv).rgb;
          if (!(abs(sCol.x) + abs(sCol.y) + abs(sCol.z) < 200000.)) sCol = vec3(0.0);
          vec4 sCloud = texture(uCloudTex, uv);
          if (!(abs(sCloud.x) + abs(sCloud.y) + abs(sCloud.z) < 200000.)) sCloud = vec4(0.0);
          return sCol * (1.0 - clamp(sCloud.a, 0.0, 1.0)) + sCloud.rgb;
        }

        // Lightweight FXAA luminance-edge smoother for crisp foliage & sword silhouettes
        vec3 sampleFXAA(vec2 uv) {
          vec3 cM  = sampleSceneAndCloud(uv);
          vec3 cNW = sampleSceneAndCloud(uv + vec2(-uTexel.x, -uTexel.y));
          vec3 cNE = sampleSceneAndCloud(uv + vec2( uTexel.x, -uTexel.y));
          vec3 cSW = sampleSceneAndCloud(uv + vec2(-uTexel.x,  uTexel.y));
          vec3 cSE = sampleSceneAndCloud(uv + vec2( uTexel.x,  uTexel.y));
          vec3 lumaW = vec3(0.299, 0.587, 0.114);
          float lM  = dot(cM,  lumaW);
          float lNW = dot(cNW, lumaW);
          float lNE = dot(cNE, lumaW);
          float lSW = dot(cSW, lumaW);
          float lSE = dot(cSE, lumaW);
          float lMin = min(lM, min(min(lNW, lNE), min(lSW, lSE)));
          float lMax = max(lM, max(max(lNW, lNE), max(lSW, lSE)));
          if (lMax - lMin < max(0.04, lMax * 0.125)) return cM;
          vec2 dir = vec2(-((lNW + lNE) - (lSW + lSE)), (lNW + lSW) - (lNE + lSE));
          float dirReduce = max((lNW + lNE + lSW + lSE) * 0.03125, 0.0078125);
          float rcpDir = 1.0 / (min(abs(dir.x), abs(dir.y)) + dirReduce);
          dir = clamp(dir * rcpDir, vec2(-4.0), vec2(4.0)) * uTexel;
          vec3 rgbA = 0.5 * (sampleSceneAndCloud(uv + dir * -0.167) + sampleSceneAndCloud(uv + dir * 0.167));
          vec3 rgbB = rgbA * 0.5 + 0.25 * (sampleSceneAndCloud(uv + dir * -0.5) + sampleSceneAndCloud(uv + dir * 0.5));
          float lB = dot(rgbB, lumaW);
          return (lB < lMin || lB > lMax) ? rgbA : rgbB;
        }

        // Photorealistic camera-lens water droplets (subtle refractive teardrop + soft crescent highlight, NO cartoon rings!)
        vec3 rainDropletOffset(vec2 uv, float t, vec2 grid, float seedOff) {
          vec2 p = uv * grid;
          p.y += t * 0.42;
          vec2 id = floor(p);
          vec2 f = fract(p) - 0.5;
          float n = fract(sin(dot(id + seedOff, vec2(127.1, 311.7))) * 43758.5453);
          float n2 = fract(n * 37.71);
          float present = step(0.74, n);
          vec2 jitter = vec2((n2 - 0.5) * 0.44, (fract(n * 91.3) - 0.5) * 0.42);
          // Teardrop aspect: slightly taller than wide with soft organic wobble
          vec2 d = (f - jitter) * vec2(1.18, 0.82);
          float r = length(d);
          float rad = 0.08 + 0.11 * fract(n * 19.7);
          float body = smoothstep(rad, rad * 0.15, r) * present;
          // Tiny directional top-left specular crescent + subtle lower shadow tint (like real glass condensation!)
          float spec = smoothstep(rad * 0.72, rad * 0.18, length(d - vec2(-rad * 0.26, rad * 0.28))) * body;
          return vec3(d * body * 0.055, spec * 0.36);
        }

        void main() {
          vec2 uv = uFisheye > 0.001 ? warpFisheye(vUv, uFisheye) : vUv;
          float dropHighlight = 0.0;
          if (uRain > 0.01) {
            // Keep screen center cleaner so gameplay visibility stays razor-sharp; cluster droplets naturally toward lens periphery
            float edgeMask = 0.35 + 0.65 * smoothstep(0.12, 0.68, length(uv - 0.5));
            float rStr = uRain * edgeMask;
            vec3 d1 = rainDropletOffset(uv, uTime, vec2(8.5, 5.0), 0.0);
            vec3 d2 = rainDropletOffset(uv, uTime * 1.35, vec2(14.0, 8.2), 19.3);
            uv = clamp(uv + (d1.xy + d2.xy * 0.6) * rStr, vec2(0.002), vec2(0.998));
            dropHighlight = (d1.z + d2.z * 0.7) * rStr;
          }
          vec2 center = vec2(0.5, 0.45);
          vec2 dir = uv - center;
          float r = length(dir);

          vec3 col = sampleFXAA(uv);
          if (uBlurStrength > 0.003 && r > 0.22) {
            // Keep screen-center razor-sharp with FXAA while blending smooth peripheral speed blur!
            vec3 blurCol = vec3(0.0);
            float wSum = 0.0;
            float periph = smoothstep(0.22, 0.78, r);
            for (int i = 0; i < 6; i++) {
              float t = float(i) / 5.0;
              float scale = 1.0 - t * uBlurStrength * periph;
              vec2 sUv = clamp(center + dir * scale, vec2(0.002), vec2(0.998));
              float w = 1.0 - t * 0.4;
              blurCol += sampleSceneAndCloud(sUv) * w;
              wSum += w;
            }
            col = mix(col, blurCol / wSum, periph);
          }

          // Add silky HDR Kawase Bloom glow (sun, sword qi, palace lanterns, lightning bolts)
          col += texture(uBloomTex, uv).rgb * 0.31;

          // Subtle specular lens droplet highlights + razor-thin anti-aliased wind rain streaks (NO fat grid rectangles!)
          if (uRain > 0.01) {
            vec2 rp = vUv * vec2(96.0, 4.2);
            rp.x += vUv.y * 14.0;
            rp.y += uTime * 9.5;
            vec2 rid = floor(rp);
            vec2 rf = fract(rp);
            float rn = fract(sin(dot(rid, vec2(41.3, 289.1))) * 43758.5453);
            float thinX = smoothstep(0.09, 0.0, abs(rf.x - 0.5));
            float taperY = sin(rf.y * 3.14159);
            float streak = thinX * taperY * step(0.84, rn) * 0.18 * uRain;
            col += vec3(0.76, 0.89, 1.0) * (dropHighlight * 0.52 + streak);
          }

          // Gentle luminous peripheral mist when flying through clouds (keeps forward center 100% readable!)
          if (uCloudImmersion > 0.01) {
            float edge = smoothstep(0.42, 0.98, r);
            col = mix(col, vec3(0.94, 0.97, 1.0), clamp(uCloudImmersion * edge * 0.18, 0.0, 0.18));
          }

          if (uSurgeFlash > 0.01) {
            float rim = smoothstep(0.35, 0.94, r);
            col += vec3(0.16, 0.78, 0.88) * rim * uSurgeFlash * 0.26;
          }
          if (uRecallFlash > 0.01) {
            col = mix(col, vec3(0.7, 0.98, 1.0), uRecallFlash * 0.55);
          }

          col *= uExposure;
          col = aces(col);
          float vig = 1.0 - smoothstep(0.62, 1.22, r) * 0.22;
          col *= vig;
          col = pow(col, vec3(1.0 / 2.2));
          fragColor = vec4(col, 1.0);
        }
      `,
    })
    this.postScene.add(new T.Mesh(this.quadGeo, this.postMat))
  }

  resize(width: number, height: number) {
    const w = Math.max(1, width)
    const h = Math.max(1, height)
    const bw = Math.max(1, Math.floor(w * 0.25))
    const bh = Math.max(1, Math.floor(h * 0.25))
    this.mainTarget.setSize(w, h)
    this.bloomA.setSize(bw, bh)
    this.bloomB.setSize(bw, bh)
    this.clouds.resize(w, h)
    this.bloomBlurMat.uniforms.uTexel.value.set(1 / bw, 1 / bh)
    this.postMat.uniforms.uTexel.value.set(1 / w, 1 / h)
  }

  render(
    renderer: T.WebGLRenderer,
    scene: T.Scene,
    camera: T.PerspectiveCamera,
    snap: SimSnapshot,
    comfort: ComfortMode,
    lightLevel: number,
    cloudMute: number,
    dt: number,
  ) {
    // 1. Primary HDR 3D Scene + Hardware DepthTexture
    renderer.setRenderTarget(this.mainTarget)
    renderer.render(scene, camera)

    // 2. Denoised Half-Res 128³ Volumetric Clouds
    this.clouds.render(renderer, camera, this.depthTex, cloudMute, snap.stormIntensity)

    // 3. 4-pass Kawase HDR Bloom pyramid (zero per-frame array allocation)
    renderer.setRenderTarget(this.bloomA)
    renderer.render(this.bloomExtractScene, this.orthoCam)
    for (const [src, dst, step] of this.bloomPasses) {
      this.bloomBlurMat.uniforms.uTex.value = src.texture
      this.bloomBlurMat.uniforms.uStep.value = step
      renderer.setRenderTarget(dst)
      renderer.render(this.bloomBlurScene, this.orthoCam)
    }

    // 4. Smooth Auto-Exposure eye adaptation
    const desiredExposure = clamp(0.91 / Math.max(0.55, Math.sqrt(lightLevel)), 0.78, 1.2)
    this.smoothExposure += (desiredExposure - this.smoothExposure) * (1 - Math.exp(-2.2 * Math.min(0.08, dt)))

    const cinema = comfort === 'cinema'
    const speedBlur =
      cinema && snap.phase === 'run' ? clamp((snap.speed - 38) / 42) * (snap.surging ? 0.1 : 0.055) : 0
    const fisheye = cinema && snap.phase === 'run' ? 0.04 + clamp((snap.speed - 36) / 45) * 0.045 : 0

    const u = this.postMat.uniforms
    u.uExposure.value = this.smoothExposure
    u.uBlurStrength.value = speedBlur
    u.uFisheye.value = fisheye
    u.uCloudImmersion.value = snap.cloudDensity
    u.uSurgeFlash.value = snap.surging ? 1.0 : 0.0
    u.uRecallFlash.value = clamp(snap.recallTimer / 0.6)
    u.uRain.value = clamp(Math.max(snap.stormIntensity, snap.waterfallCurtain * 0.85))
    u.uTime.value += dt

    // 5. Final Composite (FXAA + Bloom + Denoised Clouds + ACES Filmic)
    renderer.setRenderTarget(null)
    renderer.render(this.postScene, this.orthoCam)
  }

  dispose() {
    this.mainTarget.dispose()
    this.depthTex.dispose()
    this.bloomA.dispose()
    this.bloomB.dispose()
    this.clouds.dispose()
    this.quadGeo.dispose()
    this.bloomExtractMat.dispose()
    this.bloomBlurMat.dispose()
    this.postMat.dispose()
  }
}
