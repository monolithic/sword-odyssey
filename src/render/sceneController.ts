import * as T from 'three'
import type { Spline3D } from '../core/spline3d'
import { createEmptySample, smoothstep } from '../core/spline3d'
import type { CameraView, ComfortMode, SimEvent, SimSnapshot } from '../core/types'
import { OdysseyCameraRig } from './cameraRig'
import { CultivatorRig } from './cultivatorRig'
import { worldUniforms } from './curvatureShader'
import type { PBRTextureSet } from './pbrTextures'
import { CinematicPostPipeline } from './postProcess'
import { buildOdysseyWorld, createPhysicalSkyDome, type WorldHandles } from './worldBuilder'

/** Smooth RAF intervals, then resize in small, infrequent steps. Reallocating
 * all HDR, depth, bloom and cloud targets on every frame would itself cause stalls. */
export class ResolutionScaler {
  private scale = 1
  private averageMs = 1000 / 60
  private streak = 0
  private fixed = false

  get quality() {
    return this.scale
  }

  setQualityScale(q?: number) {
    if (q !== undefined && !Number.isFinite(q)) return
    this.fixed = q !== undefined
    if (q !== undefined) this.scale = T.MathUtils.clamp(q, 0.7, 1)
    this.streak = 0
    this.averageMs = 1000 / 60
  }

  sample(frameMs: number) {
    if (this.fixed || !Number.isFinite(frameMs) || frameMs <= 0) return
    this.averageMs += (Math.min(80, frameMs) - this.averageMs) * 0.12
    if (this.averageMs > 21) this.streak = Math.min(0, this.streak) - 1
    else if (this.averageMs < 17.6) this.streak = Math.max(0, this.streak) + 1
    else this.streak = 0
    if (this.streak <= -12 || this.streak >= 60) {
      this.scale = T.MathUtils.clamp(this.scale + (this.streak < 0 ? -0.05 : 0.025), 0.7, 1)
      this.streak = 0
    }
  }
}

export class SceneController {
  private resolution = new ResolutionScaler()
  private renderer: T.WebGLRenderer
  private scene = new T.Scene()
  private disposed = false
  readonly cameraRig = new OdysseyCameraRig()
  private cultivator: CultivatorRig
  private world: WorldHandles
  private post: CinematicPostPipeline
  private envTarget: T.WebGLRenderTarget
  private sunLight: T.DirectionalLight
  private hemiLight: T.HemisphereLight
  private swordLight: T.PointLight
  private width = 0
  private height = 0
  private renderedQuality = 1

  // Pre-allocated color & sample scratch objects (zero per-frame GC allocation!)
  private curFogColor = new T.Color(0xabc0d3)
  private curSunColor = new T.Color(0xffcf88)
  private curSkyColor = new T.Color(0x355c8e)
  private curGroundColor = new T.Color(0x3b5c30)
  private targetColor = new T.Color()
  private scratchSample = createEmptySample()
  private tmpSunA = new T.Vector3()
  private tmpSunB = new T.Vector3()
  private cloudMute = 0

  constructor(
    canvas: HTMLCanvasElement,
    private spline: Spline3D,
    private textures: PBRTextureSet,
  ) {
    const context = canvas.getContext('webgl2', { antialias: false, powerPreference: 'high-performance' })
    if (!context) throw new Error('WebGL 2 unavailable')
    this.renderer = new T.WebGLRenderer({ canvas, context, powerPreference: 'high-performance' })
    this.renderer.info.autoReset = false
    this.renderer.outputColorSpace = T.LinearSRGBColorSpace // ACES + sRGB handled in post shader
    this.renderer.toneMapping = T.NoToneMapping
    // Real-time soft shadows (tree shadows sweeping across the meadow & cultivator shadow!)
    this.renderer.shadowMap.enabled = true
    this.renderer.shadowMap.type = T.PCFSoftShadowMap

    // Bake PMREM IBL environment map directly from the physical atmospheric sky dome!
    const pmrem = new T.PMREMGenerator(this.renderer)
    const envScene = new T.Scene()
    const envSky = createPhysicalSkyDome()
    envScene.add(envSky)
    this.envTarget = pmrem.fromScene(envScene, 0.04, 0.1, 8500)
    this.scene.environment = this.envTarget.texture
    envSky.geometry.dispose()
    ;(envSky.material as T.Material).dispose()
    pmrem.dispose()

    this.scene.fog = new T.FogExp2(0xaad2ec, 0.00052)
    this.scene.add(this.cameraRig.camera)

    // Real-time shadow-casting sun + sky/ground hemisphere + subtle sword light
    this.sunLight = new T.DirectionalLight(0xfff3d4, 2.5)
    this.sunLight.castShadow = true
    this.sunLight.shadow.mapSize.set(2048, 2048)
    this.sunLight.shadow.camera.near = 10
    this.sunLight.shadow.camera.far = 360
    const sBound = 58
    this.sunLight.shadow.camera.left = -sBound
    this.sunLight.shadow.camera.right = sBound
    this.sunLight.shadow.camera.top = sBound
    this.sunLight.shadow.camera.bottom = -sBound
    this.sunLight.shadow.bias = -0.0005
    this.sunLight.shadow.normalBias = 0.04
    this.scene.add(this.sunLight, this.sunLight.target)

    this.hemiLight = new T.HemisphereLight(0x6db6f0, 0x3b5c30, 1.05)
    this.swordLight = new T.PointLight(0x52f8ee, 1.6, 12, 1.8)
    this.scene.add(this.hemiLight, this.swordLight)

    this.world = buildOdysseyWorld(this.scene, spline, textures)
    this.cultivator = new CultivatorRig(this.scene, this.cameraRig.camera)
    this.post = new CinematicPostPipeline(window.innerWidth || 1280, window.innerHeight || 720)

    this.anchorCloudBanks()
  }

