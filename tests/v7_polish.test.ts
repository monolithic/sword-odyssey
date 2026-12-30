import * as T from 'three'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { OdysseyAudio } from '../src/audio/odysseyAudio'
import { createPlungeSpline } from '../src/core/coursePlunge'
import { createVerticalSliceSpline } from '../src/core/courseVerticalSlice'
import type { SimSnapshot } from '../src/core/types'
import { CultivatorRig } from '../src/render/cultivatorRig'

const classicSpline = createVerticalSliceSpline()
const plungeSpline = createPlungeSpline()

function stubCanvas() {
  const ctx: unknown = new Proxy(function () {}, {
    get: (_t, k) => (k === 'measureText' ? () => ({ width: 10 }) : ctx),
    apply: () => ctx,
    set: () => true,
  })
  vi.stubGlobal('document', { createElement: () => ({ width: 0, height: 0, style: {}, getContext: () => ctx }) })
}

function makeSnap(overrides: Partial<SimSnapshot> = {}): SimSnapshot {
  return {
    runId: 1,
    phase: 'run',
    time: 12,
    s: 400,
    lateral: 0,
    altitude: 0.72,
    speed: 45,
    pos: { x: 0, y: 1200, z: -400 },
    vel: { x: 0, y: -15, z: -42 },
    lean: 0,
    pitchOffset: 0,
    qi: 1,
    surging: false,
    carving: false,
    airborne: false,
    gliding: false,
    onDeck: false,
    inTreeHollow: false,
    overWater: false,
    inChainSpan: false,
    cloudDensity: 0,
    stormIntensity: 0,
    waterfallCurtain: 0,
    recallTimer: 0,
    impactShake: 0,
    actIndex: 0,
    actLabel: '云巅破云',
    bestTime: 0,
    peakKmh: 162,
    joltActive: true,
    ...overrides,
  }
}

