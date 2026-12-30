import * as T from 'three'
import { CLOUD_THRESHOLD } from '../core/simulation'
import { createEmptySample, type Spline3D } from '../core/spline3d'
import type { SimEvent, SimSnapshot } from '../core/types'

const pentatonic = [293.66, 329.63, 392.0, 440.0, 523.25, 587.33]

function finiteOr(v: number | undefined, fallback: number) {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback
}

function makeSoftLimiterCurve(drive = 1.08, ceiling = 0.96, samples = 2048) {
  const curve = new Float32Array(samples)
  const norm = ceiling / Math.tanh(drive)
  for (let i = 0; i < samples; i++) {
    const x = (i * 2) / (samples - 1) - 1
    curve[i] = Math.tanh(x * drive) * norm
  }
  return curve
}

function makeZoneIR(ctx: AudioContext, seconds: number, brightness: number, decayExp: number) {
  const sr = ctx.sampleRate || 44100
  const len = Math.floor(sr * seconds)
  const buf = ctx.createBuffer(2, len, sr)
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch)
    let lp = 0
    for (let i = 0; i < len; i++) {
      const t = i / len
      const w = Math.random() * 2 - 1
      lp = lp * (1 - brightness) + w * brightness
      const early = i < sr * 0.14 && i % Math.floor(sr * (0.021 + ch * 0.008)) < 14 ? 1.75 : 1.0
      d[i] = lp * 0.34 * early * Math.pow(1 - t, decayExp)
    }
  }
  return buf
}

/** Stereo decorrelated pink noise for natural open-air mountain wind & rolling thunder. */
function makePinkNoiseBuffer(ctx: AudioContext, seconds = 4) {
  const sr = ctx.sampleRate || 44100
  const len = Math.floor(sr * seconds)
  const buf = ctx.createBuffer(2, len, sr)
  for (let ch = 0; ch < 2; ch++) {
    const out = buf.getChannelData(ch)
    let b0 = 0,
      b1 = 0,
      b2 = 0,
      b3 = 0,
      b4 = 0,
      b5 = 0,
      b6 = 0
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1
      b0 = 0.99886 * b0 + w * 0.0555179
      b1 = 0.99332 * b1 + w * 0.0750759
      b2 = 0.969 * b2 + w * 0.153852
      b3 = 0.8665 * b3 + w * 0.3104856
      b4 = 0.55 * b4 + w * 0.5329522
      b5 = -0.7616 * b5 - w * 0.016898
      out[i] = Math.max(-1, Math.min(1, (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.15))
      b6 = w * 0.115926
    }
  }
  return buf
}

/**
 * Procedural realistic heavy downpour rain buffer:
 * warm rain-curtain wash + hundreds of broadband stereo water-drop splats (ZERO synthetic sine-chirp blips!).
 */
function makeRainPeltingBuffer(ctx: AudioContext, seconds = 4) {
  const sr = ctx.sampleRate || 44100
  const len = Math.floor(sr * seconds)
  const buf = ctx.createBuffer(2, len, sr)
  const dL = buf.getChannelData(0)
  const dR = buf.getChannelData(1)

  // Layer 1: Warm, organic pouring downpour curtain (band-shaped pink-ish rain wash with gentle gust swell)
  let lp1L = 0,
    lp2L = 0,
    lp1R = 0,
    lp2R = 0
  for (let i = 0; i < len; i++) {
    const swell = 0.85 + 0.15 * Math.sin((2 * Math.PI * i) / len)
    const wL = Math.random() * 2 - 1
    const wR = Math.random() * 2 - 1
    lp1L = lp1L * 0.72 + wL * 0.28
    lp2L = lp2L * 0.94 + lp1L * 0.06
    lp1R = lp1R * 0.72 + wR * 0.28
    lp2R = lp2R * 0.94 + lp1R * 0.06
    // Mid-high rain sheet (lp1 - lp2 removes mud while keeping rich pouring water texture!)
    dL[i] = (lp1L - lp2L * 0.75) * 0.52 * swell
    dR[i] = (lp1R - lp2R * 0.75) * 0.52 * swell
  }

  // Layer 2: Dense natural broadband water-drop splats hitting visor/shoulders/sword (92% crisp impulse, 0% whistle!)
  const drops = Math.floor(seconds * 520)
  for (let k = 0; k < drops; k++) {
    const start = Math.floor(Math.random() * (len - 320))
    const pan = Math.random() * 2 - 1
    const gL = Math.cos(((pan + 1) * Math.PI) / 4)
    const gR = Math.sin(((pan + 1) * Math.PI) / 4)
    const amp = 0.12 + Math.random() * 0.36
    const dur = Math.floor(sr * (0.0014 + Math.random() * 0.0038))
    const bright = 0.32 + Math.random() * 0.52
    let f = 0
    for (let j = 0; j < dur; j++) {
      const u = j / dur
      const w = Math.random() * 2 - 1
      f = f * (1 - bright) + w * bright
      const splat = (w - f * 0.55) * Math.exp(-u * 8.5) * amp
      const idx = (start + j) % len
      dL[idx] += splat * gL
      dR[idx] += splat * gR
    }
  }
  for (let i = 0; i < len; i++) {
    dL[i] = Math.tanh(dL[i] * 1.1)
    dR[i] = Math.tanh(dR[i] * 1.1)
  }
  return buf
}

/**
 * Procedural wingsuit/cape cloth-whipping buffer: crisp percussive fabric snaps & low-mid cloth thumps
 * looped at variable playbackRate proportional to airspeed (feels authentically like 200+ km/h diving!).
 */
