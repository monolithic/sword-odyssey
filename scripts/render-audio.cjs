/**
 * Pure Node 48 kHz Stereo 3D Spatial Audio Renderer for Sword Odyssey X.com Gameplay Recordings.
 * Hyperrealistic Wingsuit/Nature Soundscape (mirrors upgraded OdysseyAudio):
 *  - ZERO car-engine sawtooth drones & ZERO continuous harsh sine beeps!
 *  - Organic rushing mountain air + PROMINENT percussive wingsuit/cape fabric whipping
 *  - Realistic heavy downpour rain (distinct stereo raindrops pelting visor/armor/blade, NOT static hiss!)
 *  - Explosive close-range thunderbolt whip-cracks + chest-shaking distance-delayed rolling mountain thunder
 *  - Torrential pass-through waterfall roar, sparse crystalline ice cracks (zero beep!), near-miss Doppler whooshes
 */
const fs = require('node:fs')

const SR = 48000
const CLOUD_THRESHOLD = 0.35
const PENTATONIC = [293.66, 329.63, 392.0, 440.0, 523.25, 587.33]

function finiteOr(v, fallback) {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback
}

/** Exact 1-pole lowpass (accurate across entire 20 Hz .. 20 kHz range without SVF high-frequency ceiling!). */
class OnePoleLP {
  constructor() {
    this.y = 0
  }
  step(x, hz) {
    const fc = Math.max(20, Math.min(SR * 0.45, finiteOr(hz, 16000)))
    const a = 1 - Math.exp((-2 * Math.PI * fc) / SR)
    this.y += a * (x - this.y)
    return this.y
  }
}

function makeRng(seed = 1337) {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return (s / 0xffffffff) * 2 - 1
  }
}

class PinkNoise {
  constructor(rng) {
    this.rng = rng
    this.b0 = this.b1 = this.b2 = this.b3 = this.b4 = this.b5 = this.b6 = 0
  }
  next() {
    const w = this.rng()
    this.b0 = 0.99886 * this.b0 + w * 0.0555179
    this.b1 = 0.99332 * this.b1 + w * 0.0750759
    this.b2 = 0.969 * this.b2 + w * 0.153852
    this.b3 = 0.8665 * this.b3 + w * 0.3104856
    this.b4 = 0.55 * this.b4 + w * 0.5329522
    this.b5 = -0.7616 * this.b5 - w * 0.016898
    const out = (this.b0 + this.b1 + this.b2 + this.b3 + this.b4 + this.b5 + this.b6 + w * 0.5362) * 0.15
    this.b6 = w * 0.115926
    return out
  }
}

/** Stable State-Variable Filter (Chamberlin SVF) supporting simultaneous LP / BP / HP with zero clicks. */
class SVF {
  constructor() {
    this.low = 0
    this.band = 0
  }
  step(x, hz, q = 0.7) {
    const f = Math.min(0.82, 2 * Math.sin((Math.PI * Math.max(22, Math.min(18000, hz))) / SR))
    const damp = Math.max(0.2, Math.min(2.0, 1 / Math.max(0.45, q)))
    const high = x - this.low - damp * this.band
    this.band += f * high
    this.low += f * this.band
    return { low: this.low, band: this.band, high }
  }
}

function panGains(pan) {
  const p = Math.max(-1, Math.min(1, pan))
  const a = (p + 1) * (Math.PI / 4)
  return [Math.cos(a), Math.sin(a)]
}

