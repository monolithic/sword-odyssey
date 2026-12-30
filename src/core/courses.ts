import { plungeSpec } from './coursePlunge'
import { verticalSliceSpec } from './courseVerticalSlice'
import { Spline3D, type CourseSpec } from './spline3d'
import type { CourseId } from './types'

export const CLASSIC_SPEC: CourseSpec = {
  ...verticalSliceSpec,
  courseId: 'classic',
  name: '山海游历道',
  tierLabel: '初级试炼',
  eyebrow: '初级试炼 · 六幕山海三千四百米',
  subtitle: '破云凌峰 · 悬瀑鹤谷 · 赤壁一线天 · 锁链浮峰 · 苍松海崖 · 御剑登舟',
  speeds: {
    cruise: 24,
    throttle: 47,
    carve: 31,
    brake: 18,
    surge: 78,
  },
}

export const COURSES: Record<CourseId, CourseSpec> = {
  classic: CLASSIC_SPEC,
  plunge: plungeSpec,
}

export function createCourseSpline(id: CourseId): Spline3D {
  return new Spline3D(COURSES[id])
}