function makeClothFlapBuffer(ctx: AudioContext, seconds = 2.4) {
  const sr = ctx.sampleRate || 44100
  const len = Math.floor(sr * seconds)
  const buf = ctx.createBuffer(2, len, sr)
  const dL = buf.getChannelData(0)
  const dR = buf.getChannelData(1)

  // Irregular turbulent fabric whip impulses (~15 flaps/sec at 1.0x rate, scales with speed!)
  const flaps = Math.floor(seconds * 15)
  for (let k = 0; k < flaps; k++) {
    const center = Math.floor(((k + 0.15 + Math.random() * 0.65) / flaps) * len)
    const dur = Math.floor(sr * (0.026 + Math.random() * 0.03))
    const pan = (Math.random() - 0.5) * 0.7
    const gL = Math.cos(((pan + 1) * Math.PI) / 4)
    const gR = Math.sin(((pan + 1) * Math.PI) / 4)
    const amp = 0.55 + Math.random() * 0.45
    let lp = 0
    for (let j = 0; j < dur; j++) {
      const u = j / dur
      const env = Math.sin(Math.PI * Math.pow(u, 0.55)) * Math.exp(-u * 2.6)
      const w = Math.random() * 2 - 1
      lp = lp * 0.78 + w * 0.22
      // Low fabric thump + crisp silk snap transient
      const thump = Math.sin((2 * Math.PI * (145 + (1 - u) * 95) * j) / sr) * 0.35
      const snap = (lp * 0.85 + w * 0.25) * 0.9
      const s = (thump + snap) * env * amp
      const idx = (center + j) % len
      dL[idx] += s * gL
      dR[idx] += s * gR
    }
  }
  for (let i = 0; i < len; i++) {
    dL[i] = Math.tanh(dL[i] * 1.15)
    dR[i] = Math.tanh(dR[i] * 1.15)
  }
  return buf
}

export interface AudioListenerPose {
  pos: T.Vector3
  forward: T.Vector3
  up: T.Vector3
}

/**
 * Hyperrealistic 3D Spatial Nature & Wingsuit-Grade Audio Engine (inspired by OpenAI's 3D audio guide):
 * - ZERO car-engine sawtooth drones & ZERO continuous harsh sine beeps!
 * - Organic turbulent high-altitude mountain air + prominent speed-reactive cape/cloth whipping
 * - HRTF 3D spatialization (PannerNode panningModel='HRTF' + orthonormal camera AudioListener)
 * - Dual zone convolver reverbs (Canyon Stone vs Glacial Ice) + tree-hollow lowpass occlusion
 * - Chest-shaking lightning whip-crack + distance-delayed rolling mountain thunder + pelting raindrops
 * - Torrential pass-through waterfall roar, sparse crystalline ice cracks, directional near-miss Doppler whooshes
 */
export class OdysseyAudio {
  private ctx?: AudioContext
  private master!: GainNode
  private compressor!: DynamicsCompressorNode
  private limiter?: WaveShaperNode
  private thunderWarmthCurve?: Float32Array<ArrayBuffer>
  private occlusionFilter!: BiquadFilterNode
  private sfxBus!: GainNode
  private musicBus!: GainNode
  private canyonWet!: GainNode
  private iceWet!: GainNode

  // Organic rushing mountain air + prominent wingsuit-grade cape whipping (NO engine oscillators!)
  private airLowFilter!: BiquadFilterNode
  private airLowGain!: GainNode
  private airMidFilter!: BiquadFilterNode
  private airMidGain!: GainNode
  private airHighFilter!: BiquadFilterNode
  private airHighGain!: GainNode
  private clothSrc!: AudioBufferSourceNode
  private clothFilter!: BiquadFilterNode
  private clothGain!: GainNode

  // Weather & biome continuous beds
  private waterFilter!: BiquadFilterNode
  private waterGain!: GainNode
  private waterfallLowGain!: GainNode
  private waterfallHighGain!: GainNode
  private rainGain!: GainNode

  private whiteBuf!: AudioBuffer
  private pinkBuf!: AudioBuffer
  private rainBuf!: AudioBuffer
  private clothBuf!: AudioBuffer
  private duckUntil = 0
  private nextThunderAt = 0
  private nextWhooshAt = 0
  private nextIceCrackAt = 0
  private nextCraneAt = 0
  private wasStorming = false
  private lastStormIntensity = 0
  private paused = false
  muted = false

  // Scratch vectors & sample (zero per-frame GC)
  private camFwd = new T.Vector3(0, 0, -1)
  private camUp = new T.Vector3(0, 1, 0)
  private camRight = new T.Vector3(1, 0, 0)
  private scratchSample = createEmptySample()
  // Track in-flight transient spatial voices so onended & resetRun/dispose disconnect & stop cleanly (0 dangling nodes!)
  private activeVoices = new Set<() => void>()

  get isReady() {
    return Boolean(this.ctx)
  }

  private safeFreq(hz: number, minHz = 24) {
    const sr = this.ctx?.sampleRate || 44100
    const maxHz = Math.max(minHz + 1, sr * 0.44)
    return Math.max(minHz, Math.min(maxHz, finiteOr(hz, minHz)))
  }

