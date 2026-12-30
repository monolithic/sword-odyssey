export const FIXED_DT = 1 / 120

export class FixedClock {
  private acc = 0

  reset() {
    this.acc = 0
  }

  advance(frameDt: number, stepFn: (dt: number) => void) {
    if (!Number.isFinite(frameDt)) return
    this.acc += Math.max(0, Math.min(0.08, frameDt))
    while (this.acc + 1e-9 >= FIXED_DT) {
      this.acc -= FIXED_DT
      stepFn(FIXED_DT)
    }
  }
}
