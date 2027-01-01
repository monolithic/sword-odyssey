import { createCourseSpline } from './core/courses'
import { createHoverPhysics } from './core/joltPhysics'
import { OdysseySimulation } from './core/simulation'
import type { CameraView, ComfortMode, CourseId } from './core/types'
import { OdysseyAudio } from './audio/odysseyAudio'
import { InputManager, type HotkeyCommand } from './input/inputManager'
import { loadPBRTextures } from './render/pbrTextures'
import { SceneController } from './render/sceneController'
import { OdysseyHUD } from './ui/hud'

declare global {
  interface Window {
    __ODYSSEY__?: {
      selectCourse: (id: CourseId) => Promise<void>
      getCourseId: () => CourseId
      setQualityScale: (q?: number) => void
      getRenderStats: () => ReturnType<SceneController['getRenderStats']>
      teleport: (s: number, speed?: number) => void
      setOrbit: (yawRad: number, pitchRad: number) => void
      setView: (v: CameraView) => void
      setComfort: (c: ComfortMode) => void
      start: () => void
      home: () => void
      getState: () => unknown
    }
  }
}

async function boot() {
  const canvas = document.getElementById('scene') as HTMLCanvasElement
  let courseId: CourseId = 'classic'
  let spline = createCourseSpline(courseId)
  const hud = new OdysseyHUD()
  const audio = new OdysseyAudio()

  try {
    const [initialPhysics, textures] = await Promise.all([createHoverPhysics(spline), loadPBRTextures()])
    const bestTimes: Record<CourseId, number> = { classic: 0, plunge: 0 }
    let sim = new OdysseySimulation(spline, initialPhysics, bestTimes[courseId])
    let scene = new SceneController(canvas, spline, textures)

    let view: CameraView = 'chase'
    let comfort: ComfortMode = 'cinema'
    let disposed = false
    let contextLost = false
    let switching = false
    let savedOrbit: { yaw: number; pitch: number; locked: boolean } | null = null
    let rafId = 0

    async function selectCourse(nextId: CourseId) {
      if (disposed || contextLost || switching || nextId === courseId) return
      switching = true
      hud.setCourse(nextId, true)
      try {
        const nextSpline = createCourseSpline(nextId)
        const nextPhysics = await createHoverPhysics(nextSpline)
        if (disposed) {
          nextPhysics.dispose()
          return
        }
        const prevSim = sim
        bestTimes[courseId] = prevSim.snapshot.bestTime
        spline = nextSpline
        courseId = nextId
        sim = new OdysseySimulation(spline, nextPhysics, bestTimes[courseId])
        prevSim.dispose()
        scene.setCourse(spline)
        audio.resetRun()
        audio.resume()
        hud.setCourse(courseId, false)
      } finally {
        switching = false
        if (!disposed) hud.setCourse(courseId, false)
      }
    }

    function handleCommand(cmd: HotkeyCommand) {
      // While the GL context is lost or switching courses, ignore commands cleanly.
      if (contextLost || switching) return
      if (cmd !== 'autoPause') audio.unlock()
      if (cmd === 'start') {
        if (sim.snapshot.phase === 'home' || sim.snapshot.phase === 'finish') {
          sim.start()
          audio.resetRun()
          audio.resume()
          scene.cameraRig.reset(true)
        }
      } else if (cmd === 'restart') {
        sim.start()
        audio.resetRun()
        audio.resume()
        scene.cameraRig.reset(true)
      } else if (cmd === 'toggleView') {
        view = view === 'chase' ? 'blade' : 'chase'
        scene.resetCamera()
      } else if (cmd === 'toggleOrbit') {
        scene.cameraRig.toggleLock()
      } else if (cmd === 'toggleComfort') {
        comfort = comfort === 'cinema' ? 'comfort' : 'cinema'
      } else if (cmd === 'toggleMute') {
        audio.muted = !audio.muted
      } else if (cmd === 'togglePause') {
        if (sim.snapshot.phase === 'run') {
          sim.pause()
          audio.pause()
        } else if (sim.snapshot.phase === 'paused') {
          sim.resume()
          audio.resume()
        }
      } else if (cmd === 'autoPause') {
        if (sim.snapshot.phase === 'run') {
          sim.pause()
          audio.pause()
        }
      }
    }

    const input = new InputManager(
      handleCommand,
      () => audio.unlock(),
      canvas,
      (y, p) => scene.cameraRig.move(y, p),
    )

    const bindBtn = (id: string, fn: () => void) => {
      const btn = document.getElementById(id)!
      btn.addEventListener('click', () => {
        if (!contextLost && !switching) fn()
        btn.blur()
      })
    }
    bindBtn('btn-start', () => handleCommand('start'))
    bindBtn('btn-course-classic', () => void selectCourse('classic'))
    bindBtn('btn-course-plunge', () => void selectCourse('plunge'))
    bindBtn('btn-orbit', () => handleCommand('toggleOrbit'))
    bindBtn('btn-view', () => handleCommand('toggleView'))
    bindBtn('btn-comfort', () => handleCommand('toggleComfort'))
    bindBtn('btn-mute', () => handleCommand('toggleMute'))
    bindBtn('btn-modal-primary', () => {
      if (sim.snapshot.phase === 'paused') handleCommand('togglePause')
      else handleCommand('restart')
    })
    bindBtn('btn-modal-home', () => {
      sim.home()
      audio.resetRun()
      audio.resume()
      scene.cameraRig.reset(true)
    })

    // WebGL context loss & recovery guard (halts GPU render immediately, rebuilds SceneController on restore!)
    canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault()
      contextLost = true
      input.setSuspended(true)
      savedOrbit = {
        yaw: scene.cameraRig.orbitYaw,
        pitch: scene.cameraRig.orbitPitch,
        locked: scene.cameraRig.locked,
      }
      // Dispose shared GPU textures BEFORE destroying the WebGLRenderer so gl.deleteTexture runs cleanly!
      textures.dispose()
      scene.dispose()
      sim.pause()
      audio.pause()
    })
    canvas.addEventListener('webglcontextrestored', () => {
      if (disposed) return
      try {
        textures.markDirty()
        scene = new SceneController(canvas, spline, textures)
        scene.resetCamera()
        if (savedOrbit) {
          scene.cameraRig.orbitYaw = savedOrbit.yaw
          scene.cameraRig.orbitPitch = savedOrbit.pitch
          scene.cameraRig.locked = savedOrbit.locked
          savedOrbit = null
        }
        contextLost = false
        input.setSuspended(false)
        if (sim.snapshot.phase !== 'paused') audio.resume()
      } catch (err) {
        console.error('[SwordOdyssey] Context restore failed:', err)
      }
    })

    const cleanup = () => {
      if (disposed) return
      disposed = true
      cancelAnimationFrame(rafId)
      input.dispose()
      textures.dispose()
      scene.dispose()
      sim.dispose()
      audio.dispose()
    }
    window.addEventListener('beforeunload', cleanup)

    window.__ODYSSEY__ = {
      selectCourse,
      setQualityScale: (q) => scene.setQualityScale(q),
      getRenderStats: () => scene.getRenderStats(),
      getCourseId() {
        return courseId
      },
      teleport(s: number, speed = 34) {
        if (contextLost || switching) return
        if (sim.snapshot.phase === 'home') sim.start()
        else if (sim.snapshot.phase === 'paused') sim.resume()
        audio.resume()
        sim.teleport(s, speed)
        scene.resetCamera()
      },
      setOrbit(yawRad, pitchRad) {
        scene.cameraRig.setOrbit(yawRad, pitchRad)
      },
      setView(v) {
        view = v
        scene.resetCamera()
      },
      setComfort(c) {
        comfort = c
      },
      start() {
        if (contextLost || switching) return
        sim.start()
        audio.resetRun()
        audio.resume()
        scene.cameraRig.reset(true)
      },
      home() {
        if (contextLost || switching) return
        sim.home()
        audio.resetRun()
        audio.resume()
        scene.cameraRig.reset(true)
      },
      getState() {
        const { orbitYaw, orbitPitch, locked } = scene.cameraRig
        return { ...sim.snapshot, courseId, view, comfort, orbitYaw, orbitPitch, locked }
      },
    }

    hud.setCourse(courseId, false)
    hud.setReady(initialPhysics.isJolt, courseId)
    let lastTs = performance.now()

    function loop(ts: number) {
      if (disposed) return
      const dt = Math.min(0.08, Math.max(0.001, (ts - lastTs) * 0.001))
      lastTs = ts
      const nowSec = ts * 0.001

      if (contextLost || switching) {
        rafId = requestAnimationFrame(loop)
        return
      }

      const stateInput = input.poll(dt)
      const { snapshot, events } = sim.step(dt, stateInput)
      scene.render(snapshot, events, view, comfort, dt, nowSec)
      hud.update(snapshot, events, spline.length, view, comfort, audio.muted, nowSec, scene.cameraRig.locked)
      audio.update(snapshot, events, spline, scene.cameraRig.camera)

      rafId = requestAnimationFrame(loop)
    }

    rafId = requestAnimationFrame(loop)
  } catch (err) {
    console.error('[SwordOdyssey] Startup failed:', err)
    hud.setError('初始化失败，请确认浏览器支持 WebGL 2')
  }
}

void boot()