  unlock() {
    if (!this.ctx && typeof AudioContext !== 'undefined') {
      const ctx = (this.ctx = new AudioContext())
      this.master = ctx.createGain()
      this.master.gain.value = 0

      // Broadcast dynamics compressor + strict zero-latency WaveShaper safety limiter (peak <= 0.96, ZERO clipping!)
      let outputHead: AudioNode = ctx.destination
      if (typeof ctx.createWaveShaper === 'function') {
        this.limiter = ctx.createWaveShaper()
        this.limiter.curve = makeSoftLimiterCurve(1.08, 0.96)
        // 'none' avoids 2x reconstruction-filter peak overshoot, strictly guaranteeing <= 0.96 absolute peak!
        this.limiter.oversample = 'none'
        this.limiter.connect(ctx.destination)
        outputHead = this.limiter
        this.thunderWarmthCurve = makeSoftLimiterCurve(2.8, 0.92, 1024)
      }
      if (typeof ctx.createDynamicsCompressor === 'function') {
        this.compressor = ctx.createDynamicsCompressor()
        this.compressor.threshold.value = -10
        this.compressor.knee.value = 12
        this.compressor.ratio.value = 8
        this.compressor.attack.value = 0.002
        this.compressor.release.value = 0.14
        this.master.connect(this.compressor).connect(outputHead)
      } else {
        this.master.connect(outputHead)
      }

      // Environmental occlusion lowpass (muffles highs naturally inside giant tree hollow / thick cloud)
      this.occlusionFilter = ctx.createBiquadFilter()
      this.occlusionFilter.type = 'lowpass'
      this.occlusionFilter.frequency.value = this.safeFreq(16000)
      this.occlusionFilter.Q.value = 0.65
      this.occlusionFilter.connect(this.master)

      this.sfxBus = ctx.createGain()
      this.sfxBus.gain.value = 1.0
      this.sfxBus.connect(this.occlusionFilter)

      this.musicBus = ctx.createGain()
      this.musicBus.gain.value = 0.2
      this.musicBus.connect(this.master)

      // Dual Zone Convolver Reverbs (Canyon Stone vs Glacial Ice)
      this.canyonWet = ctx.createGain()
      this.canyonWet.gain.value = 0.22
      this.iceWet = ctx.createGain()
      this.iceWet.gain.value = 0
      if (typeof ctx.createConvolver === 'function') {
        try {
          const canyonRev = ctx.createConvolver()
          canyonRev.buffer = makeZoneIR(ctx, 1.7, 0.26, 2.4)
          this.sfxBus.connect(canyonRev)
          this.musicBus.connect(canyonRev)
          canyonRev.connect(this.canyonWet).connect(this.master)

          const iceRev = ctx.createConvolver()
          iceRev.buffer = makeZoneIR(ctx, 2.3, 0.56, 1.85)
          this.sfxBus.connect(iceRev)
          iceRev.connect(this.iceWet).connect(this.master)
        } catch {
          /* dry fallback */
        }
      }

      const sr = ctx.sampleRate || 44100
      this.whiteBuf = ctx.createBuffer(2, sr * 2, sr)
      for (let ch = 0; ch < 2; ch++) {
        const d = this.whiteBuf.getChannelData(ch)
        for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1
      }
      this.pinkBuf = makePinkNoiseBuffer(ctx, 4)
      this.rainBuf = makeRainPeltingBuffer(ctx, 4)
      this.clothBuf = makeClothFlapBuffer(ctx, 2.4)

      const loopNoise = (buf: AudioBuffer) => {
        const src = ctx.createBufferSource()
        src.buffer = buf
        src.loop = true
        src.start()
        return src
      }

      // --- 1. Pure Organic Mountain Air Wind (wide gentle Q — ZERO engine/buzz resonance!) ---
      this.airLowFilter = ctx.createBiquadFilter()
      this.airLowFilter.type = 'lowpass'
      this.airLowFilter.frequency.value = this.safeFreq(150)
      this.airLowFilter.Q.value = 0.55
      this.airLowGain = ctx.createGain()
      this.airLowGain.gain.value = 0
      loopNoise(this.pinkBuf).connect(this.airLowFilter).connect(this.airLowGain).connect(this.master)

      this.airMidFilter = ctx.createBiquadFilter()
      this.airMidFilter.type = 'bandpass'
      this.airMidFilter.frequency.value = this.safeFreq(460)
      this.airMidFilter.Q.value = 0.52
      this.airMidGain = ctx.createGain()
      this.airMidGain.gain.value = 0
      loopNoise(this.pinkBuf).connect(this.airMidFilter).connect(this.airMidGain).connect(this.occlusionFilter)

      this.airHighFilter = ctx.createBiquadFilter()
      this.airHighFilter.type = 'bandpass'
      this.airHighFilter.frequency.value = this.safeFreq(2100)
      this.airHighFilter.Q.value = 0.65
      this.airHighGain = ctx.createGain()
      this.airHighGain.gain.value = 0
      loopNoise(this.pinkBuf).connect(this.airHighFilter).connect(this.airHighGain).connect(this.occlusionFilter)

      // --- 2. Prominent Wingsuit-Grade Cape & Robe Wind-Whipping (variable playbackRate!) ---
      this.clothSrc = loopNoise(this.clothBuf)
      this.clothFilter = ctx.createBiquadFilter()
      this.clothFilter.type = 'bandpass'
      this.clothFilter.frequency.value = this.safeFreq(620)
      this.clothFilter.Q.value = 0.55
      this.clothGain = ctx.createGain()
      this.clothGain.gain.value = 0
      this.clothSrc.connect(this.clothFilter).connect(this.clothGain).connect(this.occlusionFilter)

      // --- 3. Creek Skim, Torrential Pass-Through Waterfall & Pelting Raindrops ---
      this.waterFilter = ctx.createBiquadFilter()
      this.waterFilter.type = 'highpass'
      this.waterFilter.frequency.value = this.safeFreq(1800)
      this.waterGain = ctx.createGain()
      this.waterGain.gain.value = 0
      loopNoise(this.whiteBuf).connect(this.waterFilter).connect(this.waterGain).connect(this.sfxBus)

      const wfLow = ctx.createBiquadFilter()
      wfLow.type = 'lowpass'
      wfLow.frequency.value = this.safeFreq(340)
      this.waterfallLowGain = ctx.createGain()
      this.waterfallLowGain.gain.value = 0
      loopNoise(this.pinkBuf).connect(wfLow).connect(this.waterfallLowGain).connect(this.master)

      const wfHigh = ctx.createBiquadFilter()
      wfHigh.type = 'bandpass'
      wfHigh.frequency.value = this.safeFreq(1550)
      wfHigh.Q.value = 0.45
      this.waterfallHighGain = ctx.createGain()
      this.waterfallHighGain.gain.value = 0
      loopNoise(this.pinkBuf).connect(wfHigh).connect(this.waterfallHighGain).connect(this.sfxBus)

      // Real raindrop-pelting stereo rain buffer (NOT harsh white-noise hiss!)
      this.rainGain = ctx.createGain()
      this.rainGain.gain.value = 0
      loopNoise(this.rainBuf).connect(this.rainGain).connect(this.master)
    }
    if (!this.paused && this.ctx?.state === 'suspended') void this.ctx.resume().catch(() => {})
  }

