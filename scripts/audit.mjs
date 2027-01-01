import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium } from 'playwright-core'

const shots = [
  ['01-classic-peaks', 'classic', 154, -0.15, -0.21],
  ['02-classic-waterfall', 'classic', 750, -0.12, -0.14],
  ['03-classic-floating-chains', 'classic', 1806, 0.59, -0.14],
  ['04-classic-coast-ark', 'classic', 3018, 0.61, 0.47],
  ['05-plunge-cliff-waterfall', 'plunge', 804, 0, 0, 'blade'],
  ['06-plunge-storm-ark', 'plunge', 2642, 0.32, -0.08],
]
const viewport = { width: 1920, height: 1080 }
await mkdir('audit', { recursive: true })
const archives = (await readdir('audit')).filter(name => /^pass-\d{2,}$/.test(name))
const next = 1 + Math.max(0, ...archives.map(name => Number(name.slice(5))))
const pass = process.env.AUDIT_PASS ?? 'pass-' + String(next).padStart(2, '0')
if (!/^pass-\d{2,}$/.test(pass)) throw Error('Expected AUDIT_PASS=pass-XX')
const dir = join('audit', pass)
const baseline = archives.includes('pass-01') && pass !== 'pass-01'
  ? JSON.parse(await readFile('audit/pass-01/report.json', 'utf8')) : null
await mkdir(dir) // Atomic reservation. EEXIST protects even incomplete passes.
const report = { pass, viewport, errors: [], glError: 0, shots: [] }