function installMockAudioContext(sampleRate = 48000) {
  const created = {
    panners: [] as Array<{
      panningModel: string
      distanceModel: string
      rolloffFactor: number
      positionX: { value: number }
      disconnected: boolean
    }>,
    convolvers: [] as Array<{ buffer: unknown }>,
    compressors: 0,
    waveShapers: [] as Array<{ curve: Float32Array | null; oversample: string }>,
    filters: [] as Array<{ type: string; frequency: { value: number; targets: number[] }; Q: { value: number } }>,
    gains: [] as Array<{ gain: { value: number; targets: number[] } }>,
    sources: [] as Array<{
      startedAt: number | null
      stoppedAt: number | null
      loop: boolean
      disconnected: boolean
      stopCount: number
      onended?: (() => void) | null
    }>,
    oscillators: [] as Array<{
      type: string
      startedAt: number | null
      disconnected: boolean
      stopCount: number
      onended?: (() => void) | null
    }>,
    listenerUpdates: 0,
    closed: 0,
  }

  const makeParam = (init = 0) => {
    const targets: number[] = []
    return {
      value: init,
      targets,
      setTargetAtTime(v: number) {
        expect(Number.isFinite(v)).toBe(true)
        this.value = v
        targets.push(v)
      },
      cancelScheduledValues() {},
      setValueAtTime(v: number) {
        expect(Number.isFinite(v)).toBe(true)
        this.value = v
      },
      linearRampToValueAtTime(v: number) {
        expect(Number.isFinite(v)).toBe(true)
        this.value = v
      },
      exponentialRampToValueAtTime(v: number) {
        expect(Number.isFinite(v)).toBe(true)
        expect(v).toBeGreaterThan(0)
        this.value = v
      },
    }
  }

  const connectMixin = () => ({
    disconnected: false,
    connect(dest: unknown) {
      return dest
    },
    disconnect() {
      this.disconnected = true
    },
  })

  class MockAudioContext {
    sampleRate = sampleRate
    currentTime = 1.0
    state: AudioContextState = 'running'
    destination = connectMixin()
    listener = {
      positionX: { setTargetAtTime: () => { created.listenerUpdates++ } },
      positionY: { setTargetAtTime: () => {} },
      positionZ: { setTargetAtTime: () => {} },
      forwardX: { setTargetAtTime: () => {} },
      forwardY: { setTargetAtTime: () => {} },
      forwardZ: { setTargetAtTime: () => {} },
      upX: { setTargetAtTime: () => {} },
      upY: { setTargetAtTime: () => {} },
      upZ: { setTargetAtTime: () => {} },
    }
    createGain() {
      const g = { ...connectMixin(), gain: makeParam(1) }
      created.gains.push(g)
      return g
    }
    createBiquadFilter() {
      const f = { ...connectMixin(), type: 'lowpass', frequency: makeParam(1000), Q: makeParam(1) }
      created.filters.push(f)
      return f
    }
    createDynamicsCompressor() {
      created.compressors++
      return {
        ...connectMixin(),
        threshold: makeParam(-10),
        knee: makeParam(18),
        ratio: makeParam(6),
        attack: makeParam(0.005),
        release: makeParam(0.16),
      }
    }
    createWaveShaper() {
      const ws = { ...connectMixin(), curve: null as Float32Array | null, oversample: 'none' }
      created.waveShapers.push(ws)
      return ws
    }
    createConvolver() {
      const c = { ...connectMixin(), buffer: null as unknown }
      created.convolvers.push(c)
      return c
    }
    createPanner() {
      const p = {
        ...connectMixin(),
        panningModel: 'equalpower',
        distanceModel: 'inverse',
        refDistance: 1,
        maxDistance: 10000,
        rolloffFactor: 1,
        positionX: makeParam(0),
        positionY: makeParam(0),
        positionZ: makeParam(0),
      }
      created.panners.push(p)
      return p
    }
    createBuffer(channels: number, length: number) {
      const data = Array.from({ length: channels }, () => new Float32Array(Math.min(length, 4096)))
      return {
        numberOfChannels: channels,
        length: data[0].length,
        getChannelData: (ch: number) => data[ch] ?? data[0],
      }
    }
    createBufferSource() {
      const s = {
        ...connectMixin(),
        buffer: null as unknown,
        loop: false,
        playbackRate: makeParam(1),
        startedAt: null as number | null,
        stoppedAt: null as number | null,
        stopCount: 0,
        onended: null as (() => void) | null,
        start(when?: number) {
          this.startedAt = when ?? 0
        },
        stop(when?: number) {
          this.stopCount++
          this.stoppedAt = when ?? 0
        },
      }
      created.sources.push(s)
      return s
    }
    createOscillator() {
      const o = {
        ...connectMixin(),
        type: 'sine',
        frequency: makeParam(440),
        detune: makeParam(0),
        startedAt: null as number | null,
        stopCount: 0,
        onended: null as (() => void) | null,
        start(when?: number) {
          this.startedAt = when ?? 0
        },
        stop() {
          this.stopCount++
        },
      }
      created.oscillators.push(o)
      return o
    }
    resume() {
      this.state = 'running'
      return Promise.resolve()
    }
    suspend() {
      this.state = 'suspended'
      return Promise.resolve()
    }
    close() {
      created.closed++
      this.state = 'closed'
      return Promise.resolve()
    }
  }

  let latestCtx: MockAudioContext | undefined
  vi.stubGlobal(
    'AudioContext',
    class extends MockAudioContext {
      constructor() {
        super()
        latestCtx = this
      }
    },
  )
  return { created, getCtx: () => latestCtx! }
}