/** Pre-synthesize a realistic 4-second stereo heavy downpour rain loop (broadband water splats, ZERO chirpy blips!). */
function buildRainLoop(rng, seconds = 4) {
  const len = Math.floor(SR * seconds)
  const L = new Float32Array(len)
  const R = new Float32Array(len)

  // Layer 1: Warm organic pouring downpour curtain (band-shaped rain wash with subtle natural swell)
  let lp1L = 0,
    lp2L = 0,
    lp1R = 0,
    lp2R = 0
  for (let i = 0; i < len; i++) {
    const swell = 0.85 + 0.15 * Math.sin((2 * Math.PI * i) / len)
    const wL = rng()
    const wR = rng()
    lp1L = lp1L * 0.72 + wL * 0.28
    lp2L = lp2L * 0.94 + lp1L * 0.06
    lp1R = lp1R * 0.72 + wR * 0.28
    lp2R = lp2R * 0.94 + lp1R * 0.06
    L[i] = (lp1L - lp2L * 0.75) * 0.52 * swell
    R[i] = (lp1R - lp2R * 0.75) * 0.52 * swell
  }

  // Layer 2: ~520 natural broadband stereo raindrop splats per second (crisp realistic water impact, 0% sine whistle!)
  const drops = Math.floor(seconds * 520)
  for (let k = 0; k < drops; k++) {
    const start = Math.floor(Math.abs(rng()) * (len - 320))
    const pan = rng()
    const [gL, gR] = panGains(pan)
    const amp = 0.12 + Math.abs(rng()) * 0.36
    const dur = Math.floor(SR * (0.0014 + Math.abs(rng()) * 0.0038))
    const bright = 0.32 + Math.abs(rng()) * 0.52
    let f = 0
    for (let j = 0; j < dur; j++) {
      const u = j / dur
      const w = rng()
      f = f * (1 - bright) + w * bright
      const splat = (w - f * 0.55) * Math.exp(-u * 8.5) * amp
      const idx = (start + j) % len
      L[idx] += splat * gL
      R[idx] += splat * gR
    }
  }
  for (let i = 0; i < len; i++) {
    L[i] = Math.tanh(L[i] * 1.1)
    R[i] = Math.tanh(R[i] * 1.1)
  }
  return { L, R, len }
}

/**
 * Pre-synthesize a visceral wingsuit/cape cloth-whipping loop:
 * rhythmic irregular fabric snaps + low-mid cloth thumps played at variable speed!
 */
function buildClothFlapLoop(rng, seconds = 2.6) {
  const len = Math.floor(SR * seconds)
  const L = new Float32Array(len)
  const R = new Float32Array(len)

  const flaps = Math.floor(seconds * 15)
  for (let k = 0; k < flaps; k++) {
    const center = Math.floor(((k + 0.15 + Math.abs(rng()) * 0.65) / flaps) * len)
    const dur = Math.floor(SR * (0.028 + Math.abs(rng()) * 0.032))
    const pan = rng() * 0.65
    const [gL, gR] = panGains(pan)
    const amp = 0.6 + Math.abs(rng()) * 0.45
    let lp = 0
    for (let j = 0; j < dur; j++) {
      const u = j / dur
      const env = Math.sin(Math.PI * Math.pow(u, 0.52)) * Math.exp(-u * 2.5)
      const w = rng()
      lp = lp * 0.76 + w * 0.24
      // Authentic percussive silk/canvas cloth whip: soft fabric thump + crisp snap!
      const thump = Math.sin((2 * Math.PI * (140 + (1 - u) * 90) * j) / SR) * 0.36
      const snap = (lp * 0.85 + w * 0.28) * 0.92
      const s = (thump + snap) * env * amp
      const idx = (center + j) % len
      L[idx] += s * gL
      R[idx] += s * gR
    }
  }
  for (let i = 0; i < len; i++) {
    L[i] = Math.tanh(L[i] * 1.15)
    R[i] = Math.tanh(R[i] * 1.15)
  }
  return { L, R, len }
}

