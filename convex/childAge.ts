// Ages and birthdays derived from a stored date of birth (YYYY-MM-DD).
// Everything works on calendar dates, so the facility's own "today" is passed in.

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/
const parse = (value: string) => {
  const m = DATE.exec(value || '')
  if (!m) return null
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])]
  const probe = new Date(Date.UTC(y, mo - 1, d))
  if (probe.getUTCFullYear() !== y || probe.getUTCMonth() !== mo - 1 || probe.getUTCDate() !== d) return null
  return { y, mo, d }
}
const dayNumber = (y: number, mo: number, d: number) => Math.round(Date.UTC(y, mo - 1, d) / 86_400_000)
const isLeap = (y: number) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0

export function ageMonths(dob: string, today: string): number | null {
  const b = parse(dob), t = parse(today)
  if (!b || !t) return null
  const months = (t.y - b.y) * 12 + (t.mo - b.mo) - (t.d < b.d ? 1 : 0)
  return months < 0 ? null : months
}

// "8 mos", "1 yr 4 mos", "3 yrs": the same short style the app has always shown.
export function ageLabel(dob: string, today: string): string | null {
  const months = ageMonths(dob, today)
  if (months === null) return null
  if (months < 12) return `${months} mo${months === 1 ? '' : 's'}`
  const years = Math.floor(months / 12), rest = months % 12
  if (years === 1) return rest ? `1 yr ${rest} mo${rest === 1 ? '' : 's'}` : '1 yr'
  return `${years} yrs`
}

export type Birthday = { date: string, turning: number, daysUntil: number, today: boolean }

// The next birthday on or after `today`. Feb 29 birthdays are marked on Feb 28 in common years.
export function nextBirthday(dob: string, today: string): Birthday | null {
  const b = parse(dob), t = parse(today)
  if (!b || !t) return null
  const dateIn = (year: number) => {
    const day = b.mo === 2 && b.d === 29 && !isLeap(year) ? 28 : b.d
    return { year, mo: b.mo, d: day }
  }
  let next = dateIn(t.y)
  if (dayNumber(next.year, next.mo, next.d) < dayNumber(t.y, t.mo, t.d)) next = dateIn(t.y + 1)
  const daysUntil = dayNumber(next.year, next.mo, next.d) - dayNumber(t.y, t.mo, t.d)
  const turning = next.year - b.y
  if (turning < 0) return null
  const date = `${String(next.year).padStart(4, '0')}-${String(next.mo).padStart(2, '0')}-${String(next.d).padStart(2, '0')}`
  return { date, turning, daysUntil, today: daysUntil === 0 }
}

// Adds age + birthday to a child row without losing the typed age for children with no date of birth.
export function withDerivedAge<T extends { dateOfBirth?: string, age?: string }>(child: T, today: string) {
  const dob = child.dateOfBirth
  const label = dob ? ageLabel(dob, today) : null
  return {
    ...child,
    age: label || child.age || '',
    ageSource: label ? 'birthdate' as const : 'typed' as const,
    birthday: dob ? nextBirthday(dob, today) : null,
  }
}