describe('v7-A玄侠劲装与锻造宽剑 (CultivatorRig)', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('constructs sculpted swept crossguard, faceted pommel, gear normal maps, and animates plunge/deck without NaN', () => {
    stubCanvas()
    const scene = new T.Scene()
    const camera = new T.PerspectiveCamera(60, 16 / 9, 0.1, 1000)
    const rig = new CultivatorRig(scene, camera)

    expect(rig.worldRoot.getObjectByName('swept-crossguard')).toBeTruthy()
    expect(rig.worldRoot.getObjectByName('faceted-pommel')).toBeTruthy()
    expect(rig.bladeViewRoot.getObjectByName('swept-crossguard')).toBeTruthy()

    // Collect procedural normalMaps and ensure at least 3 distinct gear normal maps are bound
    const normalMaps = new Set<T.Texture>()
    rig.worldRoot.traverse((o) => {
      if (o instanceof T.Mesh) {
        const mats = Array.isArray(o.material) ? o.material : [o.material]
        for (const m of mats) {
          if ('normalMap' in m && m.normalMap) normalMaps.add(m.normalMap as T.Texture)
        }
      }
    })
    expect(normalMaps.size).toBeGreaterThanOrEqual(3)

    // Exercise classic cruise, plunge -60 deg dive at 89 m/s surge, and Sword Ark deck landing
    const pDive = plungeSpline.toWorld(260, 0, 1.0)
    rig.update(
      makeSnap({ s: 260, speed: 89, surging: true, lean: 0.72, pos: { x: pDive.x, y: pDive.y, z: pDive.z } }),
      plungeSpline,
      'chase',
      [{ type: 'wall_scrape' }],
      1 / 60,
      2.4,
    )
    const pDeck = classicSpline.toWorld(3220, 0, 1.0)
    rig.update(
      makeSnap({ s: 3220, speed: 12, onDeck: true, pos: { x: pDeck.x, y: pDeck.y, z: pDeck.z } }),
      classicSpline,
      'chase',
      [{ type: 'touchdown' }],
      1 / 60,
      5.2,
    )
    rig.update(
      makeSnap({ s: 1920, speed: 62, pos: { x: pDive.x, y: pDive.y, z: pDive.z } }),
      plungeSpline,
      'blade',
      [],
      1 / 60,
      6.0,
    )

    // Ensure zero NaN vertices across all animated meshes in both worldRoot and bladeViewRoot
    for (const root of [rig.worldRoot, rig.bladeViewRoot]) {
      root.traverse((o) => {
        if (o instanceof T.Mesh) {
          const arr = o.geometry.attributes.position?.array
          if (arr) {
            for (let i = 0; i < arr.length; i++) {
              expect(Number.isFinite(arr[i])).toBe(true)
            }
          }
        }
      })
    }

    // Verify full resource disposal and double-dispose idempotency
    const disposeSpies = [...normalMaps].map((tex) => vi.spyOn(tex, 'dispose'))
    rig.dispose()
    for (const spy of disposeSpies) expect(spy).toHaveBeenCalledTimes(1)
    expect(scene.children.includes(rig.worldRoot)).toBe(false)
    expect(camera.children.includes(rig.bladeViewRoot)).toBe(false)
    expect(() => rig.dispose()).not.toThrow()
    for (const spy of disposeSpies) expect(spy).toHaveBeenCalledTimes(1)
  })
})