// Measure the unmodified v8 baseline too. Count actual GPU submissions across
// shadow, scene and post passes, excluding startup environment-map baking.
function instrument() {
  let seed = 91027
  Math.random = () => (seed = Math.imul(1664525, seed) + 1013904223 >>> 0) / 4294967296
  const proto = WebGL2RenderingContext.prototype
  const programs = new WeakMap()
  const features = new Set()
  const use = proto.useProgram
  proto.useProgram = function (program) {
    use.call(this, program)
    if (!program) return
    if (!programs.has(program)) {
      const src = this.getAttachedShaders(program).map(s => this.getShaderSource(s)).join('\n')
      programs.set(program, Object.entries({
        shadows: /#define USE_SHADOWMAP\b/, terrain: /odysseyDetail/, clouds: /sampler3D uVolume/,
        toneMapping: /col = aces\(col\)/, bloom: /texture\(uBloomTex/,
      }).filter(([, re]) => re.test(src)).map(([key]) => key))
    }
    for (const feature of programs.get(program)) features.add(feature)
  }
  let drawCalls, triangles
  for (const name of ['drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced']) {
    const draw = proto[name]
    proto[name] = function (...args) {
      drawCalls++
      const count = args[name.includes('Arrays') ? 2 : 1]
      if (args[0] === this.TRIANGLES) triangles += count / 3 * (name.endsWith('Instanced') ? args.at(-1) : 1)
      return draw.apply(this, args)
    }
  }
  // Advance the game only on demand. Native compositor frames still present the canvas.
  const nativeFrame = requestAnimationFrame.bind(window)
  let queue = []
  window.requestAnimationFrame = cb => queue.push(cb)
  window.auditFrame = () => new Promise(resolve => nativeFrame(ts => {
    drawCalls = triangles = 0
    features.clear()
    const start = performance.now()
    const pending = queue
    queue = []
    for (const cb of pending) cb(ts)
    const gl = document.querySelector('#scene').getContext('webgl2')
    const api = window.__ODYSSEY__
    const stats = api.getRenderStats?.() ?? {
      drawCalls, triangles, glError: gl.getError(), courseId: api.getCourseId(),
      quality: gl.drawingBufferWidth / innerWidth,
    }
    const result = { ...stats, features: [...features], samples: gl.getParameter(gl.SAMPLES),
      width: gl.drawingBufferWidth, height: gl.drawingBufferHeight,
      frameMs: performance.now() - start, source: api.getRenderStats ? 'renderer' : 'webgl' }
    if (gl.isContextLost() || stats.drawCalls !== drawCalls || Math.abs(stats.triangles - triangles) > 1)
      result.invalid = { drawCalls, triangles, lost: gl.isContextLost() }
    nativeFrame(() => resolve(result))
  }))
}

async function bounded(promise, ms = 45000) {
  let timer
  try {
    return await Promise.race([promise, new Promise((_, reject) => {
      timer = setTimeout(() => reject(Error('Audit frame timeout')), ms)
    })])
  } finally {
    clearTimeout(timer)
  }
}

let browser
try {
  browser = await chromium.launch({
    channel: process.env.CHROME_PATH ? undefined : 'chrome',
    executablePath: process.env.CHROME_PATH,
    args: ['--use-gl=angle', ...(process.platform === 'win32' ? ['--use-angle=d3d11'] : []),
      '--enable-webgl', '--ignore-gpu-blocklist'],
  })
  const page = await browser.newPage({ viewport, deviceScaleFactor: 1 })
  page.on('console', msg => { if (msg.type() === 'error') report.errors.push(msg.text()) })
  page.on('pageerror', err => report.errors.push(String(err)))
  await page.addInitScript(instrument)
  await page.goto(process.env.AUDIT_URL ?? 'http://127.0.0.1:4174/')
  await page.waitForFunction(() => window.__ODYSSEY__ !== undefined, null, { polling: 100, timeout: 60000 })
  await page.addStyleTag({ content: 'body > :not(#scene) { display: none !important }' })
  for (const [name, course, s, yaw, pitch, view = 'chase'] of shots) {
    await bounded(page.evaluate(async ({ course, s, yaw, pitch, view }) => {
      const api = window.__ODYSSEY__
      await api.selectCourse(course)
      api.setQualityScale?.(1)
      api.teleport(s)
      api.setView(view)
      api.setOrbit(yaw, pitch)
    }, { course, s, yaw, pitch, view }))
    await page.keyboard.press('Escape')
    const stats = await bounded(page.evaluate(async () => {
      const result = await window.auditFrame()
      const { s, view, phase } = window.__ODYSSEY__.getState()
      return { ...result, s, view, phase }
    }))
    if (baseline) {
      const before = baseline.shots.find(shot => shot.name === name)
      if (!before || before.yaw !== yaw || before.pitch !== pitch ||
          ['courseId', 's', 'view', 'width', 'height', 'quality'].some(key => before[key] !== stats[key]))
        throw Error(name + ': camera or resolution differs from pass-01')
      stats.drawCallsDelta = stats.drawCalls - before.drawCalls
      stats.trianglesDelta = stats.triangles - before.triangles
      if (stats.drawCallsDelta > 12) report.errors.push(name + ': draw call budget exceeded')
    }
    report.shots.push({ name, yaw, pitch, ...stats })
    console.log(name, stats.drawCalls, 'draws,', stats.triangles, 'triangles, GL error', stats.glError)
    report.glError ||= stats.glError
    if (stats.invalid || stats.s !== s || stats.phase !== 'paused' || stats.view !== view ||
        stats.courseId !== course || stats.glError !== 0 || stats.width !== viewport.width ||
        stats.height !== viewport.height || stats.quality !== 1 || stats.drawCalls <= 0 ||
        stats.triangles <= 0 || stats.features.length !== 5 ||
        (pass !== 'pass-01' && !(stats.geometries > 0 && stats.textures > 0)))
      report.errors.push(name + ': render sanity check failed')
    await page.screenshot({ path: join(dir, name + '.png'), timeout: 20000 })
  }
  if (report.shots[0].source === 'renderer') {
    // B-I02: verify Classic Blade View + live unpaused flight motion + dynamic scaling.
    const extraChecks = {}
    await bounded(page.evaluate(async () => {
      const api = window.__ODYSSEY__
      await api.selectCourse('classic')
      api.setQualityScale(1)
      api.teleport(1806, 42)
      api.setView('blade')
      api.setOrbit(0, 0)
    }))
    const bladeStats = await bounded(page.evaluate(() => window.auditFrame()))
    extraChecks.classicBlade = bladeStats
    if (bladeStats.glError !== 0 || bladeStats.invalid || !bladeStats.valid) {
      report.errors.push('Classic blade view sanity failed')
    }
    await page.screenshot({ path: join(dir, '07-classic-blade.png'), timeout: 20000 })

    // Live unpaused motion check across 16 real frames (verifies progress & frame budget).
    await bounded(page.evaluate(() => {
      const api = window.__ODYSSEY__
      api.setView('chase')
      api.teleport(2940, 44)
      api.setOrbit(Math.PI / 2, 0.28)
    }))
    const motionFrames = []
    for (let i = 0; i < 16; i++) {
      const f = await bounded(page.evaluate(async () => {
        const st = await window.auditFrame()
        const { s, speed, phase } = window.__ODYSSEY__.getState()
        return { s, speed, phase, frameMs: st.frameMs, glError: st.glError }
      }))
      motionFrames.push(f)
      report.glError ||= f.glError
    }
    const advance = motionFrames.at(-1).s - motionFrames[0].s
    const maxMotionFrameMs = Math.max(...motionFrames.map(f => f.frameMs))
    extraChecks.motion = { frames: motionFrames.length, startS: motionFrames[0].s, endS: motionFrames.at(-1).s, advance, maxMotionFrameMs }
    if (advance <= 5 || motionFrames.some(f => f.phase !== 'run' || f.glError !== 0)) {
      report.errors.push('Live motion check failed: ' + JSON.stringify(extraChecks.motion))
    }
    report.extraChecks = extraChecks

    // Exercise real target reallocations only after the locked full-size shots.
    report.scaleChecks = []
    for (const q of [0.5, 0.85, 1.2]) {
      const stats = await bounded(page.evaluate(q => {
        window.__ODYSSEY__.setQualityScale(q)
        return window.auditFrame()
      }, q))
      const expected = Math.max(0.7, Math.min(1, q))
      report.scaleChecks.push(stats)
      report.glError ||= stats.glError
      if (stats.glError !== 0 || stats.invalid || !stats.valid || stats.quality !== expected ||
          stats.renderedQuality !== expected ||
          stats.width !== Math.floor(viewport.width * expected) ||
          stats.height !== Math.floor(viewport.height * expected))
        report.errors.push('Quality resize failed at ' + q)
    }
  }
} catch (error) {
  report.errors.push(String(error))
} finally {
  await browser?.close()
  await writeFile(join(dir, 'report.json'), JSON.stringify(report, null, 2))
}
if (report.errors.length) throw Error(report.errors.join('\n'))