  private anchorCloudBanks() {
    if (this.spline.spec.courseId === 'plunge') {
      this.post.clouds.setCloudBanks(
        this.spline.toWorld(2460, 0, -6),
        this.spline.toWorld(2595, 0, 4),
        this.spline.toWorld(195, 0, -18),
      )
    } else {
      const bank1 = this.spline.toWorld(1890, 0, -10)
      const bank2 = this.spline.toWorld(2230, 0, 2)
      this.post.clouds.setCloudBanks(bank1, bank2, this.spline.toWorld(90))
    }
  }

  /** Cleanly swaps the active 3D course world in-place without recreating WebGLRenderer or leaking GPU resources. */
  setCourse(nextSpline: Spline3D) {
    if (this.disposed) return
    this.world.dispose()
    this.spline = nextSpline
    this.world = buildOdysseyWorld(this.scene, nextSpline, this.textures)
    this.anchorCloudBanks()
    this.cameraRig.reset(true)
    this.blendActColors(0, 0)
  }

  private blendActColors(s: number, dt: number) {
    const act = this.spline.acts[this.spline.actIndexAt(s)]
    const rate = dt > 0 ? 1 - Math.exp(-3.0 * Math.min(0.08, dt)) : 1

    const sunsetBreak = act.id === 'storm_ark' ? smoothstep(2630, 2730, s) : 0
    const fogHex = sunsetBreak > 0.5 ? 0xe0bda8 : act.fogColor
    const sunHex = sunsetBreak > 0.5 ? 0xffcf88 : act.sunColor
    const skyHex = sunsetBreak > 0.5 ? 0x355c8e : act.skyColor

    this.curFogColor.lerp(this.targetColor.setHex(fogHex), rate)
    this.curSunColor.lerp(this.targetColor.setHex(sunHex), rate)
    this.curSkyColor.lerp(this.targetColor.setHex(skyHex), rate)
    this.curGroundColor.lerp(this.targetColor.setHex(act.groundColor), rate)

    worldUniforms.uFogColor.value.copy(this.curFogColor)
    worldUniforms.uSunColor.value.copy(this.curSunColor)
    worldUniforms.uSkyColor.value.copy(this.curSkyColor)

    if (this.scene.fog instanceof T.FogExp2) {
      this.scene.fog.color.copy(this.curFogColor)
      const targetDensity =
        act.id === 'storm_ark' && s < 2680
          ? 0.00145
          : act.id === 'red_canyon' || act.id === 'twin_gap'
            ? 0.00088
            : 0.00049
      this.scene.fog.density += (targetDensity - this.scene.fog.density) * rate
    }
  }

