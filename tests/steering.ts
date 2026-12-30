import type { Spline3D } from '../src/core/spline3d'
import type { InputState } from '../src/core/types'

// Test driver only. Follow the open side of the next rock with proportional
// stick input and slip damping. Brake into the fastest heading changes.
export function follow(spline: Spline3D, state: { s: number; lateral: number; vel: { x: number; y: number; z: number } }, speed: number): InputState {
  const { s, lateral, vel } = state
  const f = spline.sampleAt(s)
  let target = 0
  for (const rock of spline.spec.obstacles) {
    const distance = Math.abs(rock.s - s - 11)
    if (distance < 42) target = -Math.sign(rock.lateral) * 5.6 * Math.min(1, (42 - distance) / 21)
  }
  const slip = f.right.x * vel.x + f.right.y * vel.y + f.right.z * vel.z
  const steer = Math.max(-1, Math.min(1, (target - lateral) * 0.39 - slip * 0.071))
  const turn = Math.abs(spline.spec.yawAt(s + 18) - f.yaw)
  return {
    steer, throttle: speed >= 47, brake: speed >= 47 && (turn > 0.32 || Math.abs(target) > 2) && Math.abs(steer) > 0.15,
    surge: speed === 78 && s >= 2980, jumpQueued: false,
  }
}

export function followPlunge(
  spline: Spline3D,
  state: { s: number; lateral: number; vel: { x: number; y: number; z: number } },
  speed: number,
): InputState {
  const { s, lateral, vel } = state
  const f = spline.sampleAt(s)
  let target = 0
  for (const rock of spline.spec.obstacles) {
    const distance = Math.abs(rock.s - s - 13)
    if (distance < 46) {
      const clearance = rock.kind === 'ice_spire' ? 3.9 : 4.2
      target = -Math.sign(rock.lateral) * clearance * Math.min(1, (46 - distance) / 22)
    }
  }
  const slip = f.right.x * vel.x + f.right.y * vel.y + f.right.z * vel.z
  const steer = Math.max(-1, Math.min(1, (target - lateral) * 0.44 - slip * 0.085))
  const turn = Math.abs(spline.spec.yawAt(s + 22) - f.yaw)
  return {
    steer,
    throttle: speed >= 62,
    brake: speed >= 62 && (turn > 0.28 || Math.abs(target) > 1.8) && Math.abs(steer) > 0.14,
    surge: speed >= 89 && s >= spline.spec.ark.glide - 20,
    jumpQueued: false,
  }
}
