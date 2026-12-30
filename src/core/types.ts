export type Phase = 'home' | 'run' | 'paused' | 'finish'
export type CameraView = 'chase' | 'blade'
export type ComfortMode = 'cinema' | 'comfort'
export type CourseId = 'classic' | 'plunge'

export type BiomeKind =
  | 'ridge'
  | 'waterfall'
  | 'red_canyon'
  | 'chain_peaks'
  | 'sea_cliff'
  | 'sword_ark'
  | 'sky_launch'
  | 'cliff_dive'
  | 'twin_gap'
  | 'ice_crevasse'
  | 'storm_ark'

export interface ActDefinition {
  id: BiomeKind
  label: string
  startS: number
  endS: number
  curvature: number
  lightLevel: number
  halfWidth: number
  fogColor: number
  sunColor: number
  skyColor: number
  groundColor: number
}

export interface InputState {
  steer: number // -1 (left) .. +1 (right)
  throttle: boolean // W / Up / RT
  brake: boolean // S / Down / LT (Edge Carve when combined with steer; overrides throttle)
  surge: boolean // Shift / X (Prism Surge ~280 km/h)
  jumpQueued: boolean // Space / A
}

export type SimEventType =
  | 'jump'
  | 'surge_start'
  | 'wall_scrape'
  | 'hard_impact'
  | 'cloud_enter'
  | 'cloud_exit'
  | 'chain_enter'
  | 'touchdown'
  | 'recall'
  | 'act_change'
  | 'finish'

export interface SimEvent {
  type: SimEventType
  intensity?: number
  label?: string
}

export interface Vec3 {
  x: number
  y: number
  z: number
}

export interface SimSnapshot {
  runId: number
  phase: Phase
  time: number
  s: number
  lateral: number
  altitude: number
  /** Forward speed along track in m/s (1 m/s = 3.6 km/h) */
  speed: number
  pos: Vec3
  vel: Vec3
  lean: number
  pitchOffset: number
  qi: number
  surging: boolean
  carving: boolean
  airborne: boolean
  gliding: boolean
  onDeck: boolean
  inTreeHollow: boolean
  overWater: boolean
  inChainSpan: boolean
  cloudDensity: number
  stormIntensity: number
  waterfallCurtain: number
  recallTimer: number
  impactShake: number
  actIndex: number
  actLabel: string
  bestTime: number
  peakKmh: number
  joltActive: boolean
}
