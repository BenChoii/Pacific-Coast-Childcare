import test from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { fileURLToPath } from 'node:url'

const bundle = await build({ entryPoints: [fileURLToPath(new URL('../convex/childAge.ts', import.meta.url))], bundle: true, write: false, format: 'esm', platform: 'node', logLevel: 'silent' })
const { ageMonths, ageLabel, nextBirthday, withDerivedAge } = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64'))

test('Weston turned three on Dec 10 and the age follows automatically', () => {
  assert.equal(ageLabel('2023-12-10', '2026-12-09'), '2 yrs')
  assert.equal(ageLabel('2023-12-10', '2026-12-10'), '3 yrs')
  assert.equal(ageLabel('2023-12-10', '2027-12-10'), '4 yrs')
})

test('short ages read naturally for babies and toddlers', () => {
  assert.equal(ageLabel('2026-12-01', '2026-12-11'), '0 mos')
  assert.equal(ageLabel('2026-11-11', '2026-12-11'), '1 mo')
  assert.equal(ageLabel('2026-04-11', '2026-12-11'), '8 mos')
  assert.equal(ageLabel('2025-12-11', '2026-12-11'), '1 yr')
  assert.equal(ageLabel('2025-08-11', '2026-12-11'), '1 yr 4 mos')
})

test('a date of birth in the future or malformed gives no age', () => {
  assert.equal(ageLabel('2027-01-01', '2026-12-11'), null)
  assert.equal(ageLabel('2026-02-30', '2026-12-11'), null)
  assert.equal(ageLabel('not a date', '2026-12-11'), null)
  assert.equal(ageMonths('', '2026-12-11'), null)
})

test('next birthday counts days, turning age, and today', () => {
  assert.deepEqual(nextBirthday('2023-12-10', '2026-12-11'), { date: '2027-12-10', turning: 4, daysUntil: 364, today: false })
  assert.deepEqual(nextBirthday('2022-12-18', '2026-12-11'), { date: '2026-12-18', turning: 4, daysUntil: 7, today: false })
  assert.deepEqual(nextBirthday('2022-12-11', '2026-12-11'), { date: '2026-12-11', turning: 4, daysUntil: 0, today: true })
  assert.deepEqual(nextBirthday('2023-01-02', '2026-12-30'), { date: '2027-01-02', turning: 4, daysUntil: 3, today: false })
})

test('leap day birthdays are celebrated on Feb 28 in common years', () => {
  assert.equal(nextBirthday('2024-02-29', '2026-02-01').date, '2026-02-28')
  assert.equal(nextBirthday('2024-02-29', '2027-12-01').date, '2028-02-29')
})

test('children without a date of birth keep the age the daycare typed', () => {
  const typed = withDerivedAge({ age: '4 yrs' }, '2026-12-11')
  assert.equal(typed.age, '4 yrs'); assert.equal(typed.ageSource, 'typed'); assert.equal(typed.birthday, null)
  const dated = withDerivedAge({ age: 'b. 2023-12-10', dateOfBirth: '2023-12-10' }, '2026-12-11')
  assert.equal(dated.age, '3 yrs'); assert.equal(dated.ageSource, 'birthdate'); assert.equal(dated.birthday.turning, 4)
})
