// Birthday helpers for children. The server sends `birthday` ({date, turning, daysUntil, today})
// on every child with a date of birth, already worked out in the daycare's own time zone.
export const upcomingBirthdays = (kids = [], days = 60) =>
  kids.filter(child => child.birthday && child.birthday.daysUntil <= days)
    .sort((a, b) => a.birthday.daysUntil - b.birthday.daysUntil || a.name.localeCompare(b.name))

export const missingBirthdays = (kids = []) => kids.filter(child => !child.dateOfBirth)

export const birthdayWhen = birthday => birthday.today ? 'Today' : birthday.daysUntil === 1 ? 'Tomorrow' : `in ${birthday.daysUntil} days`

export const birthdayDate = birthday => new Date(`${birthday.date}T12:00:00Z`).toLocaleDateString('en-CA', { month: 'short', day: 'numeric', timeZone: 'UTC' })

export const birthdayLine = (child) => child.birthday
  ? (child.birthday.today ? `Turns ${child.birthday.turning} today` : `Turns ${child.birthday.turning} on ${birthdayDate(child.birthday)}`)
  : ''