  render(snap: SimSnapshot, events: SimEvent[], view: CameraView, comfort: ComfortMode, dt: number, _time: number) {
    if (snap.phase !== 'paused') this.resolution.sample(dt * 1000)
    this.renderedQuality = this.resolution.quality
    const dpr = Math.min(1.25, window.devicePixelRatio || 1) * this.renderedQuality
    const w = Math.max(1, window.innerWidth)
    const h = Math.max(1, window.innerHeight)
    const rw = Math.max(1, Math.floor(w * dpr))
    const rh = Math.max(1, Math.floor(h * dpr))
    if (rw !== this.width || rh !== this.height) {
      this.width = rw
      this.height = rh
      this.renderer.setSize(rw, rh, false)
      this.post.resize(rw, rh)
    }

    // Freeze visual animations cleanly while paused & accumulate effDt (no unpause visual snap!)
    const effDt = snap.phase === 'paused' ? 0 : dt
    const f = this.spline.sampleAtInto(snap.s, this.scratchSample)
    if (effDt > 0) worldUniforms.uTime.value += effDt
    worldUniforms.uCurvature.value = f.curvature
    worldUniforms.uLightLevel.value = f.lightLevel
    worldUniforms.uSwordPos.value.set(snap.pos.x, snap.pos.y, snap.pos.z)
    worldUniforms.uSwordColor.value.setHex(snap.surging ? 0xffd56b : 0x52f8ee)
    worldUniforms.uSwordStrength.value = snap.surging ? 1.55 : f.isTreeHollow ? 1.2 : 0.75

    this.blendActColors(snap.s, effDt)

    const isPlunge = this.spline.spec.courseId === 'plunge'
    if (isPlunge) {
      // In Act 2 (百丈湿壁), shine angled sunlight from the open right bay onto the left wet cliff
      // so the cultivator casts a razor-crisp real-time shadow onto the sheer vertical cliff wall!
      const cliffWeight = smoothstep(500, 580, snap.s) * (1 - smoothstep(1080, 1160, snap.s))
      const sunset = smoothstep(2620, 2900, snap.s)
      this.tmpSunA.set(0.32, 0.42 - sunset * 0.14, -0.95).normalize()
      this.tmpSunB
        .copy(f.right)
        .multiplyScalar(0.86)
        .addScaledVector(f.up, 0.42)
        .addScaledVector(f.tangent, -0.25)
        .normalize()
      worldUniforms.uSunDir.value.copy(this.tmpSunA).lerp(this.tmpSunB, cliffWeight).normalize()
    } else {
      const sunset = smoothstep(2350, 3050, snap.s)
      worldUniforms.uSunDir.value.set(0.32, 0.42 - sunset * 0.15, -0.95).normalize()
    }
    this.sunLight.color.copy(this.curSunColor)
    this.sunLight.intensity = 3.22 * f.lightLevel * (1 - snap.stormIntensity * 0.42)
    this.hemiLight.color.copy(this.curSkyColor)
    this.hemiLight.groundColor.copy(this.curGroundColor)
    this.hemiLight.intensity = 1.38 * Math.max(0.55, f.lightLevel)

    // Keep compact 2048² shadow frustum snapped cleanly around the cultivator (zero shadow shimmer!)
    const snapGrid = 1.2
    const tx = Math.round(snap.pos.x / snapGrid) * snapGrid
    const ty = Math.round(snap.pos.y / snapGrid) * snapGrid
    const tz = Math.round(snap.pos.z / snapGrid) * snapGrid
    this.sunLight.target.position.set(tx, ty, tz)
    this.sunLight.position.set(tx, ty, tz).addScaledVector(worldUniforms.uSunDir.value, 145)
    this.sunLight.target.updateMatrixWorld()

    this.swordLight.position.set(snap.pos.x, snap.pos.y + 0.55, snap.pos.z)
    this.swordLight.color.setHex(f.isTreeHollow ? 0xffd584 : worldUniforms.uSwordColor.value.getHex())
    this.swordLight.intensity = snap.surging ? 3.2 : f.isTreeHollow ? 3.6 : 1.2

    const targetMute = f.isTreeHollow ? 0.9 : 0
    this.cloudMute += (targetMute - this.cloudMute) * (1 - Math.exp(-5 * Math.min(0.08, effDt)))

    this.cameraRig.update(snap, this.spline, view, comfort, w / h, effDt, worldUniforms.uTime.value)
    this.cultivator.update(snap, this.spline, view, events, effDt, worldUniforms.uTime.value)
    this.world.update(this.cameraRig.camera, worldUniforms.uTime.value, snap.s)

    // Aggregate the entire frame, including shadows and all post passes.
    this.renderer.info.reset()
    this.post.render(
      this.renderer,
      this.scene,
      this.cameraRig.camera,
      snap,
      comfort,
      f.lightLevel,
      this.cloudMute,
      effDt,
    )
  }

  setQualityScale(q?: number) {
    this.resolution.setQualityScale(q)
  }

  getRenderStats() {
    const gl = this.renderer.getContext()
    const contextLost = this.disposed || gl.isContextLost()
    const { render, memory } = this.renderer.info
    return {
      drawCalls: contextLost ? 0 : render.calls,
      triangles: contextLost ? 0 : render.triangles,
      quality: this.resolution.quality,
      renderedQuality: this.renderedQuality,
      glError: contextLost ? gl.CONTEXT_LOST_WEBGL : gl.getError(),
      contextLost,
      valid: !contextLost,
      courseId: this.spline.spec.courseId,
      geometries: contextLost ? 0 : memory.geometries,
      textures: contextLost ? 0 : memory.textures,
    }
  }

  resetCamera() {
    this.cameraRig.reset()
  }

  dispose() {
    if (this.disposed) return
    this.disposed = true
    this.sunLight.shadow.dispose()
    this.world.dispose()
    this.cultivator.dispose()
    this.post.dispose()
    this.envTarget.dispose()
    this.renderer.dispose()
  }
}
