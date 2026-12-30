import { COURSES } from '../core/courses'
import { CLOUD_THRESHOLD } from '../core/simulation'
import type { CameraView, ComfortMode, CourseId, SimEvent, SimSnapshot } from '../core/types'

function formatClock(sec: number) {
  const m = Math.floor(sec / 60)
  const s = Math.floor(sec % 60)
  const cs = Math.floor((sec % 1) * 100)
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs).padStart(2, '0')}`
}

export class OdysseyHUD {
  private actTag = document.getElementById('act-tag')!
  private distTag = document.getElementById('distance-tag')!
  private speedVal = document.getElementById('speed-val')!
  private qiFill = document.getElementById('qi-fill')!
  private stateTag = document.getElementById('state-tag')!
  private timeVal = document.getElementById('time-val')!
  private callout = document.getElementById('callout')!
  private modal = document.getElementById('overlay-modal')!
  private modalEyebrow = document.getElementById('modal-eyebrow')!
  private modalTitle = document.getElementById('modal-title')!
  private modalStats = document.getElementById('modal-stats')!
  private btnModalPrimary = document.getElementById('btn-modal-primary')!
  private btnStart = document.getElementById('btn-start') as HTMLButtonElement
  private btnOrbit = document.getElementById('btn-orbit')!
  private btnView = document.getElementById('btn-view')!
  private btnComfort = document.getElementById('btn-comfort')!
  private btnMute = document.getElementById('btn-mute')!
  private topbar = document.getElementById('topbar')!
  private homeEyebrow = document.getElementById('home-eyebrow')!
  private homeSub = document.getElementById('home-sub')!
  private courseTabs: Record<CourseId, HTMLButtonElement> = {
    classic: document.getElementById('btn-course-classic') as HTMLButtonElement,
    plunge: document.getElementById('btn-course-plunge') as HTMLButtonElement,
  }

  private calloutUntil = 0
  private lastPhase = ''
  private lastRunId = -1
  private lastView = ''
  private lastComfort = ''
  private lastMuted: boolean | null = null

  setReady(joltActive: boolean, courseId: CourseId = 'classic') {
    this.btnStart.disabled = false
    const spec = COURSES[courseId]
    this.btnStart.textContent = joltActive ? `启程 · ${spec.name}` : '正在凝聚灵力'
  }

  setCourse(courseId: CourseId, switching = false) {
    const spec = COURSES[courseId]
    this.homeEyebrow.textContent = spec.eyebrow ?? spec.name
    this.homeSub.textContent = spec.subtitle ?? ''
    for (const id of ['classic', 'plunge'] as const) {
      const active = id === courseId
      this.courseTabs[id].classList.toggle('active', active)
      this.courseTabs[id].setAttribute('aria-selected', String(active))
      this.courseTabs[id].disabled = switching
    }
    if (switching) {
      this.btnStart.disabled = true
      this.btnStart.textContent = '切换试炼场中…'
    } else {
      this.btnStart.disabled = false
      this.btnStart.textContent = `启程 · ${spec.name}`
    }
  }

  setError(msg: string) {
    this.btnStart.disabled = true
    this.btnStart.textContent = msg
  }

  clearCallout() {
    this.calloutUntil = 0
    this.callout.textContent = ''
    this.callout.classList.remove('show')
  }

  private flashCallout(text: string, now: number, dur = 1.4) {
    this.callout.textContent = text
    this.callout.classList.add('show')
    this.calloutUntil = now + dur
  }

  update(
    snap: SimSnapshot,
    events: SimEvent[],
    courseLength: number,
    view: CameraView,
    comfort: ComfortMode,
    muted: boolean,
    now: number,
    locked: boolean,
  ) {
    const label = locked ? '已锁定 · F' : '自动回正 · F'
    if (this.btnOrbit.textContent !== label) this.btnOrbit.textContent = label
    // Only mutate DOM attributes/text when values actually change (zero redundant style recalc!)
    if (snap.runId !== this.lastRunId) {
      this.lastRunId = snap.runId
      this.clearCallout()
    }
    if (snap.phase !== this.lastPhase) {
      document.body.dataset.phase = snap.phase
      if (snap.phase === 'home') this.clearCallout()
    }
    if (view !== this.lastView) {
      this.lastView = view
      document.body.dataset.view = view
      this.btnView.textContent = view === 'chase' ? '追视 · V' : '剑锋 · V'
    }
    if (comfort !== this.lastComfort) {
      this.lastComfort = comfort
      document.body.dataset.comfort = comfort
      this.btnComfort.textContent = comfort === 'cinema' ? '极限 · C' : '舒适 · C'
    }
    if (muted !== this.lastMuted) {
      this.lastMuted = muted
      this.btnMute.textContent = muted ? '静音 · M' : '音 · M'
    }

    if (this.actTag.textContent !== snap.actLabel) this.actTag.textContent = snap.actLabel
    this.distTag.textContent = snap.onDeck
      ? '已登舟'
      : `${Math.min(courseLength, Math.max(0, Math.floor(snap.s)))} / ${courseLength} m`
    this.speedVal.textContent = String(Math.round(snap.speed * 3.6))
    this.qiFill.style.width = `${Math.round(snap.qi)}%`
    this.qiFill.classList.toggle('surging', snap.surging)

    const stateLabel = snap.onDeck
      ? '御剑登舟'
      : snap.gliding
        ? '凌空跃舟'
        : snap.surging
          ? '长虹破境'
          : snap.stormIntensity > 0.35
            ? '雷云破霄'
            : snap.waterfallCurtain > 0.3
              ? '剑破巨瀑'
              : snap.cloudDensity > CLOUD_THRESHOLD
                ? '穿云御风'
                : snap.inChainSpan
                  ? '锁链飞渡'
                  : snap.overWater && snap.altitude < 1.6
                    ? '掠水踏波'
                    : snap.carving
                      ? '斩风切弯'
                      : snap.airborne
                        ? '凌空御风'
                        : '悠游御剑'
    if (this.stateTag.textContent !== stateLabel) this.stateTag.textContent = stateLabel
    this.timeVal.textContent = formatClock(snap.time)

    for (const e of events) {
      if (e.type === 'act_change' && e.label) this.flashCallout(e.label, now, 1.5)
      else if (e.type === 'surge_start') this.flashCallout('长虹破境', now, 0.9)
      else if (e.type === 'cloud_enter') this.flashCallout('穿云破雾', now, 1.3)
      else if (e.type === 'recall') this.flashCallout('重跃登舟', now, 0.8)
    }

    if (now > this.calloutUntil && this.callout.classList.contains('show')) {
      this.callout.classList.remove('show')
    }

    if (snap.phase !== this.lastPhase) {
      this.lastPhase = snap.phase
      if (snap.phase === 'paused') {
        this.modal.hidden = false
        this.setBackgroundInert(true)
        this.modalEyebrow.textContent = '御剑太虚'
        this.modalTitle.textContent = '暂歇凝神'
        this.modalStats.textContent = `已飞掠 ${Math.floor(snap.s)} m · 极速 ${snap.peakKmh} KM/H`
        this.btnModalPrimary.textContent = '继续御剑 (P)'
      } else if (snap.phase === 'finish') {
        this.modal.hidden = false
        this.setBackgroundInert(true)
        this.modalEyebrow.textContent = '御剑登舟 · 太虚飞舟'
        this.modalTitle.textContent = formatClock(snap.time)
        this.modalStats.textContent = `峰值时速 ${snap.peakKmh} KM/H · 最快纪录 ${formatClock(snap.bestTime)}`
        this.btnModalPrimary.textContent = '再游一趟 (R)'
      } else {
        this.modal.hidden = true
        this.setBackgroundInert(false)
      }
    }
  }

  /**
   * While the pause/finish dialog is open the background top bar must not be reachable with Tab (or
   * clicks / assistive tech). `inert` removes it from the focus order; focus moves into the dialog.
   */
  private setBackgroundInert(open: boolean) {
    this.topbar.inert = open
    if (open) this.btnModalPrimary.focus({ preventScroll: true })
    else if (this.topbar.contains(document.activeElement)) (document.activeElement as HTMLElement).blur()
  }
}