  private registerVoice(sources: AudioScheduledSourceNode[], nodes: AudioNode[], tail: AudioScheduledSourceNode) {
    let cleaned = false
    const cleanup = (stopSources: boolean) => {
      if (cleaned) return
      cleaned = true
      this.activeVoices.delete(stopAndClean)
      if (stopSources) {
        for (const s of sources) {
          try {
            s.stop()
          } catch {
            /* already stopped */
          }
        }
      }
      for (const n of nodes) {
        try {
          n.disconnect()
        } catch {
          /* already disconnected */
        }
      }
    }
    const stopAndClean = () => cleanup(true)
    this.activeVoices.add(stopAndClean)
    tail.onended = () => cleanup(false)
  }

  private stopAllVoices() {
    for (const stop of [...this.activeVoices]) stop()
    this.activeVoices.clear()
  }

  resetRun() {
    this.stopAllVoices()
    this.duckUntil = 0
    this.nextThunderAt = 0
    this.nextWhooshAt = 0
    this.nextIceCrackAt = 0
    this.nextCraneAt = 0
    this.wasStorming = false
    this.lastStormIntensity = 0
    if (this.ctx) {
      const now = this.ctx.currentTime
      const suspended = this.ctx.state !== 'running'
      for (const g of [
        this.rainGain,
        this.waterfallLowGain,
        this.waterfallHighGain,
        this.waterGain,
        this.clothGain,
        this.airHighGain,
      ]) {
        if (!g) continue
        if (typeof g.gain.cancelScheduledValues === 'function') g.gain.cancelScheduledValues(now)
        if (suspended) {
          g.gain.value = 0
          g.gain.setValueAtTime(0, now)
        } else {
          g.gain.setTargetAtTime(0, now, 0.012)
        }
      }
    }
  }

  pause() {
    this.paused = true
    if (this.ctx && this.ctx.state === 'running') {
      const now = this.ctx.currentTime
      this.master.gain.setTargetAtTime(0, now, 0.02)
      void this.ctx.suspend().catch(() => {})
    }
  }

