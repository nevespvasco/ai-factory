import type { Schedule } from '@shared/domain'

export const MIN_INTERVAL_MINUTES = 5
export const MAX_INTERVAL_MINUTES = 10_080

const AT = /^([01]\d|2[0-3]):[0-5]\d$/

export interface ScheduleErrors {
  everyMinutes?: string
  at?: string
}

/** Mirrors `ScheduleSchema` (and adds what it implies: the field for the chosen kind must be present). */
export function validateSchedule(schedule: Pick<Schedule, 'kind' | 'everyMinutes' | 'at'>): ScheduleErrors {
  const errors: ScheduleErrors = {}
  if (schedule.kind === 'interval') {
    const n = schedule.everyMinutes
    if (n === undefined || !Number.isInteger(n) || n < MIN_INTERVAL_MINUTES || n > MAX_INTERVAL_MINUTES) {
      errors.everyMinutes = `Enter a whole number of minutes from ${MIN_INTERVAL_MINUTES} to ${MAX_INTERVAL_MINUTES.toLocaleString('en-US')} (one week).`
    }
  } else if (schedule.at === undefined || !AT.test(schedule.at)) {
    errors.at = 'Enter a time as HH:MM, 24-hour (for example 09:30).'
  }
  return errors
}

export function isScheduleValid(schedule: Pick<Schedule, 'kind' | 'everyMinutes' | 'at'>): boolean {
  return Object.keys(validateSchedule(schedule)).length === 0
}

/** `90` → `1 h 30 min`. */
export function formatMinutes(minutes: number): string {
  if (minutes < 60) return `${minutes} min`
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  if (hours < 24) return rest ? `${hours} h ${rest} min` : `${hours} h`
  const days = Math.floor(hours / 24)
  const remHours = hours % 24
  return remHours ? `${days} d ${remHours} h` : `${days} d`
}

export function describeSchedule(schedule: Pick<Schedule, 'kind' | 'everyMinutes' | 'at'>): string {
  if (schedule.kind === 'interval') return schedule.everyMinutes ? `Every ${formatMinutes(schedule.everyMinutes)}` : 'Interval not set'
  return schedule.at ? `Daily at ${schedule.at}` : 'Time not set'
}

/** When a schedule fires next (local time). Used by the mock scheduler; the real one reports `nextRunAt` itself. */
export function nextRunTime(schedule: Pick<Schedule, 'kind' | 'everyMinutes' | 'at'>, now: number, lastRunAt?: number): number | undefined {
  if (!isScheduleValid(schedule)) return undefined
  if (schedule.kind === 'interval') {
    const every = (schedule.everyMinutes as number) * 60_000
    const next = (lastRunAt ?? now) + every
    return next > now ? next : now + every
  }
  const [h, m] = (schedule.at as string).split(':').map(Number) as [number, number]
  const candidate = new Date(now)
  candidate.setHours(h, m, 0, 0)
  if (candidate.getTime() <= now) candidate.setDate(candidate.getDate() + 1)
  return candidate.getTime()
}