describe('v7-B OpenAI 3D 空间音效引擎 (OdysseyAudio)', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('builds limiter, dual zone convolvers, HRTF spatial thunderstorm + delayed thunder, near-miss whoosh, and occlusion', () => {
    const { created, getCtx } = installMockAudioContext()
    const audio = new OdysseyAudio()
    audio.unlock()
    expect(audio.isReady).toBe(true)
    expect(created.compressors).toBe(1)
    expect(created.waveShapers.length).toBeGreaterThanOrEqual(1)
    expect(created.waveShapers[0].oversample).toBe('none')
    expect(created.waveShapers[0].curve).toBeTruthy()
    expect(Math.max(...created.waveShapers[0].curve!)).toBeLessThanOrEqual(0.960001)
    expect(created.convolvers.length).toBe(2)
    // ZERO continuous oscillators on unlock -> guarantees no car-engine sawtooth drone & no continuous ice sine beep!
    expect(created.oscillators.length).toBe(0)

    const cam = new T.PerspectiveCamera(60, 16 / 9, 0.1, 1000)
    cam.position.set(12, 950, -2500)
    cam.lookAt(12, 945, -2560)
    cam.updateMatrixWorld()

    // 1. Storm Act 5: triggers HRTF lightning crack + distance-delayed rolling thunder!
    const sourcesBeforeStorm = created.sources.length
    audio.update(
      makeSnap({
        s: 2520,
        speed: 82,
        surging: true,
        actIndex: 4,
        stormIntensity: 0.85,
        pos: { x: 12, y: 950, z: -2510 },
      }),
      [{ type: 'surge_start' }],
      plungeSpline,
      cam,
    )
    expect(created.listenerUpdates).toBeGreaterThan(0)
    // Storm triggers both tight HRTF lightning crack panner + weak-rolloff rolling mountain thunder panner!
    expect(created.panners.length).toBeGreaterThanOrEqual(2)
    expect(created.panners[0].panningModel).toBe('HRTF')
    expect(created.panners[1].panningModel).toBe('HRTF')
    expect(created.panners[1].rolloffFactor).toBeLessThan(0.2)

    const newStormSources = created.sources.slice(sourcesBeforeStorm)
    // Lightning crack starts at now (1.0), delayed rolling thunder starts at now + 0.14..0.36s
    expect(newStormSources.some((s) => s.startedAt !== null && s.startedAt >= 1.13)).toBe(true)

    // 1b. Transient NaN storm frame preserves lastStormIntensity and must NOT double-trigger lightning!
    const pannersAfterStorm1 = created.panners.length
    getCtx().currentTime = 1.02
    audio.update(makeSnap({ s: 2522, speed: 82, actIndex: 4, stormIntensity: Number.NaN }), [], plungeSpline, cam)
    getCtx().currentTime = 1.04
    audio.update(makeSnap({ s: 2524, speed: 82, actIndex: 4, stormIntensity: 0.9 }), [], plungeSpline, cam)
    expect(created.panners.length).toBe(pannersAfterStorm1)

    // 2. Act 2 cliff hugging + pass-through waterfall: triggers directional HRTF near-miss whoosh + auto-disconnect onended!
    const pannersBeforeWhoosh = created.panners.length
    const sourcesBeforeWhoosh = created.sources.length
    getCtx().currentTime = 4.0
    audio.update(
      makeSnap({
        s: 868,
        speed: 58,
        lateral: -4.2,
        actIndex: 1,
        waterfallCurtain: 0.9,
        pos: { x: -4, y: 1120, z: -868 },
      }),
      [],
      plungeSpline,
      cam,
    )
    expect(created.panners.length).toBeGreaterThan(pannersBeforeWhoosh)
    const whooshPanner = created.panners[pannersBeforeWhoosh]
    expect(whooshPanner.panningModel).toBe('HRTF')
    const whooshSrc = created.sources[sourcesBeforeWhoosh]
    expect(typeof whooshSrc.onended).toBe('function')
    whooshSrc.onended?.()
    expect(whooshPanner.disconnected).toBe(true)

    // 2b. Act 3 Twin-Peak 11m Gap bilateral corridor wall-hugging also triggers directional HRTF near-miss whoosh!
    const pannersBeforeTwin = created.panners.length
    getCtx().currentTime = 4.8
    audio.update(
      makeSnap({
        s: 1350,
        speed: 60,
        lateral: 4.1, // corridor half-width is 5.5m -> |4.1| > 5.5 - 2.2 = 3.3m!
        actIndex: 2,
        pos: { x: 4.1, y: 980, z: -1350 },
      }),
      [],
      plungeSpline,
      cam,
    )
    expect(created.panners.length).toBeGreaterThan(pannersBeforeTwin)

    // Wind on the open bank uses the same directional pass-by sound as the rock wall.
    const beforeWind = created.panners.length
    getCtx().currentTime = 5.5
    audio.update(makeSnap({ s: 210, speed: 47, lateral: 21.4 }), [], classicSpline, cam)
    expect(created.panners.length).toBe(beforeWind)
    audio.update(makeSnap({ s: 210, speed: 47, lateral: 21.6 }), [], classicSpline, cam)
    expect(created.panners.length).toBe(beforeWind + 1)

    // 3. Tree-hollow occlusion drops lowpass frequency to ~1150 Hz
    getCtx().currentTime = 5.6
    audio.update(makeSnap({ s: 1465, speed: 32, inTreeHollow: true, actIndex: 2 }), [], classicSpline, cam)
    const occlFilter = created.filters[0]
    expect(occlFilter.frequency.targets.includes(1150)).toBe(true)

    // 3b. resetRun() stops and disconnects all in-flight delayed storm/finish voices cleanly + ramps beds to 0!
    const stormPanner = created.panners[0]
    const thunderPanner = created.panners[1]
    expect(stormPanner.disconnected).toBe(false)
    audio.resetRun()
    expect(stormPanner.disconnected).toBe(true)
    expect(thunderPanner.disconnected).toBe(true)

    // 3c. Ice crevasse triggers sparse HRTF ice crackle (no continuous beep!) and survives NaN telemetry safely!
    const pannersBeforeIce = created.panners.length
    getCtx().currentTime = 6.2
    audio.update(
      makeSnap({ s: 1920, speed: Number.NaN, actIndex: 3, stormIntensity: Number.NaN, waterfallCurtain: Number.NaN }),
      [],
      plungeSpline,
      cam,
    )
    expect(created.panners.length).toBeGreaterThan(pannersBeforeIce)

    // 4. Pause/suspended context schedules ZERO new nodes, and unlock() while paused does NOT resume!
    audio.pause()
    audio.unlock()
    expect(getCtx().state).toBe('suspended')
    const oscCount = created.oscillators.length
    const srcCount = created.sources.length
    getCtx().currentTime = 8.0
    audio.update(
      makeSnap({ s: 2560, speed: 88, stormIntensity: 0.95, actIndex: 4 }),
      [{ type: 'hard_impact' }, { type: 'finish' }],
      plungeSpline,
      cam,
    )
    expect(created.oscillators.length).toBe(oscCount)
    expect(created.sources.length).toBe(srcCount)

    // 5. Idempotent dispose
    audio.dispose()
    audio.dispose()
    expect(created.closed).toBe(1)
  })

  it('clamps all filter frequencies safely below Nyquist even on 8 kHz Bluetooth devices and sanitizes offline NaN frames', async () => {
    const { created } = installMockAudioContext(8000)
    const audio = new OdysseyAudio()
    audio.unlock()
    audio.update(makeSnap({ s: 2520, speed: 89, surging: true, stormIntensity: 0.9, actIndex: 4 }), [{ type: 'surge_start' }], plungeSpline)
    for (const f of created.filters) {
      expect(f.frequency.value).toBeLessThanOrEqual(8000 * 0.45)
      for (const t of f.frequency.targets) expect(t).toBeLessThanOrEqual(8000 * 0.45)
    }
    audio.dispose()

    // Offline DSP resilience: single NaN frame must NEVER poison downstream frames to silence!
    const os = await import('node:os')
    const fs = await import('node:fs')
    const path = await import('node:path')
    const { createRequire } = await import('node:module')
    const req = createRequire(import.meta.url)
    const { renderTelemetryToWav } = req('../scripts/render-audio.cjs') as {
      renderTelemetryToWav: (t: unknown[], fps: number, out: string, seed?: number) => { totalSamples: number; peak: number }
    }
    const frames: unknown[] = Array.from({ length: 90 }, (_, i) =>
      i === 35
        ? null
        : {
            phase: 'run',
            speed: i === 30 ? Number.NaN : 58,
            pitch: i === 30 ? Number.NaN : -0.4,
            altitude: 1,
            stormIntensity: i > 45 ? 0.9 : 0,
            waterfallCurtain: 0,
            cloudDensity: 0,
            actIndex: i > 45 ? 4 : 1,
            actId: i > 45 ? 'storm_ark' : 'cliff_dive',
            whooshSide: 0,
          },
    )
    const tmpWav = path.join(os.tmpdir(), `odyssey_nan_test_${Date.now()}.wav`)
    try {
      const meta = renderTelemetryToWav(frames, 30, tmpWav, 99)
      expect(meta.totalSamples).toBe(48000 * 3)
      expect(meta.peak).toBeLessThanOrEqual(1.0)
      const buf = fs.readFileSync(tmpWav)
      let nonZeroSec3 = 0
      for (let off = 44 + 48000 * 2 * 4; off < buf.length; off += 4) {
        if (buf.readInt16LE(off) !== 0 || buf.readInt16LE(off + 2) !== 0) nonZeroSec3++
      }
      expect(nonZeroSec3).toBeGreaterThan(40000)
    } finally {
      fs.rmSync(tmpWav, { force: true })
    }
  })
})