/** Renders a 48 kHz 16-bit stereo WAV file from 30 FPS per-frame telemetry. */
function renderTelemetryToWav(telemetry, fps, outWavPath, seed = 42) {
  if (!Array.isArray(telemetry) || telemetry.length === 0) {
    throw new Error('renderTelemetryToWav: telemetry must be a non-empty array')
  }
  if (!Number.isFinite(fps) || fps <= 0) {
    throw new Error(`renderTelemetryToWav: invalid fps (${fps})`)
  }
  const spf = Math.max(1, Math.round(SR / fps))
  const totalSamples = telemetry.length * spf
  const L = new Float32Array(totalSamples)
  const R = new Float32Array(totalSamples)

  const rngL = makeRng(seed * 97 + 11)
  const rngR = makeRng(seed * 193 + 37)
  const rngEv = makeRng(seed * 311 + 73)
  const pinkL = new PinkNoise(rngL)
  const pinkR = new PinkNoise(rngR)
  const rainLoop = buildRainLoop(makeRng(seed * 521 + 19), 4.0)
  const clothLoop = buildClothFlapLoop(makeRng(seed * 613 + 29), 2.6)

  // Continuous organic air & water filters (wide natural Q — ZERO engine buzz!)
  const airLoL = new SVF(), airLoR = new SVF()
  const airMidL = new SVF(), airMidR = new SVF()
  const airHiL = new SVF(), airHiR = new SVF()
  const clothFL = new SVF(), clothFR = new SVF()
  const wfLoL = new SVF(), wfLoR = new SVF()
  const wfHiL = new SVF(), wfHiR = new SVF()
  const skimL = new SVF(), skimR = new SVF()
  const occlL = new OnePoleLP(), occlR = new OnePoleLP()

  // Binaural one-shot helpers (ITD + ILD stereo placement)
  const addTone = (startSec, hz0, hz1, dur, vol, pan = 0, wave = 'sine') => {
    const [gL, gR] = panGains(pan)
    const i0 = Math.max(0, Math.floor(startSec * SR))
    const len = Math.floor(dur * SR)
    const itd = Math.round(pan * 0.00038 * SR)
    let ph = 0
    for (let k = 0; k < len; k++) {
      const idx = i0 + k
      if (idx >= totalSamples) break
      const u = k / len
      const hz = hz0 * Math.pow(Math.max(24, hz1) / Math.max(24, hz0), u)
      ph += (2 * Math.PI * hz) / SR
      const osc = wave === 'sine' ? Math.sin(ph) : (2 / Math.PI) * Math.asin(Math.sin(ph))
      const env = Math.min(1, k / (SR * 0.008)) * Math.pow(1 - u, 2.3)
      const val = osc * env * vol
      const idxL = idx + Math.max(0, itd)
      const idxR = idx + Math.max(0, -itd)
      if (idxL < totalSamples) L[idxL] += val * gL
      if (idxR < totalSamples) R[idxR] += val * gR
    }
  }

  const addNoiseSweep = (startSec, hz0, hz1, q, dur, vol, pan = 0, isPink = true, mode = 'band') => {
    const [gL, gR] = panGains(pan)
    const i0 = Math.max(0, Math.floor(startSec * SR))
    const len = Math.floor(dur * SR)
    const itd = Math.round(pan * 0.00042 * SR)
    const pGen = new PinkNoise(rngEv)
    const flt = new SVF()
    for (let k = 0; k < len; k++) {
      const idx = i0 + k
      if (idx >= totalSamples) break
      const u = k / len
      const hz = hz0 * Math.pow(Math.max(28, hz1) / Math.max(28, hz0), u)
      const raw = isPink ? pGen.next() : rngEv()
      const res = flt.step(raw, hz, q)
      const sig = mode === 'low' ? res.low : res.band
      const env = Math.min(1, k / (SR * 0.012)) * Math.pow(1 - u, 1.85)
      const val = sig * env * vol
      const idxL = idx + Math.max(0, itd)
      const idxR = idx + Math.max(0, -itd)
      if (idxL < totalSamples) L[idxL] += val * gL
      if (idxR < totalSamples) R[idxR] += val * gR
    }
  }

  /**
   * Cinema-grade Close-Range Thunderbolt Whip-Crack + Chest-Shaking Rolling Mountain Thunder!
   * Boosted dynamics so lightning strikes cut unmistakably through 320 km/h wind & heavy rain!
   */
  const addLightningThunder = (startSec, side) => {
    const pan = side * (0.45 + Math.abs(rngEv()) * 0.38)
    const dist = 12 + Math.abs(rngEv()) * 14

    // 1. Sharp ear-splitting high-voltage electric arc CRACK (instant with lightning flash!)
    const iCrack = Math.max(0, Math.floor(startSec * SR))
    const crackLen = Math.floor(0.36 * SR)
    const [cgL, cgR] = panGains(pan)
    const cfL = new SVF(), cfR = new SVF()
    for (let k = 0; k < crackLen; k++) {
      const idx = iCrack + k
      if (idx >= totalSamples) break
      const u = k / crackLen
      const hz = 3200 * Math.pow(240 / 3200, u)
      // Double-bolt micro-re-strike snap at 38ms for authentic jagged lightning texture!
      const snap = Math.exp(-u * 14) + 0.65 * Math.exp(-Math.pow((u - 0.11) / 0.04, 2))
      const env = Math.min(1, k / (SR * 0.002)) * (snap * 0.75 + Math.pow(1 - u, 2.5) * 0.35)
      const sL = Math.tanh(cfL.step(rngEv(), hz, 0.55).band * 2.4)
      const sR = Math.tanh(cfR.step(rngEv(), hz * 0.94, 0.55).band * 2.4)
      L[idx] += sL * env * 1.15 * (0.35 + 0.65 * cgL)
      R[idx] += sR * env * 1.15 * (0.35 + 0.65 * cgR)
    }

    // 2. Chest-thumping shockwave boom right behind the crack (98 -> 30 Hz!)
    addTone(startSec + 0.005, 98, 30, 0.58, 0.78, pan * 0.5, 'triangle')

    // 3. Distance-delayed rolling mountain thunder (saturated sub-bass + jagged low-mid canyon roar!)
    const delay = 0.14 + (dist / 26) * 0.18
    const t0 = startSec + delay
    const dur = 2.9
    const i0 = Math.max(0, Math.floor(t0 * SR))
    const len = Math.floor(dur * SR)
    const [gL, gR] = panGains(pan * 0.65)
    const pL = new PinkNoise(rngEv)
    const pR = new PinkNoise(rngEv)
    const fLoL = new SVF(), fLoR = new SVF()
    const fMidL = new SVF(), fMidR = new SVF()
    for (let k = 0; k < len; k++) {
      const idx = i0 + k
      if (idx >= totalSamples) break
      const u = k / len
      const hz = 195 * Math.pow(46 / 195, u)
      // Three distinct rolling mountain echo crests!
      const crest =
        1.0 +
        0.72 * Math.exp(-Math.pow((u - 0.18) / 0.08, 2)) +
        0.85 * Math.exp(-Math.pow((u - 0.44) / 0.1, 2)) +
        0.55 * Math.exp(-Math.pow((u - 0.72) / 0.11, 2))
      const env = Math.min(1, k / (SR * 0.06)) * Math.pow(1 - u, 1.45) * crest
      const rL = pL.next()
      const rR = pR.next()
      // Soft-saturated low-end gives huge audible weight even on laptop speakers!
      const lowL = Math.tanh(fLoL.step(rL, hz, 1.2).low * 6.5) * 0.72
      const lowR = Math.tanh(fLoR.step(rR, hz * 0.95, 1.2).low * 6.5) * 0.72
      const midL = fMidL.step(rL, hz * 2.2, 0.8).band * 0.42
      const midR = fMidR.step(rR, hz * 2.1, 0.8).band * 0.42
      L[idx] += (lowL + midL) * env * 0.92 * (0.45 + 0.55 * gL)
      R[idx] += (lowR + midR) * env * 0.92 * (0.45 + 0.55 * gR)
    }
  }

  /** Sparse crisp glacial ice-fracture double-snap (ZERO continuous beep, ZERO metallic ping!). */
  const addIceCrackle = (startSec, side) => {
    const pan = side * (0.4 + Math.abs(rngEv()) * 0.45)
    addNoiseSweep(startSec, 2400 + Math.abs(rngEv()) * 1600, 1100, 1.25, 0.075, 0.2, pan, false, 'band')
    addNoiseSweep(startSec + 0.022, 3100 + Math.abs(rngEv()) * 1400, 1400, 1.15, 0.055, 0.14, pan * 0.9, false, 'band')
  }

  // Pass 1: Continuous organic mountain wind + prominent cloth whipping + pelting rain + events
  let clothReadPos = 0
  let rainReadPos = 0
  let nextThunderSec = -1
  let nextWhooshSec = -1
  let nextIceCrackSec = -1
  let nextCraneSec = 1.6
  let prevAct = -1
  let prevSurging = false
  let prevPhase = 'home'
  let prevOnDeck = false
  let prevCloud = false
  let wasStorming = false

  let smAirLo = 0, smAirMid = 0, smAirHi = 0, smCloth = 0, smWf = 0, smRain = 0, smSkim = 0
  let smOccl = 16500
  const sanitizedActIds = new Array(telemetry.length)
  let lastValid = {
    phase: 'home',
    speed: 0,
    pitch: 0,
    altitude: 1,
    cloudDensity: 0,
    stormIntensity: 0,
    waterfallCurtain: 0,
    actIndex: 0,
    actId: 'ridge',
    whooshSide: 0,
  }

  for (let fi = 0; fi < telemetry.length; fi++) {
    const raw = telemetry[fi] || {}
    const f = {
      phase: typeof raw.phase === 'string' ? raw.phase : lastValid.phase,
      speed: Math.max(0, finiteOr(raw.speed, lastValid.speed)),
      pitch: Math.max(-1.4, Math.min(1.4, finiteOr(raw.pitch, lastValid.pitch))),
      altitude: finiteOr(raw.altitude, lastValid.altitude),
      carving: Boolean(raw.carving),
      surging: Boolean(raw.surging),
      overWater: Boolean(raw.overWater),
      inTreeHollow: Boolean(raw.inTreeHollow),
      onDeck: Boolean(raw.onDeck),
      cloudDensity: Math.max(0, Math.min(1, finiteOr(raw.cloudDensity, lastValid.cloudDensity))),
      stormIntensity: Math.max(0, Math.min(1, finiteOr(raw.stormIntensity, lastValid.stormIntensity))),
      waterfallCurtain: Math.max(0, Math.min(1, finiteOr(raw.waterfallCurtain, lastValid.waterfallCurtain))),
      actIndex: Math.trunc(finiteOr(raw.actIndex, lastValid.actIndex)),
      actId: typeof raw.actId === 'string' ? raw.actId : lastValid.actId,
      whooshSide: finiteOr(raw.whooshSide, 0),
    }
    lastValid = f
    sanitizedActIds[fi] = f.actId

    const frameSec = fi / fps
    const active = f.phase === 'run'
    const actId = f.actId
    const isIce = actId === 'ice_crevasse'
    const isNarrow = actId === 'twin_gap' || actId === 'red_canyon'
    const isBay = actId === 'waterfall' || actId === 'cliff_dive'
    const cloudSoft = active && f.cloudDensity > CLOUD_THRESHOLD && f.stormIntensity < 0.3

    // Discrete gameplay & environment events
    if (active && prevAct >= 0 && f.actIndex !== prevAct) {
      addTone(frameSec, 587.33, 587.33, 0.9, 0.06, 0, 'sine')
      addTone(frameSec + 0.09, 880, 880, 0.72, 0.038, 0.18, 'sine')
    }
    prevAct = f.actIndex

    if (active && f.surging && !prevSurging) {
      addNoiseSweep(frameSec, 340, 3800, 0.85, 0.48, 0.54, 0, true, 'band')
      addTone(frameSec + 0.01, 92, 34, 0.34, 0.36, 0, 'triangle')
    }
    prevSurging = Boolean(f.surging)

    if (active && f.cloudDensity > CLOUD_THRESHOLD && !prevCloud) {
      addNoiseSweep(frameSec, 260, 1100, 0.85, 0.65, 0.24, 0, true, 'band')
    } else if (active && f.cloudDensity <= CLOUD_THRESHOLD && prevCloud) {
      addNoiseSweep(frameSec, 380, 3600, 0.9, 0.58, 0.32, 0, true, 'band')
    }
    prevCloud = f.cloudDensity > CLOUD_THRESHOLD

    if (f.onDeck && !prevOnDeck) {
      addNoiseSweep(frameSec, 1100, 340, 0.85, 0.26, 0.3, 0, true, 'band')
      addTone(frameSec, 240, 130, 0.2, 0.15, 0, 'sine')
    }
    prevOnDeck = Boolean(f.onDeck)

    if (f.phase === 'finish' && prevPhase !== 'finish') {
      PENTATONIC.forEach((hz, idx) => {
        addTone(frameSec + idx * 0.11, hz, hz, 1.55, 0.14, (idx - 2.5) * 0.14, 'triangle')
        addTone(frameSec + idx * 0.11, hz * 2, hz * 2, 1.05, 0.06, (idx - 2.5) * 0.18, 'sine')
      })
    }
    prevPhase = f.phase

    if (f.onDeck && f.speed > 4 && fi % 3 === 0) {
      addNoiseSweep(frameSec, 3400, 1800, 1.4, 0.14, Math.min(0.18, f.speed * 0.005), rngEv() * 0.3, false, 'band')
    }

    // Immediate huge thunderbolt right upon entering storm clouds + follow-up strikes!
    const isStorm = active && f.stormIntensity > 0.18
    if (isStorm && (!wasStorming || frameSec >= nextThunderSec)) {
      const side = rngEv() < 0 ? -1 : 1
      addLightningThunder(frameSec, side)
      nextThunderSec = frameSec + 1.85 + Math.abs(rngEv()) * 1.15
    }
    wasStorming = isStorm

    // Sparse crisp glacial ice crackles in Ice Crevasse (NO continuous beep!)
    if (active && isIce && frameSec >= nextIceCrackSec) {
      addIceCrackle(frameSec, rngEv() < 0 ? -1 : 1)
      nextIceCrackSec = frameSec + 0.85 + Math.abs(rngEv()) * 1.0
    }

    // Spatialized directional near-miss Doppler whoosh!
    if (active && f.whooshSide && f.speed > 32 && frameSec >= nextWhooshSec) {
      const inten = Math.min(1, f.speed / 60)
      addNoiseSweep(frameSec, 1180, 210, 1.6, 0.38, 0.72 * inten, f.whooshSide * 0.85, true, 'band')
      nextWhooshSec = frameSec + 0.6
    }

    // Distant white-crane call over open bays & waterfall valleys
    if (active && isBay && frameSec >= nextCraneSec) {
      const side = actId === 'cliff_dive' ? 0.72 : (rngEv() < 0 ? -0.68 : 0.68)
      addTone(frameSec, 1680, 2240, 0.15, 0.08, side, 'triangle')
      addTone(frameSec + 0.14, 2240, 1420, 0.3, 0.07, side, 'triangle')
      nextCraneSec = frameSec + 4.4 + Math.abs(rngEv()) * 3.0
    }

    // Continuous targets (ZERO engine sawtooth, ZERO ice sine beep!)
    const speedNorm = Math.max(0, Math.min(1, (f.speed - 14) / 74))
    const diveBoost = Math.max(0, -(f.pitch || 0)) * 0.42
    const gust = 0.86 + 0.14 * Math.sin(frameSec * 2.3) * Math.cos(frameSec * 0.9)
    const airPower = Math.min(1.2, (speedNorm + diveBoost) * gust)

    const tAirLo = active ? 0.04 + airPower * 0.17 + (f.surging ? 0.08 : 0) : 0.02
    const tAirMid = active ? 0.05 + airPower * 0.25 + (f.carving ? 0.14 : 0) : 0.022
    const tAirHi = active ? Math.max(0, airPower - 0.12) * 0.2 + (isNarrow ? 0.08 : 0) + (f.surging ? 0.12 : 0) : 0.008

    // Prominent wingsuit/cape cloth-whipping gain & variable playback speed!
    const clothAmt = active ? Math.max(0, Math.min(1.2, (f.speed - 14) / 52)) : 0
    const tCloth = clothAmt * 0.86 + (f.carving ? 0.16 : 0)
    const clothRate = 0.75 + clothAmt * 1.15

    const tWf = active ? f.waterfallCurtain || 0 : 0
    const tRain = active ? Math.max((f.stormIntensity || 0) * 0.58, tWf * 0.3) : 0
    const tSkim = active && f.overWater && f.altitude < 1.8 ? 0.08 + speedNorm * 0.15 : 0
    const tOccl = f.inTreeHollow ? 1150 : cloudSoft ? 2600 : isNarrow ? 10500 : 16500

    const airLoHz = 110 + airPower * 120
    const airMidHz = 340 + airPower * 620 + (f.carving ? 320 : 0) + (isNarrow ? 180 : 0)
    const airHiHz = 1600 + airPower * 2200
    const clothHz = 420 + clothAmt * 560

    const base = fi * spf
    const alpha = 0.0038
    for (let k = 0; k < spf; k++) {
      const idx = base + k
      smAirLo += (tAirLo - smAirLo) * alpha
      smAirMid += (tAirMid - smAirMid) * alpha
      smAirHi += (tAirHi - smAirHi) * alpha
      smCloth += (tCloth - smCloth) * alpha
      smWf += (tWf - smWf) * alpha
      smRain += (tRain - smRain) * alpha
      smSkim += (tSkim - smSkim) * alpha
      smOccl += (tOccl - smOccl) * alpha

      const pL = pinkL.next()
      const pR = pinkR.next()
      const wL = rngL()
      const wR = rngR()

      // 1. Clean rushing mountain air (gentle wide Q)
      const sAirLoL = airLoL.step(pL, airLoHz, 0.55).low * smAirLo
      const sAirLoR = airLoR.step(pR, airLoHz, 0.55).low * smAirLo
      const sAirMidL = airMidL.step(pL, airMidHz, 0.52).band * smAirMid
      const sAirMidR = airMidR.step(pR, airMidHz * 1.03, 0.52).band * smAirMid
      const sAirHiL = airHiL.step(pL, airHiHz, 0.65).band * smAirHi
      const sAirHiR = airHiR.step(pR, airHiHz * 0.97, 0.65).band * smAirHi

      // 2. Linear-interpolated variable-rate cape/cloth whipping loop!
      const cIdx0 = Math.floor(clothReadPos) % clothLoop.len
      const cIdx1 = (cIdx0 + 1) % clothLoop.len
      const cFrac = clothReadPos - Math.floor(clothReadPos)
      const rawCL = clothLoop.L[cIdx0] * (1 - cFrac) + clothLoop.L[cIdx1] * cFrac
      const rawCR = clothLoop.R[cIdx0] * (1 - cFrac) + clothLoop.R[cIdx1] * cFrac
      clothReadPos = (clothReadPos + clothRate) % clothLoop.len
      const sClothL = clothFL.step(rawCL, clothHz, 0.55).band * smCloth
      const sClothR = clothFR.step(rawCR, clothHz * 1.04, 0.55).band * smCloth

      // 3. Torrential pass-through waterfall
      const sWfLoL = wfLoL.step(pL, 340, 0.75).low * 0.85 * smWf
      const sWfLoR = wfLoR.step(pR, 340, 0.75).low * 0.85 * smWf
      const sWfHiL = wfHiL.step(pL, 1550, 0.45).band * 0.56 * smWf
      const sWfHiR = wfHiR.step(pR, 1550, 0.45).band * 0.56 * smWf

      // 4. Pelting stereo raindrops loop (distinct drops!)
      const sRainL = rainLoop.L[rainReadPos] * smRain
      const sRainR = rainLoop.R[rainReadPos] * smRain
      rainReadPos = (rainReadPos + 1) % rainLoop.len

      // 5. Creek skim spray
      const sSkimL = skimL.step(wL, 2100, 0.65).high * smSkim
      const sSkimR = skimR.step(wR, 2100, 0.65).high * smSkim

      const extL = sAirMidL + sAirHiL + sClothL + sWfHiL + sSkimL
      const extR = sAirMidR + sAirHiR + sClothR + sWfHiR + sSkimR
      const occL = occlL.step(extL, smOccl)
      const occR = occlR.step(extR, smOccl)

      L[idx] += sAirLoL + sWfLoL + occL + sRainL
      R[idx] += sAirLoR + sWfLoR + occR + sRainR
    }
  }

  // Pass 2: Canyon Stone vs Glacial Ice Stereo Reverb Tail
  const tapLensL = [1487, 2371, 3541, 4987]
  const tapLensR = [1553, 2447, 3673, 5119]
  const bufL = tapLensL.map((n) => new Float32Array(n))
  const bufR = tapLensR.map((n) => new Float32Array(n))
  const posL = [0, 0, 0, 0]
  const posR = [0, 0, 0, 0]
  const lpStateL = [0, 0, 0, 0]
  const lpStateR = [0, 0, 0, 0]

  for (let i = 0; i < totalSamples; i++) {
    const fi = Math.min(telemetry.length - 1, Math.floor(i / spf))
    const actId = sanitizedActIds[fi] || 'ridge'
    const isIce = actId === 'ice_crevasse'
    const isNarrow = actId === 'twin_gap' || actId === 'red_canyon'
    const wet = isIce ? 0.34 : isNarrow || actId === 'storm_ark' ? 0.26 : 0.13
    const fb = isIce ? 0.6 : 0.5
    const damp = isIce ? 0.72 : 0.38

    let rL = 0
    let rR = 0
    const dryL = L[i]
    const dryR = R[i]
    for (let t = 0; t < 4; t++) {
      const yL = bufL[t][posL[t]]
      const yR = bufR[t][posR[t]]
      lpStateL[t] = lpStateL[t] * (1 - damp) + yL * damp
      lpStateR[t] = lpStateR[t] * (1 - damp) + yR * damp
      bufL[t][posL[t]] = dryL * 0.25 + lpStateR[t] * fb
      bufR[t][posR[t]] = dryR * 0.25 + lpStateL[t] * fb
      posL[t] = (posL[t] + 1) % tapLensL[t]
      posR[t] = (posR[t] + 1) % tapLensR[t]
      rL += yL
      rR += yR
    }
    L[i] = dryL + rL * wet * 0.42
    R[i] = dryR + rR * wet * 0.42
  }

  // Pass 3: Soft limiter preserving massive thunder dynamics + strict finiteness assertion + 48 kHz Stereo WAV
  let peak = 0.001
  for (let i = 0; i < totalSamples; i++) {
    if (!Number.isFinite(L[i]) || !Number.isFinite(R[i])) {
      throw new Error(`renderTelemetryToWav: non-finite audio sample at index ${i}`)
    }
    L[i] = Math.tanh(L[i] * 1.1)
    R[i] = Math.tanh(R[i] * 1.1)
    const a = Math.max(Math.abs(L[i]), Math.abs(R[i]))
    if (a > peak) peak = a
  }
  const norm = Math.min(1.0, 0.92 / peak)
  const fadeIn = Math.floor(SR * 0.25)
  const fadeOut = Math.floor(SR * 0.55)

  const dataBytes = totalSamples * 4
  const wav = Buffer.alloc(44 + dataBytes)
  wav.write('RIFF', 0)
  wav.writeUInt32LE(36 + dataBytes, 4)
  wav.write('WAVE', 8)
  wav.write('fmt ', 12)
  wav.writeUInt32LE(16, 16)
  wav.writeUInt16LE(1, 20)
  wav.writeUInt16LE(2, 22)
  wav.writeUInt32LE(SR, 24)
  wav.writeUInt32LE(SR * 4, 28)
  wav.writeUInt16LE(4, 32)
  wav.writeUInt16LE(16, 34)
  wav.write('data', 36)
  wav.writeUInt32LE(dataBytes, 40)

  let off = 44
  for (let i = 0; i < totalSamples; i++) {
    let env = 1.0
    if (i < fadeIn) env = i / fadeIn
    else if (i > totalSamples - fadeOut) env = Math.max(0, (totalSamples - i) / fadeOut)
    const sL = Math.max(-1, Math.min(1, L[i] * norm * env))
    const sR = Math.max(-1, Math.min(1, R[i] * norm * env))
    wav.writeInt16LE(Math.round(sL * 32767), off)
    wav.writeInt16LE(Math.round(sR * 32767), off + 2)
    off += 4
  }

  fs.writeFileSync(outWavPath, wav)
  return { totalSamples, durationSec: totalSamples / SR, peak }
}

module.exports = { renderTelemetryToWav }