  resume() {
    this.paused = false
    if (this.ctx && this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {})
    }
  }

  /** Creates a real HRTF 3D spatialized PannerNode relative to the camera listener (OpenAI 3D audio guide!). */
  private createSpatialNode(
    wx: number,
    wy: number,
    wz: number,
    dest: AudioNode = this.sfxBus,
    refDistance = 14,
    rolloffFactor = 0.85,
  ): AudioNode {
    const ctx = this.ctx!
    const x = finiteOr(wx, 0)
    const y = finiteOr(wy, 0)
    const z = finiteOr(wz, 0)
    if (typeof ctx.createPanner === 'function') {
      const p = ctx.createPanner()
      p.panningModel = 'HRTF'
      p.distanceModel = 'inverse'
      p.refDistance = refDistance
      p.maxDistance = 420
      p.rolloffFactor = rolloffFactor
      if (p.positionX) {
        p.positionX.value = x
        p.positionY.value = y
        p.positionZ.value = z
      } else {
        p.setPosition(x, y, z)
      }
      p.connect(dest)
      return p
    }
    return dest
  }

  private syncListener(camera?: T.PerspectiveCamera, snap?: SimSnapshot) {
    const ctx = this.ctx
    if (!ctx || !ctx.listener) return
    const l = ctx.listener
    const px = finiteOr(camera ? camera.position.x : snap?.pos.x, 0)
    const py = finiteOr(camera ? camera.position.y : snap?.pos.y, 0)
    const pz = finiteOr(camera ? camera.position.z : snap?.pos.z, 0)
    if (camera) {
      camera.getWorldDirection(this.camFwd)
      if (!Number.isFinite(this.camFwd.x) || !Number.isFinite(this.camFwd.y) || !Number.isFinite(this.camFwd.z)) {
        this.camFwd.set(0, 0, -1)
      }
      this.camUp.copy(camera.up)
      if (!Number.isFinite(this.camUp.x) || !Number.isFinite(this.camUp.y) || !Number.isFinite(this.camUp.z)) {
        this.camUp.set(0, 1, 0)
      }
      this.camRight.crossVectors(this.camFwd, this.camUp)
      if (this.camRight.lengthSq() < 1e-6) this.camRight.set(1, 0, 0)
      else this.camRight.normalize()
      this.camUp.crossVectors(this.camRight, this.camFwd).normalize()
    } else {
      this.camFwd.set(0, 0, -1)
      this.camUp.set(0, 1, 0)
      this.camRight.set(1, 0, 0)
    }
    if (l.positionX && l.forwardX && l.upX) {
      const now = ctx.currentTime
      l.positionX.setTargetAtTime(px, now, 0.02)
      l.positionY.setTargetAtTime(py, now, 0.02)
      l.positionZ.setTargetAtTime(pz, now, 0.02)
      l.forwardX.setTargetAtTime(this.camFwd.x, now, 0.02)
      l.forwardY.setTargetAtTime(this.camFwd.y, now, 0.02)
      l.forwardZ.setTargetAtTime(this.camFwd.z, now, 0.02)
      l.upX.setTargetAtTime(this.camUp.x, now, 0.02)
      l.upY.setTargetAtTime(this.camUp.y, now, 0.02)
      l.upZ.setTargetAtTime(this.camUp.z, now, 0.02)
    } else if (typeof l.setPosition === 'function' && typeof l.setOrientation === 'function') {
      l.setPosition(px, py, pz)
      l.setOrientation(this.camFwd.x, this.camFwd.y, this.camFwd.z, this.camUp.x, this.camUp.y, this.camUp.z)
    }
  }

  /**
   * Unmistakable Close-Range Thunderbolt Whip-Crack + Chest-Shaking Rolling Mountain Thunder!
   * - Sharp electric crack & shockwave use tight HRTF 3D spatialization for exact bolt localization;
   * - Rolling mountain thunder uses an independent weak-rolloff canyon channel + warm saturation
   *   so all 3 mountain echo crests stay massive even when flying away at 320 km/h!
   */
  private triggerLightningThunder(snap: SimSnapshot, now: number) {
    const ctx = this.ctx!
    const side = Math.random() < 0.5 ? -1 : 1
    const dist = 12 + Math.random() * 14
    const posX = finiteOr(snap.pos.x, 0)
    const posY = finiteOr(snap.pos.y, 0)
    const posZ = finiteOr(snap.pos.z, 0)
    const sx = posX + this.camRight.x * side * dist + this.camFwd.x * 14
    const sy = posY + 10 + Math.random() * 8
    const sz = posZ + this.camRight.z * side * dist + this.camFwd.z * 14
    const crackSpatial = this.createSpatialNode(sx, sy, sz, this.master, 16, 0.85)
    // Weak-rolloff sky/canyon channel for the 3-second rolling thunder tail (never buried at 89 m/s!)
    const thunderSpatial = this.createSpatialNode(
      posX + this.camRight.x * side * 38 + this.camFwd.x * 95,
      posY + 24,
      posZ + this.camRight.z * side * 38 + this.camFwd.z * 95,
      this.master,
      260,
      0.08,
    )

    // 1. Razor-sharp high-voltage electric arc SNAP/CRACK (immediate with flash!)
    const crack = ctx.createBufferSource()
    crack.buffer = this.whiteBuf
    const hp = ctx.createBiquadFilter()
    hp.type = 'bandpass'
    hp.frequency.setValueAtTime(this.safeFreq(2800), now)
    hp.frequency.exponentialRampToValueAtTime(this.safeFreq(260), now + 0.34)
    hp.Q.value = 0.55
    const cg = ctx.createGain()
    cg.gain.setValueAtTime(0.001, now)
    cg.gain.linearRampToValueAtTime(1.05, now + 0.004)
    cg.gain.exponentialRampToValueAtTime(0.22, now + 0.09)
    cg.gain.exponentialRampToValueAtTime(0.0001, now + 0.38)
    crack.connect(hp).connect(cg).connect(crackSpatial)
    crack.start(now)
    crack.stop(now + 0.4)

    // 2. Immediate chest-thump shockwave boom (98 -> 30 Hz sub impact)
    const boom = ctx.createOscillator()
    boom.type = 'triangle'
    boom.frequency.setValueAtTime(this.safeFreq(98), now)
    boom.frequency.exponentialRampToValueAtTime(this.safeFreq(30), now + 0.55)
    const bg = ctx.createGain()
    bg.gain.setValueAtTime(0.001, now)
    bg.gain.linearRampToValueAtTime(0.68, now + 0.015)
    bg.gain.exponentialRampToValueAtTime(0.0001, now + 0.58)
    boom.connect(bg).connect(crackSpatial)
    boom.start(now)
    boom.stop(now + 0.6)

    // 3. Distance-delayed rolling mountain thunder (3 strong canyon crests, warm low-end saturation!)
    const delay = 0.14 + (dist / 26) * 0.18
    const t0 = now + delay
    const rumble = ctx.createBufferSource()
    rumble.buffer = this.pinkBuf
    const lp = ctx.createBiquadFilter()
    lp.type = 'lowpass'
    lp.frequency.setValueAtTime(this.safeFreq(230), t0)
    lp.frequency.exponentialRampToValueAtTime(this.safeFreq(55), t0 + 2.8)
    lp.Q.value = 1.3
    const rg = ctx.createGain()
    rg.gain.setValueAtTime(0.001, t0)
    rg.gain.linearRampToValueAtTime(1.55, t0 + 0.08)
    rg.gain.linearRampToValueAtTime(0.95, t0 + 0.48)
    rg.gain.linearRampToValueAtTime(1.48, t0 + 0.9)
    rg.gain.linearRampToValueAtTime(0.85, t0 + 1.55)
    rg.gain.linearRampToValueAtTime(1.18, t0 + 1.95)
    rg.gain.exponentialRampToValueAtTime(0.0001, t0 + 2.95)

    const nodes: AudioNode[] = [crack, hp, cg, boom, bg, rumble, lp, rg]
    if (typeof ctx.createWaveShaper === 'function' && this.thunderWarmthCurve) {
      const warm = ctx.createWaveShaper()
      warm.curve = this.thunderWarmthCurve
      rumble.connect(lp).connect(warm).connect(rg).connect(thunderSpatial)
      nodes.push(warm)
    } else {
      rumble.connect(lp).connect(rg).connect(thunderSpatial)
    }
    rumble.start(t0)
    rumble.stop(t0 + 3.0)

    if (crackSpatial !== this.master) nodes.push(crackSpatial)
    if (thunderSpatial !== this.master) nodes.push(thunderSpatial)
    this.registerVoice([crack, boom, rumble], nodes, rumble)
  }

  /**
   * Short, crisp glacial ice-fracture crackle (replaces the harsh continuous ice sine beep!).
   * Plays only sparse 80ms crystalline ticks echoing inside the Sapphire Ice Crevasse.
   */
  private triggerIceCrackle(snap: SimSnapshot, now: number) {
    const ctx = this.ctx!
    const side = Math.random() < 0.5 ? -1 : 1
    const sx = finiteOr(snap.pos.x, 0) + this.camRight.x * side * 9 + this.camFwd.x * 8
    const sy = finiteOr(snap.pos.y, 0) + (Math.random() - 0.3) * 4
    const sz = finiteOr(snap.pos.z, 0) + this.camRight.z * side * 9 + this.camFwd.z * 8
    const spatial = this.createSpatialNode(sx, sy, sz, this.sfxBus)

    const src = ctx.createBufferSource()
    src.buffer = this.whiteBuf
    const bp = ctx.createBiquadFilter()
    bp.type = 'bandpass'
    bp.frequency.setValueAtTime(this.safeFreq(2400 + Math.random() * 1800), now)
    bp.Q.value = 1.25
    const g = ctx.createGain()
    g.gain.setValueAtTime(0.0001, now)
    g.gain.linearRampToValueAtTime(0.18, now + 0.003)
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.08)
    src.connect(bp).connect(g).connect(spatial)
    src.start(now)
    src.stop(now + 0.16)
    const nodes: AudioNode[] = [src, bp, g]
    if (spatial !== this.sfxBus) nodes.push(spatial)
    this.registerVoice([src], nodes, src)
  }

  /** Directional HRTF Doppler Near-Miss Whoosh when skimming sheer cliffs, twin-peak walls, or obstacles! */
  private triggerNearMissWhoosh(snap: SimSnapshot, side: number, intensity: number, now: number) {
    const ctx = this.ctx!
    const sx = finiteOr(snap.pos.x, 0) + this.camRight.x * side * 6
    const sy = finiteOr(snap.pos.y, 0) + 0.5
    const sz = finiteOr(snap.pos.z, 0) + this.camRight.z * side * 6
    const spatial = this.createSpatialNode(sx, sy, sz, this.sfxBus)

    const src = ctx.createBufferSource()
    src.buffer = this.pinkBuf
    const bp = ctx.createBiquadFilter()
    bp.type = 'bandpass'
    bp.Q.value = 1.6
    bp.frequency.setValueAtTime(this.safeFreq(1180), now)
    bp.frequency.exponentialRampToValueAtTime(this.safeFreq(210), now + 0.36)
    const g = ctx.createGain()
    g.gain.setValueAtTime(0.001, now)
    g.gain.linearRampToValueAtTime(0.68 * finiteOr(intensity, 0.5), now + 0.04)
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.38)
    src.connect(bp).connect(g).connect(spatial)
    src.start(now)
    src.stop(now + 0.4)
    const nodes: AudioNode[] = [src, bp, g]
    if (spatial !== this.sfxBus) nodes.push(spatial)
    this.registerVoice([src], nodes, src)
  }

  /** Distant spatialized white-crane cry over open bays & waterfall valleys. */
  private triggerCraneCall(snap: SimSnapshot, side: number, now: number) {
    const ctx = this.ctx!
    const sx = finiteOr(snap.pos.x, 0) + this.camRight.x * side * 26 + this.camFwd.x * 20
    const sy = finiteOr(snap.pos.y, 0) + 12
    const sz = finiteOr(snap.pos.z, 0) + this.camRight.z * side * 26 + this.camFwd.z * 20
    const spatial = this.createSpatialNode(sx, sy, sz, this.sfxBus)
    const osc = ctx.createOscillator()
    osc.type = 'triangle'
    osc.frequency.setValueAtTime(this.safeFreq(1680), now)
    osc.frequency.exponentialRampToValueAtTime(this.safeFreq(2240), now + 0.14)
    osc.frequency.exponentialRampToValueAtTime(this.safeFreq(1420), now + 0.42)
    const g = ctx.createGain()
    g.gain.setValueAtTime(0.0001, now)
    g.gain.linearRampToValueAtTime(0.08, now + 0.04)
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.46)
    osc.connect(g).connect(spatial)
    osc.start(now)
    osc.stop(now + 0.48)
    const nodes: AudioNode[] = [osc, g]
    if (spatial !== this.sfxBus) nodes.push(spatial)
    this.registerVoice([osc], nodes, osc)
  }

  private tone(
    hz: number,
    endHz: number,
    dur: number,
    vol: number,
    type: OscillatorType = 'sine',
    delay = 0,
    bus: GainNode = this.sfxBus,
  ) {
    const ctx = this.ctx!
    const t0 = ctx.currentTime + delay
    const osc = ctx.createOscillator()
    const g = ctx.createGain()
    osc.type = type
    osc.frequency.setValueAtTime(this.safeFreq(hz), t0)
    osc.frequency.exponentialRampToValueAtTime(this.safeFreq(endHz), t0 + dur)
    g.gain.setValueAtTime(0.0001, t0)
    g.gain.linearRampToValueAtTime(Math.max(0.0001, finiteOr(vol, 0.05)), t0 + 0.008)
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur)
    osc.connect(g).connect(bus)
    osc.start(t0)
    osc.stop(t0 + dur + 0.02)
    this.registerVoice([osc], [osc, g], osc)
  }

  private noiseBurst(hz: number, endHz: number, dur: number, vol: number, delay = 0) {
    const ctx = this.ctx!
    const t0 = ctx.currentTime + delay
    const src = ctx.createBufferSource()
    src.buffer = this.pinkBuf
    const f = ctx.createBiquadFilter()
    f.type = 'bandpass'
    f.frequency.setValueAtTime(this.safeFreq(hz, 60), t0)
    f.frequency.exponentialRampToValueAtTime(this.safeFreq(endHz, 60), t0 + dur)
    const g = ctx.createGain()
    g.gain.setValueAtTime(0.0001, t0)
    g.gain.linearRampToValueAtTime(Math.max(0.0001, finiteOr(vol, 0.1)), t0 + 0.015)
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur)
    src.connect(f).connect(g).connect(this.sfxBus)
    src.start(t0)
    src.stop(t0 + dur + 0.02)
    this.registerVoice([src], [src, f, g], src)
  }

  update(snap: SimSnapshot, events: SimEvent[], spline?: Spline3D, camera?: T.PerspectiveCamera) {
    // NEVER schedule nodes while suspended! Prevents oscillator pile-up blast on resume.
    if (!this.ctx || this.ctx.state !== 'running' || this.paused) return

    const now = this.ctx.currentTime
    const active = snap.phase === 'run'
    this.syncListener(camera, snap)

    const s = finiteOr(snap.s, 0)
    const speed = Math.max(0, finiteOr(snap.speed, 0))
    const lateral = finiteOr(snap.lateral, 0)
    const altitude = finiteOr(snap.altitude, 1)
    const cloudDensity = Math.max(0, Math.min(1, finiteOr(snap.cloudDensity, 0)))
    const stormIntensity = Math.max(0, Math.min(1, finiteOr(snap.stormIntensity, this.lastStormIntensity)))
    this.lastStormIntensity = stormIntensity
    const waterfallCurtain = Math.max(0, Math.min(1, finiteOr(snap.waterfallCurtain, 0)))

    const actId = spline?.acts[snap.actIndex]?.id ?? 'ridge'
    const isIce = actId === 'ice_crevasse'
    const isNarrow = actId === 'twin_gap' || actId === 'red_canyon'
    const isBay = actId === 'waterfall' || actId === 'cliff_dive'
    const cloudSoft = active && cloudDensity > CLOUD_THRESHOLD && stormIntensity < 0.3

    this.master.gain.setTargetAtTime(this.muted || snap.phase === 'paused' ? 0 : 0.88, now, 0.03)

    // Dynamic zone acoustics: tree-hollow occlusion + Canyon Stone vs Glacial Ice reverb
    const occlHz = this.safeFreq(snap.inTreeHollow ? 1150 : cloudSoft ? 2600 : isNarrow ? 10500 : 16500)
    this.occlusionFilter.frequency.setTargetAtTime(occlHz, now, 0.09)
    this.canyonWet.gain.setTargetAtTime(isNarrow || actId === 'storm_ark' ? 0.38 : 0.2, now, 0.14)
    this.iceWet.gain.setTargetAtTime(isIce ? 0.52 : 0, now, 0.16)

    // Organic turbulent mountain air + prominent wingsuit-grade cape whipping (ZERO car-engine tones!)
    const speedNorm = Math.max(0, Math.min(1, (speed - 14) / 74))
    const pitch = spline ? finiteOr(spline.sampleAtInto(s, this.scratchSample).pitch, 0) : 0
    const diveBoost = Math.max(0, -pitch) * 0.4
    const gust = 0.86 + 0.14 * Math.sin(now * 2.3) * Math.cos(now * 0.9)
    const airPower = Math.min(1.2, (speedNorm + diveBoost) * gust)

    // Smooth open-air wind (gentle low end, breathing mid air-rush, airy upper sheen)
    this.airLowGain.gain.setTargetAtTime(active ? 0.04 + airPower * 0.18 + (snap.surging ? 0.08 : 0) : 0.015, now, 0.09)
    this.airLowFilter.frequency.setTargetAtTime(this.safeFreq(110 + airPower * 120), now, 0.09)

    this.airMidGain.gain.setTargetAtTime(
      active ? 0.05 + airPower * 0.26 + (snap.carving ? 0.14 : 0) : 0.018,
      now,
      0.08,
    )
    this.airMidFilter.frequency.setTargetAtTime(
      this.safeFreq(340 + airPower * 620 + (snap.carving ? 320 : 0) + (isNarrow ? 180 : 0)),
      now,
      0.08,
    )

    this.airHighGain.gain.setTargetAtTime(
      active ? Math.max(0, airPower - 0.12) * 0.22 + (isNarrow ? 0.08 : 0) + (snap.surging ? 0.12 : 0) : 0,
      now,
      0.08,
    )
    this.airHighFilter.frequency.setTargetAtTime(this.safeFreq(1600 + airPower * 2200), now, 0.08)

    // PROMINENT wingsuit-style cape/cloth whipping — audible even at moderate flight, fierce at 200-330 km/h!
    const clothAmt = active ? Math.max(0, Math.min(1.2, (speed - 14) / 52)) : 0
    this.clothGain.gain.setTargetAtTime(clothAmt * 0.82 + (snap.carving ? 0.16 : 0), now, 0.07)
    this.clothSrc.playbackRate.setTargetAtTime(0.75 + clothAmt * 1.15, now, 0.09)
    this.clothFilter.frequency.setTargetAtTime(this.safeFreq(420 + clothAmt * 560), now, 0.08)

    // Creek skim + Torrential Pass-Through Waterfall + Pelting Raindrops
    const waterSkim = active && snap.overWater && altitude < 1.8
    this.waterGain.gain.setTargetAtTime(waterSkim ? 0.08 + speedNorm * 0.14 : 0, now, 0.08)

    const wf = active ? waterfallCurtain : 0
    this.waterfallLowGain.gain.setTargetAtTime(wf * 0.78, now, 0.06)
    this.waterfallHighGain.gain.setTargetAtTime(wf * 0.52, now, 0.06)

    const rainAmt = active ? Math.max(stormIntensity * 0.56, wf * 0.32) : 0
    this.rainGain.gain.setTargetAtTime(rainAmt, now, 0.1)

    // Immediate huge thunderbolt when entering storm clouds, then periodic dramatic strikes!
    const isStorm = active && stormIntensity > 0.18
    if (isStorm && (!this.wasStorming || now >= this.nextThunderAt)) {
      this.triggerLightningThunder(snap, now)
      this.nextThunderAt = now + 1.9 + Math.random() * 1.5
    }
    this.wasStorming = isStorm

    // Sparse crisp glacial ice crackles in Ice Crevasse (ZERO continuous beep!)
    if (active && isIce && now >= this.nextIceCrackAt) {
      this.triggerIceCrackle(snap, now)
      this.nextIceCrackAt = now + 0.9 + Math.random() * 1.1
    }

    // Spatialized Near-Miss Doppler Whoosh (razor-close cliff hugging, bilateral twin-peak/ice/canyon walls, or obstacles!)
    if (active && spline && speed > 32 && now >= this.nextWhooshAt) {
      let whooshSide = 0
      const sw = spline.singleWallAt(s)
      const corrHw = spline.corridorHalfWidthAt(s)
      const side = lateral >= 0 ? 1 : -1
      if (sw && Math.abs(lateral - sw.side * sw.offset) < 3.6) {
        whooshSide = sw.side
      } else if (Number.isFinite(corrHw) && Math.abs(lateral) > corrHw - 2.2) {
        whooshSide = side
      } else if (s < spline.spec.ark.glide - 8 && !Number.isFinite(corrHw) && sw?.side !== side &&
        Math.abs(lateral - side * spline.outerBoundaryAt(s, side)) < 2.5) {
        whooshSide = side
      } else {
        for (const obs of spline.spec.obstacles) {
          if (Math.abs(obs.s - s) < 5.5 && Math.abs(obs.lateral - lateral) < obs.radius + 3.8) {
            whooshSide = obs.lateral >= lateral ? 1 : -1
            break
          }
        }
      }
      if (whooshSide !== 0) {
        this.triggerNearMissWhoosh(snap, whooshSide, Math.min(1, speed / 60), now)
        this.nextWhooshAt = now + 0.6
      }
    }

    // Occasional distant spatialized white crane calls over open bays & waterfall valleys
    if (active && isBay && now >= this.nextCraneAt) {
      this.triggerCraneCall(snap, actId === 'cliff_dive' ? 1 : Math.random() < 0.5 ? -1 : 1, now)
      this.nextCraneAt = now + 4.4 + Math.random() * 3.2
    }

    this.musicBus.gain.setTargetAtTime(active ? (now < this.duckUntil ? 0.08 : 0.2) : 0.14, now, 0.1)

    for (const e of events) {
      switch (e.type) {
        case 'surge_start':
          this.duckUntil = now + 0.35
          this.noiseBurst(340, 3800, 0.48, 0.56)
          this.tone(92, 34, 0.32, 0.34, 'triangle', 0.01)
          break
        case 'jump':
          this.noiseBurst(540, 2700, 0.32, 0.28)
          break
        case 'chain_enter':
          this.tone(523.25, 783.99, 0.85, 0.08, 'sine')
          break
        case 'wall_scrape':
          this.noiseBurst(2800, 1200, 0.2, 0.34)
          this.tone(1780, 1080, 0.14, 0.08, 'triangle')
          break
        case 'hard_impact':
          this.duckUntil = now + 0.36
          this.tone(86, 32, 0.42, 0.44, 'triangle', 0.014)
          this.noiseBurst(1900, 120, 0.42, 0.44, 0.014)
          break
        case 'touchdown':
          this.noiseBurst(950, 340, 0.22, 0.24)
          this.tone(240, 130, 0.18, 0.12, 'sine')
          break
        case 'cloud_enter':
          this.noiseBurst(260, 1100, 0.65, 0.24)
          break
        case 'cloud_exit':
          this.noiseBurst(380, 3600, 0.58, 0.34)
          break
        case 'act_change':
          this.tone(587.33, 587.33, 0.9, 0.06, 'sine', 0, this.musicBus)
          this.tone(880, 880, 0.7, 0.035, 'sine', 0.09, this.musicBus)
          break
        case 'recall':
          this.tone(880, 220, 0.36, 0.16, 'sine')
          break
        case 'finish':
          pentatonic.forEach((hz, i) => {
            this.tone(hz, hz, 1.5, 0.12, 'triangle', i * 0.11, this.musicBus)
            this.tone(hz * 2, hz * 2, 1.0, 0.045, 'sine', i * 0.11, this.musicBus)
          })
          break
      }
    }
  }

  dispose() {
    this.stopAllVoices()
    if (this.ctx) void this.ctx.close().catch(() => {})
    this.ctx = undefined
  }
}
