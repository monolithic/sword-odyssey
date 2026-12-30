import type { InputState } from '../core/types'

export type HotkeyCommand =
  | 'start'
  | 'restart'
  | 'toggleView'
  | 'toggleComfort'
  | 'toggleMute'
  | 'togglePause'
  | 'toggleOrbit'
  | 'autoPause'

/** True when the key event originates from a control that natively reacts to Enter/Space. */
export function isNativeActivationTarget(target: EventTarget | null): boolean {
  const el = target as { closest?: (selector: string) => Element | null } | null
  if (!el || typeof el.closest !== 'function') return false
  return el.closest('button, a[href], summary, [role="button"], input, select, textarea') !== null
}

export class InputManager {
  private keys = new Set<string>()
  private jumpQueued = false
  private prevPadJump = false
  private prevPadView = false
  private prevPadPause = false

  private drag?: { id: number; x: number; y: number }
  private suspended = false

  constructor(
    private onCommand: (cmd: HotkeyCommand) => void,
    private onGesture: () => void,
    private canvas: HTMLCanvasElement,
    private orbit: (yaw: number, pitch: number) => void,
  ) {
    canvas.addEventListener('pointerdown', this.beginOrbit)
    canvas.addEventListener('pointermove', this.dragOrbit)
    canvas.addEventListener('lostpointercapture', this.endOrbit)
    canvas.addEventListener('contextmenu', this.contextMenu)
    window.addEventListener('keydown', this.onKeyDown)
    window.addEventListener('keyup', this.onKeyUp)
    window.addEventListener('blur', this.onBlur)
    document.addEventListener('visibilitychange', this.onVisibility)
    window.addEventListener('pointerdown', this.onPointer)
  }

  private contextMenu = (e: Event) => e.preventDefault()
  private beginOrbit = (e: PointerEvent) => {
    if (this.suspended) return
    if (e.button !== 0 && e.button !== 2) return
    this.canvas.setPointerCapture(e.pointerId)
    this.drag = { id: e.pointerId, x: e.clientX, y: e.clientY }
  }
  private dragOrbit = (e: PointerEvent) => {
    const drag = this.drag
    if (!drag || e.pointerId !== drag.id) return
    this.orbit((drag.x - e.clientX) * 0.006, (e.clientY - drag.y) * 0.004)
    drag.x = e.clientX
    drag.y = e.clientY
  }
  private endOrbit = () => {
    this.drag = undefined
  }

  private onPointer = () => {
    this.onGesture()
  }

  private onKeyDown = (e: KeyboardEvent) => {
    if (this.suspended) return
    this.onGesture()
    if (e.repeat) return
    const code = e.code
    // A focused <button>/link keeps its native Enter/Space activation: do not hijack those keys
    // (no jump / start command, no preventDefault) so keyboard users can operate the UI.
    const interactive = isNativeActivationTarget(e.target)
    if ((code === 'Space' || code === 'Enter') && interactive) return
    this.keys.add(code)
    if (code === 'Space') {
      e.preventDefault()
      this.jumpQueued = true
    } else if (code === 'KeyF') {
      this.onCommand('toggleOrbit')
    } else if (code === 'KeyV') {
      this.onCommand('toggleView')
    } else if (code === 'KeyC') {
      this.onCommand('toggleComfort')
    } else if (code === 'KeyM') {
      this.onCommand('toggleMute')
    } else if (code === 'KeyR') {
      this.onCommand('restart')
    } else if (code === 'KeyP' || code === 'Escape') {
      this.onCommand('togglePause')
    } else if (code === 'Enter') {
      e.preventDefault()
      this.onCommand('start')
    }
  }

  private onKeyUp = (e: KeyboardEvent) => {
    if (this.suspended) return
    this.keys.delete(e.code)
  }

  /**
   * Freeze all gameplay input (e.g. while the WebGL context is lost). Held keys, queued jumps and
   * active drags are dropped, and nothing is recorded until resumed.
   */
  setSuspended(value: boolean) {
    if (this.suspended === value) return
    this.suspended = value
    this.keys.clear()
    this.jumpQueued = false
    this.drag = undefined
    this.prevPadJump = this.prevPadView = this.prevPadPause = true
  }

  private onBlur = () => {
    this.endOrbit()
    this.keys.clear()
    this.jumpQueued = false
    if (!this.suspended) this.onCommand('autoPause')
  }

  private onVisibility = () => {
    if (document.hidden) {
      this.keys.clear()
      this.jumpQueued = false
      if (!this.suspended) this.onCommand('autoPause')
    }
  }

  poll(dt: number): InputState {
    if (this.suspended) return { steer: 0, throttle: false, brake: false, surge: false, jumpQueued: false }
    const turn = Number(this.keys.has('KeyE')) - Number(this.keys.has('KeyQ'))
    if (turn || this.drag) this.orbit(turn * dt * 2.3, 0)
    let steer = 0
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) steer -= 1
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) steer += 1
    let throttle = this.keys.has('KeyW') || this.keys.has('ArrowUp')
    let brake = this.keys.has('KeyS') || this.keys.has('ArrowDown')
    let surge = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight')

    // Merge all connected gamepads BEFORE edge detection (fixes multi-gamepad bug!)
    let anyPadJump = false
    let anyPadView = false
    let anyPadPause = false
    const pads = navigator.getGamepads ? navigator.getGamepads() : []
    for (const pad of pads) {
      if (!pad || !pad.connected) continue
      const ax = pad.axes[0] ?? 0
      if (Math.abs(ax) > 0.12) {
        steer = Math.max(-1, Math.min(1, steer + ax))
        this.onGesture()
      }
      if ((pad.buttons[7]?.value ?? 0) > 0.25) throttle = true
      if ((pad.buttons[6]?.value ?? 0) > 0.25) brake = true
      if (pad.buttons[2]?.pressed || pad.buttons[1]?.pressed) surge = true
      if (pad.buttons[0]?.pressed) anyPadJump = true
      if (pad.buttons[3]?.pressed) anyPadView = true
      if (pad.buttons[9]?.pressed) anyPadPause = true
    }

    if (anyPadJump && !this.prevPadJump) {
      this.onGesture()
      this.jumpQueued = true
    }
    if (anyPadView && !this.prevPadView) {
      this.onGesture()
      this.onCommand('toggleView')
    }
    if (anyPadPause && !this.prevPadPause) {
      this.onCommand('togglePause')
    }
    this.prevPadJump = anyPadJump
    this.prevPadView = anyPadView
    this.prevPadPause = anyPadPause

    const jump = this.jumpQueued
    this.jumpQueued = false
    return { steer, throttle, brake, surge, jumpQueued: jump }
  }

  dispose() {
    this.canvas.removeEventListener('pointerdown', this.beginOrbit)
    this.canvas.removeEventListener('pointermove', this.dragOrbit)
    this.canvas.removeEventListener('lostpointercapture', this.endOrbit)
    this.canvas.removeEventListener('contextmenu', this.contextMenu)
    window.removeEventListener('keydown', this.onKeyDown)
    window.removeEventListener('keyup', this.onKeyUp)
    window.removeEventListener('blur', this.onBlur)
    document.removeEventListener('visibilitychange', this.onVisibility)
    window.removeEventListener('pointerdown', this.onPointer)
  }
}
